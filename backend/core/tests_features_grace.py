"""Effective features, the 7-day grace and the staff features-state endpoint
(docs/design/all-modules-behind-flags.md §2.2, §5.3; §7 PR 2). A valid file behaves exactly as before."""
import io
from unittest import mock

from django.core.management import call_command

from core import feature_entitlements as fe
from core.features import CATALOG, effective_keys, released_keys
from core.models import FeatureFileState
from core.testing import BaseAPITest, Factory
from core.tests_features import NOW, SLUG, _FeaturesBase

DAY = 86400
GRACE = fe.GRACE_SECONDS
STATE_URL = '/api/dashboard/features-state/'


def _status(now):
    """features_status at wall-clock `now`: (exit code, output)."""
    out = io.StringIO()
    with mock.patch('core.management.commands.features_status.time.time', return_value=now):
        try:
            call_command('features_status', stdout=out)
            code = 0
        except SystemExit as exc:
            code = exc.code
    return code, out.getvalue()


class EffectiveKeysTests(_FeaturesBase):
    def test_pure_function(self):
        self.assertEqual(effective_keys([]), frozenset())
        self.assertEqual(effective_keys(['payment_gateway']), frozenset())
        self.assertEqual(effective_keys(['payment_gateway', 'online_sales']), {'payment_gateway', 'online_sales'})
        self.assertEqual(effective_keys(['ai_speaking', 'lecture_chapters', 'teleport']), {'lecture_chapters'})

    def test_transitive_requirements(self):
        from core import features
        chain = (*features._FEATURES,
                 features.Feature('x_a', 'x', requires=('x_b',)), features.Feature('x_b', 'x', requires=('x_c',)),
                 features.Feature('x_c', 'x'))
        with mock.patch.object(features, 'CATALOG', {f.key: f for f in chain}):
            self.assertEqual(effective_keys(['x_a', 'x_b']), frozenset())
            self.assertEqual(effective_keys(['x_a', 'x_b', 'x_c']), {'x_a', 'x_b', 'x_c'})

    def test_all_file_loses_nothing(self):
        self.assertEqual(effective_keys(released_keys()), frozenset(released_keys()))

    def test_unmet_requirement_is_off_at_runtime_and_logged_once(self):
        self.write(self.signed(enabled=['payment_gateway', 'lecture_chapters']))
        with self.assertLogs('features', level='WARNING') as logs:
            self.assertEqual(fe.enabled_features(), {'lecture_chapters'})
        self.assertFalse(fe.is_feature_enabled('payment_gateway'))
        unmet = [line for line in logs.output if 'requires online_sales' in line]
        self.assertEqual(len(unmet), 1, logs.output)
        self.tick()
        with self.assertNoLogs('features', level='WARNING'):
            fe.enabled_features()

    def test_requirement_present_keeps_both(self):
        self.write(self.signed(enabled=['payment_gateway', 'online_sales']))
        self.assertEqual(fe.enabled_features(), {'payment_gateway', 'online_sales'})


class EffectiveEndpointTests(_FeaturesBase, BaseAPITest):
    def setUp(self):
        _FeaturesBase.setUp(self)
        BaseAPITest.setUp(self)

    def test_api_features_lists_effective_keys_only(self):
        self.write(self.signed(enabled=['ai_speaking', 'lecture_chapters']))
        self.assertEqual(self.client.get('/api/features/').json(), ['lecture_chapters'])

    def test_all_file_is_listed_whole(self):
        # The --all file (every released key): every key ON, as before.
        self.write(self.signed(enabled=released_keys(), expires_at=NOW + 365 * DAY))
        self.assertEqual(self.client.get('/api/features/').json(), sorted(released_keys()))
        for key in released_keys():
            self.assertTrue(fe.is_feature_enabled(key), key)


class GraceTests(_FeaturesBase):
    def accepted_then_expired(self, expires_in=100):
        self.write(self.signed(version=3, expires_at=NOW + expires_in))
        self.assertEqual(fe.enabled_features(), {'lecture_chapters'})   # accepted while valid
        self.now = NOW + expires_in

    def test_an_accepted_file_keeps_its_keys_for_seven_days_with_a_critical_line(self):
        self.accepted_then_expired()
        with self.assertLogs('features', level='CRITICAL') as logs:
            self.assertEqual(fe.enabled_features(), {'lecture_chapters'})
        self.assertIn('GRACE', logs.output[0])
        self.assertIn('every feature turns OFF at', logs.output[0])
        self.assertTrue(fe.is_feature_enabled('lecture_chapters'))
        self.now = NOW + 100 + GRACE - 1
        self.assertEqual(fe.enabled_features(), {'lecture_chapters'})
        self.now = NOW + 100 + GRACE
        self.assertAllOff('grace period is over')

    def test_critical_line_once_an_hour(self):
        self.accepted_then_expired()
        with self.assertLogs('features', level='CRITICAL') as logs:
            for _ in range(5):
                fe.enabled_features()
                self.now += 60
        self.assertEqual(len(logs.output), 1)
        self.now += fe.GRACE_ALERT_SECONDS
        with self.assertLogs('features', level='CRITICAL') as logs:
            fe.enabled_features()
        self.assertEqual(len(logs.output), 1)

    def test_grace_survives_a_restart_for_the_accepted_version(self):
        self.accepted_then_expired()
        fe.reset_cache()   # a fresh worker: re-reads the expired file, the database remembers version 3
        self.assertEqual(fe.enabled_features(), {'lecture_chapters'})
        self.assertEqual(FeatureFileState.objects.get(client=SLUG).version, 3)

    def test_an_expired_file_never_accepted_gets_no_grace(self):
        self.write(self.signed(version=1, issued_at=NOW - 7200, expires_at=NOW - 1))
        self.assertAllOff('expired')
        self.assertFalse(FeatureFileState.objects.filter(client=SLUG).exists())   # never recorded

    def test_an_expired_higher_version_is_not_newly_accepted(self):
        self.write(self.signed(version=3, expires_at=NOW + 3600))
        fe.enabled_features()
        self.write(self.signed(version=4, issued_at=NOW - 7200, expires_at=NOW - 1))
        self.tick()
        self.assertAllOff('grace period applies only to a file this server accepted')
        self.assertEqual(FeatureFileState.objects.get(client=SLUG).version, 3)

    def test_an_expired_older_version_is_a_rollback(self):
        self.write(self.signed(version=5, expires_at=NOW + 3600))
        fe.enabled_features()
        self.write(self.signed(version=4, issued_at=NOW - 7200, expires_at=NOW - 1))
        self.tick()
        self.assertAllOff('rollback')

    def test_no_grace_for_other_reasons(self):
        self.write(self.signed(version=3, expires_at=NOW + 100))
        fe.enabled_features()
        self.now = NOW + 200
        self.write(self.signed(version=3, client='another-client', issued_at=NOW - 7200, expires_at=NOW + 100))
        self.tick()
        self.assertAllOff('wrong_client')

    def test_past_grace_after_a_restart_is_off(self):
        self.accepted_then_expired()
        self.now = NOW + 100 + GRACE
        fe.reset_cache()
        self.assertAllOff('expired')


