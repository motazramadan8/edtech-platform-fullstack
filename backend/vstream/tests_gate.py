"""PR-V1: the catalog entry, the module row, the empty settings and the 404 gate of the `vstream_video` feature."""
from django.conf import settings
from django.test import SimpleTestCase, override_settings

from core import modules
from core.features import CATALOG, released_keys
from core.tests_features import NOW, _FeaturesBase
from core.testing import BaseAPITest
from vstream import factory as client

FULL = {'API_KEY': 'k', 'LIBRARY_UUID': 'lib', 'SIGNING_KEY_ID': 'kid', 'SIGNING_SECRET': 's', 'WEBHOOK_SECRET': 'w',
        'API_BASE': ''}


class CatalogAndConfigTests(SimpleTestCase):
    def test_feature_is_off_unreleased_and_needs_the_studio(self):
        f = CATALOG['vstream_video']
        self.assertIs(f.default, False)
        self.assertFalse(f.released)
        self.assertFalse(f.control)
        self.assertEqual(f.requires, ('lecture_studio',))
        self.assertNotIn('vstream_video', released_keys())   # `features_sign.py sign --all` never enables it

    def test_module_row_lists_the_gate_route(self):
        self.assertIn('vstream_video', modules.MODULES)
        self.assertEqual(modules.owner_of_route('vstream-webhook'), 'vstream_video')

    def test_settings_are_empty_by_default_and_get_client_is_none(self):
        # credentials/endpoints are empty; the storage-warning thresholds are ints that default to 0 (= OFF)
        self.assertTrue(all(v in ('', 0) for v in settings.VSTREAM.values()))
        self.assertIsNone(client.get_client())

    def test_any_missing_value_means_none(self):
        for key in client.REQUIRED:
            with self.subTest(key), override_settings(VSTREAM={**FULL, key: ''}):
                self.assertIsNone(client.get_client())

    def test_the_signing_pair_is_optional(self):
        self.assertEqual(client.REQUIRED, ('API_KEY', 'LIBRARY_UUID', 'WEBHOOK_SECRET'))
        with override_settings(VSTREAM={**FULL, 'SIGNING_KEY_ID': '', 'SIGNING_SECRET': ''}):
            self.assertTrue(client.is_configured())
            self.assertIsNotNone(client.get_client())

    def test_full_config_never_prints_a_secret(self):
        with override_settings(VSTREAM=FULL):
            self.assertTrue(client.is_configured())
            c = client.get_client()   # None until PR-V2's client module exists; a Real client after
        text = repr(c) + str(c)
        for secret in ("'k'", "'s'", "'w'"):
            self.assertNotIn(secret, text)

    def test_mode_is_off_by_default(self):
        self.assertEqual(settings.VSTREAM_MODE, '')


class GateTests(_FeaturesBase, BaseAPITest):
    URL = '/api/vstream/webhook/'

    def setUp(self):
        _FeaturesBase.setUp(self)
        BaseAPITest.setUp(self)

    def test_off_is_404_for_a_stray_post(self):
        self.assertEqual(self.client.post(self.URL, {}, format='json').status_code, 404)
        self.assertEqual(self.client.post(self.URL, {}, format='json', HTTP_X_VSTREAM_SIGNATURE='t=1,v1=00').status_code,
                         404)

    def test_on_without_its_requirement_stays_404(self):
        self.write(self.signed(enabled=['vstream_video']))
        self.tick()
        self.assertEqual(self.client.post(self.URL, {}, format='json').status_code, 404)

    def test_on_but_not_configured_is_503(self):
        self.write(self.signed(enabled=['lecture_studio', 'vstream_video']))
        self.tick()
        r = self.client.post(self.URL, {}, format='json')
        self.assertEqual((r.status_code, r.json()['code']), (503, 'not_configured'))

    def test_get_is_never_served(self):
        self.write(self.signed(enabled=['lecture_studio', 'vstream_video']))
        self.tick()
        self.assertEqual(self.client.get(self.URL).status_code, 405)
