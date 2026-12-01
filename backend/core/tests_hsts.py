"""HSTS (G5): SECURE_HSTS_SECONDS from the environment, default 0 (off), preload never enabled.

Each case starts Django with DEBUG=False in a subprocess and requests /api/health/ over HTTPS (as nginx
forwards it), printing the Strict-Transport-Security header the SecurityMiddleware sends.
"""
import os
import subprocess
import sys
from pathlib import Path

from django.test import SimpleTestCase

BACKEND_DIR = Path(__file__).resolve().parent.parent
CHILD = r'''
import django
django.setup()
from django.conf import settings
from django.test import Client
r = Client(secure=True, HTTP_HOST="api.test.example", HTTP_X_FORWARDED_PROTO="https").get("/api/health/")
print("seconds=%s preload=%s" % (settings.SECURE_HSTS_SECONDS, settings.SECURE_HSTS_PRELOAD))
print("header=" + repr(r.headers.get("Strict-Transport-Security")))
'''
PROD = {
    'DEBUG': 'False', 'SECRET_KEY': 'test-only-0123456789-abcdefghijklmnopqrstuvwxyz-ABCDEFGHIJKLMN',
    'ALLOWED_HOSTS': 'api.test.example', 'CLIENT_SLUG': 'test-client',
}


class HstsTests(SimpleTestCase):
    def _run(self, code=CHILD, args=('-c',), **env):
        clean = {k: v for k, v in os.environ.items()
                 if not k.startswith(('SECURE_', 'SENTRY_')) and k not in ('CLIENT_CONFIG_PATH', 'DEPLOY_CLIENT_SLUG')}
        clean.update({'DJANGO_SETTINGS_MODULE': 'project.settings', **PROD, **env})
        cmd = [sys.executable, *args] + ([code] if args == ('-c',) else [])
        return subprocess.run(cmd, cwd=BACKEND_DIR, env=clean, capture_output=True, text=True, timeout=120)

    def assertHeader(self, r, header):
        self.assertEqual(r.returncode, 0, r.stderr[-2000:])
        self.assertIn(f'header={header!r}', r.stdout)

    def test_off_by_default(self):
        r = self._run()
        self.assertHeader(r, None)
        self.assertIn('seconds=0 preload=False', r.stdout)

    def test_first_rollout_step(self):
        self.assertHeader(self._run(SECURE_HSTS_SECONDS='3600'), 'max-age=3600')

    def test_final_rollout_step(self):
        self.assertHeader(self._run(SECURE_HSTS_SECONDS='31536000'), 'max-age=31536000')

    def test_include_subdomains_is_opt_in(self):
        self.assertHeader(self._run(SECURE_HSTS_SECONDS='3600', SECURE_HSTS_INCLUDE_SUBDOMAINS='True'),
                          'max-age=3600; includeSubDomains')

    def test_preload_cannot_be_enabled_from_the_environment(self):
        r = self._run(SECURE_HSTS_SECONDS='31536000', SECURE_HSTS_PRELOAD='True')
        self.assertHeader(r, 'max-age=31536000')
        self.assertIn('preload=False', r.stdout)

    def test_invalid_values_refuse_to_start(self):
        r = self._run(SECURE_HSTS_SECONDS='-1')
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('SECURE_HSTS_SECONDS must be 0 (off) or a positive number of seconds', r.stderr)
        self.assertNotEqual(self._run(SECURE_HSTS_SECONDS='one-hour').returncode, 0)

    def test_deploy_check(self):
        """Off: only the HSTS reminder (W004). On: no HSTS warning at all (W021 for preload is silenced)."""
        off = self._run(args=('manage.py', 'check', '--deploy'))
        self.assertIn('security.W004', off.stdout + off.stderr)
        on = self._run(args=('manage.py', 'check', '--deploy'), SECURE_HSTS_SECONDS='3600')
        self.assertEqual(on.returncode, 0, on.stderr[-2000:])
        out = on.stdout + on.stderr
        for check in ('security.W004', 'security.W021'):
            self.assertNotIn(check, out)
