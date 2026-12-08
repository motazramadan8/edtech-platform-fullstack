"""SEC-1: with DEBUG=False the settings refuse a weak SECRET_KEY (Django's W009 criteria), naming the rule only.

Each case loads the settings in a subprocess with DEBUG=False (the test runner itself always gets a dev key),
plus unit tests of the rule function.
"""
import os
import subprocess
import sys
from pathlib import Path

from django.test import SimpleTestCase

from project.secret_key import insecure_secret_key_reason

BACKEND_DIR = Path(__file__).resolve().parent.parent
CHILD = 'import django; django.setup(); print("loaded")'
GOOD_KEY = 'test-only-0123456789-abcdefghijklmnopqrstuvwxyz-ABCDEFGHIJKLMN'
WEAK_KEYS = {
    'prefix': 'django-insecure-' + 'x1Y2z3W4v5U6t7S8r9Q0p1O2n3M4l5K6j7I8h9G0',
    'short': 'Ab3$Ef6&Hi9*Kl2(No5)Qr8!Tu1@Wx4#',
    'unique': 'abcdabcdabcdabcdabcdabcdabcdabcdabcdabcdabcdabcdabcdabcd',
}


class SecretKeyRuleTests(SimpleTestCase):
    def test_good_key_passes(self):
        self.assertIsNone(insecure_secret_key_reason(GOOD_KEY))

    def test_insecure_prefix_refused(self):
        self.assertIn('django-insecure-', insecure_secret_key_reason(WEAK_KEYS['prefix']))

    def test_short_key_refused(self):
        self.assertIn('at least 50 characters', insecure_secret_key_reason(WEAK_KEYS['short']))

    def test_few_distinct_characters_refused(self):
        self.assertIn('5 distinct characters', insecure_secret_key_reason(WEAK_KEYS['unique']))

    def test_boundaries_match_django_w009(self):
        self.assertIsNotNone(insecure_secret_key_reason('aB3$e' * 9 + 'aB3$'))   # 49 characters
        self.assertIsNone(insecure_secret_key_reason('aB3$e' * 10))             # 50 characters, 5 distinct
        self.assertIsNotNone(insecure_secret_key_reason('aB3$' * 13))           # 52 characters, 4 distinct


class ProductionSettingsRefuseWeakKeyTests(SimpleTestCase):
    def _load(self, **env):
        clean = {k: v for k, v in os.environ.items()
                 if not k.startswith(('SECURE_', 'SENTRY_')) and k not in ('CLIENT_CONFIG_PATH', 'DEPLOY_CLIENT_SLUG')}
        clean.update({'DJANGO_SETTINGS_MODULE': 'project.settings', 'DEBUG': 'False',
                      'ALLOWED_HOSTS': 'api.test.example', 'CLIENT_SLUG': 'test-client', **env})
        return subprocess.run([sys.executable, '-c', CHILD], cwd=BACKEND_DIR, env=clean,
                              capture_output=True, text=True, timeout=120)

    def assertRefused(self, key, rule):
        r = self._load(SECRET_KEY=key)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('ImproperlyConfigured', r.stderr)
        self.assertIn(rule, r.stderr)
        self.assertNotIn(key, r.stderr + r.stdout)   # the key itself is never printed

    def test_good_key_loads(self):
        r = self._load(SECRET_KEY=GOOD_KEY)
        self.assertEqual(r.returncode, 0, r.stderr[-2000:])
        self.assertIn('loaded', r.stdout)

    def test_insecure_prefix_refused(self):
        self.assertRefused(WEAK_KEYS['prefix'], 'must not start with "django-insecure-"')

    def test_short_key_refused(self):
        self.assertRefused(WEAK_KEYS['short'], 'at least 50 characters')

    def test_few_distinct_characters_refused(self):
        self.assertRefused(WEAK_KEYS['unique'], 'at least 5 distinct characters')

    def test_missing_key_still_refused(self):
        r = self._load(SECRET_KEY='')
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('SECRET_KEY must be set when DEBUG=False', r.stderr)

    def test_debug_on_accepts_a_dev_key(self):
        r = self._load(DEBUG='True', SECRET_KEY=WEAK_KEYS['prefix'])
        self.assertEqual(r.returncode, 0, r.stderr[-2000:])
