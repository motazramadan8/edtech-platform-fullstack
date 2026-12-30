"""Feature flags: registry, runtime config file, startup validation, and every flag on and off."""
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

from django.conf import settings
from django.contrib.auth import get_user_model
from django.test import SimpleTestCase

from core import client_config
from core.client_config import ClientConfigError, validate
from core.feature_flags import flags, is_enabled, public_flags, requires_flag
from core.flags import REGISTRY, defaults, for_app
from core.testing import BaseAPITest, Factory

User = get_user_model()
BACKEND_DIR = Path(__file__).resolve().parent.parent


class RegistryTests(SimpleTestCase):
    def test_every_flag_is_documented_and_typed(self):
        for name, f in REGISTRY.items():
            with self.subTest(name):
                self.assertTrue(f.description.strip())
                self.assertIsInstance(f.default, bool)
                self.assertTrue(f.apps)

    def test_for_app_and_defaults(self):
        self.assertEqual(set(defaults()), set(REGISTRY))
        self.assertIn('block_devtools', for_app('student'))
        self.assertNotIn('block_devtools', for_app('backend'))
        with self.assertRaises(ValueError):
            for_app('mobile')

    def test_unknown_names_fail_loudly(self):
        with self.assertRaises(KeyError):
            requires_flag('no_such_flag')  # flag-check: ignore
        with self.assertRaises(KeyError):
            is_enabled('no_such_flag')  # flag-check: ignore
        with self.assertRaises(KeyError):
            flags(no_such_flag=True)  # flag-check: ignore


class ConfigFileTests(SimpleTestCase):
    def test_valid_file_fills_defaults(self):
        got_flags, got_settings = validate({'flags': {'cart': False}, 'settings': {
            'brand_name': 'Acme', 'payment': {'instapay': 'acme@instapay'}}})
        self.assertFalse(got_flags['cart'])
        self.assertEqual({k: v for k, v in got_flags.items() if k != 'cart'}, {k: v for k, v in defaults().items() if k != 'cart'})
        self.assertEqual(got_settings, {'brand_name': 'Acme', 'payment': {'instapay': 'acme@instapay'}})

    def test_contact_details(self):
        given = {'phone': ' +20 101 234 5678 ', 'whatsapp': '+20 101 234 5678', 'email': 'office@school.test',
                 'address': 'الجيزة، مصر', 'address_en': 'Giza, Egypt'}
        got = validate({'settings': {'contact': given}})[1]['contact']
        self.assertEqual(got, {**given, 'phone': '+20 101 234 5678'})
        self.assertEqual(validate({'settings': {'contact': {'email': ''}}})[1]['contact'], {'email': ''})   # hides the line

    def test_staff_ui_v2_is_on_unless_the_file_says_otherwise(self):
        # Owner decision 22 Dec 2026: the redesigned staff screens are the default. A file without the key (Captain
        # English, Awaad) gets them; an explicit false keeps the previous screens; El-Saeed's hand-set true is unchanged.
        self.assertTrue(defaults()['staff_ui_v2'])
        self.assertTrue(validate({'flags': {}})[0]['staff_ui_v2'])
        self.assertFalse(validate({'flags': {'staff_ui_v2': False}})[0]['staff_ui_v2'])
        self.assertTrue(validate({'flags': {'staff_ui_v2': True}})[0]['staff_ui_v2'])
        self.assertFalse(defaults()['ui_v2'])   # the student app is not part of this decision

    def test_invalid_content_is_refused(self):
        bad = [
            [],                                                  # not an object
            {'flagz': {}},                                       # unknown top-level key
            {'flags': {'no_such_flag': True}},                   # unknown flag
            {'flags': {'cart': 'yes'}},                          # not a bool
            {'flags': {'cart': 1}},                              # not a bool either
            {'flags': ['cart']},
            {'settings': {'secret_key': 'x'}},                   # unknown setting
            {'settings': {'brand_name': 3}},
            {'settings': {'payment': {'iban': 'x'}}},
            {'settings': {'payment': 'x'}},
            {'settings': {'contact': 'x'}},
            {'settings': {'contact': {'fax': '1'}}},
            {'settings': {'contact': {'phone': 1}}},
            {'settings': {'contact': {'phone': 'javascript:alert(1)'}}},
            {'settings': {'contact': {'whatsapp': '123'}}},
            {'settings': {'contact': {'whatsapp': '01012345678'}}},
            {'settings': {'contact': {'whatsapp': '0020 101 234 5678'}}},
            {'settings': {'contact': {'email': 'a@b'}}},
            {'settings': {'contact': {'email': 'a@b.test?bcc=c@d.test'}}},
            {'settings': {'contact': {'address': '<b>x</b>'}}},
        ]
        for data in bad:
            with self.subTest(data=data), self.assertRaises(ClientConfigError):
                validate(data)

    def test_load(self):
        self.assertEqual(client_config.load(''), (defaults(), {}))
        with tempfile.TemporaryDirectory() as d:
            with self.assertRaises(ClientConfigError):
                client_config.load(d)                            # a directory (missing bind-mount source)
            p = Path(d, 'c.json')
            p.write_text('{not json', encoding='utf-8')
            with self.assertRaises(ClientConfigError):
                client_config.load(str(p))
            p.write_text(json.dumps({'flags': {'behavior_tracking': False}}), encoding='utf-8')
            self.assertFalse(client_config.load(str(p))[0]['behavior_tracking'])

    def test_example_file_is_valid(self):
        example = BACKEND_DIR.parent / 'deploy' / 'client-config.example.json'
        got_flags, _ = client_config.load(str(example))
        self.assertEqual(set(got_flags), set(REGISTRY))

    def test_legacy_env_keys(self):
        env = {'FEATURE_BEHAVIOR_TRACKING': 'True', 'OTHER': 'x'}
        self.assertEqual(client_config.legacy_env_keys(env.get), ['FEATURE_BEHAVIOR_TRACKING'])


