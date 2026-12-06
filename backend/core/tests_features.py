"""Signed feature flags (docs/FEATURE_ENTITLEMENTS.md): catalog, every fail-closed case, reload, rollback,
the 404 gate, GET /api/features/ and the dev command."""
import io
import json
import os
import tempfile
from pathlib import Path
from unittest import mock

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from django.conf import settings
from django.core.management import CommandError, call_command
from django.db import DatabaseError
from django.http import HttpResponse
from django.test import SimpleTestCase, TestCase, override_settings
from django.urls import path
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response

from core import feature_entitlements as fe
from core import feature_file
from core.features import CATALOG
from core.flags import REGISTRY
from core.models import FeatureFileState
from core.testing import BaseAPITest, Factory

SLUG = 'test-client'
NOW = 1_800_000_000


@api_view(['GET'])
@permission_classes([fe.requires_feature('lecture_chapters'), AllowAny])
def _drf_gated(request):
    return Response({'ok': True})


@api_view(['GET'])
@permission_classes([fe.requires_feature('lecture_chapters'), IsAuthenticated])
def _drf_gated_auth(request):
    return Response({'ok': True})


@fe.feature_required('lecture_chapters')
def _plain_gated(request):
    return HttpResponse('ok')


urlpatterns = [
    path('gated/', _drf_gated),
    path('gated-auth/', _drf_gated_auth),
    path('plain/', _plain_gated),
]


class CatalogTests(SimpleTestCase):
    def test_every_feature_is_off_by_default_and_described(self):
        self.assertGreaterEqual(set(CATALOG), {'interactive_questions', 'lecture_chapters', 'ai_speaking',
                                               'payment_gateway', 'suspended_mode'})
        for key, f in CATALOG.items():
            with self.subTest(key):
                self.assertIs(f.default, False)
                self.assertTrue(f.description.strip())
                self.assertEqual(key, key.lower())
                self.assertTrue(key.isidentifier())

    def test_no_feature_key_is_also_a_server_flag(self):
        self.assertFalse(set(CATALOG) & set(REGISTRY))

    def test_unknown_key_in_code_fails_loudly(self):
        with self.assertRaises(KeyError):
            fe.requires_feature('no_such_feature')  # flag-check: ignore
        with self.assertRaises(KeyError):
            fe.feature_required('no_such_feature')  # flag-check: ignore
        with self.assertRaises(KeyError):
            fe.is_feature_enabled('no_such_feature')  # flag-check: ignore


class _FeaturesBase(TestCase):
    """A temporary flags file, a dev keypair and a neutral client slug; the clock is pinned to NOW."""

    def setUp(self):
        fe.reset_cache()
        self.addCleanup(fe.reset_cache)
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name) / 'features.json'
        self.key = Ed25519PrivateKey.generate()
        self.mono = 1000.0
        patches = [
            mock.patch.object(fe, '_now', side_effect=lambda: self.now),
            mock.patch.object(fe, '_mono', side_effect=lambda: self.mono),
        ]
        self.now = NOW
        for p in patches:
            p.start()
            self.addCleanup(p.stop)
        self.configure()

    def configure(self, path=None, public_key=None, slug=SLUG):
        o = override_settings(
            FEATURES_FILE_PATH=str(self.path) if path is None else path,
            FEATURES_PUBLIC_KEY=feature_file.public_key_text(self.key.public_key()) if public_key is None else public_key,
            CLIENT={**settings.CLIENT, 'SLUG': slug},
        )
        o.enable()
        self.addCleanup(o.disable)

    def signed(self, *, enabled=('lecture_chapters',), version=1, client=SLUG, issued_at=NOW - 60,
               expires_at=NOW + 3600, key=None) -> bytes:
        return feature_file.sign(key or self.key, client=client, version=version, issued_at=issued_at,
                                 expires_at=expires_at, enabled=list(enabled))

    def write(self, data: bytes):
        tmp = self.path.with_name('.features.json.tmp')
        tmp.write_bytes(data)
        os.replace(tmp, self.path)   # atomic replace: new inode, as the control plane does

    def tick(self, seconds=fe.CACHE_SECONDS):
        self.mono += seconds

    def assertAllOff(self, log_fragment):
        with self.assertLogs('features', level='INFO') as logs:
            self.assertEqual(fe.enabled_features(), frozenset())
        self.assertTrue(any(log_fragment in line for line in logs.output), logs.output)
        self.assertTrue(any('all OFF' in line for line in logs.output), logs.output)
        for key in CATALOG:
            self.assertFalse(fe.is_feature_enabled(key))


