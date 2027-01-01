"""Real-time sales events: the agent's sender (contract: CP → Platform 16 Dec 13:40, INBOX_PLATFORM).

The backend writes each paid / reversed order into its outbox in the same transaction (payments.SaleEvent, PR 215) and
shows the undelivered ones only on the internal network (GET /internal/sales-events/, the /internal/stats/ secret).
This sender reads them, signs one batch (at most 50 events) with the server's report-signing key and POSTs it to
EDTECH_SALES_URL with the agent's token; after the panel's 200 it acks what the panel accepted
(POST /internal/sales-events/ack/), which marks those rows delivered. Nothing is ever dropped: the outbox is the spool.

- Off unless EDTECH_SALES_URL is set (https, like EDTECH_REPORT_URL) AND the key loads. The panel's
  `panel-endpoints set` writes the URL once the panel receiver is live (CP 13:40 (5)).
- The key: report_key_path() (the one place that names it), an OpenSSH Ed25519 private key that the installer makes
  once (scripts/server/edtech-ops-setup.sh; finance.md §2.3), mounted read-only. It is never logged; only its
  fingerprint is.
- The body is F2's envelope exactly (control-plane backend/finance/monthly_schema.py):
  {"payload": b64url(payload bytes), "signed_by": "sha256:<hex of sha256(raw public key)>", "sig": b64url(64 bytes)}
  plus "public": b64url(raw 32 bytes) until the panel has accepted a batch signed by this key.
  Signed bytes: b"edtech-sales/1\\n" + the payload bytes. The payload:
  {"schema": "edtech-sales/1", "server", "client", "stream", "events": [...]}.
- `stream` names this agent's sales state (a new one after the state volume is lost); `seq` is the server
  database's own gapless sequence and goes on across streams.
- Answers: 200 {"accepted_through": seq} → ack those events, go on at once; 401 / 403 → retry in 10 minutes;
  422 key_pending → retry in an hour; 410 sales_disabled → retry in 6 hours; 429, 5xx, unreachable → back off
  10 s → 5 min; 400 / 413 / 422 bad_* (a bug on one side) → stop sending and log an error every hour, until the agent
  restarts (a deploy). One sender, one batch in flight: the order of seq is kept.
"""
import base64
import hashlib
import json
import logging
import os
import re
import secrets
import threading
import time
import urllib.error
import urllib.request
from urllib.parse import urlsplit

log = logging.getLogger('reporting_agent.sales')

SCHEMA = 'edtech-sales/1'
PREFIX = b'edtech-sales/1\n'
BATCH_MAX = 50
BODY_MAX = 32 * 1024
HTTP_TIMEOUT_S = 10
IDLE_S = 10
BACKOFF_S = (10, 30, 60, 120, 300)
AUTH_RETRY_S = 600
KEY_PENDING_RETRY_S = 3600
DISABLED_RETRY_S = 6 * 3600
STOPPED_LOG_S = 3600
STREAM_RE = re.compile(r'^[A-Za-z0-9_-]{16,64}$')
CODE_RE = re.compile(r'^[a-z_]{1,40}$')
SLUG_RE = re.compile(r'^[a-z0-9][a-z0-9-]{0,62}$')
UUID_RE = re.compile(r'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
STAMP_RE = re.compile(r'^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$')
EVENT_KEYS = ('event_id', 'seq', 'order_ref', 'kind', 'amount_minor', 'currency', 'exponent', 'occurred_at',
              'order_status')
# The panel has forgotten or not yet trusted this key: send `public` again and retry hourly (F2's codes).
KEY_UNKNOWN = {'key_pending', 'unknown_key'}
# The key is refused for now (a person acts in the panel): retry hourly, logged as an error, never a permanent stop.
KEY_REFUSED = {'key_retired', 'key_revoked', 'key_limit', 'key_mismatch'}


def _is_int(value):
    return type(value) is int  # noqa: E721 - bool is an int subclass and must not pass


def bad_event(event):
    """Why one outbox row must not be signed, or None. The outbox is local, but what is signed is money data."""
    if not isinstance(event, dict) or tuple(event) != EVENT_KEYS:
        return 'keys'
    if not isinstance(event['event_id'], str) or not UUID_RE.match(event['event_id']):
        return 'event_id'
    if not (_is_int(event['seq']) and event['seq'] > 0 and _is_int(event['amount_minor'])
            and _is_int(event['exponent'])):
        return 'numbers'
    if not isinstance(event['occurred_at'], str) or not STAMP_RE.match(event['occurred_at']):
        return 'occurred_at'
    if not all(isinstance(event[k], str) and 0 < len(event[k]) <= 40 for k in ('order_ref', 'kind', 'currency',
                                                                               'order_status')):
        return 'text'
    return None


def report_key_path(env=os.environ):
    """The one place that says where the server's report-signing key is (CP 14:25: one key-path function)."""
    return env.get('EDTECH_REPORT_KEY', '/run/edtech-report-signing/ed25519.key')


def b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b'=').decode('ascii')