class StartupValidationTests(SimpleTestCase):
    """settings.py refuses to start with an invalid config file or an old FEATURE_* switch."""

    def _start(self, **env):
        clean = {k: v for k, v in os.environ.items() if not k.startswith('FEATURE_') and k != 'CLIENT_CONFIG_PATH'}
        clean.update(DJANGO_SETTINGS_MODULE='project.settings', DEBUG='True', **env)
        return subprocess.run([sys.executable, '-c', 'import django; django.setup(); print("started")'],
                              cwd=BACKEND_DIR, env=clean, capture_output=True, text=True, timeout=120)

    def test_starts_with_a_valid_file(self):
        with tempfile.NamedTemporaryFile('w', suffix='.json', delete=False) as f:
            json.dump({'flags': {'cart': False}}, f)
        try:
            r = self._start(CLIENT_CONFIG_PATH=f.name)
        finally:
            os.unlink(f.name)
        self.assertEqual(r.returncode, 0, r.stderr[-2000:])
        self.assertIn('started', r.stdout)

    def test_unknown_flag_is_a_startup_error(self):
        with tempfile.NamedTemporaryFile('w', suffix='.json', delete=False) as f:
            json.dump({'flags': {'carts': True}}, f)
        try:
            r = self._start(CLIENT_CONFIG_PATH=f.name)
        finally:
            os.unlink(f.name)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('ImproperlyConfigured', r.stderr)
        self.assertIn('unknown flag(s): carts', r.stderr)

    def test_old_feature_env_is_a_startup_error(self):
        r = self._start(FEATURE_BEHAVIOR_TRACKING='True')
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('FEATURE_BEHAVIOR_TRACKING → flags.behavior_tracking', r.stderr)


class ClientConfigEndpointTests(BaseAPITest):
    URL = '/api/client-config/'

    def test_exposes_frontend_flags_only(self):
        data = self.client.get(self.URL).json()
        frontend = {n for n, f in REGISTRY.items() if {'student', 'dashboard'} & set(f.apps)}
        self.assertEqual(set(data['flags']), frontend)
        self.assertNotIn('features', data)

    def test_every_frontend_flag_on_and_off(self):
        for name in public_flags():
            for value in (True, False):
                with self.subTest(flag=name, value=value), flags(**{name: value}):
                    self.assertIs(self.client.get(self.URL).json()['flags'][name], value)

    def test_contact_only_when_this_server_sets_it(self):
        self.assertNotIn('contact', self.client.get(self.URL).json())
        with self.settings(CLIENT={**settings.CLIENT, 'CONTACT': {'phone': '01012345678', 'email': ''}}):
            self.assertEqual(self.client.get(self.URL).json()['contact'], {'phone': '01012345678', 'email': ''})