class FeaturesStatusGraceTests(_FeaturesBase):
    def test_grace_exits_4(self):
        self.write(self.signed(version=2, expires_at=NOW + 100))
        fe.enabled_features()   # the server accepted version 2
        code, text = _status(NOW + 100 + DAY)
        self.assertEqual(code, 4, text)
        self.assertIn('GRACE: expired', text)
        self.assertIn('every feature OFF on', text)

    def test_past_grace_exits_1(self):
        self.write(self.signed(version=2, expires_at=NOW + 100))
        fe.enabled_features()
        code, text = _status(NOW + 100 + GRACE)
        self.assertEqual(code, 1, text)
        self.assertIn('INVALID (expired)', text)

    def test_expired_and_never_accepted_exits_1(self):
        self.write(self.signed(version=2, issued_at=NOW - 7200, expires_at=NOW - 1))
        code, text = _status(NOW)
        self.assertEqual(code, 1, text)
        self.assertIn('INVALID (expired)', text)

    def test_status_counts_effective_keys(self):
        self.write(self.signed(enabled=['payment_gateway', 'lecture_chapters'], expires_at=NOW + 365 * DAY))
        code, text = _status(NOW)
        self.assertEqual(code, 0, text)
        self.assertIn('requires:   payment_gateway needs online_sales', text)
        self.assertIn('VALID: 1 feature(s) ON', text)


class FeaturesStateEndpointTests(_FeaturesBase, BaseAPITest):
    def setUp(self):
        _FeaturesBase.setUp(self)
        BaseAPITest.setUp(self)
        self.staff = Factory.staff(superuser=True)

    def get(self, user=None):
        if user is not None:
            self.auth(user)
        return self.client.get(STATE_URL)

    def test_staff_only(self):
        self.assertIn(self.get().status_code, (401, 403))
        self.assertEqual(self.get(Factory.school_student()).status_code, 403)
        self.assertEqual(self.get(Factory.staff()).status_code, 403)   # staff without a role
        self.assertEqual(self.get(self.staff).status_code, 200)

    def test_read_only(self):
        self.auth(self.staff)
        self.assertEqual(self.client.post(STATE_URL, {}).status_code, 405)

    def test_states(self):
        self.auth(self.staff)
        cases = [
            (365 * DAY, NOW, {'state': 'valid', 'days_left': 365}),
            (365 * DAY, NOW + 356 * DAY, {'state': 'warning', 'days_left': 9}),
            (365 * DAY, NOW + 363 * DAY, {'state': 'critical', 'days_left': 2}),
            (365 * DAY, NOW + 366 * DAY, {'state': 'grace', 'days_left': 6}),
            (365 * DAY, NOW + 365 * DAY + GRACE, {'state': 'expired', 'days_left': None}),
        ]
        for lifetime, now, want in cases:
            with self.subTest(want):
                fe.reset_cache()
                FeatureFileState.objects.all().delete()
                self.now = NOW
                self.write(self.signed(version=1, expires_at=NOW + lifetime))
                fe.enabled_features()
                self.now = now
                r = self.client.get(STATE_URL)
                self.assertEqual(r.json(), {**want, 'suspended': False, 'support_whatsapp_url': None})
                self.assertIn('no-store', r['Cache-Control'])

    def test_no_file_and_invalid(self):
        self.auth(self.staff)
        rest = {'suspended': False, 'support_whatsapp_url': None}
        self.assertEqual(self.client.get(STATE_URL).json(), {'state': 'none', 'days_left': None, **rest})
        self.write(b'not json')
        self.tick()
        self.assertEqual(self.client.get(STATE_URL).json(), {'state': 'invalid', 'days_left': None, **rest})

    def test_never_names_a_key_version_or_client(self):
        self.auth(self.staff)
        self.write(self.signed(version=7, enabled=list(released_keys()), expires_at=NOW + 30 * DAY))
        body = self.client.get(STATE_URL).content.decode()
        for secret in (*CATALOG, SLUG, '"version"', 'expires'):
            self.assertNotIn(secret, body)