class Signer:
    """The server's Ed25519 report-signing key. Raises ValueError when the file is missing or not an Ed25519 key."""

    def __init__(self, path):
        from cryptography.hazmat.primitives import serialization
        from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

        try:
            with open(path, 'rb') as f:
                key = serialization.load_ssh_private_key(f.read(), password=None)
        except (OSError, ValueError, TypeError) as exc:
            raise ValueError(type(exc).__name__) from None
        if not isinstance(key, Ed25519PrivateKey):
            raise ValueError('not an Ed25519 key')
        self._key = key
        self.public = key.public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)
        self.fingerprint = 'sha256:' + hashlib.sha256(self.public).hexdigest()

    def envelope(self, payload: bytes, *, with_public: bool, prefix: bytes = PREFIX) -> bytes:
        """`prefix` is the domain separation: a signature over one prefix never verifies under another."""
        body = {'payload': b64url(payload), 'signed_by': self.fingerprint,
                'sig': b64url(self._key.sign(prefix + payload))}
        if with_public:
            body['public'] = b64url(self.public)
        return json.dumps(body, separators=(',', ':')).encode('ascii')


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def _opener():
    return urllib.request.build_opener(urllib.request.ProxyHandler({}), _NoRedirect())


class Outbox:
    """The backend's /internal/sales-events/ (read) and ack/ (mark delivered), with the internal stats secret."""

    def __init__(self, url, secret, host, timeout=HTTP_TIMEOUT_S):
        self.url, self.secret, self.host, self.timeout = url, secret, host, timeout

    def _request(self, url, body=None):
        headers = {'X-Internal-Stats-Secret': self.secret, 'Host': self.host, 'X-Forwarded-Proto': 'https',
                   'Accept': 'application/json'}
        if body is not None:
            headers['Content-Type'] = 'application/json'
        req = urllib.request.Request(url, data=body, method='POST' if body is not None else 'GET', headers=headers)
        try:
            with _opener().open(req, timeout=self.timeout) as r:
                data = json.loads(r.read(1_000_000))
        except (OSError, ValueError, urllib.error.URLError):
            return None
        return data if isinstance(data, dict) else None

    def read(self):
        """(client slug, [event, ...]) or None when the backend cannot be read."""
        data = self._request(self.url)
        if not data or not isinstance(data.get('events'), list) or not SLUG_RE.match(str(data.get('client', ''))):
            return None
        return data['client'], data['events']

    def ack(self, event_ids):
        return self._request(self.url.rstrip('/') + '/ack/', json.dumps({'event_ids': event_ids}).encode()) is not None