class FlagEnforcementTests(BaseAPITest):
    """Backend flags: on = works, off = 404 (or the documented off-behaviour)."""

    def setUp(self):
        super().setUp()
        self.student = Factory.school_student()
        self.staff = Factory.staff(superuser=True)
        self.parent = User.objects.create_user(phone_number=Factory.phone(), password='x', user_type='PARENT',
                                               full_name='Parent', is_active=True)

    def test_parent_dashboard(self):
        url = '/api/parent/dashboard/'
        with flags(parent_dashboard=True):
            self.assertEqual(self.auth(self.parent).get(url).status_code, 200)
        with flags(parent_dashboard=False):
            self.assertEqual(self.auth(self.parent).get(url).status_code, 404)
            self.client.force_authenticate(None)
            self.assertEqual(self.client.get(url).status_code, 404, 'off = 404 even before authentication')

    def test_behavior_tracking(self):
        batch = {'session_id': 's-flags-1', 'events': [{'event_type': 'page_view', 'page': '/x',
                                                        'timestamp': '2026-11-26T10:00:00Z'}]}
        with flags(behavior_tracking=True):
            self.assertEqual(self.auth(self.student).post('/api/tracking/track/', batch, format='json').status_code, 201)
            self.assertEqual(self.auth(self.staff).get('/api/tracking/sessions/').status_code, 200)
            self.assertEqual(self.auth(self.staff).get('/api/tracking/events/').status_code, 200)
        with flags(behavior_tracking=False):
            self.assertEqual(self.auth(self.student).post('/api/tracking/track/', batch, format='json').status_code, 404)
            self.assertEqual(self.auth(self.staff).get('/api/tracking/sessions/').status_code, 404)
            self.assertEqual(self.auth(self.staff).get('/api/tracking/events/').status_code, 404)

    def test_content_protection_status_endpoint(self):
        with flags(content_protection=True):
            resp = self.auth(self.student).get('/api/tracking/protection/')
            self.assertEqual(resp.status_code, 200)
            self.assertTrue(resp.data['enabled'])
        with flags(content_protection=False):
            self.assertEqual(self.auth(self.student).get('/api/tracking/protection/').status_code, 404)

    def test_cart(self):
        a, b = Factory.course(price='100', title='A'), Factory.course(price='200', title='B')
        c = self.auth(self.student)
        with flags(cart=True):
            c.post('/api/payments/cart/items/', {'course_id': a.id}, format='json')
            resp = c.post('/api/payments/cart/items/', {'course_id': b.id}, format='json')
            self.assertEqual(resp.status_code, 201, resp.data)
            self.assertEqual(len(resp.data['items']), 2, 'multi-course cart')
            c.post('/api/payments/cart/clear/')
        with flags(cart=False):
            c.post('/api/payments/cart/items/', {'course_id': a.id}, format='json')
            resp = c.post('/api/payments/cart/items/', {'course_id': b.id}, format='json')
            self.assertEqual(resp.status_code, 201, resp.data)
            self.assertEqual([i['course']['id'] for i in resp.data['items']], [b.id], '"Buy now": one course at a time')

    def test_registration_tracks(self):
        for track, flag in (('general', 'registration_track_school'), ('ig', 'registration_track_ig'),
                            ('adult', 'registration_track_adult')):
            with self.subTest(track=track):
                self.client.force_authenticate(None)
                with flags(**{flag: True}):
                    self.assertEqual(self.client.get(f'/api/students/{track}/field_choices/').status_code, 200)
                    self.assertNotEqual(self.client.post(f'/api/students/{track}/register/', {}).status_code, 404)
                with flags(**{flag: False}):
                    self.assertEqual(self.client.get(f'/api/students/{track}/field_choices/').status_code, 404)
                    self.assertEqual(self.client.post(f'/api/students/{track}/register/', {}).status_code, 404)
                    # staff management of existing students in that track is unaffected
                    self.assertEqual(self.auth(self.staff).get(f'/api/students/{track}/').status_code, 200)
