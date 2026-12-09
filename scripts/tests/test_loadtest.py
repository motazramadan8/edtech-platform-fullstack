"""Tests for scripts/loadtest/loadtest.py (readiness item 7): argument parsing, the refusals, the percentile math,
and one short run against a throwaway local HTTP server."""
import contextlib
import http.server
import importlib.util
import io
import json
import os
import tempfile
import threading
import unittest
from pathlib import Path
from unittest import mock

SCRIPTS = Path(__file__).resolve().parents[1]
_spec = importlib.util.spec_from_file_location('loadtest', SCRIPTS / 'loadtest' / 'loadtest.py')
loadtest = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(loadtest)

TOKEN = 'made-up-token-for-tests'
ENV = {loadtest.TOKEN_ENV: TOKEN}


def parse(*argv, env=ENV):
    with contextlib.redirect_stderr(io.StringIO()):
        return loadtest.parse_args(list(argv), env=env)


class ArgumentTests(unittest.TestCase):
    def test_a_mix_and_extra_endpoints(self):
        s = parse('--base-url', 'http://127.0.0.1:8020', '--mix', 'parent', '--endpoint', '/api/status/@4',
                  '--endpoint', '/api/dashboard/reports/overview/?days=30', '--concurrency', '20', '--duration', '30')
        self.assertEqual((s['host'], s['port'], s['concurrency'], s['duration']), ('127.0.0.1', 8020, 20, 30))
        self.assertIn(('GET', '/api/parent/dashboard/', 3), s['endpoints'])
        self.assertIn(('GET', '/api/status/', 4), s['endpoints'])
        # an "=" in the query string is not a weight
        self.assertIn(('GET', '/api/dashboard/reports/overview/?days=30', 1), s['endpoints'])
        self.assertEqual(s['token'], TOKEN)

    def test_every_mix_is_get_only(self):
        for name in loadtest.MIXES:
            s = parse('--base-url', 'http://localhost:8000', '--mix', name)
            self.assertEqual({m for m, _p, _w in s['endpoints']}, {'GET'})

    def test_token_from_a_file_and_password_from_a_file_or_the_environment(self):
        with tempfile.TemporaryDirectory() as d:
            tok, pw = Path(d, 'tok'), Path(d, 'pw')
            tok.write_text('file-token\n')
            pw.write_text('made-up-pass\n')
            s = parse('--base-url', 'http://localhost', '--mix', 'student', '--token-file', str(tok), env={})
            self.assertEqual(s['token'], 'file-token')
            s = parse('--base-url', 'http://localhost', '--mix', 'student', '--phone', '01000000000',
                      '--password-file', str(pw), env={})
            self.assertEqual((s['phone'], s['password'], s['token']), ('01000000000', 'made-up-pass', None))
        s = parse('--base-url', 'http://localhost', '--mix', 'student', '--phone', '01000000000',
                  env={loadtest.PASSWORD_ENV: 'env-pass'})
        self.assertEqual(s['password'], 'env-pass')


class RefusalTests(unittest.TestCase):
    def refused(self, *argv, env=ENV, match=''):
        with self.assertRaises(loadtest.UsageError) as cm:
            parse(*argv, env=env)
        self.assertIn(match, str(cm.exception))
        return str(cm.exception)

    def test_a_non_local_host_needs_i_own_this_server(self):
        for url in ('https://uat.example.com', 'http://203.0.113.5:8000', 'http://10.0.0.2'):
            self.refused('--base-url', url, '--mix', 'student', match='--i-own-this-server')
            s = parse('--base-url', url, '--mix', 'student', '--i-own-this-server')
            self.assertEqual(s['base_url'], url)
        for url in ('http://localhost:8020', 'http://127.0.0.1', 'http://[::1]:8000', 'http://api.localhost',
                    'http://127.0.0.2'):
            parse('--base-url', url, '--mix', 'student')

    def test_writes_are_refused_unless_allowed(self):
        self.refused('--base-url', 'http://localhost', '--endpoint', 'POST /api/payments/cart/add/',
                     match='GET-only')
        s = parse('--base-url', 'http://localhost', '--endpoint', 'POST /api/payments/cart/add/', '--allow-writes')
        self.assertEqual(s['endpoints'], [('POST', '/api/payments/cart/add/', 1)])

    def test_headers(self):
        s = parse('--base-url', 'http://localhost', '--mix', 'staff', '--header', 'X-Forwarded-Proto: https')
        self.assertEqual(s['headers'], {'X-Forwarded-Proto': 'https'})
        self.refused('--base-url', 'http://localhost', '--mix', 'staff', '--header', 'nocolon', match='NAME:VALUE')
        for name in ('Authorization', 'proxy-authorization', 'Cookie', 'X-Api-Key', 'X-AUTH-TOKEN', 'X-Csrftoken',
                     'X-Client-Secret', 'Api-Key', 'X-Session-Key', 'WWW-Authenticate', 'X-My-Auth'):
            with self.subTest(header=name):
                self.refused('--base-url', 'http://localhost', '--mix', 'staff', '--header', f'{name}: made-up',
                             match='command line')
        for name in ('X-Forwarded-Proto', 'Accept-Language', 'X-Request-Id'):
            parse('--base-url', 'http://localhost', '--mix', 'staff', '--header', f'{name}: x')

    def test_secrets_never_from_the_command_line(self):
        self.refused('--base-url', 'http://localhost', '--mix', 'student', '--token', 'x', match='command line')
        self.refused('--base-url', 'http://localhost', '--mix', 'student', '--phone', '0100', '--password', 'x',
                     match='command line')

    def test_missing_or_bad_inputs(self):
        self.refused('--base-url', 'http://localhost', '--mix', 'student', env={}, match='no token')
        self.refused('--base-url', 'http://localhost', '--mix', 'student', '--phone', '0100', env={},
                     match='no password')
        self.refused('--base-url', 'http://localhost', match='no endpoints')
        self.refused('--base-url', 'http://localhost/api', '--mix', 'student', match='no path')
        self.refused('--base-url', 'ftp://localhost', '--mix', 'student', match='http(s)')
        self.refused('--base-url', 'http://localhost', '--mix', 'student', '--concurrency', '0', match='1-500')
        self.refused('--base-url', 'http://localhost', '--mix', 'student', '--duration', '0', match='1-1800')
        self.refused('--base-url', 'http://localhost', '--endpoint', 'api/x', match='start with')
        self.refused('--base-url', 'http://localhost', '--endpoint', '/api/x@0', match='at least 1')
        self.refused('--base-url', 'http://localhost', '--endpoint', '/api/x@two', match='whole number')

    def test_main_exits_2_and_prints_no_secret(self):
        err = io.StringIO()
        with contextlib.redirect_stderr(err), contextlib.redirect_stdout(io.StringIO()):
            code = loadtest.main(['--base-url', 'https://uat.example.com', '--mix', 'student'])
        self.assertEqual(code, 2)
        self.assertNotIn(TOKEN, err.getvalue())


