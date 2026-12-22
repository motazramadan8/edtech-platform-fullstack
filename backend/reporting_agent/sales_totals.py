"""Signed sales totals sender (contract: Control Plane CP-5, wt/SALES_EVENTS_PLAN.md, `edtech-sales-totals/1`).

For one Africa/Cairo month the backend (GET /internal/sales-totals/?period=YYYY-MM, payments/sales_totals.py) counts the
sales outbox against the PAID orders; this sender signs that snapshot with the same report-signing key as the sales
events and POSTs it to EDTECH_SALES_URL with its path /hooks/sales/ replaced by /hooks/sales-totals/ (no new
environment). It runs exactly when the sales sender runs and shares its state (`accepted_key`: `public` is sent
until the panel has accepted something signed by this key).

- Body: the sales envelope, `{"payload", "signed_by", "sig", "public"?}`, signed bytes b"edtech-sales-totals/1\\n" +
  payload (its own prefix: this signature is never valid as events or a monthly report). Body <= 16 KB.
- Schedule (the simple design): on start, then every 6 hours, send the CURRENT month; through day 7 (Cairo) also the
  PREVIOUS month, so a closing month is sent with its last sales. One snapshot per (period) per 6 h, one in flight.
  A report is a snapshot: a newer one replaces the older at the panel, a resend is safe (204).
- Answers: 204 → next due send in 6 h; 401 / 403 / 429 blocked → 10 min; 410 / 404 → 6 h; 422 key_pending /
  unknown_key → present `public` again, 1 h; 422 key_retired / revoked / limit / mismatch / test_key → error, 1 h;
  422 bad_period / period_too_old / future_time (the panel's clock or month edge) → 1 h, never a stop;
  409 conflict → error, next due send; 400 / 411 / 413 / 415 / other 422 → STOP THIS sender until restart (the events
  sender goes on); 429 busy / too_many, 5xx, unreachable → back off 10 s → 5 min.
"""
import json
import logging
import re
import time
from datetime import datetime
from urllib.parse import urlsplit, urlunsplit
from zoneinfo import ZoneInfo

from . import sales as sl

log = logging.getLogger('reporting_agent.sales_totals')

SCHEMA = 'edtech-sales-totals/1'
PREFIX = b'edtech-sales-totals/1\n'
BODY_MAX = 16 * 1024
TZ = ZoneInfo('Africa/Cairo')
EVERY_S = 6 * 3600
PREVIOUS_MONTH_THROUGH_DAY = 7
IDLE_MAX_S = 600
RETRY_AUTH_S = 600
RETRY_KEY_S = 3600
RETRY_DISABLED_S = 6 * 3600
PERIOD_RE = re.compile(r'^\d{4}-(0[1-9]|1[0-2])$')
CURRENCY_RE = re.compile(r'^[A-Z]{3}$')
KEYS = ('client', 'period', 'tz', 'generated_at', 'through_seq', 'outbox_since', 'currencies', 'checks')
EVENT_KEYS = ('paid_count', 'paid_minor', 'reversed_count', 'reversed_minor')
ORDER_KEYS = ('paid_count', 'paid_minor')
CHECK_KEYS = ('paid_without_event', 'event_without_paid_order', 'amount_mismatch', 'unsequenced', 'undelivered',
              'oldest_undelivered_age_s')
KEY_UNKNOWN = {'key_pending', 'unknown_key'}
KEY_REFUSED = {'key_retired', 'key_revoked', 'key_limit', 'key_mismatch', 'test_key'}
TIME_REFUSED = {'bad_period', 'period_too_old', 'future_time'}  # clock / period edge at the panel: retry, never stop
AUTH = {'wrong_source', 'blocked'}


def periods_due(now_ts):
    """The Cairo months to send now: the current one, and the previous one through day 7."""
    now = datetime.fromtimestamp(now_ts, TZ)
    current = now.strftime('%Y-%m')
    if now.day > PREVIOUS_MONTH_THROUGH_DAY:
        return [current]
    year, month = (now.year - 1, 12) if now.month == 1 else (now.year, now.month - 1)
    return [current, f'{year:04d}-{month:02d}']


