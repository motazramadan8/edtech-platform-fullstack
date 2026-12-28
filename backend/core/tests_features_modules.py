"""Module keys in the feature catalog (docs/design/all-modules-behind-flags.md §7, PR 1): the keys and their
requirements, the catalog's own checks, nothing reads the new keys yet, and a server holding the existing
version-1 file (the three lecture features) behaves exactly as before."""
import importlib.util
import io
from pathlib import Path
from unittest import mock

from django.conf import settings
from django.core.management import call_command
from django.test import SimpleTestCase

from core import feature_entitlements as fe
from core import features
from core.features import CATALOG, missing_requirements, released_keys
from core.tests_features import NOW, _FeaturesBase
from core.testing import BaseAPITest

MODULE_KEYS = ('exams', 'online_sales', 'parent_portal', 'student_tracking', 'student_notes', 'reports')
# The version-1 file of the deployed server: the three released lecture features, nothing else.
V1_FILE_KEYS = ('interactive_questions', 'lecture_chapters', 'lecture_studio')
DAY = 86400


def _flags_script():
    spec = importlib.util.spec_from_file_location('flags_script', Path(settings.BASE_DIR).parent / 'scripts' / 'flags.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class ModuleKeysTests(SimpleTestCase):
    def test_the_six_module_keys_are_released_product_features(self):
        for key in MODULE_KEYS:
            with self.subTest(key):
                f = CATALOG[key]
                self.assertTrue(f.released)
                self.assertFalse(f.control)
                self.assertIs(f.default, False)
                self.assertEqual(f.requires, ())
                self.assertIn(key, released_keys())

    def test_requirements(self):
        self.assertEqual(CATALOG['payment_gateway'].requires, ('online_sales',))
        self.assertEqual(CATALOG['ai_speaking'].requires, ('exams',))
        self.assertEqual(CATALOG['vstream_video'].requires, ('lecture_studio',))
        self.assertEqual({k for k, f in CATALOG.items() if f.requires},
                         {'payment_gateway', 'ai_speaking', 'vstream_video'})

    def test_suspended_mode_stays_a_control_switch_outside_all(self):
        f = CATALOG['suspended_mode']
        self.assertTrue(f.control)
        self.assertFalse(f.released)
        self.assertEqual(f.requires, ())
        self.assertNotIn('suspended_mode', released_keys())

    def test_ai_speaking_is_released_but_only_by_name(self):
        f = CATALOG['ai_speaking']
        self.assertEqual((f.released, f.opt_in, f.default), (True, True, False))
        self.assertNotIn('ai_speaking', released_keys())
        self.assertEqual([k for k, f in CATALOG.items() if f.opt_in], ['ai_speaking'])

    def test_released_keys_are_complete(self):
        # --all signs released_keys(): it must never enable a feature without its requirements.
        self.assertEqual(missing_requirements(released_keys()), {})

    def test_gated_modules(self):
        # One entry per gating PR (docs/design/all-modules-behind-flags.md §8); the release value is QUESTIONS §19.
        self.assertEqual({k: f.gated_since for k, f in CATALOG.items() if f.gated_since},
                         {'exams': 'v1.3.0', 'online_sales': 'v1.3.0', 'student_tracking': 'v1.3.0', 'ai_speaking': 'v1.4.0'})

    def test_missing_requirements(self):
        self.assertEqual(missing_requirements([]), {})
        self.assertEqual(missing_requirements(['payment_gateway']), {'payment_gateway': ['online_sales']})
        self.assertEqual(missing_requirements(['payment_gateway', 'online_sales']), {})
        self.assertEqual(missing_requirements(['ai_speaking', 'payment_gateway', 'teleport']),
                         {'ai_speaking': ['exams'], 'payment_gateway': ['online_sales']})


class CatalogChecksTests(SimpleTestCase):
    """The catalog refuses, at import time, requirements that could let a file enable a feature without its base."""

    def test_opt_in_needs_released_and_nothing_in_all_needs_it(self):
        self.refused(features.Feature('x_feature', 'x', opt_in=True), message='opt_in')
        self.refused(features.Feature('x_feature', 'x', released=True, requires=('ai_speaking',)), message='opt-in feature')

    def refused(self, *extra, replace=None, message):
        base = tuple(replace(f) if replace else f for f in features._FEATURES)
        with mock.patch.object(features, '_FEATURES', (*base, *extra)), self.assertRaisesRegex(ValueError, message):
            features._check_catalog()

    def test_the_real_catalog_passes(self):
        features._check_catalog()

    def test_unknown_requirement(self):
        self.refused(features.Feature('x_feature', 'x', requires=('no_such_feature',)), message='requires unknown')

    def test_requires_itself(self):
        self.refused(features.Feature('x_feature', 'x', requires=('x_feature',)), message='requires itself')

    def test_cycle(self):
        self.refused(features.Feature('x_one', 'x', requires=('x_two',)),
                     features.Feature('x_two', 'x', requires=('x_one',)), message='cycle: x_one -> x_two -> x_one')

    def test_control_switch_cannot_require(self):
        self.refused(replace=lambda f: features.Feature(f.key, f.description, control=True, requires=('exams',))
                     if f.key == 'suspended_mode' else f, message='control switch: it cannot require')

    def test_cannot_require_a_control_switch(self):
        self.refused(features.Feature('x_feature', 'x', requires=('suspended_mode',)),
                     message='cannot require a control switch')

    def test_released_cannot_require_unreleased(self):
        self.refused(features.Feature('x_feature', 'x', released=True, requires=('payment_gateway',)),
                     message='released feature .x_feature. requires an unreleased feature')

    def test_gated_since_must_be_a_version(self):
        for bad in ('1.2.0', 'v1.2', 'next', 'v01.2.3'):
            with self.subTest(bad):
                self.refused(features.Feature('x_feature', 'x', gated_since=bad), message='gated_since')
        with mock.patch.object(features, '_FEATURES',
                               (*features._FEATURES, features.Feature('x_feature', 'x', gated_since='v1.2.0'))):
            features._check_catalog()


class OnlyGatedModuleKeysAreReadTests(SimpleTestCase):
    def test_no_code_checks_a_module_key_before_its_gating_pr(self):
        # A key is read only from the PR that gates it (gated_since set): reading it earlier would switch the module
        # off on a server whose file predates the key (Captain's version-1 file).
        gated = {k for k, f in CATALOG.items() if f.gated_since}
        script = _flags_script()
        readers = [(str(path.relative_to(script.REPO)), key[1]) for path, _, key in script.usages()
                   if isinstance(key, tuple) and key[1] in MODULE_KEYS and key[1] not in gated]
        self.assertEqual(readers, [])


class VersionOneFileUnchangedTests(_FeaturesBase, BaseAPITest):
    """A server holding the existing version-1 file (the three lecture features, 365 days) sees exactly what it saw
    before the module keys existed."""

    def setUp(self):
        _FeaturesBase.setUp(self)
        BaseAPITest.setUp(self)
        self.write(self.signed(version=1, enabled=V1_FILE_KEYS, expires_at=NOW + 365 * DAY))

    def test_api_features_lists_exactly_the_three_keys(self):
        r = self.client.get('/api/features/')
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json(), sorted(V1_FILE_KEYS))

    def test_every_module_key_is_off_and_the_three_are_on(self):
        # Exams, online_sales and student_tracking included: a server keeping the version-1 file past their gate
        # loses them (QUESTIONS §19 — the deploy's features_gate refuses that release until a version-2 --all file
        # is installed).
        self.assertEqual(fe.enabled_features(), frozenset(V1_FILE_KEYS))
        for key in MODULE_KEYS:
            self.assertFalse(fe.is_feature_enabled(key), key)

    def test_features_status_is_valid_with_no_requirement_line_or_warning(self):
        out = io.StringIO()
        with mock.patch('core.management.commands.features_status.time.time', return_value=NOW):
            call_command('features_status', stdout=out)   # exit 0: no SystemExit
        text = out.getvalue()
        self.assertIn('enabled:    interactive_questions, lecture_chapters, lecture_studio', text)
        self.assertIn('VALID: 3 feature(s) ON', text)
        for absent in ('requires:', 'WARNING', 'CRITICAL', 'ignored'):
            self.assertNotIn(absent, text)

    def test_a_file_naming_the_module_keys_is_read_as_before_by_the_runtime(self):
        # A version-2 --all file: the runtime lists the new keys too.
        self.write(self.signed(version=2, enabled=(*V1_FILE_KEYS, *MODULE_KEYS), expires_at=NOW + 365 * DAY))
        self.tick()
        self.assertEqual(self.client.get('/api/features/').json(), sorted((*V1_FILE_KEYS, *MODULE_KEYS)))
