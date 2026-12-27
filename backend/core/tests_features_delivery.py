"""Delivering the signed flags file to a server: the interim signer (scripts/features_sign.py), the operator check
(manage.py features_status), what the logs may say, and the guard that keeps private keys out of the repository.

Every key here is a throwaway generated inside the test. Nothing names a client: slugs come from clients/.
"""
import contextlib
import importlib.util
import io
import json
import os
import re
import shutil
import stat
import subprocess
import tempfile
import time
from pathlib import Path
from unittest import mock

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives.serialization import Encoding, NoEncryption, PrivateFormat
from django.conf import settings
from django.core.management import call_command
from django.test import SimpleTestCase, TestCase, override_settings

from core import feature_entitlements as fe
from core import feature_file, features
from core.features import CATALOG
from core.models import FeatureFileState

REPO = Path(settings.BASE_DIR).parent
DAY = 86400


def _load_signer():
    spec = importlib.util.spec_from_file_location('features_sign', REPO / 'scripts' / 'features_sign.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


signer = _load_signer()


def a_client() -> str:
    return signer._client_slugs()[0]


def another_client() -> str | None:
    slugs = signer._client_slugs()
    return slugs[1] if len(slugs) > 1 else None


class _TmpDir:
    def make_tmp(self) -> Path:
        tmp = tempfile.TemporaryDirectory()   # the system temp folder: never inside the checkout
        self.addCleanup(tmp.cleanup)
        return Path(tmp.name)


class SignerKeygenTests(_TmpDir, SimpleTestCase):
    def test_writes_the_key_0600_and_prints_only_the_public_key(self):
        out = self.make_tmp() / 'signing'
        stdout, stderr = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
            self.assertEqual(signer.main(['keygen', '--out', str(out)]), 0)
        key_path = out / signer.KEY_NAME
        self.assertEqual(stat.S_IMODE(key_path.stat().st_mode), 0o600)
        printed = stdout.getvalue().strip()
        self.assertRegex(printed, r'^[A-Za-z0-9_-]{43}$')                       # one line: the public key only
        self.assertEqual(stderr.getvalue(), '')
        feature_file.load_public_key(printed)                                      # usable as FEATURES_PUBLIC_KEY
        pem = key_path.read_text()
        self.assertIn('PRIVATE KEY', pem)
        body = ''.join(pem.splitlines()[1:-1])
        self.assertNotIn(body, stdout.getvalue())

    def test_refuses_to_overwrite_a_key(self):
        out = self.make_tmp()
        with contextlib.redirect_stdout(io.StringIO()):
            signer.main(['keygen', '--out', str(out)])
        before = (out / signer.KEY_NAME).read_bytes()
        err = io.StringIO()
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(err):
            self.assertEqual(signer.main(['keygen', '--out', str(out)]), 2)
        self.assertIn('refusing to overwrite', err.getvalue())
        self.assertEqual((out / signer.KEY_NAME).read_bytes(), before)

    def test_refuses_a_folder_inside_a_git_checkout(self):
        for folder in (REPO / 'backend' / 'keys', REPO / 'tmp-signing'):
            with self.subTest(folder=folder), self.assertRaisesRegex(signer.Refused, 'git checkout'):
                signer.keygen(str(folder))
            self.assertFalse(folder.exists())


    def test_a_failed_write_leaves_no_partial_key(self):
        """Review NOTE 3: a write that fails after the file is created must not block the next keygen."""
        out = self.make_tmp()
        real_fdopen = os.fdopen

        class Broken:
            def __init__(self, fd, mode):
                self.fh = real_fdopen(fd, mode)
            def __enter__(self):
                return self
            def __exit__(self, *exc):
                self.fh.close()
            def write(self, data):
                self.fh.write(data[:10])
                raise OSError(28, 'No space left on device')

        with mock.patch.object(signer.os, 'fdopen', Broken), self.assertRaises(OSError):
            signer.keygen(str(out))
        self.assertFalse((out / signer.KEY_NAME).exists(), 'a partly written key file was left behind')
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(signer.main(['keygen', '--out', str(out)]), 0)


class SignerSignTests(_TmpDir, TestCase):
    def setUp(self):
        self.dir = self.make_tmp()
        with contextlib.redirect_stdout(io.StringIO()):
            signer.main(['keygen', '--out', str(self.dir / 'key')])
        self.key = str(self.dir / 'key' / signer.KEY_NAME)
        self.pem_body = ''.join(Path(self.key).read_text().splitlines()[1:-1])
        self.public = feature_file.public_key_text(signer._load_private_key(self.key).public_key())
        self.client_slug = a_client()
        self.out = self.dir / 'signed' / 'features.json'
        fe.reset_cache()
        self.addCleanup(fe.reset_cache)

    def run_main(self, *args) -> tuple[int, str]:
        stdout, stderr = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
            code = signer.main(list(args))
        text = stdout.getvalue() + stderr.getvalue()
        self.assertNotIn(self.pem_body, text, 'the private key must never be printed')
        self.assertNotIn('PRIVATE KEY', text)
        return code, text

    def sign(self, *extra, version='1', out=None):
        return self.run_main('sign', '--key', self.key, '--client', self.client_slug, '--version', version,
                             '--out', str(out or self.out), *extra)

    def test_round_trip_through_the_server_verifier(self):
        code, text = self.sign('--enable', 'lecture_chapters', 'interactive_questions')
        self.assertEqual(code, 0, text)
        self.assertEqual(stat.S_IMODE(self.out.stat().st_mode), 0o644)
        payload = feature_file.verify(self.out.read_bytes(), feature_file.load_public_key(self.public),
                                      client=self.client_slug, now=time.time())
        self.assertEqual(payload.enabled, ('lecture_chapters', 'interactive_questions'))
        self.assertEqual(payload.version, 1)
        self.assertAlmostEqual(payload.expires_at - payload.issued_at, 365 * DAY)   # default --expires-days
        # and what the running server serves from it
        with override_settings(FEATURES_FILE_PATH=str(self.out), FEATURES_PUBLIC_KEY=self.public,
                               CLIENT={**settings.CLIENT, 'SLUG': self.client_slug}):
            self.assertEqual(fe.enabled_features(), {'lecture_chapters', 'interactive_questions'})

    def test_comma_separated_keys_and_expires_days(self):
        code, text = self.sign('--enable', 'lecture_chapters,lecture_studio', '--expires-days', '30')
        self.assertEqual(code, 0, text)
        data = feature_file.read_signed_payload(self.out.read_bytes(), feature_file.load_public_key(self.public))
        self.assertEqual(data['enabled'], ['lecture_chapters', 'lecture_studio'])
        self.assertEqual(data['expires_at'] - data['issued_at'], 30 * DAY)

    def test_refuses_unknown_keys(self):
        code, text = self.sign('--enable', 'lecture_chapters', 'not_a_feature')
        self.assertEqual(code, 2)
        self.assertIn('unknown feature key(s): not_a_feature', text)
        self.assertFalse(self.out.exists())

    def test_refuses_an_unknown_client(self):
        code, text = self.run_main('sign', '--key', self.key, '--client', 'no-such-client', '--version', '1',
                                   '--enable', 'lecture_chapters', '--out', str(self.out))
        self.assertEqual(code, 2)
        self.assertIn('unknown client', text)

    def test_refuses_a_version_not_above_the_previous_file(self):
        self.assertEqual(self.sign('--enable', 'lecture_chapters', version='5')[0], 0)
        previous = self.dir / 'previous.json'
        shutil.copy(self.out, previous)
        for version in ('4', '5'):
            with self.subTest(version=version):
                code, text = self.sign('--enable', 'lecture_chapters', '--previous', str(previous), '--force',
                                       version=version)
                self.assertEqual(code, 2)
                self.assertIn('must be higher than the previous file\'s version 5', text)
        self.assertEqual(self.sign('--enable', 'lecture_chapters', '--previous', str(previous), '--force',
                                   version='6')[0], 0)

    def test_previous_must_be_signed_with_this_key_for_this_client(self):
        other_key = self.dir / 'other.pem'
        other_key.write_bytes(Ed25519PrivateKey.generate().private_bytes(Encoding.PEM, PrivateFormat.PKCS8, NoEncryption()))
        foreign = self.dir / 'foreign.json'
        foreign.write_bytes(feature_file.sign(signer._load_private_key(str(other_key)), client=self.client_slug,
                                              version=9, issued_at=int(time.time()), expires_at=int(time.time()) + 60,
                                              enabled=[]))
        code, text = self.sign('--enable', 'lecture_chapters', '--previous', str(foreign), version='10')
        self.assertEqual(code, 2)
        self.assertIn('not a file signed with this key', text)
        self.assertNotIn(''.join(other_key.read_text().splitlines()[1:-1]), text)

    def test_all_enables_every_released_feature_and_never_suspended_mode(self):
        code, text = self.sign('--all')
        self.assertEqual(code, 0, text)
        data = feature_file.read_signed_payload(self.out.read_bytes(), feature_file.load_public_key(self.public))
        released = [f.key for f in CATALOG.values() if f.released and not f.control and not f.opt_in]
        self.assertEqual(data['enabled'], released)
        self.assertTrue(released)
        self.assertNotIn('ai_speaking', data['enabled'])   # released, but only for a client that asked for it
        self.assertNotIn('suspended_mode', data['enabled'])

    def test_all_cannot_turn_suspended_mode_on_even_if_the_registry_marks_it_released(self):
        self.assertTrue(CATALOG['suspended_mode'].control)
        # the catalog refuses a released control switch outright ...
        bad = features.Feature('suspended_mode', 'x', released=True, control=True)
        with mock.patch.object(features, '_FEATURES', (*features._FEATURES, bad)), \
                self.assertRaisesRegex(ValueError, 'control switch'):
            features._check_catalog()
        # ... and --all skips control switches even if such an entry got through
        patched = tuple(f if f.key != 'suspended_mode' else bad for f in features._FEATURES)
        with mock.patch.object(features, '_FEATURES', patched):
            self.assertNotIn('suspended_mode', features.released_keys())
            self.assertNotIn('suspended_mode', signer.enabled_keys(None, use_all=True))
        # ... and if the registry list ever returned it anyway, the signer itself refuses
        with mock.patch.object(signer, 'released_keys', return_value=['lecture_chapters', 'suspended_mode']), \
                self.assertRaisesRegex(signer.Refused, 'never enable a control switch'):
            signer.enabled_keys(None, use_all=True)

    def test_all_names_the_six_module_keys_and_never_suspended_mode(self):
        code, text = self.sign('--all')
        self.assertEqual(code, 0, text)
        enabled = feature_file.read_signed_payload(self.out.read_bytes(),
                                                   feature_file.load_public_key(self.public))['enabled']
        self.assertEqual(enabled, ['interactive_questions', 'lecture_chapters', 'lecture_studio', 'exams',
                                   'online_sales', 'parent_portal', 'student_tracking', 'student_notes', 'reports'])
        self.assertNotIn('suspended_mode', enabled)
        self.assertEqual(features.missing_requirements(enabled), {})

    def test_enable_refuses_a_feature_without_its_requirement(self):
        for key, needs in (('payment_gateway', 'online_sales'), ('ai_speaking', 'exams')):
            with self.subTest(key):
                code, text = self.sign('--enable', 'lecture_chapters', key)
                self.assertEqual(code, 2)
                self.assertIn(f'incomplete --enable: {key} requires {needs}', text)
                self.assertFalse(self.out.exists())
        code, text = self.sign('--enable', 'payment_gateway,online_sales', 'ai_speaking', 'exams')
        self.assertEqual(code, 0, text)

    def test_all_is_checked_for_completeness_too(self):
        # --all is complete by construction; if the released list ever lost a requirement, the signer refuses.
        with mock.patch.object(signer, 'released_keys', return_value=['lecture_chapters', 'payment_gateway']), \
                self.assertRaisesRegex(signer.Refused, 'payment_gateway requires online_sales'):
            signer.enabled_keys(None, use_all=True)

    def test_suspended_mode_only_by_naming_it(self):
        code, text = self.sign('--enable', 'suspended_mode')
        self.assertEqual(code, 0, text)

    def test_all_and_enable_are_exclusive(self):
        with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
            signer.main(['sign', '--key', self.key, '--client', self.client_slug, '--version', '1', '--all',
                         '--enable', 'lecture_chapters', '--out', str(self.out)])

    def key_bytes(self) -> bytes:
        return Path(self.key).read_bytes()

    def test_out_onto_the_key_file_is_refused_even_with_force(self):
        """Review NOTE 1: a mistyped --out must never overwrite the signing key."""
        before = self.key_bytes()
        link = self.dir / 'link-to-key.pem'
        link.symlink_to(self.key)
        hard = self.dir / 'hardlink-to-key.pem'
        os.link(self.key, hard)
        for out in (Path(self.key), link, hard):
            for force in ((), ('--force',)):
                with self.subTest(out=out.name, force=force):
                    code, text = self.sign('--enable', 'lecture_chapters', *force, out=out)
                    self.assertEqual(code, 2, text)
                    self.assertEqual(self.key_bytes(), before)

    def test_an_existing_out_needs_force(self):
        self.assertEqual(self.sign('--enable', 'lecture_chapters')[0], 0)
        first = self.out.read_bytes()
        code, text = self.sign('--enable', 'lecture_studio', version='2')
        self.assertEqual(code, 2)
        self.assertIn('--force', text)
        self.assertEqual(self.out.read_bytes(), first)
        code, text = self.sign('--enable', 'lecture_studio', '--force', version='2')
        self.assertEqual(code, 0, text)
        self.assertNotEqual(self.out.read_bytes(), first)

    def test_an_out_that_is_a_symlink_is_refused(self):
        victim = self.dir / 'victim.txt'
        victim.write_text('keep me')
        link = self.dir / 'out-link.json'
        link.symlink_to(victim)
        for force in ((), ('--force',)):
            with self.subTest(force=force):
                code, text = self.sign('--enable', 'lecture_chapters', *force, out=link)
                self.assertEqual(code, 2, text)
                self.assertEqual(victim.read_text(), 'keep me')

    def test_the_temp_file_never_follows_a_planted_symlink(self):
        """Review NOTE 2: the temp file is new and exclusive, so a symlink at any name in the folder is not followed."""
        victim = self.dir / 'victim.txt'
        victim.write_text('keep me')
        self.out.parent.mkdir(parents=True, exist_ok=True)
        (self.out.parent / f'.{self.out.name}.tmp').symlink_to(victim)   # the old fixed temp name
        code, text = self.sign('--enable', 'lecture_chapters')
        self.assertEqual(code, 0, text)
        self.assertEqual(victim.read_text(), 'keep me')
        self.assertEqual(stat.S_IMODE(self.out.stat().st_mode), 0o644)
        self.assertFalse(self.out.is_symlink())
        leftovers = [p.name for p in self.out.parent.iterdir() if p.name not in (self.out.name, f'.{self.out.name}.tmp')]
        self.assertEqual(leftovers, [], 'no temp file is left behind')

    def test_a_key_inside_a_git_checkout_is_refused(self):
        """Review NOTE 10: like keygen, sign never reads a key that sits inside a repository (none is created here)."""
        inside = REPO / 'backend' / 'not-a-real-key.pem'
        self.assertFalse(inside.exists())
        code, text = self.run_main('sign', '--key', str(inside), '--client', self.client_slug, '--version', '1',
                                   '--enable', 'lecture_chapters', '--out', str(self.out))
        self.assertEqual(code, 2)
        self.assertIn('git checkout', text)
        self.assertFalse(self.out.exists())

    def test_refuses_to_write_inside_the_checkout(self):
        target = REPO / 'backend' / 'features.json'
        code, text = self.sign('--enable', 'lecture_chapters', out=target)
        self.assertEqual(code, 2)
        self.assertIn('git checkout', text)
        self.assertFalse(target.exists())

    def test_a_bad_key_file_is_reported_without_its_content(self):
        junk = self.dir / 'junk.pem'
        junk.write_text('-----BEGIN PRIVATE KEY-----\nTOPSECRETMATERIAL\n-----END PRIVATE KEY-----\n')
        code, text = self.run_main('sign', '--key', str(junk), '--client', self.client_slug, '--version', '1',
                                   '--enable', 'lecture_chapters', '--out', str(self.out))
        self.assertEqual(code, 2)
        self.assertNotIn('TOPSECRETMATERIAL', text)


class FeaturesStatusTests(_TmpDir, TestCase):
    def setUp(self):
        self.key = Ed25519PrivateKey.generate()
        self.public = feature_file.public_key_text(self.key.public_key())
        self.slug = settings.CLIENT['SLUG']
        self.path = self.make_tmp() / 'features.json'
        self.now = int(time.time())

    def status(self, *args, path=None, public=None, slug=None) -> tuple[int, str]:
        out = io.StringIO()
        with override_settings(FEATURES_FILE_PATH=str(self.path) if path is None else path,
                               FEATURES_PUBLIC_KEY=self.public if public is None else public,
                               CLIENT={**settings.CLIENT, 'SLUG': slug or self.slug}), \
                mock.patch('core.management.commands.features_status.time.time', return_value=self.now):
            # the command's clock is self.now, so "in N days" and the exact warn/critical boundaries are exact
            # (a slow runner once printed "in 199 days" for self.now + 200 days)
            try:
                call_command('features_status', *args, stdout=out)
                code = 0
            except SystemExit as exc:
                code = exc.code
        text = out.getvalue()
        self.assertNotIn(self.public, text, 'no key material in the output')
        return code, text

    def write(self, *, version=3, days=200, client=None, enabled=('lecture_chapters',), key=None, issued_days_ago=0):
        self.path.write_bytes(feature_file.sign(key or self.key, client=client or self.slug, version=version,
                                                issued_at=self.now - 60 - issued_days_ago * DAY,
                                                expires_at=self.now + days * DAY, enabled=list(enabled)))

    def test_valid_file(self):
        self.write(enabled=('lecture_chapters', 'interactive_questions', 'unknown_key'))
        code, text = self.status()
        self.assertEqual(code, 0, text)
        for expected in ('present', 'signature:  valid', f"client:     '{self.slug}'", 'version:    3',
                         'enabled:    lecture_chapters, interactive_questions', '1 key(s) not in core/features.py',
                         'in 200 days', 'VALID: 2 feature(s) ON'):
            self.assertIn(expected, text)
        self.assertNotIn(self.path.read_text(), text)

    def test_status_records_nothing(self):
        self.write(version=7)
        self.status()
        self.assertFalse(FeatureFileState.objects.exists())

    def test_no_file_is_fine_unless_required(self):
        self.assertEqual(self.status()[0], 0)
        self.assertEqual(self.status('--require-file')[0], 3)
        code, text = self.status(path='')
        self.assertEqual(code, 0)
        self.assertIn('not configured', text)
        code, text = self.status(public='')   # every server today: path set by compose, no key, no file
        self.assertEqual(code, 0)
        self.assertIn('no flags file: every feature is OFF', text)

    def test_warning_under_10_days_and_critical_under_3(self):
        # The alerts decided for the control plane: 10 days (warning) and 3 days (critical); no 30-day alert.
        self.write(days=30)
        code, text = self.status()
        self.assertEqual(code, 0, text)
        self.assertIn('VALID: 1 feature(s) ON', text)
        self.write(days=10, version=4)   # exactly 10 days left: not under 10 yet
        self.assertEqual(self.status()[0], 0)
        self.write(days=9, version=5)
        code, text = self.status()
        self.assertEqual(code, 2)
        self.assertIn('WARNING: VALID but expires in', text)
        self.assertIn('(< 10)', text)
        self.write(days=2, version=6)
        code, text = self.status()
        self.assertEqual(code, 2)
        self.assertIn('CRITICAL: VALID but expires in', text)
        self.assertIn('(< 3)', text)
        self.assertNotIn('WARNING', text)
        self.assertEqual(self.status('--critical-days', '1', '--warn-days', '1')[0], 0)

    def test_unmet_requirements_are_shown_not_applied(self):
        # The signer refuses such a file; a hand-made one is shown. Applying requirements is a later change.
        self.write(enabled=('payment_gateway', 'lecture_chapters'))
        code, text = self.status()
        self.assertEqual(code, 0, text)
        self.assertIn('requires:   payment_gateway needs online_sales, which this file does not enable', text)
        self.write(enabled=('payment_gateway', 'online_sales'), version=4)
        self.assertNotIn('requires:', self.status()[1])

    def test_invalid_files_exit_1(self):
        cases = {
            'bad_signature': lambda: self.write(key=Ed25519PrivateKey.generate()),
            'wrong_client': lambda: self.write(client='some-other-client'),
            'expired': lambda: self.write(days=-1, issued_days_ago=30),
            'bad_json': lambda: self.path.write_bytes(b'{not json'),
        }
        for reason, make in cases.items():
            with self.subTest(reason=reason):
                make()
                code, text = self.status()
                self.assertEqual(code, 1, text)
                self.assertIn('INVALID', text)
                self.assertIn(reason, text)

    def test_older_version_than_accepted_exits_1(self):
        FeatureFileState.objects.create(client=self.slug, version=5)
        self.write(version=4)
        code, text = self.status()
        self.assertEqual(code, 1)
        self.assertIn('rollback', text)
        self.write(version=5)
        self.assertEqual(self.status()[0], 0)

    def test_file_without_a_public_key_exits_1(self):
        self.write()
        code, text = self.status(public='')
        self.assertEqual(code, 1)
        self.assertIn('FEATURES_PUBLIC_KEY is not set', text)

    def test_unreadable_exits_1(self):
        self.path.mkdir()
        self.assertEqual(self.status()[0], 1)


class LogHygieneTests(_TmpDir, TestCase):
    """A rejected file logs one clear line: its reason, never the file's bytes or any key material."""

    def setUp(self):
        self.key = Ed25519PrivateKey.generate()
        self.public = feature_file.public_key_text(self.key.public_key())
        self.path = self.make_tmp() / 'features.json'
        fe.reset_cache()
        self.addCleanup(fe.reset_cache)

    def logs_for(self, raw: bytes | None, public=None) -> list[str]:
        if raw is not None:
            self.path.write_bytes(raw)
        with override_settings(FEATURES_FILE_PATH=str(self.path), FEATURES_PUBLIC_KEY=self.public if public is None else public), \
                self.assertLogs('features', level='INFO') as logs:
            for _ in range(3):
                self.assertEqual(fe.enabled_features(), frozenset())
        return logs.output

    def test_rejected_files_never_echo_their_content(self):
        marker = 'SECRETMARKER'
        now = int(time.time())
        cases = {
            'bad_json': f'{{"format": "edtech-features/1", "x": "{marker}'.encode(),
            'bad_encoding': json.dumps({'format': 'edtech-features/1', 'payload': marker + '!!', 'signature': 'AA'}).encode(),
            'bad_signature': json.dumps({'format': 'edtech-features/1', 'payload': feature_file.b64url_encode(marker.encode()),
                                         'signature': feature_file.b64url_encode(b'x' * 64)}).encode(),
            'wrong_client': feature_file.sign(self.key, client=marker.lower(), version=1, issued_at=now - 1,
                                              expires_at=now + 60, enabled=[]),
        }
        for reason, raw in cases.items():
            with self.subTest(reason=reason):
                fe.reset_cache()
                output = self.logs_for(raw)
                off = [line for line in output if 'all OFF' in line]
                self.assertEqual(len(off), 1, output)          # one line, however often it is checked
                self.assertIn(reason, off[0])
                self.assertNotIn(marker, '\n'.join(output))
                self.assertNotIn(marker.lower(), '\n'.join(output))
                self.assertNotIn(self.public, '\n'.join(output))

    def test_bad_public_key_is_not_echoed(self):
        self.path.write_bytes(b'{}')
        output = self.logs_for(None, public='SECRETMARKERpublickeytext')
        self.assertNotIn('SECRETMARKER', '\n'.join(output))

    def test_missing_file_is_info_not_an_error_even_without_a_key(self):
        """Every server today: the compose file sets the path, the env has no key, the host has no file."""
        with override_settings(FEATURES_FILE_PATH=str(self.path), FEATURES_PUBLIC_KEY=''), \
                self.assertLogs('features', level='INFO') as logs:
            self.assertEqual(fe.enabled_features(), frozenset())
        self.assertEqual(len(logs.records), 1)
        self.assertEqual(logs.records[0].levelname, 'INFO')
        self.assertIn('is missing', logs.output[0])


class PrivateKeysNeverCommittedTests(SimpleTestCase):
    """.gitignore keeps every private-key file name out of the index, and no tracked file holds a private key."""

    KEY_NAMES = [
        'features-signing-ed25519.pem', 'edtech-signing/features-signing-ed25519.pem', 'backend/x.pem',
        'scripts/signing.key', 'id_ed25519', 'keys/id_ed25519.pub', 'id_rsa', 'a.p8', 'b.pkcs8', 'c.der',
        'my-private-key.txt', 'docs/signing-key.txt', 'clients/any/features.json', 'deploy/features.json',
        'features-dev-ed25519.pem',
    ]

    def setUp(self):
        if not (shutil.which('git') and (REPO / '.git').exists()):
            self.skipTest('needs a git checkout')

    def test_every_private_key_name_is_ignored(self):
        for name in self.KEY_NAMES:
            with self.subTest(name=name):
                result = subprocess.run(['git', 'check-ignore', '--no-index', '-q', name], cwd=REPO)
                self.assertEqual(result.returncode, 0, f'{name} would not be ignored by .gitignore')

    def test_the_signer_writes_a_name_that_is_ignored(self):
        name = f'anywhere/{signer.KEY_NAME}'
        self.assertEqual(subprocess.run(['git', 'check-ignore', '--no-index', '-q', name], cwd=REPO).returncode, 0)

    def test_no_tracked_file_holds_a_private_key(self):
        files = subprocess.run(['git', 'ls-files', '-z'], cwd=REPO, capture_output=True, check=True).stdout.split(b'\0')
        pem = re.compile(rb'-----BEGIN [A-Z ]*PRIVATE KEY-----\s*[A-Za-z0-9+/=\s]{40,}-----END')
        found = []
        for name in filter(None, files):
            path = REPO / os.fsdecode(name)
            if not path.is_file() or path.stat().st_size > 2_000_000:
                continue
            if pem.search(path.read_bytes()):
                found.append(os.fsdecode(name))
        self.assertEqual(found, [], 'a tracked file contains a private key')
