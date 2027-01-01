"""The daily learning document's sender (`edtech-learning/1`, docs/LEARNING_DOCUMENT.md): counts only, one signed document
for each closed Cairo day.

Off unless /etc/edtech/agent.env says EDTECH_LEARNING_SCHEMA=edtech-learning/1: no thread, no request, nothing counted. The
URL is EDTECH_REPORT_URL with /hooks/report/ replaced by /hooks/learning/, so a panel move covers it.

Every night from 00:20 Cairo time it asks the backend which days to go through (POST /internal/learning/), then for each
day's document, one at a time. A document is checked with the panel's own rules (learning_schema.py, a copy) before it is
signed: one that breaks them, a small count above all, never leaves the server. Signed bytes: b"edtech-learning/1\\n" + the
payload, in the sales envelope, sent as gzip.

Answers: 204 kept; 409 and 422 state_twice: the backend changes the number or leaves the state out, and it goes again at
once (SENDS_PER_DAY at most); 410 or 404: nothing more until the next night; another 422 about the content, or 413: that
content is not sent again; 422 about the clock: the next night; 422 about the key, 401, 403: again in an hour; 429, 5xx,
unreachable: again later, longer each time; anything else is a fault in the set-up: nothing more this night. TRIES waits a
night, then the next night goes on: what was not sent is still known to the backend.

The log has codes, days and revisions: never the payload, a figure, the key or the token.
"""
import gzip
import json
import logging
import os
import time
from datetime import datetime
from urllib.parse import urlsplit, urlunsplit
from zoneinfo import ZoneInfo

from . import learning_schema as schema
from . import sales as sl

log = logging.getLogger('reporting_agent.learning')

SCHEMA = schema.SCHEMA
PREFIX = b'edtech-learning/1\n'
MAX_SENT = 256 * 1024
TZ = ZoneInfo('Africa/Cairo')
FROM_MINUTE = 20          # after midnight
IDLE_MAX_S = 600
PAUSE_S = 2               # between two days: the site comes first
COUNT_TIMEOUT_S = 100     # the backend counts while the agent waits
WAITS_S = (60, 300, 900, 1800, 3600, 3600, 3600)
TRIES = len(WAITS_S)
KEY_WAIT_S = 3600
SENDS_PER_DAY = 4
KEY_UNKNOWN = sl.KEY_UNKNOWN
KEY_REFUSED = sl.KEY_REFUSED | {'test_key'}
CLOCK = {'day_not_closed', 'future_time'}
SET_UP = {'wrong_server', 'wrong_client', 'bad_signature', 'bad_envelope', 'bad_encoding'}


class Backend:
    """POST /internal/learning/ with the internal stats secret. None: no answer, or an error."""

    def __init__(self, url, secret, host):
        self._outbox = sl.Outbox(url, secret, host, timeout=COUNT_TIMEOUT_S)

    def _ask(self, **body):
        return self._outbox._request(self._outbox.url, json.dumps(body).encode())

    def days(self):
        data = self._ask(step='start')
        days = data.get('days') if data else None
        return days if isinstance(days, list) and all(isinstance(d, str) for d in days) else None

    def document(self, day):
        """{'document': {...} or None}"""
        data = self._ask(step='day', day=day)
        return data if data and isinstance(data.get('document'), (dict, type(None))) and 'document' in data else None

    def settle(self, day, revision, outcome, **more):
        return self._ask(step='result', day=day, revision=revision, outcome=outcome, **more) is not None


class LearningState:
    """learning.json on the agent's state volume: the last night that is done with."""

    def __init__(self, directory):
        self.path = os.path.join(directory, 'learning.json')
        try:
            with open(self.path, encoding='utf-8') as f:
                self.done = json.load(f).get('done')
        except (OSError, ValueError, AttributeError):
            self.done = None

    def save(self, night):
        self.done = night
        tmp = self.path + '.tmp'
        with open(tmp, 'w', encoding='utf-8') as f:
            json.dump({'done': night}, f)
        os.replace(tmp, self.path)