class PercentileTests(unittest.TestCase):
    def test_nearest_rank(self):
        values = list(range(1, 101))   # 1..100
        self.assertEqual([loadtest.percentile(values, q) for q in (50, 95, 99, 100)], [50, 95, 99, 100])
        self.assertEqual(loadtest.percentile([5, 1, 3], 50), 3)   # unsorted input
        self.assertEqual(loadtest.percentile([7], 99), 7)
        self.assertEqual(loadtest.percentile([1, 2], 0), 1)
        self.assertIsNone(loadtest.percentile([], 50))
        self.assertEqual(loadtest.percentile([10, 20, 30, 40], 95), 40)
        self.assertEqual(loadtest.percentile([10, 20, 30, 40], 50), 20)

    def test_summary(self):
        samples = [('/a', 0.010, 200), ('/a', 0.030, 200), ('/a', 0.020, 500), ('/b', 0.001, 429), ('/b', 0.002, None),
                   ('/c', 0.004, 301), ('/c', 0.004, 204)]
        r = loadtest.summarize(samples, elapsed=2.0)
        self.assertEqual((r['requests'], r['throughput_rps']), (7, 3.5))
        self.assertEqual(r['endpoints']['/c']['errors'], 1)   # a redirect (http -> https) is not a measured answer
        self.assertEqual(r['endpoints']['/a'], {'count': 3, 'errors': 1, 'throttled': 0, 'p50_ms': 20.0,
                                                'p95_ms': 30.0, 'p99_ms': 30.0, 'max_ms': 30.0})
        self.assertEqual((r['endpoints']['/b']['errors'], r['endpoints']['/b']['throttled']), (1, 1))
        self.assertEqual(r['total']['count'], 7)
        self.assertIn('ALL', loadtest.format_text(r, {'base_url': 'http://x', 'concurrency': 1, 'duration': 2}))


class _Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    seen = []

    def do_GET(self):  # noqa: N802
        type(self).seen.append((self.command, self.path, self.headers.get('Authorization')))
        body = json.dumps([{'id': 42}] if self.path == '/api/courses/' else {'ok': True}).encode()
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


class RunTests(unittest.TestCase):
    def test_a_short_run_against_a_local_server(self):
        server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), _Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            with tempfile.TemporaryDirectory() as d:
                out = Path(d, 'r.json')
                with contextlib.redirect_stdout(io.StringIO()) as printed, mock.patch.dict(os.environ, ENV):
                    code = loadtest.main(['--base-url', f'http://127.0.0.1:{server.server_port}', '--endpoint',
                                          '/api/courses/{course}/tree/', '--endpoint', '/api/status/',
                                          '--concurrency', '2', '--duration', '1', '--json', str(out)])
                self.assertEqual(code, 0)
                result = json.loads(out.read_text())
        finally:
            server.shutdown()
            server.server_close()
        self.assertGreater(result['requests'], 0)
        self.assertEqual(result['total']['errors'], 0)
        self.assertEqual(set(result['endpoints']), {'/api/courses/42/tree/', '/api/status/'})
        self.assertEqual({m for m, _p, _a in _Handler.seen}, {'GET'})
        self.assertEqual({a for _m, _p, a in _Handler.seen}, {f'Bearer {TOKEN}'})
        self.assertNotIn(TOKEN, printed.getvalue())


if __name__ == '__main__':
    unittest.main()