def totals_url(sales_url):
    """EDTECH_SALES_URL with its path /hooks/sales/ replaced by /hooks/sales-totals/, or None."""
    parts = urlsplit(sales_url)
    path = parts.path
    if not path.rstrip('/').endswith('/hooks/sales'):
        return None
    head = path.rstrip('/')[:-len('/hooks/sales')]
    return urlunsplit(parts._replace(path=f'{head}/hooks/sales-totals/'))


def backend_url(events_url):
    parts = urlsplit(events_url)
    return urlunsplit(parts._replace(path='/internal/sales-totals/', query='', fragment=''))


def _int(value, high):
    return type(value) is int and 0 <= value <= high  # noqa: E721 - bool must not pass


def bad_totals(data, period):
    """Why a backend answer must not be signed, or None. The backend is local, but what is signed is money data."""
    if not isinstance(data, dict) or tuple(data) != KEYS:
        return 'keys'
    if not sl.SLUG_RE.match(str(data['client'])) or data['period'] != period or not PERIOD_RE.match(period):
        return 'identity'
    if data['tz'] != 'Africa/Cairo' or not sl.STAMP_RE.match(str(data['generated_at'])):
        return 'time'
    if not _int(data['through_seq'], 2 ** 62):
        return 'through_seq'
    if data['outbox_since'] is not None and not sl.STAMP_RE.match(str(data['outbox_since'])):
        return 'outbox_since'
    rows = data['currencies']
    if not isinstance(rows, list) or len(rows) > 5:
        return 'currencies'
    codes = []
    for row in rows:
        if not isinstance(row, dict) or tuple(row) != ('currency', 'exponent', 'events', 'orders'):
            return 'currency_keys'
        if not isinstance(row['currency'], str) or not CURRENCY_RE.match(row['currency']) \
                or not _int(row['exponent'], 6):
            return 'currency'
        codes.append(row['currency'])
        for part, keys in (('events', EVENT_KEYS), ('orders', ORDER_KEYS)):
            figures = row[part]
            if not isinstance(figures, dict) or tuple(figures) != keys:
                return 'figure_keys'
            if not all(_int(figures[k], 10 ** 9 if k.endswith('count') else 10 ** 13) for k in keys):
                return 'figures'
    if codes != sorted(set(codes)):
        return 'currency_order'
    checks = data['checks']
    if not isinstance(checks, dict) or tuple(checks) != CHECK_KEYS or not all(_int(checks[k], 10 ** 9)
                                                                              for k in CHECK_KEYS):
        return 'checks'
    return None


class TotalsSource:
    """The backend's /internal/sales-totals/ with the internal stats secret (same transport as the events outbox)."""

    def __init__(self, url, secret, host):
        self._outbox = sl.Outbox(url, secret, host)
        self.url = url

    def get(self, period):
        return self._outbox._request(f'{self.url}?period={period}')


