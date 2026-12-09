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

    def test_parse_rate(self):
        self.assertEqual(parse_rate('R', '0.1'), 0.1)
        for bad in ('-0.1', '1.5', 'abc', None):
            with self.assertRaises(ImproperlyConfigured):
                parse_rate('R', bad)
