"""The per-client "Powered by Khatwa" switch: the signed `powered_by_khatwa` field (core/feature_file.py), its
verdict (core/feature_entitlements.powered_by_khatwa) and the public key on GET /api/client-config/."""
import hashlib
import io
import json
from unittest import mock

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from django.core.management import call_command

from core import feature_entitlements as fe
from core import feature_file
from core.tests_features import NOW, SLUG, _FeaturesBase

URL = '/api/client-config/'
# sha256 of the whole file the signer produced BEFORE this field existed (fixed key, fixed fields); ON must equal it.
GOLDEN_KEY = bytes(range(32))
GOLDEN_PLAIN = 'a641507edf44e4d244f8f54fe776fc092f20e328573a7532e14570d8881d5ebd'
GOLDEN_LINK = 'c03b5e551337170e39766792e8f21bf905e6acbf81a7c5282c166fc79731f01b'
LINK_20 = 'https://chat.whatsapp.com/' + 'A' * 20


class SignBytesTests(_FeaturesBase):
    def fixed(self, **extra):
        k = Ed25519PrivateKey.from_private_bytes(GOLDEN_KEY)
        return feature_file.sign(k, client='acme', version=3, issued_at=1000, expires_at=2000,
                                 enabled=['lecture_chapters'], **extra)

    def test_on_is_byte_for_byte_the_old_file(self):
        self.assertEqual(hashlib.sha256(self.fixed()).hexdigest(), GOLDEN_PLAIN)
        self.assertEqual(self.fixed(powered_by_khatwa=True), self.fixed())

    def test_on_with_link_is_unchanged_too(self):
        k = Ed25519PrivateKey.from_private_bytes(GOLDEN_KEY)
        raw = feature_file.sign(k, client='acme', version=3, issued_at=1000, expires_at=2000, enabled=['a'],
                                support_whatsapp_url=LINK_20, powered_by_khatwa=True)
        self.assertEqual(hashlib.sha256(raw).hexdigest(), GOLDEN_LINK)

    def test_off_writes_the_field(self):
        raw = self.fixed(powered_by_khatwa=False)
        self.assertNotEqual(raw, self.fixed())
        payload = feature_file.b64url_decode(json.loads(raw)['payload'])
        self.assertEqual(json.loads(payload)['powered_by_khatwa'], False)
        self.assertEqual(b'powered_by_khatwa' in feature_file.b64url_decode(json.loads(self.fixed())['payload']), False)


class PayloadTests(_FeaturesBase):
    def raw(self, **extra):
        fields = {'client': SLUG, 'version': 1, 'issued_at': NOW - 60, 'expires_at': NOW + 3600,
                  'enabled': ['lecture_chapters'], **extra}
        payload = json.dumps(fields, separators=(',', ':'), sort_keys=True).encode()
        sig = self.key.sign(feature_file.SIGNING_PREFIX + payload)
        env = {'format': feature_file.FORMAT, 'payload': feature_file.b64url_encode(payload),
               'signature': feature_file.b64url_encode(sig)}
        return json.dumps(env).encode()

    def verify(self, **extra):
        return feature_file.verify(self.raw(**extra), self.key.public_key(), client=SLUG, now=NOW)

    def test_only_literal_false_hides(self):
        self.assertIs(self.verify(powered_by_khatwa=False).powered_by_khatwa, False)

    def test_everything_else_shows_and_never_fails_the_file(self):
        for value in (True, 'false', 'False', 0, 1, None, [], {}, [False], {'a': False}, 'no', 0.0):
            with self.subTest(value=value):
                p = self.verify(powered_by_khatwa=value)
                self.assertIs(p.powered_by_khatwa, True)
                self.assertEqual((p.version, p.enabled), (1, ('lecture_chapters',)))

    def test_absent_shows(self):
        self.assertIs(self.verify().powered_by_khatwa, True)

    def test_signed_off_round_trip(self):
        raw = feature_file.sign(self.key, client=SLUG, version=1, issued_at=NOW - 60, expires_at=NOW + 3600,
                                enabled=[], powered_by_khatwa=False)
        p = feature_file.verify(raw, self.key.public_key(), client=SLUG, now=NOW)
        self.assertIs(p.powered_by_khatwa, False)


class VerdictAndEndpointTests(_FeaturesBase):
    def install(self, *, version=1, powered=True, client=SLUG, key=None, expires_at=NOW + 3600):
        self.write(feature_file.sign(key or self.key, client=client, version=version, issued_at=NOW - 60,
                                     expires_at=expires_at, enabled=[], powered_by_khatwa=powered))

    def shown(self):
        self.tick()
        return fe.powered_by_khatwa()

    def body(self):
        self.tick()
        r = self.client.get(URL)   # no credentials
        self.assertEqual(r.status_code, 200)
        return r.json()

    def test_no_file_shows(self):
        self.assertIs(self.shown(), True)
        self.assertIs(self.body()['powered_by_khatwa'], True)

    def test_not_configured_shows(self):
        self.configure(path='')
        self.assertIs(self.shown(), True)

    def test_off_file_hides_and_endpoint_says_false(self):
        self.install(powered=False)
        self.assertIs(self.shown(), False)
        self.assertIs(self.body()['powered_by_khatwa'], False)

    def test_on_file_shows(self):
        self.install(powered=True)
        self.assertIs(self.body()['powered_by_khatwa'], True)

    def test_invalid_wrong_client_and_rollback_show(self):
        self.install(version=5, powered=False)
        self.assertIs(self.shown(), False)
        self.install(version=4, powered=False)      # rolled back: not accepted
        self.assertIs(self.shown(), True)
        self.install(client='someone-else', version=9, powered=False)
        self.assertIs(self.shown(), True)
        self.write(b'not json')
        self.assertIs(self.shown(), True)
        self.install(version=10, powered=False, key=Ed25519PrivateKey.generate())   # wrong signature
        self.assertIs(self.shown(), True)

    def test_grace_keeps_value_and_past_grace_shows(self):
        self.install(version=1, powered=False, expires_at=NOW + 10)
        self.assertIs(self.shown(), False)
        self.now = NOW + 20                         # expired, inside the grace
        self.assertIs(self.shown(), False)
        self.assertIs(self.body()['powered_by_khatwa'], False)
        self.now = NOW + 10 + fe.GRACE_SECONDS      # past the grace: no accepted file
        self.assertIs(self.shown(), True)
        self.assertIs(self.body()['powered_by_khatwa'], True)

    def test_only_one_key_is_added(self):
        keys = set(self.body())
        self.assertEqual(keys - {'slug', 'brand_name', 'legal_name', 'currency', 'phone_country', 'flags',
                                 'auth_refresh_cookie'}, {'powered_by_khatwa'})

    def test_features_status_prints_it(self):
        def status():
            out = io.StringIO()
            with mock.patch('core.management.commands.features_status.time.time', return_value=NOW):
                try:
                    call_command('features_status', stdout=out)
                except SystemExit:
                    pass
            return out.getvalue()
        self.install(powered=True)
        self.assertIn('powered by: shown', status())
        self.install(version=2, powered=False)
        self.assertIn('powered by: hidden (false)', status())