class TotalsSender:
    def __init__(self, *, server, signer, source, panel, state, clock=time.time):
        self.server, self.signer, self.source, self.panel, self.state = server, signer, source, panel, state
        self.clock = clock
        self.next_due = {}  # period -> not before
        self.not_before = 0.0
        self.failures = 0
        self.stopped = None
        self.stopped_logged = 0.0

    def payload(self, stream_data):
        body = {'schema': SCHEMA, 'server': self.server, 'client': stream_data['client'],
                'stream': self.state.stream}
        body.update({k: v for k, v in stream_data.items() if k != 'client'})
        return json.dumps(body, separators=(',', ':'), ensure_ascii=True, allow_nan=False).encode('ascii')

    def _later(self, now, seconds, period=None):
        self.not_before = now + seconds
        if period:
            self.next_due[period] = now + seconds
        return seconds

    def _back_off(self, now, why):
        delay = sl.BACKOFF_S[min(self.failures, len(sl.BACKOFF_S) - 1)]
        self.failures += 1
        self.not_before = now + delay
        log.warning('event=sales_totals_not_delivered why=%s retry_in_s=%s', why, delay)
        return delay

    def tick(self):
        """Send at most one snapshot. Returns the seconds to wait before the next tick."""
        now = self.clock()
        if self.stopped:
            if now - self.stopped_logged >= sl.STOPPED_LOG_S:
                log.error('event=sales_totals_stopped code=%s (a refused report: fix, then restart the agent)',
                          self.stopped)
                self.stopped_logged = now
            return sl.STOPPED_LOG_S
        if now < self.not_before:
            return self.not_before - now
        wanted = periods_due(now)
        due = [p for p in wanted if self.next_due.get(p, 0.0) <= now]
        if not due:
            return min(IDLE_MAX_S, max(1.0, min(self.next_due.get(p, 0.0) for p in wanted) - now))
        period = due[0]
        data = self.source.get(period)
        if data is None:
            return self._back_off(now, 'backend_unreadable')
        why = bad_totals(data, period)
        if why:
            self.stopped, self.stopped_logged = f'bad_totals:{why}', 0.0
            return self.tick()
        with_public = self.state.accepted_key != self.signer.fingerprint
        body = self.signer.envelope(self.payload(data), with_public=with_public, prefix=PREFIX)
        if len(body) > BODY_MAX:
            self.stopped, self.stopped_logged = 'bad_totals:size', 0.0
            return self.tick()
        status, answer = self.panel.post(body)
        code = answer.get('code') if isinstance(answer.get('code'), str) and sl.CODE_RE.match(answer['code']) else None
        if status == 204:
            if with_public:
                self.state.accepted_key = self.signer.fingerprint
                self.state.save()
                log.info('event=sales_key_accepted fingerprint=%s', self.signer.fingerprint)
            self.failures = 0
            self.next_due[period] = now + EVERY_S
            log.info('event=sales_totals_delivered period=%s', period)
            return 0
        if status in (401, 403) or (status == 429 and code in AUTH):
            log.warning('event=sales_totals_not_authorised status=%s code=%s', status, code)
            return self._later(now, RETRY_AUTH_S)
        if status in (410, 404):
            log.info('event=sales_totals_disabled status=%s code=%s', status, code)
            return self._later(now, RETRY_DISABLED_S)
        if status == 422 and code in KEY_UNKNOWN:
            if self.state.accepted_key is not None:
                self.state.accepted_key = None
                self.state.save()
            log.info('event=sales_totals_key_pending code=%s', code)
            return self._later(now, RETRY_KEY_S)
        if status == 422 and code in KEY_REFUSED:
            log.error('event=sales_totals_key_refused code=%s fingerprint=%s', code, self.signer.fingerprint)
            return self._later(now, RETRY_KEY_S)
        if status == 422 and code in TIME_REFUSED:
            log.warning('event=sales_totals_time_refused code=%s period=%s', code, period)
            return self._later(now, RETRY_KEY_S, period)
        if status == 409:
            log.error('event=sales_totals_conflict period=%s', period)
            self.next_due[period] = now + EVERY_S
            return 0
        if status in (400, 411, 413, 415, 422):
            self.stopped, self.stopped_logged = code or f'http_{status}', 0.0
            return self.tick()
        return self._back_off(now, f'http_{status}' if status else 'unreachable')

    def run(self, sleep=time.sleep):
        while True:
            try:
                wait = self.tick()
            except Exception:  # noqa: BLE001 - one bad tick never stops the agent
                log.exception('event=sales_totals_tick_failed')
                wait = sl.BACKOFF_S[-1]
            sleep(max(0.0, wait))


def totals_from_env(cfg, sales, env=None):
    """A TotalsSender sharing the sales sender's key and state, or None. Only when the sales sender is on."""
    import os
    env = os.environ if env is None else env
    if sales is None:
        return None
    url = totals_url(env.get('EDTECH_SALES_URL', ''))
    if url is None:
        log.warning('event=sales_totals_not_configured setting=EDTECH_SALES_URL')
        return None
    events_url = env.get('EDTECH_SALES_EVENTS_URL', 'http://django:8000/internal/sales-events/')
    log.info('event=sales_totals_on')
    return TotalsSender(server=cfg['server'], signer=sales.signer,
                        source=TotalsSource(backend_url(events_url), cfg['stats_secret'], cfg['stats_host']),
                        panel=sl.Panel(url, cfg['token']), state=sales.state)