class LearningSender:
    def __init__(self, *, server, signer, backend, panel, key_state, state, clock=time.time):
        self.server, self.signer, self.backend, self.panel = server, signer, backend, panel
        self.key_state, self.state, self.clock = key_state, state, clock
        self.night = None
        self.queue = None      # the days still to go through tonight
        self.waits = 0
        self.not_before = 0.0

    def tick(self):
        """One day at most. Returns the seconds to wait before the next tick."""
        now = self.clock()
        local = datetime.fromtimestamp(now, TZ)
        night = local.date().isoformat()
        if night == self.state.done or (local.hour, local.minute) < (0, FROM_MINUTE):
            return IDLE_MAX_S
        if night != self.night:
            self.night, self.queue, self.waits, self.not_before = night, None, 0, 0.0
        if now < self.not_before:
            return min(IDLE_MAX_S, self.not_before - now)
        if self.queue is None:
            self.queue = self.backend.days()
            if self.queue is None:
                return self._wait('backend_unreadable')
        if not self.queue:
            return self._finish('done')
        return self._day(self.queue[0])

    def _finish(self, why):
        log.info('event=learning_night_over why=%s left=%s', why, len(self.queue or ()))
        self.state.save(self.night)
        return IDLE_MAX_S

    def _wait(self, why, seconds=None):
        if self.waits >= TRIES:
            return self._finish('given_up')
        seconds = seconds or WAITS_S[self.waits]
        self.waits += 1
        self.not_before = self.clock() + seconds
        log.warning('event=learning_not_delivered why=%s retry_in_s=%s', why, seconds)
        return min(IDLE_MAX_S, seconds)

    def _next(self):
        self.queue.pop(0)
        return PAUSE_S

    def _day(self, day):
        for _ in range(SENDS_PER_DAY):
            got = self.backend.document(day)
            if got is None:   # it may be this day alone: the others go first
                self.queue.append(self.queue.pop(0))
                return self._wait('backend_unreadable')
            if got['document'] is None:
                return self._next()
            wait = self._send(day, got['document'])
            if wait is not None:
                return wait
        log.error('event=learning_day_unsettled day=%s', day)
        return self._next()

    def _refused(self, day, revision, code):
        log.error('event=learning_refused day=%s revision=%s code=%s', day, revision, code)
        if not self.backend.settle(day, revision, 'refused', code=code):
            return self._wait('backend_unreadable')
        return self._next()

    def _send(self, day, document):
        """Seconds to wait, or None: the same day again at once."""
        payload = schema.canonical({**document, 'server': self.server})
        try:
            revision = schema.parse(payload)['revision']
        except schema.Invalid as exc:   # never signed
            number = document.get('revision')
            return self._refused(day, number if type(number) is int else 0, exc.code)
        with_public = self.key_state.accepted_key != self.signer.fingerprint
        body = gzip.compress(self.signer.envelope(payload, with_public=with_public, prefix=PREFIX), mtime=0)
        if len(body) > MAX_SENT:
            return self._refused(day, revision, 'too_large')
        status, answer = self.panel.post(body, encoding='gzip')
        code = answer.get('code')
        code = code if isinstance(code, str) and sl.CODE_RE.match(code) else None
        if status in (204,):
            if with_public:
                self._key(self.signer.fingerprint)
            if not self.backend.settle(day, revision, 'kept'):
                return self._wait('backend_unreadable')   # sent again later: the panel answers 204 to the same content
            log.info('event=learning_delivered day=%s revision=%s', day, revision)
            return self._next()
        highest = answer.get('highest_revision')
        if status in (409,) and type(highest) is int:
            log.warning('event=learning_conflict day=%s revision=%s highest=%s', day, revision, highest)
            return None if self.backend.settle(day, revision, 'conflict', highest_revision=highest) else self._wait(
                'backend_unreadable')
        if status in (422,):
            return self._unprocessable(day, revision, code)
        if status in (413,):
            return self._refused(day, revision, code or 'too_large')
        if status in (404, 410):
            log.info('event=learning_off status=%s code=%s', status, code)
            return self._finish('off')
        if status in (401, 403):
            return self._wait(code or f'http_{status}', KEY_WAIT_S)
        if status is None or status in (429,) or status >= 500:
            return self._wait(code or (f'http_{status}' if status else 'unreachable'))
        log.error('event=learning_set_up status=%s code=%s', status, code)
        return self._finish('set_up')

    def _unprocessable(self, day, revision, code):
        if code in ('state_twice',):
            return None if self.backend.settle(day, revision, 'state_twice') else self._wait('backend_unreadable')
        if code in KEY_UNKNOWN:   # it is presented again the next time
            if self.key_state.accepted_key is not None:
                self._key(None)
            return self._wait(code, KEY_WAIT_S)
        if code in KEY_REFUSED:
            log.error('event=learning_key_refused code=%s fingerprint=%s', code, self.signer.fingerprint)
            return self._wait(code, KEY_WAIT_S)
        if code in CLOCK:
            log.warning('event=learning_clock day=%s code=%s', day, code)
            return self._next()
        if code is None or code in SET_UP:
            log.error('event=learning_set_up status=422 code=%s', code)
            return self._finish('set_up')
        return self._refused(day, revision, code)

    def _key(self, fingerprint):
        self.key_state.accepted_key = fingerprint
        self.key_state.save()

    def run(self, sleep=time.sleep):
        while True:
            try:
                wait = self.tick()
            except Exception as exc:  # noqa: BLE001 - one bad tick never stops the agent; the text may hold a value
                log.error('event=learning_tick_failed error=%s', type(exc).__name__)
                wait = IDLE_MAX_S
            sleep(max(1.0, wait))


def learning_url(report_url):
    """EDTECH_REPORT_URL with its path /hooks/report/ replaced by /hooks/learning/, or None."""
    parts = urlsplit(report_url)
    path = parts.path.rstrip('/')
    if parts.scheme != 'https' or not path.endswith('/hooks/report'):
        return None
    return urlunsplit(parts._replace(path=path[:-len('report')] + 'learning/'))


def learning_from_env(cfg, sales, env=None):
    """A LearningSender, or None: not switched on, or not configured (logged once). `sales`: the sales sender or None; the two
    share the key and what the panel has accepted of it."""
    env = os.environ if env is None else env
    wanted = env.get('EDTECH_LEARNING_SCHEMA', '')
    if not wanted:
        return None
    url = learning_url(cfg['report_url'])
    if wanted not in (SCHEMA,) or url is None:
        log.warning('event=learning_not_configured setting=%s', 'EDTECH_REPORT_URL' if url is None else 'EDTECH_LEARNING_SCHEMA')
        return None
    try:
        signer = sales.signer if sales else sl.Signer(sl.report_key_path(env))
    except ValueError as exc:
        log.warning('event=learning_not_configured setting=EDTECH_REPORT_KEY why=%s', exc)
        return None
    log.info('event=learning_on fingerprint=%s', signer.fingerprint)
    backend = urlunsplit(urlsplit(cfg['stats_url'])._replace(path='/internal/learning/', query='', fragment=''))
    return LearningSender(server=cfg['server'], signer=signer, backend=Backend(backend, cfg['stats_secret'], cfg['stats_host']),
                          panel=sl.Panel(url, cfg['token']), state=LearningState(cfg['state_dir']),
                          key_state=sales.state if sales else sl.SalesState(cfg['state_dir']))