class ValidFileTests(_FeaturesBase):
    def test_valid_file_enables_exactly_its_keys(self):
        self.write(self.signed(enabled=['lecture_chapters', 'interactive_questions']))
        self.assertEqual(fe.enabled_features(), {'lecture_chapters', 'interactive_questions'})
        self.assertTrue(fe.is_feature_enabled('lecture_chapters'))
        self.assertFalse(fe.is_feature_enabled('payment_gateway'))
        self.assertEqual(FeatureFileState.objects.get(client=SLUG).version, 1)

    def test_unknown_keys_are_ignored_and_logged_once(self):
        self.write(self.signed(enabled=['lecture_chapters', 'teleport', 'teleport']))
        with self.assertLogs('features', level='WARNING') as logs:
            self.assertEqual(fe.enabled_features(), {'lecture_chapters'})
            self.write(self.signed(enabled=['teleport'], version=2))
            self.tick()
            self.assertEqual(fe.enabled_features(), frozenset())
        self.assertEqual(sum("'teleport'" in line for line in logs.output), 1, logs.output)

    def test_state_is_logged_once_not_per_request(self):
        self.write(self.signed())
        with self.assertLogs('features', level='INFO') as logs:
            for _ in range(5):
                fe.enabled_features()
                self.tick()
        self.assertEqual(len(logs.output), 1, logs.output)
        self.assertIn('version 1 accepted', logs.output[0])


