"""Sentry error tracking (G4): off without SENTRY_DSN, and no personal data in what it sends when on.

Each case starts Django in a subprocess (the settings run once per process) against a local HTTP listener
that stands in for Sentry, raises an exception inside a real request and flushes the SDK. The listener
records every envelope it receives.
"""
import gzip
import json
import os
import subprocess
import sys
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

from django.core.exceptions import ImproperlyConfigured
from django.test import SimpleTestCase

from core.error_tracking import REDACTED, looks_like_token, parse_rate, scrub, scrub_text, scrub_url

BACKEND_DIR = Path(__file__).resolve().parent.parent

# A request full of personal data: query string, body, cookie, auth header, client IP.
CHILD = r'''
import io, sys, types, django
django.setup()
import sentry_sdk
from django.conf import settings
from django.core.wsgi import get_wsgi_application
from django.test import override_settings
from django.urls import path
from django.views.decorators.csrf import csrf_exempt

@csrf_exempt
def boom(request):
    raise RuntimeError("g4-test-error")

mod = types.ModuleType("g4_urls")
mod.urlpatterns = [path("boom/", boom)]
sys.modules["g4_urls"] = mod
body = b"phone_number=01012345678&password=Secret%40789"
environ = {  # through the real WSGI handler, as under gunicorn (the test Client bypasses it)
    "REQUEST_METHOD": "POST", "PATH_INFO": "/boom/", "QUERY_STRING": "phone=01012345678",
    "SERVER_NAME": "api.test.example", "SERVER_PORT": "443", "wsgi.url_scheme": "https", "HTTP_HOST": "api.test.example",
    "CONTENT_TYPE": "application/x-www-form-urlencoded", "CONTENT_LENGTH": str(len(body)), "wsgi.input": io.BytesIO(body),
    "HTTP_AUTHORIZATION": "Bearer secret-token-123", "HTTP_COOKIE": "sessionid=secret-cookie-456",
    "REMOTE_ADDR": "203.0.113.7", "HTTP_X_FORWARDED_FOR": "203.0.113.8",
    "wsgi.errors": sys.stderr, "wsgi.version": (1, 0), "wsgi.multithread": False, "wsgi.multiprocess": False, "wsgi.run_once": False,
}
with override_settings(ROOT_URLCONF="g4_urls", ALLOWED_HOSTS=["*"]):
    app = get_wsgi_application()
    status = []
    b"".join(app(environ, lambda s, h, *a: status.append(s)))
sentry_sdk.flush(timeout=10)
print("status=" + status[0] + " enabled=" + str(settings.SENTRY_ENABLED) + " active=" + str(sentry_sdk.get_client().is_active()))
'''

class _Listener:
    def __init__(self):
        self.bodies = []
        outer = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                raw = self.rfile.read(int(self.headers.get('Content-Length') or 0))
                if self.headers.get('Content-Encoding') == 'gzip':
                    raw = gzip.decompress(raw)
                outer.bodies.append(raw.decode('utf-8', 'replace'))
                self.send_response(200)
                self.end_headers()

            def log_message(self, *args):
                pass

        self.server = HTTPServer(('127.0.0.1', 0), Handler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)

    def __enter__(self):
        self.thread.start()
        return self

    def __exit__(self, *exc):
        self.server.shutdown()

    @property
    def dsn(self):
        return f'http://publickey@127.0.0.1:{self.server.server_port}/1'


