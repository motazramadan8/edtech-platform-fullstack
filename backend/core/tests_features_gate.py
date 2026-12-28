"""The deploy features gate and the deploy-tagged system check (docs/design/all-modules-behind-flags.md §5.2,
§7 PR 4). Read-only by design. The tests set gated_since per key; `**NONE` is a release that gates nothing."""
import io
from unittest import mock

from django.core.checks import run_checks
from django.core.management import call_command
from django.test import override_settings

from core import feature_deploy as fd
from core import features
from core.features import CATALOG, released_keys
from core.management.commands import features_gate as cmd
from core.models import FeatureFileState
from core.testing import Factory
from core.tests_features import NOW, SLUG, _FeaturesBase

DAY = 86400
KEY = 'exams'   # the first gated module (flags PR 5); its catalog entry is patched per test
# a release that gates nothing (flags PR 5, 6 and 7 gate the first three; ai_speaking came with v1.4.0)
NONE = {'exams': None, 'online_sales': None, 'student_tracking': None, 'ai_speaking': None}


def _catalog_with(**gated):
    """CATALOG with gated_since set for some keys (as a gating release's image would have)."""
    import dataclasses
    return {k: dataclasses.replace(f, gated_since=gated.get(k, f.gated_since)) for k, f in CATALOG.items()}


class _GateBase(_FeaturesBase):
    def setUp(self):
        super().setUp()
        p = mock.patch('core.feature_deploy.time.time', side_effect=lambda: self.now)
        p.start()
        self.addCleanup(p.stop)

    def gate(self, current, **gated):
        out = io.StringIO()
        with mock.patch.object(cmd, 'CATALOG', _catalog_with(**gated)):
            try:
                call_command('features_gate', '--current', current, stdout=out, stderr=out)
                code = 0
            except SystemExit as exc:
                code = exc.code
        return code, out.getvalue()

    def exam_data(self):
        Factory.assessment(title='Gate')

    def all_file(self, days=30, version=2):
        self.write(self.signed(version=version, enabled=released_keys(), expires_at=NOW + days * DAY))


class FeaturesGateCommandTests(_GateBase):
    def test_nothing_gated_passes_with_or_without_a_file(self):
        # A release that gates nothing: every server passes, whatever its file says.
        for setup in (lambda: None, lambda: self.write(b'garbage'), self.all_file):
            with self.subTest(setup):
                setup()
                code, out = self.gate('v1.1.0', **NONE)
                self.assertEqual(code, 0, out)
                self.assertIn('gates no key newly', out)
                self.assertNotIn('features_floor=', out)

    def test_first_install_passes(self):
        self.exam_data()
        code, out = self.gate('', exams='v1.3.0')
        self.assertEqual(code, 0, out)
        self.assertIn('first install', out)

    def test_newly_gated_with_data_and_no_file_is_refused(self):
        self.exam_data()
        code, out = self.gate('v1.2.0', exams='v1.3.0')
        self.assertEqual(code, 3, out)
        self.assertIn('no flags file: this release newly gates exams, and this server has data for them', out)
        self.assertIn('features_floor=v1.3.0', out)

    def test_newly_gated_without_data_passes(self):
        code, out = self.gate('v1.2.0', exams='v1.3.0')
        self.assertEqual(code, 0, out)
        self.assertIn('without data here', out)

    def test_gated_before_current_is_never_required(self):
        self.exam_data()
        code, out = self.gate('v1.3.0', exams='v1.3.0')
        self.assertEqual(code, 0, out)

    def test_invalid_file_is_refused_with_its_reason(self):
        self.exam_data()
        self.write(self.signed(client='another-client'))
        code, out = self.gate('v1.2.0', exams='v1.3.0')
        self.assertEqual(code, 3, out)
        self.assertIn('invalid (wrong_client)', out)

    def test_file_not_naming_the_key_is_refused(self):
        self.exam_data()
        self.write(self.signed(enabled=['lecture_chapters'], expires_at=NOW + 30 * DAY))
        code, out = self.gate('v1.2.0', exams='v1.3.0')
        self.assertEqual(code, 3, out)
        self.assertIn('the file does not enable exams, gated from v1.3.0', out)

    def test_under_ten_days_is_refused(self):
        self.exam_data()
        self.all_file(days=9)
        code, out = self.gate('v1.2.0', exams='v1.3.0')
        self.assertEqual(code, 3, out)
        self.assertIn('the file expires in 9 days (minimum 10', out)

    def test_grace_is_refused(self):
        self.exam_data()
        self.all_file(days=1)
        FeatureFileState.objects.create(client=SLUG, version=2)   # accepted while valid
        self.now = NOW + 2 * DAY
        code, out = self.gate('v1.2.0', exams='v1.3.0')
        self.assertEqual(code, 3, out)
        self.assertIn('grace period', out)

    def test_covering_file_passes(self):
        self.exam_data()
        self.all_file(days=30)
        code, out = self.gate('v1.2.0', exams='v1.3.0')
        self.assertEqual(code, 0, out)
        self.assertIn('covers every newly gated key with data (exams)', out)

    def test_read_only(self):
        self.exam_data()
        self.all_file(days=30, version=5)
        self.gate('v1.2.0', exams='v1.3.0')
        self.assertFalse(FeatureFileState.objects.exists())   # the version is only read, never recorded

    def test_bad_current(self):
        code, out = self.gate('1.2')
        self.assertEqual(code, 2, out)

    def test_floor_is_the_first_gating_release(self):
        with mock.patch.object(cmd, 'CATALOG', _catalog_with(exams='v1.10.0', reports='v1.9.0', online_sales='v1.11.0',
                                                          student_tracking='v1.12.0', ai_speaking='v1.13.0')):
            self.assertEqual(cmd.features_floor(), 'v1.9.0')
        with mock.patch.object(cmd, 'CATALOG', _catalog_with(**NONE)):
            self.assertEqual(cmd.features_floor(), '')   # a release that gates nothing
        self.assertEqual(cmd.features_floor(), 'v1.3.0')   # this release: exams, online_sales, student_tracking (§19)


