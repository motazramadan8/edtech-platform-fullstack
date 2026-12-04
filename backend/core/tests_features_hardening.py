"""PR #40 review fixes: the accepted flags-file version is written durably (an outer rollback cannot undo it), and
every parser error on the file fails closed ONCE (stored verdict: not re-parsed, not re-logged on every call)."""
import json
from unittest import mock

from django.db import transaction
from django.test import TransactionTestCase

from core import feature_entitlements as fe
from core import feature_file
from core.models import FeatureFileState
from core.tests_features import NOW, SLUG, _FeaturesBase


class DurableVersionTests(TransactionTestCase):
    def setUp(self):
        fe.reset_cache()
        self.addCleanup(fe.reset_cache)

    def test_outer_rollback_cannot_undo_the_accepted_version(self):
        with self.assertRaises(RuntimeError):
            with transaction.atomic():
                self.assertTrue(fe._accept_version(SLUG, 8))
                raise RuntimeError('the request failed after the flags file was accepted')
        self.assertEqual(FeatureFileState.objects.get(client=SLUG).version, 8)
        self.assertFalse(fe._accept_version(SLUG, 7))   # the older file is still a rollback

    def test_without_an_outer_transaction(self):
        self.assertTrue(fe._accept_version(SLUG, 3))
        self.assertTrue(fe._accept_version(SLUG, 3))
        self.assertTrue(fe._accept_version(SLUG, 4))
        self.assertFalse(fe._accept_version(SLUG, 2))
        self.assertEqual(FeatureFileState.objects.get(client=SLUG).version, 4)

    def test_outer_transaction_and_existing_row(self):
        fe._accept_version(SLUG, 2)
        with self.assertRaises(RuntimeError):
            with transaction.atomic():
                self.assertTrue(fe._accept_version(SLUG, 6))
                self.assertFalse(fe._accept_version(SLUG, 5))
                raise RuntimeError
        self.assertEqual(FeatureFileState.objects.get(client=SLUG).version, 6)


class ParserErrorTests(_FeaturesBase):
    def _signed_raw(self, payload_bytes: bytes) -> bytes:
        envelope = {'format': feature_file.FORMAT, 'payload': feature_file.b64url_encode(payload_bytes),
                    'signature': feature_file.b64url_encode(self.key.sign(feature_file.SIGNING_PREFIX + payload_bytes))}
        return json.dumps(envelope).encode()

    def _payload(self, **over) -> bytes:
        data = {'client': SLUG, 'version': 1, 'issued_at': NOW - 1, 'expires_at': NOW + 60, 'enabled': ['lecture_chapters']}
        data.update(over)
        return json.dumps(data).encode()

    def assertOffOnceAndCached(self, raw: bytes, reason: str):
        self.write(raw)
        real_verify = feature_file.verify
        with mock.patch.object(fe.feature_file, 'verify', side_effect=real_verify) as verify, \
                self.assertLogs('features', level='INFO') as logs:
            for _ in range(5):
                self.assertEqual(fe.enabled_features(), frozenset())
                self.tick()
        self.assertEqual(verify.call_count, 1, 'the same bad file must not be parsed again')
        off_lines = [line for line in logs.output if 'all OFF' in line]
        self.assertEqual(len(off_lines), 1, logs.output)
        self.assertIn(reason, off_lines[0])
        self.assertNotIn('Traceback', '\n'.join(logs.output))

    def test_huge_integer_in_the_unsigned_envelope(self):
        self.assertOffOnceAndCached(b'{"format": "edtech-features/1", "payload": ' + b'9' * 5000 + b'}', 'bad_json')

    def test_deep_nesting_in_the_unsigned_envelope(self):
        self.assertOffOnceAndCached(b'[' * 20_000 + b']' * 20_000, 'bad_json')

    def test_huge_integer_in_the_signed_payload(self):
        raw = self._payload().replace(b'"version": 1', b'"version": ' + b'7' * 5000)
        self.assertOffOnceAndCached(self._signed_raw(raw), 'bad_payload')

    def test_deep_nesting_in_the_signed_payload(self):
        raw = self._payload().replace(b'"enabled": ["lecture_chapters"]', b'"enabled": ' + b'[' * 20_000 + b']' * 20_000)
        self.assertOffOnceAndCached(self._signed_raw(raw), 'bad_payload')

    def test_version_above_bigint(self):
        self.assertOffOnceAndCached(self._signed_raw(self._payload(version=2 ** 63)), 'bad_payload')
        self.assertFalse(FeatureFileState.objects.exists())

    def test_times_above_bigint(self):
        self.assertOffOnceAndCached(self._signed_raw(self._payload(expires_at=10 ** 400)), 'bad_payload')

    def test_largest_bigint_version_is_still_accepted(self):
        self.write(self._signed_raw(self._payload(version=2 ** 63 - 1)))
        self.assertEqual(fe.enabled_features(), {'lecture_chapters'})

    def test_a_good_file_after_a_bad_one_is_read(self):
        self.write(b'[' * 20_000)
        self.assertEqual(fe.enabled_features(), frozenset())
        self.write(self.signed(version=2))
        self.tick()
        self.assertEqual(fe.enabled_features(), {'lecture_chapters'})

    def test_unexpected_error_is_a_stored_verdict(self):
        """An error nobody anticipated (here: SQLite's OverflowError, not a DatabaseError) is OFF once, not per call."""
        self.write(self.signed())
        with mock.patch.object(fe, '_accept_version', side_effect=OverflowError('int too large')) as accept, \
                self.assertLogs('features', level='INFO') as logs:
            for _ in range(5):
                self.assertEqual(fe.enabled_features(), frozenset())
                self.tick()
        self.assertEqual(accept.call_count, 1)
        self.assertEqual(sum('all OFF' in line for line in logs.output), 1, logs.output)
        self.assertIn('OverflowError', logs.output[0])