class ErrorTrackingTests(SimpleTestCase):
    def _run(self, **env):
        clean = {k: v for k, v in os.environ.items() if not k.startswith('SENTRY_') and k != 'CLIENT_CONFIG_PATH'}
        clean.update({'DJANGO_SETTINGS_MODULE': 'project.settings', 'DEBUG': 'True', **env})
        return subprocess.run([sys.executable, '-c', CHILD], cwd=BACKEND_DIR, env=clean,
                              capture_output=True, text=True, timeout=120)

    def test_nothing_is_sent_when_dsn_is_empty(self):
        with _Listener() as listener:
            r = self._run(SENTRY_DSN='')
        self.assertEqual(r.returncode, 0, r.stderr[-2000:])
        self.assertIn('status=500 Internal Server Error enabled=False active=False', r.stdout)
        self.assertEqual(listener.bodies, [])

    def test_errors_are_sent_without_personal_data(self):
        with _Listener() as listener:
            r = self._run(SENTRY_DSN=listener.dsn, SENTRY_TRACES_SAMPLE_RATE='0')
        self.assertEqual(r.returncode, 0, r.stderr[-2000:])
        self.assertIn('status=500 Internal Server Error enabled=True active=True', r.stdout)
        sent = '\n'.join(listener.bodies)
        self.assertIn('g4-test-error', sent)  # the wiring works: the error reached the listener
        for secret in ('01012345678', 'Secret@789', 'secret-token-123', 'secret-cookie-456',
                       '203.0.113.7', '203.0.113.8', 'phone_number', 'sessionid'):
            self.assertNotIn(secret, sent)
        event = next(json.loads(line) for line in sent.splitlines()
                     if line.startswith('{') and '"exception"' in line)
        self.assertEqual(set(event['request']), {'method', 'url'})
        self.assertEqual(event['request'], {'method': 'POST', 'url': 'https://api.test.example/boom/'})
        self.assertNotIn('user', event)

    def test_invalid_sample_rate_refuses_to_start(self):
        r = self._run(SENTRY_TRACES_SAMPLE_RATE='2')
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('SENTRY_TRACES_SAMPLE_RATE must be between 0 and 1', r.stderr)


# Made-up tokens only.
HLS = 'eyJsZWN0dXJlIjozfQ:1tXyZq:Ab3dEf6hIj9kLm2nOp5qRs8tUv1wXy4z'
FILE = 'c2lnbmVkLWZpbGUtNDI:1tXyZq:Zz9yYx8wVv7uTt6sSr5qQp4oOn3mMl2k'
OPAQUE = 'q7Hk2LmN9pQrS4tUvW8xYz1aBcDeFgH'
JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJlX2hlcmU'


