"""GET /api/health/ (core/health.py)."""
import time
from unittest import mock

from django.db import OperationalError, connection
from django.test import TestCase, override_settings
from django.test.utils import CaptureQueriesContext

from core import health as h

URL = '/api/health/'
PUBLIC = {'HTTP_X_FORWARDED_FOR': '203.0.113.7', 'HTTP_X_REAL_IP': '203.0.113.7'}  # through the host Nginx
DOCKER_GATEWAY = {'REMOTE_ADDR': '172.18.0.1'}  # how the host Nginx reaches gunicorn (published port)
TOKEN = 't' * 40


def boom(*_a, **_k):
    raise OperationalError('could not connect to server')


@override_settings(REDIS_URL='', HEALTH_TOKEN='', APP_VERSION='1.2.3')
class HealthTests(TestCase):
    def get(self, **extra):
        return self.client.get(URL, **extra)

    # ── all checks pass ────────────────────────────────────────────────────
    def test_public_ok_is_only_status(self):
        resp = self.get(**PUBLIC)
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json(), {'status': 'ok'})
        self.assertIn('no-store', resp['Cache-Control'])

    def test_internal_gets_details(self):
        resp = self.get()  # test client: REMOTE_ADDR 127.0.0.1, no proxy headers = inside the container
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body['status'], 'ok')
        self.assertEqual(body['version'], '1.2.3')
        self.assertEqual(set(body['checks']), {'database', 'redis', 'migrations'})
        self.assertTrue(all(c['ok'] for c in body['checks'].values()))
        self.assertEqual(body['checks']['migrations']['pending'], [])
        self.assertEqual(body['checks']['redis']['detail'], 'not configured')
        self.assertTrue(all(isinstance(c['ms'], int) for c in body['checks'].values()))

    def test_version_defaults_to_unknown(self):
        with override_settings(APP_VERSION='unknown'):
            self.assertEqual(self.get().json()['version'], 'unknown')

    # ── each check failing ─────────────────────────────────────────────────
    def assert_fails(self, check, **expect):
        resp = self.get(**PUBLIC)
        self.assertEqual(resp.status_code, 503)
        self.assertEqual(resp.json(), {'status': 'error'})  # public: no details, not even which check
        detail = self.get().json()
        self.assertEqual(detail['status'], 'error')
        self.assertFalse(detail['checks'][check]['ok'])
        for k, v in expect.items():
            self.assertEqual(detail['checks'][check][k], v)
        return detail

    def test_database_down(self):
        with mock.patch.dict(h.CHECKS, {'database': boom}):
            d = self.assert_fails('database')
        self.assertIn('OperationalError', d['checks']['database']['error'])
        self.assertEqual(d['checks']['migrations']['error'], 'skipped: database unavailable')

    def test_redis_down_real_client_fails_fast(self):
        start = time.monotonic()
        with override_settings(REDIS_URL='redis://127.0.0.1:1/0'):  # nothing listens on port 1
            d = self.assert_fails('redis')
        self.assertLess(time.monotonic() - start, 5)
        self.assertIn('ConnectionError', d['checks']['redis']['error'])

    def test_redis_up(self):
        with override_settings(REDIS_URL='redis://redis:6379/0'), mock.patch('redis.Redis.ping', return_value=True):
            resp = self.get()
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()['checks']['redis'], {'ok': True, 'ms': mock.ANY})

    def test_pending_migrations(self):
        with mock.patch.object(h, 'pending_migrations', return_value=['courses.0099_new']):
            self.assert_fails('migrations', pending=['courses.0099_new'])

    def test_pending_migrations_real_plan(self):
        # The real plan logic: a migration the database has not applied is reported by name.
        from django.db.migrations.recorder import MigrationRecorder
        last = MigrationRecorder.Migration.objects.filter(app='core').order_by('-id').first()
        MigrationRecorder.Migration.objects.filter(pk=last.pk).delete()  # inside the test transaction
        self.assertEqual(h.pending_migrations(), [f'core.{last.name}'])

    # ── who gets details ───────────────────────────────────────────────────
    def test_docker_network_address_is_not_trusted(self):
        self.assertEqual(self.get(**DOCKER_GATEWAY).json(), {'status': 'ok'})

    def test_loopback_with_proxy_headers_is_public(self):
        self.assertEqual(self.get(HTTP_X_FORWARDED_FOR='127.0.0.1').json(), {'status': 'ok'})
        self.assertEqual(self.get(HTTP_X_REAL_IP='127.0.0.1').json(), {'status': 'ok'})

    def test_token_gives_details(self):
        with override_settings(HEALTH_TOKEN=TOKEN):
            body = self.get(HTTP_X_HEALTH_TOKEN=TOKEN, **PUBLIC).json()
        self.assertEqual(body['version'], '1.2.3')
        self.assertIn('checks', body)

    def test_wrong_token_rejected(self):
        with override_settings(HEALTH_TOKEN=TOKEN), self.assertLogs('security', 'WARNING') as logs:
            resp = self.get(HTTP_X_HEALTH_TOKEN=TOKEN[:-1] + 'x', **PUBLIC)
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json(), {'status': 'ok'})
        self.assertIn('health_token_rejected', logs.output[0])

    def test_token_ignored_when_not_configured(self):
        self.assertEqual(self.get(HTTP_X_HEALTH_TOKEN='', **PUBLIC).json(), {'status': 'ok'})
        self.assertEqual(self.get(HTTP_X_HEALTH_TOKEN=TOKEN, **PUBLIC).json(), {'status': 'ok'})

    def test_token_compared_in_constant_time(self):
        with override_settings(HEALTH_TOKEN=TOKEN), \
                mock.patch('core.health.hmac.compare_digest', wraps=h.hmac.compare_digest) as cmp:
            self.get(HTTP_X_HEALTH_TOKEN=TOKEN, **PUBLIC)
        cmp.assert_called_once_with(TOKEN.encode(), TOKEN.encode())

    # ── fast and safe ──────────────────────────────────────────────────────
    def test_no_writes(self):
        with CaptureQueriesContext(connection) as q:
            self.get()
        sql = ' '.join(x['sql'].upper() for x in q.captured_queries)
        for word in ('INSERT', 'UPDATE ', 'DELETE', 'CREATE', 'ALTER', 'DROP'):
            self.assertNotIn(word, sql)
        if connection.vendor == 'postgresql':
            self.assertIn('SET LOCAL STATEMENT_TIMEOUT = 2000', sql)

    def test_no_auth_needed_and_bad_jwt_ignored(self):
        resp = self.get(HTTP_AUTHORIZATION='Bearer not-a-jwt', **PUBLIC)
        self.assertEqual(resp.status_code, 200)

    def test_not_rate_limited(self):
        self.assertEqual({self.get(**PUBLIC).status_code for _ in range(60)}, {200})

    def test_head_ok_and_writes_refused(self):
        self.assertEqual(self.client.head(URL, **PUBLIC).status_code, 200)
        self.assertEqual(self.client.post(URL, **PUBLIC).status_code, 405)
