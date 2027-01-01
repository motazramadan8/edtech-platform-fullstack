"""Request metrics per minute, kept in Django's cache (Redis in production, LocMem in tests and local dev).

Read only by the internal stats endpoint (observability/views.py). Aggregates only (control-plane design
docs/design/observability.md §3):
  * a request is recorded as its METHOD plus its ROUTE TEMPLATE from the URL resolver
    (`GET /api/courses/<pk>/`), never the requested path or query string; a path that resolves to nothing is
    `/<unmatched>`, a pattern that does not reduce to a plain template is `/<other>`;
  * latency goes into fixed histogram buckets (percentiles are estimated from them), plus sum and max;
  * errors are counted by route template, status code and exception CLASS name only, never a message.

Cost per request: a dict update under a lock in the worker's own memory. The worker's buffer for the current
minute is written to the cache at most every FLUSH_EVERY_S seconds (one `set`; one `add` + `incr` the first time
in a minute to claim a slot), so a request never waits on Redis otherwise. Every cache call is guarded: a cache
failure loses metrics, never a response.

Layout in the cache, per minute m (epoch // 60):
  obs:req:<m>:n        number of slots claimed in that minute (one per worker process that flushed)
  obs:req:<m>:<slot>   that worker's whole minute (overwritten by each flush; the worker owns the slot)
  obs:taskfail:<m>     Celery tasks failed in that minute (worker side, celery task_failure signal)
"""
import atexit
import logging
import re
import threading
import time
from functools import lru_cache

from django.core.cache import cache

logger = logging.getLogger(__name__)

# Upper bounds (ms) of the latency buckets; one more bucket holds everything slower.
BUCKETS_MS = (5, 10, 25, 50, 75, 100, 150, 200, 300, 500, 750, 1000, 1500, 2000, 3000, 5000, 10000, 30000)
FLUSH_EVERY_S = 2.0
TTL_S = 2 * 3600          # a minute is read for at most an hour (routes table); keep a margin
MAX_ERROR_KEYS = 200      # distinct (route, status, exception) per worker-minute
METHODS = frozenset({'GET', 'POST', 'PUT', 'PATCH', 'DELETE'})
ROUTE_RE = re.compile(r'^/[a-z0-9/_<>:-]{0,120}$')         # the panel's schema (edtech-report/1 and /2)
EXCEPTION_RE = re.compile(r'^[A-Za-z_][A-Za-z0-9_.]{0,80}$')
UNMATCHED = '/<unmatched>'
OTHER = '/<other>'
SKIP_URL_NAMES = frozenset({'internal-stats', 'internal-sales-events', 'internal-sales-events-ack',
                           'internal-sales-totals', 'internal-learning'})  # the agent's own calls
PREFIX = 'obs:req:'
TASKFAIL_PREFIX = 'obs:taskfail:'


def _now():
    return time.time()


def bucket_index(ms):
    for i, bound in enumerate(BUCKETS_MS):
        if ms <= bound:
            return i
    return len(BUCKETS_MS)


# ── route templates ──────────────────────────────────────────────────────────
def _strip_named_groups(pattern):
    """`(?P<pk>[^/.]+)` -> `<pk>`; unnamed groups are dropped whole. Character classes and escapes are skipped
    when counting parentheses."""
    out, i, n = [], 0, len(pattern)
    while i < n:
        if pattern.startswith('(?P<', i):
            end = pattern.find('>', i + 4)
            if end == -1:
                return None
            name = pattern[i + 4:end]
            i = _skip_group(pattern, end + 1)
            if i is None:
                return None
            out.append(f'<{name}>')
            continue
        if pattern[i] == '(':
            i = _skip_group(pattern, i + 1)
            if i is None:
                return None
            continue
        if pattern[i] == '\\' and i + 1 < n:
            out.append(pattern[i + 1])
            i += 2
            continue
        out.append(pattern[i])
        i += 1
    return ''.join(out)


def _skip_group(pattern, i):
    """Index just after the ')' that closes a group whose body starts at i (None if unbalanced)."""
    depth, in_class, n = 1, False, len(pattern)
    while i < n:
        c = pattern[i]
        if c == '\\':
            i += 2
            continue
        if in_class:
            in_class = c != ']'
        elif c == '[':
            in_class = True
        elif c == '(':
            depth += 1
        elif c == ')':
            depth -= 1
            if depth == 0:
                return i + 1
        i += 1
    return None


@lru_cache(maxsize=1024)
def route_template(route):
    """The resolver's route (`api/courses/^(?P<pk>[^/.]+)/$`) as a plain template (`/api/courses/<pk>/`).

    Built only from URL patterns in the code, never from the request. Anything that does not reduce to the
    schema's character set becomes OTHER, so nothing unexpected can ever leave the server."""
    if route is None:
        return UNMATCHED
    text = _strip_named_groups(route.replace('^', '').replace('$', ''))
    if text is None:
        return OTHER
    text = '/' + text.replace('?', '').replace('+', '').replace('*', '').lstrip('/')
    # The schema has no '.': `master.m3u8` -> `master_m3u8`, `.<format>` suffix routes -> `_<format>`.
    text = text.lower().replace('.', '_')
    return text if ROUTE_RE.match(text) else OTHER


def route_of(request):
    match = getattr(request, 'resolver_match', None)
    if match is None:
        return UNMATCHED, None
    return route_template(match.route), match.url_name