class ScrubTests(SimpleTestCase):
    def test_keeps_method_and_path_only(self):
        event = {'request': {'method': 'POST', 'url': 'https://api.example.com/x/?phone=1', 'query_string': 'phone=1',
                             'headers': {'Authorization': 'Bearer t'}, 'cookies': {'a': 'b'}, 'data': {'p': 1},
                             'env': {'REMOTE_ADDR': '1.2.3.4'}},
                 'user': {'ip_address': '1.2.3.4'}}
        self.assertEqual(scrub(event), {'request': {'method': 'POST', 'url': 'https://api.example.com/x/'}})

    def test_request_path_tokens_are_redacted(self):
        """The HLS and signed-file views are authorised by the token in their path (courses/urls.py,
        media_access/urls.py): a request URL of either keeps the route but never the token."""
        for path, want in [
            (f'/api/courses/hls/{HLS}/master.m3u8', f'/api/courses/hls/{REDACTED}/master.m3u8'),
            (f'/api/courses/hls/{HLS}/720.m3u8', f'/api/courses/hls/{REDACTED}/720.m3u8'),
            (f'/api/courses/hls/{HLS}/key', f'/api/courses/hls/{REDACTED}/key'),
            (f'/api/media/f/{FILE}/', f'/api/media/f/{REDACTED}/'),
        ]:
            with self.subTest(path=path):
                event = scrub({'request': {'method': 'GET', 'url': f'https://api.example.com{path}?exp=1'}})
                self.assertEqual(event['request']['url'], f'https://api.example.com{want}')

    def test_token_like_segments_anywhere(self):
        self.assertEqual(scrub_url(f'/x/{OPAQUE}/y'), f'/x/{REDACTED}/y')
        self.assertEqual(scrub_url(f'/x/{JWT}'), f'/x/{REDACTED}')
        self.assertEqual(scrub_url('/x/value%3A1tXyZq%3Asig/'), f'/x/{REDACTED}/')
        self.assertEqual(scrub_url('http://127.0.0.1:8000/api/courses/12/'), 'http://127.0.0.1:8000/api/courses/12/')
        for plain in ('courses', '12', 'master.m3u8', 'index.min.js', 'protected-media'):
            self.assertFalse(looks_like_token(plain), plain)

    def test_transaction_breadcrumbs_message_and_exceptions(self):
        url = f'https://api.example.com/api/courses/hls/{HLS}/key?x=1'
        event = scrub({
            'transaction': '/api/courses/hls/<str:token>/key',
            'breadcrumbs': {'values': [{'category': 'httplib', 'data': {'url': url, 'method': 'GET'}},
                                       {'message': f'fetched {url}'}]},
            'message': f'failed {url}',
            'logentry': {'message': 'failed %s', 'formatted': f'failed /api/media/f/{FILE}/', 'params': [FILE]},
            'exception': {'values': [{'type': 'ValueError', 'value': f'bad token in /api/media/f/{FILE}/'}]},
        })
        self.assertEqual(event['transaction'], f'/api/courses/hls/{REDACTED}/key')
        self.assertEqual(event['breadcrumbs']['values'][0]['data']['url'],
                         f'https://api.example.com/api/courses/hls/{REDACTED}/key')
        self.assertEqual(event['exception']['values'][0]['value'], f'bad token in /api/media/f/{REDACTED}/')
        self.assertNotIn('params', event['logentry'])
        self.assertEqual(scrub({'breadcrumbs': [{'data': {'url': url}}]})['breadcrumbs'][0]['data']['url'],
                         f'https://api.example.com/api/courses/hls/{REDACTED}/key')
        text = str(event)
        for secret in ('1tXyZq', 'x=1'):
            self.assertNotIn(secret, text)

    def test_scrub_text_leaves_other_text(self):
        self.assertEqual(scrub_text("division by zero (line 3)"), "division by zero (line 3)")
        self.assertEqual(scrub_text('expires 2026-12-09, id 12345'), 'expires 2026-12-09, id 12345')

    def test_django_security_event_with_raw_request_in_extra(self):
        """django.security.* loggers attach the raw request repr as extra.request: the event is rebuilt from the
        allowlist, so extra never leaves, and nothing of the HLS token or the query does either."""
        raw = f"<WSGIRequest: GET '/api/courses/hls/{HLS}/key?exp=1&phone=01012345678'>"
        event = scrub({
            'event_id': 'e1', 'level': 'error', 'logger': 'django.security.SuspiciousOperation', 'platform': 'python',
            'release': 'v1.2.3', 'environment': 'some-client', 'server_name': 'container-1',
            'logentry': {'message': 'Suspicious request %s', 'formatted': f'Suspicious request {raw}', 'params': [raw]},
            'extra': {'request': raw, 'status_code': 400, 'sys.argv': ['gunicorn']},
            'tags': {'url': raw}, 'user': {'ip_address': '203.0.113.7'}, 'modules': {'django': '6.0'},
            'contexts': {'runtime': {'name': 'CPython', 'version': '3.13.1', 'build': 'x'},
                         'os': {'name': 'Linux', 'version': '6', 'kernel_version': 'k'},
                         'trace': {'trace_id': 't', 'span_id': 's', 'op': 'http.server', 'data': {'url': raw}},
                         'response': {'status_code': 400}, 'state': {'x': raw}},
        })
        self.assertEqual(sorted(event), ['contexts', 'environment', 'event_id', 'level', 'logentry', 'logger',
                                         'platform', 'release'])
        self.assertEqual(event['contexts'], {'runtime': {'name': 'CPython', 'version': '3.13.1'},
                                             'os': {'name': 'Linux', 'version': '6'},
                                             'trace': {'trace_id': 't', 'span_id': 's', 'op': 'http.server'}})
        self.assertEqual(event['logentry']['formatted'],
                         f"Suspicious request <WSGIRequest: GET '/api/courses/hls/{REDACTED}/key'>")
        text = str(event)
        for secret in ('1tXyZq', 'exp=1', '01012345678', '203.0.113.7', 'container-1', 'extra', 'tags'):
            self.assertNotIn(secret, text)

    def test_breadcrumb_data_keeps_url_method_status_only(self):
        crumb = {'type': 'http', 'category': 'httplib', 'level': 'info', 'timestamp': 1,
                 'data': {'url': f'https://api.example.com/api/media/f/{FILE}/', 'method': 'GET', 'status_code': 200,
                          'http.query': 'phone=01012345678', 'http.fragment': 'x', 'reason': 'OK'}}
        out = scrub({'breadcrumbs': {'values': [crumb]}})['breadcrumbs']['values'][0]
        self.assertEqual(out, {'type': 'http', 'category': 'httplib', 'level': 'info', 'timestamp': 1,
                               'data': {'url': f'https://api.example.com/api/media/f/{REDACTED}/', 'method': 'GET',
                                        'status_code': 200}})

    def test_transaction_spans_keep_ids_and_a_scrubbed_description(self):
        event = scrub({
            'type': 'transaction', 'transaction': '/api/courses/hls/<str:token>/key',
            'transaction_info': {'source': 'route'}, 'start_timestamp': 1, 'timestamp': 2,
            'spans': [{'span_id': 'a', 'trace_id': 't', 'op': 'http.client', 'status': 'ok',
                       'start_timestamp': 1, 'timestamp': 2,
                       'description': f'GET https://media.example/api/courses/hls/{HLS}/720.m3u8?sig=s',
                       'data': {'http.query': 'sig=s', 'url': 'u'}, 'tags': {'phone': '01012345678'}},
                      {'span_id': 'b', 'op': 'db', 'description': "SELECT 1 WHERE phone = '01012345678'"}],
        })
        self.assertEqual(event['spans'][0], {
            'span_id': 'a', 'trace_id': 't', 'op': 'http.client', 'status': 'ok', 'start_timestamp': 1,
            'timestamp': 2, 'description': f'GET https://media.example/api/courses/hls/{REDACTED}/720.m3u8'})
        self.assertEqual(event['spans'][1]['description'], f"SELECT 1 WHERE phone = '{REDACTED}'")
        self.assertEqual(event['transaction_info'], {'source': 'route'})

    def test_phone_numbers_and_emails_in_text(self):
        for text, want in [
            ('Key (phone_number)=(01012345678) already exists.', f'Key (phone_number)=({REDACTED}) already exists.'),
            ('call +20 101 234 5678 now', f'call {REDACTED} now'),
            ('call 010-1234-5678', f'call {REDACTED}'),
            ('owner someone.name+x@site.example wrote', f'owner {REDACTED} wrote'),
        ]:
            with self.subTest(text=text):
                self.assertEqual(scrub_text(text), want)
        event = scrub({'exception': {'values': [{'type': 'IntegrityError', 'value': 'Key (phone_number)=(01012345678)',
                                                 'stacktrace': {'frames': [{'function': 'f', 'vars': {'p': '0101'}}]}}]}})
        self.assertNotIn('01012345678', str(event))
        self.assertEqual(event['exception']['values'][0]['stacktrace']['frames'], [{'function': 'f'}])

    def test_userinfo_is_dropped_from_urls(self):  # PR 178 follow-up
        self.assertEqual(scrub_url('https://u:pw@site.example/a/b?x=1'), 'https://site.example/a/b')
        self.assertEqual(scrub_url('https://u@site.example'), 'https://site.example')
        self.assertEqual(scrub_url('https://site.example/a@b/c'), 'https://site.example/a@b/c')  # @ in the path
        for text, want in [
            ('Error 111 connecting to redis://:secret@redis:6379/0.', 'Error 111 connecting to redis://redis:6379/0.'),
            ('could not connect: postgres://app:secret@db/x failed', 'could not connect: postgres://db/x failed'),
            ('GET https://u:pw@site.example/a?b=1', 'GET https://site.example/a'),
        ]:
            with self.subTest(text=text):
                self.assertEqual(scrub_text(text), want)
                self.assertNotIn('secret', scrub_text(text))
        # Passwords holding characters that end a URL in text (; , ( ) ' space) or start a path, query or fragment.
        for password in ('S3cr;t', 'pa,ss', 'pa(ss)', "it's", 'pa ss', 'pa#ss', 'pa?ss', 'Ab3/xY+9=='):
            with self.subTest(password=password):
                self.assertEqual(scrub_text(f'Error: connect postgres://app:{password}@db:5432/app refused'),
                                 'Error: connect postgres://db:5432/app refused')
                self.assertEqual(scrub_url(f'postgres://app:{password}@db:5432/app?x=1'), 'postgres://db:5432/app')
        self.assertEqual(scrub_url('redis://:Ab3/xY+9==@redis:6379/0'), 'redis://redis:6379/0')
        self.assertEqual(scrub_url('https://u:pa#ss@site.example/a'), 'https://site.example/a')
        # An "@" after the host stays: in a path, a query, or later text.
        self.assertEqual(scrub_url('http://127.0.0.1/u/@me?m=a@b.example'), 'http://127.0.0.1/u/@me')
        self.assertEqual(scrub_text('see https://site.example/x?m=a@b.example and mail bob@x.example'),
                         f'see https://site.example/x and mail {REDACTED}')
        self.assertEqual(scrub_text('redis://redis:6379 down, page ops@x.example'),
                         f'redis://redis:6379 down, page {REDACTED}')

    def test_userinfo_residuals_after_pr_188(self):
        # A password starting with / or a space, or all digits before / or a space: "app:" is no host and port.
        for url, want in [
            ('postgres://app:/abc@db/app', 'postgres://db/app'),
            ('postgres://app: abc@db/app', 'postgres://db/app'),
            ('postgres://u:1234/5@h/x', 'postgres://h/x'),
            ('redis://:1234 5678@r', 'redis://r'),
            ('redis://:123/abc@redis:6379', 'redis://redis:6379'),
            ('postgres://u:123456@db/x', 'postgres://db/x'),  # six digits are no port
            # An unencoded "@" in a password: the last "@" before the first / ? # or space ends it.
            ('https://u:p@ss@host.example/a', 'https://host.example/a'),
            ('https://u:p@s@s@host.example/a@b', 'https://host.example/a@b'),
        ]:
            with self.subTest(url=url):
                self.assertEqual(scrub_url(url), want)
                self.assertEqual(scrub_text(f'connect {url} failed'), f'connect {want} failed')
        # Kept: an "@" in the path or query of a URL without a port, a port followed by a space.
        for url in ('https://site.example/users/@me', 'https://site.example/x', 'file:///x@y'):
            with self.subTest(url=url):
                self.assertEqual(scrub_url(url + '?mail=a@b'), url)
                self.assertEqual(scrub_text(f'GET {url} failed'), f'GET {url} failed')
        self.assertEqual(scrub_text('GET https://localhost:8000 failed for bob@x.example'),
                         f'GET https://localhost:8000 failed for {REDACTED}')
        self.assertEqual(scrub_text('GET https://localhost:8000/x failed for bob@x.example'),
                         f'GET https://localhost:8000/x failed for {REDACTED}')
        # The documented cost: an "@" in the path or query of a URL with a port reads as the end of a password.
        for url in ('https://localhost:8000/x@y', 'https://[::1]:80/x@y', 'https://site.example:8443/?mail=a@y'):
            with self.subTest(url=url):
                self.assertEqual(scrub_url(url), 'https://y')
        # In text, ") " and ", " end the userinfo window: a later e-mail does not swallow the host.
        for text, want in [
            ('GET https://x.example) failed for a@b.example', f'GET https://x.example) failed for {REDACTED}'),
            ('GET https://x.example/a, failed for a@b.example', f'GET https://x.example/a, failed for {REDACTED}'),
            ('(postgres://u:pa)ss@db/x)', '(postgres://db/x)'),  # ")" not followed by a space is a password's
            ('postgres://u:pa,ss@db/x', 'postgres://db/x'),
        ]:
            with self.subTest(text=text):
                self.assertEqual(scrub_text(text), want)

    def test_phone_spellings_and_digit_sets(self):  # PR 178 follow-up
        for text, want in [
            ('call 010.1234.5678 now', f'call {REDACTED} now'),
            ('call (010) 1234 5678 now', f'call {REDACTED} now'),
            ('call (02)23456789', f'call {REDACTED}'),
            ('+20 (10) 1234 5678', f'+20 {REDACTED}'),
            ('رقم ٠١٠١٢٣٤٥٦٧٨ موجود', f'رقم {REDACTED} موجود'),       # Arabic-Indic
            ('رقم ۰۱۰۱۲۳۴۵۶۷۸ موجود', f'رقم {REDACTED} موجود'),       # Extended Arabic-Indic
            ('رقم ٠١٠-١٢٣٤-٥٦٧٨', f'رقم {REDACTED}'),
            ('expires 2026.12.09, id 12345', 'expires 2026.12.09, id 12345'),
            ('expires ٢٠٢٦-١٢-٠٩', 'expires ٢٠٢٦-١٢-٠٩'),
            ('(see 12) page', '(see 12) page'),
            ('lecture 550e8400-e29b-41d4-a716-446655440000 missing',
             'lecture 550e8400-e29b-41d4-a716-446655440000 missing'),
            ('id 12345678-1234-4234-8234-123456789012', 'id 12345678-1234-4234-8234-123456789012'),
            ('cut ...a716-446655440000', 'cut ...a716-446655440000'),
            ('phone-01012345678', f'phone-{REDACTED}'),
            ('host 192.168.100.200 down', 'host 192.168.100.200 down'),  # IPv4
            ('build 10.0.19045.3803, pi 3.14159265358', 'build 10.0.19045.3803, pi 3.14159265358'),  # not phone-shaped
            ('at 2026-12-09 10:30:00', 'at 2026-12-09 10:30:00'),  # a date and hour
            ('at 2026-12-09 01012345678', f'at {REDACTED}'),
            # PR 188 follow-up: Egyptian-shaped runs that read as IPv4 or a dotted number.
            ('call 010.12345678 now', f'call {REDACTED} now'),
            ('call 010.123.456.78 now', f'call {REDACTED} now'),
            ('call +20.10.1234.5678', f'call {REDACTED}'),
            ('call ٠١٠.١٢٣.٤٥٦.٧٨', f'call {REDACTED}'),
            ('host 10.123.456.78, 192.168.100.200', 'host 10.123.456.78, 192.168.100.200'),  # no leading 0
            ('ratio 0.1234567890', 'ratio 0.1234567890'),
            ('host 010.1.2.3', 'host 010.1.2.3'),  # seven digits
        ]:
            with self.subTest(text=text):
                self.assertEqual(scrub_text(text), want)
        # Only ASCII, Arabic-Indic and Extended Arabic-Indic digits count: other Unicode digits are not phone digits.
        devanagari = '\u0966\u0967\u0966\u0967\u0968\u0969\u096a\u096b\u096c\u096d\u096e'
        self.assertEqual(scrub_text(devanagari), devanagari)

    def test_long_text_is_capped_and_scrubbed_in_linear_time(self):
        import time
        from core.error_tracking import MAX_TEXT, _URL_IN_TEXT
        hostile = 'a.' * 50_000  # 100 KB that made the unbounded scheme regex backtrack quadratically
        started = time.perf_counter()
        out = scrub_text(hostile)
        _URL_IN_TEXT.sub('', hostile)  # the regex itself, uncapped
        self.assertLess(time.perf_counter() - started, 0.5)
        from core.error_tracking import _PHONE, _drop_userinfo_in_text, _phone
        for hostile in ('1.' * 50_000, '(010' * 25_000, '12345678x' * 11_112, 'a716-' * 20_000,
                        '٠-' * 50_000, '(01) 234567x' * 8_334, '550e8400-e29b-41d4-a716-44665544000x' * 2_778,
                        '192.168.100.200.' * 6_250, 'a://' * 25_000, 'a://b;c ' * 12_500,
                        'p://' + 'x' * 100_000 + '@', 'p://u:' + 'x;' * 50_000,
                        # PR 188 follow-up: the ") " / ", " window, the last-"@" scan, the Egyptian check.
                        'p://u:' + ') ' * 50_000 + '@', 'p://u:' + '),' * 50_000 + '@', 'p://:1@' + '@' * 100_000,
                        'p://:1@' + 'a@' * 50_000, 'p://:1/' * 14_286, 'p://h:1/' + 'a' * 100_000 + '@',
                        '010.' * 25_000, '+20.1' * 20_000, '0' * 100_000):
            with self.subTest(hostile=hostile[:12]):
                started = time.perf_counter()
                scrub_text(hostile)
                _PHONE.sub(_phone, hostile)  # the phone pattern itself, uncapped
                _drop_userinfo_in_text(hostile)  # the userinfo pass, uncapped
                scrub_url(hostile)
                self.assertLess(time.perf_counter() - started, 0.5)
        self.assertEqual(len(out), MAX_TEXT + len(' [truncated]'))
        self.assertTrue(out.endswith(' [truncated]'))

    def test_parse_rate(self):
        self.assertEqual(parse_rate('R', '0.1'), 0.1)
        for bad in ('-0.1', '1.5', 'abc', None):
            with self.assertRaises(ImproperlyConfigured):
                parse_rate('R', bad)