class FailClosedTests(_FeaturesBase):
    def test_not_configured(self):
        self.configure(path='')
        self.assertAllOff('FEATURES_FILE_PATH is empty')

    def test_missing_file(self):
        self.assertAllOff('is missing')

    def test_unreadable_file(self):
        self.path.mkdir()   # a missing bind-mount source becomes a directory
        self.assertAllOff('unreadable')

    def test_bad_json(self):
        self.write(b'{"format": "edtech-features/1", "payload": ')
        self.assertAllOff('bad_json')

    def test_not_an_envelope(self):
        self.write(json.dumps({'enabled': ['lecture_chapters']}).encode())
        self.assertAllOff('bad_format')

    def test_unsigned(self):
        envelope = json.loads(self.signed())
        del envelope['signature']
        self.write(json.dumps(envelope).encode())
        self.assertAllOff('unsigned')

    def test_signed_by_another_key(self):
        self.write(self.signed(key=Ed25519PrivateKey.generate()))
        self.assertAllOff('bad_signature')

    def test_payload_changed_after_signing(self):
        envelope = json.loads(self.signed(enabled=['lecture_chapters']))
        payload = json.loads(feature_file.b64url_decode(envelope['payload']))
        payload['enabled'] = list(CATALOG)
        envelope['payload'] = feature_file.b64url_encode(json.dumps(payload).encode())
        self.write(json.dumps(envelope).encode())
        self.assertAllOff('bad_signature')

    def test_signature_garbage(self):
        envelope = json.loads(self.signed())
        envelope['signature'] = 'not base64 !!'
        self.write(json.dumps(envelope).encode())
        self.assertAllOff('bad_encoding')

    def test_wrong_client_slug(self):
        self.write(self.signed(client='another-client'))
        self.assertAllOff('wrong_client')

    def test_expired(self):
        self.write(self.signed(issued_at=NOW - 7200, expires_at=NOW - 1))
        self.assertAllOff('expired')

    def test_not_yet_valid(self):
        self.write(self.signed(issued_at=NOW + 3600, expires_at=NOW + 7200))
        self.assertAllOff('not_yet_valid')

    def test_bad_payload_types(self):
        for bad in ({'version': True}, {'version': 0}, {'version': '3'}, {'enabled': 'lecture_chapters'}):
            with self.subTest(bad):
                fe.reset_cache()
                payload = {'client': SLUG, 'version': 1, 'issued_at': NOW - 1, 'expires_at': NOW + 60,
                           'enabled': ['lecture_chapters'], **bad}
                raw = json.dumps(payload).encode()
                envelope = {'format': feature_file.FORMAT, 'payload': feature_file.b64url_encode(raw),
                            'signature': feature_file.b64url_encode(self.key.sign(feature_file.SIGNING_PREFIX + raw))}
                self.write(json.dumps(envelope).encode())
                self.assertAllOff('bad_payload')

    def test_signature_without_domain_prefix_is_rejected(self):
        raw = json.dumps({'client': SLUG, 'version': 1, 'issued_at': NOW - 1, 'expires_at': NOW + 60,
                          'enabled': ['lecture_chapters']}).encode()
        envelope = {'format': feature_file.FORMAT, 'payload': feature_file.b64url_encode(raw),
                    'signature': feature_file.b64url_encode(self.key.sign(raw))}
        self.write(json.dumps(envelope).encode())
        self.assertAllOff('bad_signature')

    def test_too_large(self):
        self.write(b' ' * (feature_file.MAX_FILE_BYTES + 10))
        self.assertAllOff('too_large')

    def test_no_public_key(self):
        self.write(self.signed())
        self.configure(public_key='')
        self.assertAllOff('FEATURES_PUBLIC_KEY is empty')

    def test_bad_public_key(self):
        self.write(self.signed())
        self.configure(public_key='abc')
        self.assertAllOff('FEATURES_PUBLIC_KEY is invalid')

    def test_rollback_to_an_older_version(self):
        self.write(self.signed(version=5, enabled=['lecture_chapters']))
        self.assertEqual(fe.enabled_features(), {'lecture_chapters'})
        self.write(self.signed(version=4, enabled=['lecture_chapters', 'payment_gateway']))
        self.tick()
        self.assertAllOff('rollback')
        self.assertEqual(FeatureFileState.objects.get(client=SLUG).version, 5)

    def test_rollback_is_rejected_by_another_worker_and_after_a_restart(self):
        self.write(self.signed(version=5))
        self.assertEqual(fe.enabled_features(), {'lecture_chapters'})
        fe.reset_cache()   # a fresh process: only the database remembers version 5
        self.write(self.signed(version=3))
        self.assertAllOff('rollback')

    def test_same_version_is_accepted_again_after_a_restart(self):
        self.write(self.signed(version=5))
        fe.enabled_features()
        fe.reset_cache()
        self.assertEqual(fe.enabled_features(), {'lecture_chapters'})

    def test_database_error_fails_closed_and_retries(self):
        self.write(self.signed())
        with mock.patch.object(fe, '_accept_version', side_effect=DatabaseError('down')):
            self.assertAllOff('cannot check the flags file version')
        self.tick()
        self.assertEqual(fe.enabled_features(), {'lecture_chapters'})

    def test_unexpected_error_fails_closed(self):
        self.write(self.signed())
        with mock.patch.object(fe, '_evaluate', side_effect=RuntimeError('boom')):
            with self.assertLogs('features', level='ERROR'):
                self.assertEqual(fe.enabled_features(), frozenset())


class ReloadTests(_FeaturesBase):
    def test_new_file_is_picked_up_after_the_cache_window(self):
        self.write(self.signed(version=1, enabled=['lecture_chapters']))
        self.assertEqual(fe.enabled_features(), {'lecture_chapters'})
        self.write(self.signed(version=2, enabled=['interactive_questions']))
        self.assertEqual(fe.enabled_features(), {'lecture_chapters'})   # still inside the short cache
        self.tick()
        self.assertEqual(fe.enabled_features(), {'interactive_questions'})

    def test_removing_the_file_turns_everything_off(self):
        self.write(self.signed())
        self.assertEqual(fe.enabled_features(), {'lecture_chapters'})
        self.path.unlink()
        self.tick()
        self.assertAllOff('is missing')

    def test_unchanged_file_is_not_reread(self):
        self.write(self.signed())
        fe.enabled_features()
        with mock.patch.object(fe.feature_file, 'verify') as verify:
            for _ in range(3):
                self.tick()
                self.assertEqual(fe.enabled_features(), {'lecture_chapters'})
        verify.assert_not_called()

    def test_expiry_applies_without_a_file_change(self):
        # Past expiry an accepted file is in its grace period (tests_features_grace.py); after it, all OFF.
        self.write(self.signed(expires_at=NOW + 100))
        self.assertEqual(fe.enabled_features(), {'lecture_chapters'})
        self.now = NOW + 100 + fe.GRACE_SECONDS
        self.assertAllOff('expired')


