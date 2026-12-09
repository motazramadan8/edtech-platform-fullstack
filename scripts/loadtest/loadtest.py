#!/usr/bin/env python3
"""A small HTTP load test for the platform API (readiness item 7, docs/READINESS.md). Standard library only.

    python3 scripts/loadtest/loadtest.py --base-url http://127.0.0.1:8020 --mix student \\
        --phone 01000005101 --password-file /path/to/password --concurrency 5 --duration 30 --json out.json

What it does: N threads (--concurrency) each keep one HTTP connection open and send requests for --duration
seconds, picking an endpoint of the mix at random (by weight). It prints, per endpoint, the request count, the
errors (any answer but 2xx, e.g. a 301 to https or nginx's 503, or a network error; 429 counted apart as
"throttled"), p50 / p95 / p99 / max latency in ms,
and the total throughput; --json writes the same numbers as JSON.

Safety:
  * GET only. A non-GET endpoint (`POST /api/...`) is refused unless --allow-writes is given.
  * Only a local server (localhost, 127.0.0.1, ::1) unless --i-own-this-server is given: never point it at a
    server you do not own or operate.
  * Secrets never come from the command line and are never printed: a token from --token-file or the
    LOADTEST_TOKEN environment variable, or a phone (argv is fine, it is not a secret) with a password from
    --password-file or LOADTEST_PASSWORD. The login is ONE request (the login throttle allows 20 a minute per IP).

Auth: an access token lives 30 minutes (SIMPLE_JWT); keep --duration below that, or pass a fresh token per run.
"""
import argparse
import http.client
import ipaddress
import json
import math
import os
import random
import sys
import threading
import time
from collections import defaultdict
from urllib.parse import urlsplit

LOCAL_HOSTS = {'localhost', '127.0.0.1', '::1'}
TOKEN_ENV = 'LOADTEST_TOKEN'
PASSWORD_ENV = 'LOADTEST_PASSWORD'
LOGIN_PATH = '/api/auth/login/'

# The hot read endpoints of each app (core/tests_query_budget.py budgets the same ones). (path, weight); {course}
# is the first course of GET /api/courses/ for this user.
MIXES = {
    'student': [
        ('/api/students/me/overview/?v=2', 4), ('/api/courses/', 3), ('/api/courses/{course}/tree/', 3),
        ('/api/students/me/results/?page=1', 1), ('/api/notifications/', 3), ('/api/payments/cart/', 1),
        ('/api/payments/orders/', 1), ('/api/auth/profile/', 1), ('/api/features/', 2), ('/api/status/', 2),
    ],
    'staff': [
        ('/api/dashboard/overview/', 3), ('/api/dashboard/stats/', 1), ('/api/dashboard/students/?page=1', 3),
        ('/api/dashboard/orders/?page=1', 2), ('/api/dashboard/exam-review/students/?status=pending&page=1', 2),
        ('/api/dashboard/courses/', 2), ('/api/dashboard/reports/overview/?days=30', 1),
        ('/api/dashboard/reports/at-risk/?page=1', 1), ('/api/dashboard/reports/courses/?days=30', 1),
        ('/api/dashboard/reports/exams/?days=30', 1), ('/api/dashboard/reports/integrity/?days=30&page=1', 1),
    ],
    'parent': [('/api/parent/dashboard/', 3), ('/api/auth/profile/', 1), ('/api/features/', 1)],
}


class UsageError(Exception):
    """A refused or invalid invocation (exit code 2)."""