# ── one worker's minute ──────────────────────────────────────────────────────
def _new_stat():
    return {'n': 0, 'sum': 0.0, 'max': 0.0, 'h': [0] * (len(BUCKETS_MS) + 1), '4xx': 0, '5xx': 0}


def _add(stat, ms, status):
    stat['n'] += 1
    stat['sum'] += ms
    if ms > stat['max']:
        stat['max'] = ms
    stat['h'][bucket_index(ms)] += 1
    if 400 <= status < 500:
        stat['4xx'] += 1
    elif status >= 500:
        stat['5xx'] += 1


def new_blob():
    return {'total': _new_stat(), 'routes': {}, 'exc': {}, 'errors': {}}


def merge_stat(into, other):
    into['n'] += other['n']
    into['sum'] += other['sum']
    into['max'] = max(into['max'], other['max'])
    into['h'] = [a + b for a, b in zip(into['h'], other['h'])]
    into['4xx'] += other['4xx']
    into['5xx'] += other['5xx']


class Recorder:
    """The per-process buffer. Thread-safe (gunicorn may run threads)."""

    def __init__(self):
        self._lock = threading.Lock()
        self._reset()

    def _reset(self):
        self._minute = None
        self._blob = None
        self._slot = None
        self._dirty = False
        self._last_flush = 0.0

    def record(self, method, route, status, ms, exception=None):
        now = _now()
        minute = int(now // 60)
        with self._lock:
            if minute != self._minute:
                if self._dirty:
                    self._flush()  # the previous minute, complete
                self._minute, self._blob, self._slot, self._dirty = minute, new_blob(), None, False
            blob = self._blob
            _add(blob['total'], ms, status)
            if method in METHODS:
                key = f'{method} {route}'
                if key not in blob['routes']:
                    blob['routes'][key] = _new_stat()
                _add(blob['routes'][key], ms, status)
            if exception:
                blob['exc'][exception] = blob['exc'].get(exception, 0) + 1
            if status >= 500 and method in METHODS:
                err = (f'{method} {route}', status, exception)
                if err in blob['errors'] or len(blob['errors']) < MAX_ERROR_KEYS:
                    blob['errors'][err] = blob['errors'].get(err, 0) + 1
            self._dirty = True
            if now - self._last_flush >= FLUSH_EVERY_S:
                self._last_flush = now
                self._flush()

    def flush(self):
        with self._lock:
            if self._dirty:
                self._flush()

    def _flush(self):
        try:
            if self._slot is None:
                counter = f'{PREFIX}{self._minute}:n'
                cache.add(counter, 0, TTL_S)
                self._slot = cache.incr(counter)
            cache.set(f'{PREFIX}{self._minute}:{self._slot}', self._blob, TTL_S)
            self._dirty = False
        except Exception:  # noqa: BLE001 - metrics never break a request
            logger.debug('request metrics flush failed', exc_info=True)

    def reset(self):
        with self._lock:
            self._reset()


recorder = Recorder()
atexit.register(recorder.flush)


def note_exception(sender, request=None, **kwargs):
    """got_request_exception: remember the exception CLASS name on the request (never the message)."""
    import sys
    exc = sys.exc_info()[1]
    if request is None or exc is None:
        return
    name = type(exc).__name__
    request._obs_exception = name if EXCEPTION_RE.match(name) else 'Exception'


def note_task_failure(sender=None, **kwargs):
    """celery task_failure: one more failed task in this minute (count only)."""
    try:
        key = f'{TASKFAIL_PREFIX}{int(_now() // 60)}'
        cache.add(key, 0, TTL_S)
        cache.incr(key)
    except Exception:  # noqa: BLE001 - metrics never break a task
        logger.debug('task failure metric failed', exc_info=True)


# ── reading (the stats endpoint) ─────────────────────────────────────────────
def read_minutes(minutes):
    """Merged blob of the given minutes, across every worker that flushed in them."""
    merged = new_blob()
    counters = cache.get_many([f'{PREFIX}{m}:n' for m in minutes])
    keys = []
    for m in minutes:
        n = counters.get(f'{PREFIX}{m}:n') or 0
        keys.extend(f'{PREFIX}{m}:{slot}' for slot in range(1, int(n) + 1))
    for blob in cache.get_many(keys).values() if keys else ():
        merge_stat(merged['total'], blob['total'])
        for route, stat in blob['routes'].items():
            merge_stat(merged['routes'].setdefault(route, _new_stat()), stat)
        for name, count in blob['exc'].items():
            merged['exc'][name] = merged['exc'].get(name, 0) + count
        for err, count in blob['errors'].items():
            merged['errors'][err] = merged['errors'].get(err, 0) + count
    return merged


def tasks_failed(minutes):
    values = cache.get_many([f'{TASKFAIL_PREFIX}{m}' for m in minutes])
    return sum(int(v) for v in values.values())


def percentile(hist, q):
    """Estimated q-th percentile (0-100) from bucket counts, linear inside the bucket. None if empty."""
    total = sum(hist)
    if not total:
        return None
    rank = q / 100 * total
    seen = 0
    for i, count in enumerate(hist):
        if count and seen + count >= rank:
            low = BUCKETS_MS[i - 1] if i > 0 else 0
            high = BUCKETS_MS[i] if i < len(BUCKETS_MS) else BUCKETS_MS[-1] * 2
            return round(low + (high - low) * max(rank - seen, 0) / count, 1)
        seen += count
    return float(BUCKETS_MS[-1] * 2)