@override_settings(ROOT_URLCONF=__name__)
class GateTests(_FeaturesBase, BaseAPITest):
    def setUp(self):
        _FeaturesBase.setUp(self)
        BaseAPITest.setUp(self)

    def test_disabled_feature_is_404_for_everyone(self):
        user = Factory.school_student()
        for url in ('/gated/', '/gated-auth/', '/plain/'):
            with self.subTest(url, who='anonymous'):
                self.assertEqual(self.client.get(url).status_code, 404)
        self.client.force_authenticate(user)
        for url in ('/gated/', '/gated-auth/', '/plain/'):
            with self.subTest(url, who='student'):
                self.assertEqual(self.client.get(url).status_code, 404)

    def test_enabled_feature_reaches_the_view_and_its_own_permissions(self):
        self.write(self.signed(enabled=['lecture_chapters']))
        self.assertEqual(self.client.get('/gated/').status_code, 200)
        self.assertEqual(self.client.get('/plain/').status_code, 200)
        self.assertEqual(self.client.get('/gated-auth/').status_code, 401)   # the feature gate adds no access


class FeaturesEndpointTests(_FeaturesBase, BaseAPITest):
    def setUp(self):
        _FeaturesBase.setUp(self)
        BaseAPITest.setUp(self)

    def test_nothing_enabled_is_an_empty_list(self):
        r = self.client.get('/api/features/')
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json(), [])
        self.assertEqual(r['Cache-Control'], 'max-age=30')

    def test_only_the_sorted_enabled_keys(self):
        self.write(self.signed(version=9, enabled=['suspended_mode', 'teleport', 'ai_speaking', 'exams']))
        r = self.client.get('/api/features/')
        self.assertEqual(r.json(), ['ai_speaking', 'exams', 'suspended_mode'])
        body = r.content.decode()
        for leak in ('version', 'signature', 'payload', 'expires', 'issued', SLUG, '9'):
            self.assertNotIn(leak, body)

    def test_a_bad_token_does_not_turn_it_into_401(self):
        self.client.credentials(HTTP_AUTHORIZATION='Bearer not-a-token')
        self.assertEqual(self.client.get('/api/features/').status_code, 200)

    def test_read_only(self):
        self.assertEqual(self.client.post('/api/features/', {}).status_code, 405)


class DevCommandTests(_FeaturesBase):
    def test_keygen_refuses_the_repository(self):
        for where in (settings.BASE_DIR, settings.BASE_DIR / 'core', settings.BASE_DIR.parent / 'some-dir'):
            with self.subTest(str(where)), self.assertRaises(CommandError):
                call_command('features_dev', 'keygen', '--out-dir', str(where), stdout=io.StringIO())

    def test_sign_refuses_the_repository(self):
        with self.assertRaises(CommandError):
            call_command('features_dev', 'sign', '--key', 'x', '--version', '1',
                         '--out', str(settings.BASE_DIR / 'features.json'), stdout=io.StringIO())

    def test_keygen_then_sign_round_trip(self):
        keys = Path(self.tmp.name) / 'keys'
        out = io.StringIO()
        call_command('features_dev', 'keygen', '--out-dir', str(keys), stdout=out)
        pem = keys / 'features-dev-ed25519.pem'
        self.assertEqual(pem.stat().st_mode & 0o777, 0o600)
        public = (keys / 'features-dev-ed25519.pub').read_text().strip()
        self.assertIn(f'FEATURES_PUBLIC_KEY={public}', out.getvalue())
        with self.assertRaises(CommandError):   # never overwrites a key
            call_command('features_dev', 'keygen', '--out-dir', str(keys), stdout=io.StringIO())

        call_command('features_dev', 'sign', '--key', str(pem), '--client', SLUG, '--version', '3',
                     '--enable', 'payment_gateway,online_sales', '--issued-at', str(NOW - 10), '--ttl', '600',
                     '--out', str(self.path), stdout=io.StringIO())
        self.configure(public_key=public)
        self.assertEqual(fe.enabled_features(), {'payment_gateway', 'online_sales'})