# ── arguments ────────────────────────────────────────────────────────────────
def build_parser():
    p = argparse.ArgumentParser(description='Stdlib HTTP load test of the platform API (GET-only by default).',
                                allow_abbrev=False)
    p.add_argument('--base-url', required=True, help='e.g. http://127.0.0.1:8020 (no path)')
    p.add_argument('--mix', choices=sorted(MIXES), help='a preset endpoint mix')
    p.add_argument('--endpoint', action='append', default=[], metavar='[METHOD ]PATH[@WEIGHT]',
                   help='an endpoint to add (repeatable), e.g. /api/courses/@3')
    p.add_argument('--concurrency', type=int, default=5, help='parallel connections (1-500, default 5)')
    p.add_argument('--duration', type=float, default=30, help='seconds per run (1-1800, default 30)')
    p.add_argument('--timeout', type=float, default=30, help='seconds per request (default 30)')
    p.add_argument('--token-file', help=f'file holding an access token (else ${TOKEN_ENV})')
    p.add_argument('--phone', help='log in as this phone number (password from --password-file or '
                                   f'${PASSWORD_ENV})')
    p.add_argument('--password-file', help='file holding the password for --phone')
    p.add_argument('--host-header', help='Host header to send (a server behind an IP with ALLOWED_HOSTS)')
    p.add_argument('--header', action='append', default=[], metavar='NAME:VALUE',
                   help='an extra header (repeatable; not for secrets), e.g. X-Forwarded-Proto:https through a '
                        'tunnel to gunicorn, so SECURE_SSL_REDIRECT does not answer 301')
    p.add_argument('--json', dest='json_path', help='also write the results as JSON to this file')
    p.add_argument('--seed', type=int, default=7, help='random seed of the endpoint choice')
    p.add_argument('--i-own-this-server', action='store_true',
                   help='allow a non-local host: only for a server you own or operate (UAT)')
    p.add_argument('--allow-writes', action='store_true', help='allow non-GET endpoints (never on production)')
    for flag in ('--token', '--password'):   # secrets never on the command line (shell history, ps)
        p.add_argument(flag, help=argparse.SUPPRESS)
    return p


def parse_endpoint(spec):
    """'[METHOD ]PATH[@WEIGHT]' -> (method, path, weight)."""
    method, _, rest = spec.strip().rpartition(' ')
    method = (method.strip() or 'GET').upper()
    path, weight = rest, 1
    if '@' in rest:
        path, w = rest.rsplit('@', 1)
        if not w.isdigit():
            raise UsageError(f'endpoint weight must be a whole number: {spec!r}')
        weight = int(w)
    if not path.startswith('/'):
        raise UsageError(f'endpoint path must start with "/": {spec!r}')
    if weight < 1:
        raise UsageError(f'endpoint weight must be at least 1: {spec!r}')
    return method, path, weight


SECRET_HEADERS = {'authorization', 'proxy-authorization', 'cookie', 'x-api-key', 'x-auth-token'}
SECRET_WORDS = ('token', 'secret', 'key', 'auth')


def is_secret_header(name):
    """A header that carries a credential: never accepted from the command line (shell history, ps)."""
    name = name.strip().lower()
    return name in SECRET_HEADERS or any(w in name for w in SECRET_WORDS)


def is_local(host):
    host = (host or '').strip('[]').lower()
    if host in LOCAL_HOSTS or host.endswith('.localhost'):
        return True
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


def parse_args(argv, env=None):
    """Validated settings (a dict). Raises UsageError for a refused or invalid invocation."""
    env = os.environ if env is None else env
    a = build_parser().parse_args(argv)
    if a.token or a.password:
        raise UsageError('secrets are never read from the command line: use --token-file / '
                         f'${TOKEN_ENV}, or --password-file / ${PASSWORD_ENV}')
    url = urlsplit(a.base_url)
    if url.scheme not in ('http', 'https') or not url.hostname:
        raise UsageError('--base-url must be http(s)://host[:port]')
    if url.path not in ('', '/') or url.query:
        raise UsageError('--base-url takes no path or query: give the paths with --endpoint / --mix')
    if not is_local(url.hostname) and not a.i_own_this_server:
        raise UsageError(f'refusing a non-local host ({url.hostname}): pass --i-own-this-server only for a server '
                         'you own or operate (a UAT server), never anyone else\'s')
    if not 1 <= a.concurrency <= 500:
        raise UsageError('--concurrency must be 1-500')
    if not 1 <= a.duration <= 1800:
        raise UsageError('--duration must be 1-1800 seconds')
    endpoints = [('GET', p, w) for p, w in MIXES.get(a.mix, [])]
    endpoints += [parse_endpoint(s) for s in a.endpoint]
    if not endpoints:
        raise UsageError('no endpoints: give --mix and/or --endpoint')
    writes = sorted({f'{m} {p}' for m, p, _w in endpoints if m != 'GET'})
    if writes and not a.allow_writes:
        raise UsageError(f'GET-only by default; refusing {", ".join(writes)} (pass --allow-writes for a '
                         'throwaway server only)')
    headers = {}
    for h in a.header:
        name, sep, value = h.partition(':')
        if not sep or not name.strip():
            raise UsageError(f'--header must be NAME:VALUE: {h!r}')
        if is_secret_header(name):
            raise UsageError(f'secrets never on the command line ({name.strip()}): the token comes from '
                             '--token-file or the environment')
        headers[name.strip()] = value.strip()
    token, password = None, None
    if a.phone:
        password = read_secret(a.password_file, env, PASSWORD_ENV, 'password')
    else:
        token = read_secret(a.token_file, env, TOKEN_ENV, 'token')
    return {
        'scheme': url.scheme, 'host': url.hostname, 'port': url.port, 'host_header': a.host_header, 'headers': headers,
        'endpoints': endpoints, 'concurrency': a.concurrency, 'duration': a.duration, 'timeout': a.timeout,
        'phone': a.phone, 'password': password, 'token': token, 'json_path': a.json_path, 'seed': a.seed,
        'base_url': f'{url.scheme}://{url.netloc}',
    }