class Panel:
    def __init__(self, url, token):
        self.url, self.token = url, token

    def post(self, body, encoding=None):
        """(HTTP status or None when unreachable, the answer's JSON object or {}). `encoding`: the body's, when packed."""
        headers = {'Authorization': f'Bearer {self.token}', 'Content-Type': 'application/json'}
        if encoding:
            headers['Content-Encoding'] = encoding
        req = urllib.request.Request(self.url, data=body, method='POST', headers=headers)
        try:
            with _opener().open(req, timeout=HTTP_TIMEOUT_S) as r:
                status, raw = r.status, r.read(4096)
        except urllib.error.HTTPError as e:
            status, raw = e.code, b''
            try:
                raw = e.read(4096)
            except OSError:
                pass
        except (OSError, urllib.error.URLError):
            return None, {}
        try:
            data = json.loads(raw or b'{}')
        except ValueError:
            data = {}
        return status, data if isinstance(data, dict) else {}


class SalesState:
    """sales.json on the agent's state volume: the sales stream and the fingerprint the panel has accepted."""

    def __init__(self, directory):
        self.lock = threading.Lock()  # the events sender and the totals sender share this state (two threads)
        self.path = os.path.join(directory, 'sales.json')
        try:
            with open(self.path, encoding='utf-8') as f:
                data = json.load(f)
        except (OSError, ValueError):
            data = {}
        data = data if isinstance(data, dict) else {}
        stream = data.get('stream')
        self.stream = stream if isinstance(stream, str) and STREAM_RE.match(stream) else None
        accepted = data.get('accepted_key')
        self.accepted_key = accepted if isinstance(accepted, str) else None
        if self.stream is None:
            self.stream = secrets.token_urlsafe(24)
            log.info('event=sales_new_stream')
            self.save()

    def save(self):
        with self.lock:
            tmp = self.path + '.tmp'
            with open(tmp, 'w', encoding='utf-8') as f:
                json.dump({'stream': self.stream, 'accepted_key': self.accepted_key}, f)
            os.replace(tmp, self.path)


