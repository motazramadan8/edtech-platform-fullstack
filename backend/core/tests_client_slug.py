"""One source for the client slug (G2): compose's CLIENT_SLUG reaches Django as DEPLOY_CLIENT_SLUG, and Django
refuses to start when backend/.env.prod sets a different CLIENT_SLUG."""
import os
import re
import subprocess
import sys
from pathlib import Path

from django.test import SimpleTestCase

BACKEND_DIR = Path(__file__).resolve().parent.parent
PROD_COMPOSE = BACKEND_DIR.parent / 'docker-compose.prod.yml'


class ClientSlugStartupTests(SimpleTestCase):
    def _start(self, **env):
        clean = {k: v for k, v in os.environ.items()
                 if k not in ('CLIENT_SLUG', 'DEPLOY_CLIENT_SLUG', 'CLIENT_CONFIG_PATH') and not k.startswith('FEATURE_')}
        clean.update({'DJANGO_SETTINGS_MODULE': 'project.settings', 'DEBUG': 'True', **env})
        code = 'import django; django.setup(); from django.conf import settings; print("slug=" + settings.CLIENT["SLUG"])'
        return subprocess.run([sys.executable, '-c', code], cwd=BACKEND_DIR, env=clean,
                              capture_output=True, text=True, timeout=120)

    def assertStartsWith(self, r, slug):
        self.assertEqual(r.returncode, 0, r.stderr[-2000:])
        self.assertIn(f'slug={slug}', r.stdout)

    def test_same_value_starts(self):
        self.assertStartsWith(self._start(CLIENT_SLUG='mahmoud-elsaeed', DEPLOY_CLIENT_SLUG='mahmoud-elsaeed'),
                              'mahmoud-elsaeed')

    def test_different_values_refuse_to_start(self):
        r = self._start(CLIENT_SLUG='captain-english', DEPLOY_CLIENT_SLUG='mahmoud-elsaeed')
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('ImproperlyConfigured', r.stderr)
        self.assertIn("CLIENT_SLUG mismatch: backend env says 'captain-english', compose .env says 'mahmoud-elsaeed'",
                      r.stderr)

    def test_compose_value_alone_is_used(self):
        self.assertStartsWith(self._start(DEPLOY_CLIENT_SLUG='mahmoud-elsaeed'), 'mahmoud-elsaeed')

    def test_without_compose_backend_value_is_used(self):
        self.assertStartsWith(self._start(CLIENT_SLUG='mahmoud-elsaeed'), 'mahmoud-elsaeed')

    def test_default_unchanged_without_either(self):
        self.assertStartsWith(self._start(), 'captain-english')

    PROD = dict(DEBUG='False', SECRET_KEY='test-only-0123456789-abcdefghijklmnopqrstuvwxyz-ABCDEFGHIJKLMN',
                ALLOWED_HOSTS='api.test.example')

    def test_production_without_a_slug_refuses_to_start(self):
        r = self._start(**self.PROD)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('ImproperlyConfigured', r.stderr)
        self.assertIn('No client slug', r.stderr)

    def test_production_with_compose_slug_starts(self):
        self.assertStartsWith(self._start(DEPLOY_CLIENT_SLUG='mahmoud-elsaeed', **self.PROD), 'mahmoud-elsaeed')

    def test_production_with_backend_slug_starts(self):
        self.assertStartsWith(self._start(CLIENT_SLUG='mahmoud-elsaeed', **self.PROD), 'mahmoud-elsaeed')


class ProdComposeWiringTests(SimpleTestCase):
    def test_backend_env_gets_compose_slug(self):
        """Both backend services share the &backend_env block, and it passes the .env CLIENT_SLUG (required)."""
        text = PROD_COMPOSE.read_text()
        block = re.search(r'environment: &backend_env\n((?:      .*\n)+)', text)
        self.assertIsNotNone(block)
        self.assertRegex(block.group(1), r'(?m)^      DEPLOY_CLIENT_SLUG: \$\{CLIENT_SLUG:\?[^}]+\}$')
        self.assertEqual(text.count('environment: *backend_env'), 1)  # worker reuses the block