def read_secret(path, env, env_name, what):
    if path:
        try:
            with open(path, encoding='utf-8') as f:
                value = f.read().strip()
        except OSError as e:
            raise UsageError(f'cannot read the {what} file: {e.strerror}') from None
    else:
        value = (env.get(env_name) or '').strip()
    if not value:
        raise UsageError(f'no {what}: give --{what}-file or set ${env_name}')
    return value


# ── statistics ───────────────────────────────────────────────────────────────
def percentile(values, q):
    """Nearest-rank percentile (q in 0..100) of a list of numbers; None for an empty list."""
    if not values:
        return None
    ordered = sorted(values)
    if q <= 0:
        return ordered[0]
    rank = math.ceil(q / 100 * len(ordered))
    return ordered[min(rank, len(ordered)) - 1]


def summarize(samples, elapsed):
    """samples: [(endpoint, seconds, status or None)] -> the results dict (ms, rounded)."""
    by = defaultdict(list)
    for s in samples:
        by[s[0]].append(s)

    def stats(rows):
        ms = [r[1] * 1000 for r in rows]
        out = {'count': len(rows),
               'errors': sum(1 for r in rows if r[2] != 429 and not (r[2] and 200 <= r[2] < 300)),
               'throttled': sum(1 for r in rows if r[2] == 429)}
        for name, q in (('p50', 50), ('p95', 95), ('p99', 99), ('max', 100)):
            v = percentile(ms, q)
            out[f'{name}_ms'] = round(v, 1) if v is not None else None
        return out

    return {
        'elapsed_s': round(elapsed, 2),
        'requests': len(samples),
        'throughput_rps': round(len(samples) / elapsed, 1) if elapsed > 0 else 0.0,
        'total': stats(samples),
        'endpoints': {k: stats(v) for k, v in sorted(by.items())},
    }


def format_text(result, settings):
    lines = [f"{settings['base_url']}  concurrency {settings['concurrency']}  duration {settings['duration']:g}s  "
             f"requests {result['requests']}  throughput {result['throughput_rps']} req/s",
             f"{'endpoint':58} {'count':>6} {'errors':>6} {'429':>5} {'p50':>8} {'p95':>8} {'p99':>8} {'max':>8}"]
    rows = list(result['endpoints'].items()) + [('ALL', result['total'])]
    for name, s in rows:
        lines.append(f"{name[:58]:58} {s['count']:>6} {s['errors']:>6} {s['throttled']:>5} "
                     + ' '.join(f"{'-' if s[k] is None else s[k]:>8}" for k in ('p50_ms', 'p95_ms', 'p99_ms', 'max_ms')))
    return '\n'.join(lines) + '\n(latencies in ms)'


