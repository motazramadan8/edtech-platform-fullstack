"""Test runner: the suite runs as a server with the `--all` file does (docs/design/all-modules-behind-flags.md §5.4).

With no flags file configured (FEATURES_FILE_PATH and FEATURES_PUBLIC_KEY both empty, the test default), every module key that a release
already gates (`gated_since` set) counts as ON, so the existing tests keep exercising the module as Captain sees it.
Nothing changes when a test configures a flags file (the features tests do): the real file decides. A test that
needs a module OFF says so with `interactive.testing.features(...)`, which replaces the answer for its block.
Test-only: never a setting, never used by a running server.
"""
from django.conf import settings
from django.test.runner import DiscoverRunner, ParallelTestSuite

from core import feature_entitlements as fe
from core.features import CATALOG


def _with_gated_modules_on(real):
    gated = frozenset(k for k, f in CATALOG.items() if f.gated_since and not f.opt_in)

    def enabled_features():
        found = real()
        if getattr(settings, 'FEATURES_FILE_PATH', '') or getattr(settings, 'FEATURES_PUBLIC_KEY', ''):
            return found   # a test configured the flags file: the file decides
        return found | gated
    enabled_features.__wrapped__ = real
    return enabled_features


def install():
    if not hasattr(fe.enabled_features, '__wrapped__'):
        fe.enabled_features = _with_gated_modules_on(fe.enabled_features)


def uninstall():
    fe.enabled_features = getattr(fe.enabled_features, '__wrapped__', fe.enabled_features)


def _worker_setup(*_args):
    install()


class _Suite(ParallelTestSuite):
    """`--parallel` workers are fresh processes: each installs the same answer before running tests."""
    process_setup = _worker_setup   # Django calls `process_setup.__func__(*process_setup_args)` in each worker


class Runner(DiscoverRunner):
    parallel_test_suite = _Suite

    def setup_test_environment(self, **kwargs):
        super().setup_test_environment(**kwargs)
        install()

    def teardown_test_environment(self, **kwargs):
        uninstall()
        super().teardown_test_environment(**kwargs)