class SalesSender:
    def __init__(self, *, server, signer, outbox, panel, state, clock=time.time):
        self.server, self.signer, self.outbox, self.panel, self.state = server, signer, outbox, panel, state
        self.clock = clock
        self.not_before = 0.0
        self.failures = 0
        self.stopped = None  # the panel's code when sending stopped (a bug: needs a restart after the fix)
        self.stopped_logged = 0.0

    def payload(self, client, events):
        return json.dumps({'schema': SCHEMA, 'server': self.server, 'client': client, 'stream': self.state.stream,
                           'events': events}, separators=(',', ':'), ensure_ascii=True,
                          allow_nan=False).encode('ascii')

    def _back_off(self, now, why):
        delay = BACKOFF_S[min(self.failures, len(BACKOFF_S) - 1)]
        self.failures += 1
        self.not_before = now + delay
        log.warning('event=sales_not_delivered why=%s retry_in_s=%s', why, delay)
        return delay

    def tick(self):
        """Send at most one batch. Returns the seconds to wait before the next tick."""
        now = self.clock()
        if self.stopped:
            if now - self.stopped_logged >= STOPPED_LOG_S:
                log.error('event=sales_stopped code=%s (a refused batch: fix, then restart the agent)', self.stopped)
                self.stopped_logged = now
            return STOPPED_LOG_S
        if now < self.not_before:
            return self.not_before - now
        read = self.outbox.read()
        if read is None:
            return self._back_off(now, 'outbox_unreadable')
        client, events = read
        events = events[:BATCH_MAX]
        if not events:
            self.failures = 0
            return IDLE_S
        last = 0
        for event in events:  # nothing malformed is ever signed: stop, a bug on this server
            why = bad_event(event)
            if why is None and event['seq'] <= last:
                why = 'seq_order'
            if why:
                self.stopped, self.stopped_logged = f'bad_outbox_row:{why}', 0.0
                return self.tick()
            last = event['seq']
        with_public = self.state.accepted_key != self.signer.fingerprint
        body = self.signer.envelope(self.payload(client, events), with_public=with_public)
        while len(body) > BODY_MAX and len(events) > 1:
            events = events[:len(events) // 2]
            body = self.signer.envelope(self.payload(client, events), with_public=with_public)
        if len(body) > BODY_MAX:
            self.stopped, self.stopped_logged = 'bad_outbox_row:size', 0.0
            return self.tick()
        status, answer = self.panel.post(body)
        code = answer.get('code') if isinstance(answer.get('code'), str) and CODE_RE.match(answer['code']) else None
        if status == 200:
            through = answer.get('accepted_through')
            if not isinstance(through, int) or isinstance(through, bool):
                self.stopped = 'bad_answer'
                return 0
            if with_public:
                self.state.accepted_key = self.signer.fingerprint
                self.state.save()
                log.info('event=sales_key_accepted fingerprint=%s', self.signer.fingerprint)
            done = [e['event_id'] for e in events if e['seq'] <= through]
            if not done:
                return self._back_off(now, 'no_progress')  # the panel accepted none of them: never a tight loop
            if not self.outbox.ack(done):
                return self._back_off(now, 'ack_failed')  # resent next time: the panel takes a duplicate as accepted
            self.failures = 0
            log.info('event=sales_delivered count=%s through=%s', len(done), through)
            return 0 if len(done) == len(events) else IDLE_S
        if status in (401, 403):
            self.not_before = now + AUTH_RETRY_S
            log.warning('event=sales_not_authorised status=%s code=%s', status, code)
            return AUTH_RETRY_S
        if status == 422 and code in KEY_UNKNOWN:
            if self.state.accepted_key is not None:  # the panel forgot it (a move, a trust reset): present it again
                self.state.accepted_key = None
                self.state.save()
            self.not_before = now + KEY_PENDING_RETRY_S
            log.info('event=sales_key_pending code=%s fingerprint=%s', code, self.signer.fingerprint)
            return KEY_PENDING_RETRY_S
        if status == 422 and code in KEY_REFUSED:
            self.not_before = now + KEY_PENDING_RETRY_S
            log.error('event=sales_key_refused code=%s fingerprint=%s', code, self.signer.fingerprint)
            return KEY_PENDING_RETRY_S
        if status == 410:
            self.not_before = now + DISABLED_RETRY_S
            log.info('event=sales_disabled code=%s', code)
            return DISABLED_RETRY_S
        if status in (400, 413, 422):
            self.stopped = code or f'http_{status}'
            self.stopped_logged = 0.0
            return self.tick()
        return self._back_off(now, f'http_{status}' if status else 'unreachable')

    def run(self, sleep=time.sleep):
        while True:
            try:
                wait = self.tick()
            except Exception:  # noqa: BLE001 - one bad tick never stops the sender (or the reports)
                log.exception('event=sales_tick_failed')
                wait = BACKOFF_S[-1]
            sleep(max(0.0, wait))


def sales_from_env(cfg, env=os.environ):
    """A SalesSender, or None (off, or not configured: logged once). Needs the agent's config (token, server, secret)."""
    url = env.get('EDTECH_SALES_URL', '')
    if not url:
        return None
    parts = urlsplit(url)
    if parts.scheme != 'https' or not parts.hostname or parts.username or parts.password or parts.query \
            or parts.fragment:
        log.warning('event=sales_not_configured setting=EDTECH_SALES_URL')
        return None
    events_url = env.get('EDTECH_SALES_EVENTS_URL', 'http://django:8000/internal/sales-events/')
    if urlsplit(events_url).scheme != 'http':
        log.warning('event=sales_not_configured setting=EDTECH_SALES_EVENTS_URL')
        return None
    try:
        signer = Signer(report_key_path(env))
    except ValueError as exc:
        log.warning('event=sales_not_configured setting=EDTECH_REPORT_KEY why=%s', exc)
        return None
    log.info('event=sales_on fingerprint=%s', signer.fingerprint)
    return SalesSender(server=cfg['server'], signer=signer,
                       outbox=Outbox(events_url, cfg['stats_secret'], cfg['stats_host']),
                       panel=Panel(url, cfg['token']), state=SalesState(cfg['state_dir']))