# ── HTTP ─────────────────────────────────────────────────────────────────────
class Conn:
    """One kept-alive connection; reconnects after an error."""

    def __init__(self, settings):
        self.s, self.c = settings, None

    def request(self, method, path, body=None, token=None):
        headers = {'Accept': 'application/json', 'User-Agent': 'edtech-loadtest/1', **self.s.get('headers', {})}
        if self.s['host_header']:
            headers['Host'] = self.s['host_header']
        if token:
            headers['Authorization'] = f'Bearer {token}'
        if body is not None:
            body = json.dumps(body).encode()
            headers['Content-Type'] = 'application/json'
        for attempt in (1, 2):   # a kept-alive connection the server closed: retry once on a fresh one
            if self.c is None:
                cls = http.client.HTTPSConnection if self.s['scheme'] == 'https' else http.client.HTTPConnection
                self.c = cls(self.s['host'], self.s['port'], timeout=self.s['timeout'])
            try:
                self.c.request(method, path, body=body, headers=headers)
                r = self.c.getresponse()
                data = r.read()
                if r.getheader('Connection', '').lower() == 'close':
                    self.close()
                return r.status, data
            except (http.client.RemoteDisconnected, BrokenPipeError, ConnectionResetError):
                self.close()
                if attempt == 2:
                    raise
            except Exception:
                self.close()
                raise

    def close(self):
        if self.c is not None:
            self.c.close()
            self.c = None


def login(settings):
    conn = Conn(settings)
    try:
        status, data = conn.request('POST', LOGIN_PATH, {'phone_number': settings['phone'],
                                                         'password': settings['password']})
    finally:
        conn.close()
    if status != 200:
        raise UsageError(f'login failed: HTTP {status} (429 = the login throttle; wait a minute)')
    token = json.loads(data or b'{}').get('access')
    if not token:
        raise UsageError('login answered without an access token (refresh-cookie mode?): use --token-file')
    return token


def resolve(settings, token):
    """Fill {course} with the first course this user sees."""
    endpoints = settings['endpoints']
    if not any('{course}' in p for _m, p, _w in endpoints):
        return endpoints
    conn = Conn(settings)
    try:
        status, data = conn.request('GET', '/api/courses/', token=token)
    finally:
        conn.close()
    body = json.loads(data or b'[]') if status == 200 else []
    rows = body.get('results', []) if isinstance(body, dict) else body
    if not rows:
        print('note: no course visible to this user; skipping the {course} endpoints', file=sys.stderr)
        return [e for e in endpoints if '{course}' not in e[1]]
    return [(m, p.replace('{course}', str(rows[0]['id'])), w) for m, p, w in endpoints]


def run(settings, token, endpoints):
    rng = random.Random(settings['seed'])
    population = [(m, p) for m, p, _w in endpoints]
    weights = [w for _m, _p, w in endpoints]
    samples, lock = [], threading.Lock()
    start = time.monotonic()
    deadline = start + settings['duration']

    def worker(seed):
        local_rng, conn, mine = random.Random(seed), Conn(settings), []
        while time.monotonic() < deadline:
            method, path = local_rng.choices(population, weights)[0]
            t0 = time.perf_counter()
            try:
                status, _ = conn.request(method, path, token=token)
            except Exception:   # a network error or timeout counts as an error, never stops the run
                status = None
            mine.append((f'{method} {path}' if method != 'GET' else path, time.perf_counter() - t0, status))
        conn.close()
        with lock:
            samples.extend(mine)

    threads = [threading.Thread(target=worker, args=(rng.random(),), daemon=True)
               for _ in range(settings['concurrency'])]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    return summarize(samples, time.monotonic() - start)


def main(argv=None):
    try:
        settings = parse_args(sys.argv[1:] if argv is None else argv)
        token = settings['token'] or login(settings)
        endpoints = resolve(settings, token)
    except UsageError as e:
        print(f'loadtest: {e}', file=sys.stderr)
        return 2
    result = run(settings, token, endpoints)
    result['settings'] = {k: settings[k] for k in ('base_url', 'concurrency', 'duration')}
    print(format_text(result, settings))
    if settings['json_path']:
        with open(settings['json_path'], 'w', encoding='utf-8') as f:
            json.dump(result, f, indent=2)
    return 0


if __name__ == '__main__':
    sys.exit(main())