class DeploySystemCheckTests(_GateBase):
    def errors(self, version, **gated):
        with override_settings(APP_VERSION=version), \
                mock.patch('core.checks.CATALOG', _catalog_with(**gated)):
            return [m for m in run_checks(include_deployment_checks=True, tags=['features']) if m.is_serious()]

    def test_nothing_gated_never_errors(self):
        self.exam_data()
        self.assertEqual(self.errors('v1.3.0', **NONE), [])

    def test_own_gating_release_with_data_and_no_file_errors(self):
        self.exam_data()
        errors = self.errors('v1.3.0', exams='v1.3.0')
        self.assertEqual([e.id for e in errors], ['features.E001'])
        self.assertIn('no flags file: this release newly gates exams', errors[0].msg)

    def test_no_data_passes(self):
        self.assertEqual(self.errors('v1.3.0', exams='v1.3.0'), [])

    def test_covering_file_passes(self):
        self.exam_data()
        self.all_file(days=30)
        self.assertEqual(self.errors('v1.3.0', exams='v1.3.0'), [])

    def test_another_release_is_not_this_checks_business(self):
        self.exam_data()
        self.assertEqual(self.errors('v1.4.0', exams='v1.3.0'), [])

    def test_only_with_deploy(self):
        self.exam_data()
        with override_settings(APP_VERSION='v1.3.0'), mock.patch('core.checks.CATALOG', _catalog_with(exams='v1.3.0')):
            self.assertEqual([m for m in run_checks(tags=['features']) if m.is_serious()], [])


class ModuleHasDataTests(_GateBase):
    def test_rows(self):
        self.assertFalse(fd.module_has_data('exams'))
        self.assertFalse(fd.module_has_data('reports'))   # no tables of its own
        self.exam_data()
        self.assertTrue(fd.module_has_data('exams'))

    def test_content_protection_events_are_not_student_tracking_data(self):
        # Owner decision 2026-12-08 (QUESTIONS flags PR 7 #3): the HLS download-tool refusal writes
        # download_tool_detected rows into BehaviorEvent; content protection is core (§8.1 row 2), so a server that
        # only protects content has no student_tracking data (modules.CORE_ROWS).
        from django.utils import timezone
        from tracking.models import BehaviorEvent
        from tracking.protection import DOWNLOAD_TOOL
        student = Factory.school_student()
        BehaviorEvent.objects.create(user=student, session_key='server', event_type=DOWNLOAD_TOOL,
                                     timestamp=timezone.now(), metadata={})
        self.assertFalse(fd.module_has_data('student_tracking'))
        code, out = self.gate('v1.2.0', **{**NONE, 'student_tracking': 'v1.3.0'})
        self.assertEqual(code, 0, out)   # no file needed: the gate sees no tracking data here
        BehaviorEvent.objects.create(user=student, session_key='s1', event_type='page_view', timestamp=timezone.now(),
                                     metadata={})
        self.assertTrue(fd.module_has_data('student_tracking'))
        code, out = self.gate('v1.2.0', **{**NONE, 'student_tracking': 'v1.3.0'})
        self.assertEqual(code, 3, out)


class ReleaseGatesTests(_GateBase):
    def test_which_release_gates_which_module(self):
        # Flags PR 5 gates exams, PR 6 online_sales, PR 7 student_tracking; the gate itself shipped in an earlier
        # release (§5.1 step 1). ai_speaking is new with v1.4.0, not taken away: a server without its data passes.
        self.assertEqual({k: f.gated_since for k, f in features.CATALOG.items() if f.gated_since},
                         {'exams': 'v1.3.0', 'online_sales': 'v1.3.0', 'student_tracking': 'v1.3.0', 'ai_speaking': 'v1.4.0'})
        self.assertEqual(self.gate('v1.3.1')[0], 0)
