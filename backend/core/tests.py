import os
from unittest import mock

from django.test import LiveServerTestCase, SimpleTestCase, override_settings

import healthcheck

PROD_LIKE = dict(
    ALLOWED_HOSTS=['api.example.com'],  # public host only: no 127.0.0.1/localhost loosening
    SECURE_SSL_REDIRECT=True,
    SECURE_PROXY_SSL_HEADER=('HTTP_X_FORWARDED_PROTO', 'https'),
)


class HealthHostTests(SimpleTestCase):
    def test_uses_first_concrete_allowed_host(self):
        cases = {
            'api.example.com': 'api.example.com',
            ' api.example.com , www.example.com': 'api.example.com',
            '.example.com': 'example.com',
            '*': 'localhost',
            '': 'localhost',
            ',api.example.com': 'api.example.com',
        }
        for value, expected in cases.items():
            self.assertEqual(healthcheck.health_host(value), expected, value)

    def test_request_sends_host_and_forwarded_proto(self):
        with mock.patch.dict(os.environ, {'ALLOWED_HOSTS': 'api.example.com,localhost'}):
            req = healthcheck.build_request()
        self.assertEqual(req.get_header('Host'), 'api.example.com')
        self.assertEqual(req.get_header('X-forwarded-proto'), 'https')
        self.assertEqual(req.full_url, 'http://127.0.0.1:8000/api/health/')


@override_settings(**PROD_LIKE)
class HealthcheckAgainstProdSettingsTests(LiveServerTestCase):
    """Runs the real script against a live server configured like production."""

    allowed_host = 'api.example.com'  # stop LiveServerTestCase from appending 'localhost'

    def run_check(self, allowed_hosts, request=None):
        url = f'{self.live_server_url}/api/health/'
        with mock.patch.object(healthcheck, 'URL', url), \
                mock.patch.dict(os.environ, {'ALLOWED_HOSTS': allowed_hosts}):
            if request is None:
                return healthcheck.main()
            with mock.patch.object(healthcheck, 'build_request', lambda: request):
                return healthcheck.main()

    def test_healthy_with_allowed_host(self):
        self.assertEqual(self.run_check('api.example.com'), 0)

    def test_show_prints_the_detailed_response(self):
        import contextlib
        import io
        import json
        out = io.StringIO()
        with mock.patch.object(healthcheck, 'URL', f'{self.live_server_url}/api/health/'), \
                mock.patch.dict(os.environ, {'ALLOWED_HOSTS': 'api.example.com'}), contextlib.redirect_stdout(out):
            self.assertEqual(healthcheck.main(['--show']), 0)
        body = json.loads(out.getvalue())  # live server on loopback, no proxy headers: detailed answer
        self.assertEqual(body['status'], 'ok')
        self.assertEqual(set(body['checks']), {'database', 'redis', 'migrations'})

    def test_old_check_with_container_host_was_rejected(self):
        # Previous healthcheck: Host=127.0.0.1 -> DisallowedHost (400). Must stay rejected.
        with self.assertLogs('django.security.DisallowedHost', 'ERROR'):
            self.assertEqual(self.run_check('127.0.0.1'), 1)

    def test_without_forwarded_proto_the_ssl_redirect_is_reported_not_followed(self):
        import urllib.request
        url = f'{self.live_server_url}/api/health/'
        req = urllib.request.Request(url, headers={'Host': 'api.example.com'})
        self.assertEqual(self.run_check('api.example.com', request=req), 1)
