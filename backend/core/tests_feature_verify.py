"""The installer's in-image verifier (core/feature_verify.py), the key fingerprint, and the detailed health answer's
features block (control-plane phase-3 §3.6). Test keys are generated here, never committed."""
import contextlib
import hashlib
import io
import re
from pathlib import Path
from unittest import mock

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from django.test import SimpleTestCase, override_settings

from core import feature_entitlements as fe
from core import feature_file
from core import feature_verify as fv
from core.tests_features import NOW, SLUG, _FeaturesBase

INSTALLER = Path(__file__).resolve().parents[2] / 'scripts' / 'server' / 'features-install.sh'


def sign(key, *, version=5, client=SLUG, issued_at=NOW - 60, expires_at=NOW + 30 * 86400, enabled=('exams',)):
    return feature_file.sign(key, client=client, version=version, issued_at=issued_at, expires_at=expires_at,
                             enabled=list(enabled))


class FingerprintTests(SimpleTestCase):
    def test_format_is_sha256_of_the_32_raw_bytes(self):
        key = Ed25519PrivateKey.generate().public_key()
        raw = feature_file.b64url_decode(feature_file.public_key_text(key))
        self.assertEqual(len(raw), 32)
        self.assertEqual(feature_file.fingerprint(key), 'sha256:' + hashlib.sha256(raw).hexdigest())
        self.assertRegex(feature_file.fingerprint(key), r'^sha256:[0-9a-f]{64}$')

    def test_known_vector(self):
        # RFC 8032 test 1 public key (a public test vector, not a key of ours).
        key = feature_file.load_public_key('11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo')
        self.assertEqual(feature_file.fingerprint(key),
                         'sha256:' + hashlib.sha256(bytes.fromhex(
                             'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a')).hexdigest())


class DecideTests(SimpleTestCase):
    def setUp(self):
        self.key = Ed25519PrivateKey.generate()
        self.pub = self.key.public_key()

    def decide(self, raw, *, floor='0', marker='absent', installed_version=0, installed_sha256=None, now=NOW,
               client=SLUG):
        return fv.decide(raw, self.pub, client=client, now=now, floor=floor, marker=marker,
                         installed_version=installed_version, installed_sha256=installed_sha256)

    def assertRefused(self, d, reason):
        self.assertEqual((d.decision, d.reason), ('refused', reason), d)

    # ── accepted ───────────────────────────────────────────────────────────
    def test_first_install_above_floor_zero(self):
        raw = sign(self.key, version=7)
        d = self.decide(raw)
        self.assertEqual((d.decision, d.version, d.sha256), ('install', 7, hashlib.sha256(raw).hexdigest()))
        self.assertEqual(d.line(), f'install - 7 {d.sha256} - 0')

    def test_higher_than_every_floor_source(self):
        d = self.decide(sign(self.key, version=10), floor='8', marker='9', installed_version=8, installed_sha256='a' * 64)
        self.assertEqual((d.decision, d.version), ('install', 10))

    def test_equal_and_byte_identical_is_unchanged(self):
        raw = sign(self.key, version=7)
        d = self.decide(raw, floor='7', installed_version=7, installed_sha256=hashlib.sha256(raw).hexdigest())
        self.assertEqual((d.decision, d.version), ('unchanged', 7))

    def test_equal_identical_with_a_lagging_floor_file_is_unchanged(self):
        raw = sign(self.key, version=7)
        d = self.decide(raw, floor='3', installed_version=7, installed_sha256=hashlib.sha256(raw).hexdigest())
        self.assertEqual(d.decision, 'unchanged')

    def test_suspended_mode_is_reported(self):
        raw = sign(self.key, version=7, enabled=('exams', 'suspended_mode'))
        d = self.decide(raw)
        self.assertEqual((d.decision, d.suspended), ('install', True))
        self.assertTrue(d.line().endswith(' 1'))
        d = self.decide(raw, floor='7', installed_version=7, installed_sha256=hashlib.sha256(raw).hexdigest())
        self.assertEqual((d.decision, d.suspended), ('unchanged', True))
        self.assertFalse(self.decide(sign(self.key, version=8)).suspended)
        refused = self.decide(raw, floor='9')
        self.assertEqual((refused.decision, refused.suspended), ('refused', False))

    # ── the floor ──────────────────────────────────────────────────────────
    def test_older_than_the_floor_file(self):
        self.assertRefused(self.decide(sign(self.key, version=4), floor='5'), 'older_version')

    def test_older_than_the_installed_file(self):
        self.assertRefused(self.decide(sign(self.key, version=4), floor='0', installed_version=6), 'older_version')

    def test_older_than_the_marker(self):
        self.assertRefused(self.decide(sign(self.key, version=4), floor='0', marker='6'), 'older_version')

    def test_equal_version_with_other_bytes(self):
        installed = sign(self.key, version=7, enabled=('exams',))
        other = sign(self.key, version=7, enabled=('exams', 'online_sales'))
        d = self.decide(other, floor='7', installed_version=7, installed_sha256=hashlib.sha256(installed).hexdigest())
        self.assertRefused(d, 'equal_version_differs')
        self.assertEqual(d.version, 7)

    def test_equal_to_the_floor_file_with_nothing_installed(self):
        self.assertRefused(self.decide(sign(self.key, version=7), floor='7'), 'equal_version_differs')

    def test_equal_to_the_marker_is_refused(self):
        raw = sign(self.key, version=7)
        self.assertRefused(self.decide(raw, floor='0', marker='7'), 'equal_version_differs')

    def test_floor_missing_refuses_a_valid_file_and_names_the_other_sources(self):
        d = self.decide(sign(self.key, version=99), floor='missing', marker='3', installed_version=8)
        self.assertRefused(d, 'floor_missing')
        self.assertEqual(d.others, 8)
        self.assertIsNone(d.version)
        self.assertTrue(d.line().endswith(' 8 0'))

    def test_floor_missing_with_no_other_source_names_zero(self):
        d = self.decide(sign(self.key, version=99), floor='missing')
        self.assertEqual((d.reason, d.others), ('floor_missing', 0))

    def test_floor_unreadable(self):
        for bad in ('unreadable', '', 'x', '-1', '1.5', '9' * 20, str(2 ** 63), ' 5'):
            with self.subTest(bad):
                self.assertRefused(self.decide(sign(self.key, version=99), floor=bad), 'floor_unreadable')

    def test_marker_unreadable_refuses(self):
        for bad in ('unreadable', 'yes', '', str(2 ** 63)):
            with self.subTest(bad):
                self.assertRefused(self.decide(sign(self.key, version=99), marker=bad), 'marker_unreadable')

    def test_the_floor_accepts_the_largest_signed_64_bit_value(self):
        self.assertEqual(fv.parse_count(str(2 ** 63 - 1)), 2 ** 63 - 1)
        self.assertRefused(self.decide(sign(self.key, version=5), floor=str(2 ** 63 - 1)), 'older_version')

    # ── §3.6 checks on the file ────────────────────────────────────────────
    def test_junk(self):
        for raw, reason in ((b'not json', 'bad_json'), (b'{}', 'bad_format'), (b'\xff\xfe', 'bad_json'),
                            (b'{"format": "edtech-features/1"}', 'unsigned')):
            with self.subTest(raw):
                self.assertRefused(self.decide(raw), reason)

    def test_oversize(self):
        raw = b' ' * (feature_file.MAX_FILE_BYTES + 1)
        self.assertRefused(self.decide(raw), 'too_large')

    def test_another_key(self):
        self.assertRefused(self.decide(sign(Ed25519PrivateKey.generate())), 'bad_signature')

    def test_one_byte_changed(self):
        raw = bytearray(sign(self.key))
        i = raw.index(b'"signature": "') + 20
        raw[i] = ord('A') if raw[i] != ord('A') else ord('B')
        self.assertIn(self.decide(bytes(raw)).reason, ('bad_signature', 'bad_encoding'))

    def test_wrong_slug(self):
        self.assertRefused(self.decide(sign(self.key, client='another-client')), 'wrong_client')

    def test_version_below_one(self):
        self.assertRefused(self.decide(sign(self.key, version=0)), 'bad_payload')

    def test_issued_not_before_expiry(self):
        self.assertRefused(self.decide(sign(self.key, issued_at=NOW, expires_at=NOW)), 'bad_payload')

    def test_expired_even_when_newer(self):
        self.assertRefused(self.decide(sign(self.key, version=50, issued_at=NOW - 100, expires_at=NOW - 1)), 'expired')

    def test_expired_identical_file_is_not_unchanged(self):
        raw = sign(self.key, version=7, issued_at=NOW - 100, expires_at=NOW - 1)
        d = self.decide(raw, floor='7', installed_version=7, installed_sha256=hashlib.sha256(raw).hexdigest())
        self.assertRefused(d, 'expired')

    def test_issued_in_the_future(self):
        self.assertRefused(self.decide(sign(self.key, issued_at=NOW + 301, expires_at=NOW + 9999)), 'not_yet_valid')
        self.assertEqual(self.decide(sign(self.key, issued_at=NOW + 300, expires_at=NOW + 9999)).decision, 'install')


class DuplicateKeyTests(SimpleTestCase):
    """A key given twice in the envelope or the payload is refused, never "the last one wins"."""

    def setUp(self):
        self.key = Ed25519PrivateKey.generate()

    def test_duplicate_envelope_key(self):
        raw = sign(self.key)
        dup = raw.replace(b'{', b'{"format": "edtech-features/1", ', 1)
        with self.assertRaises(feature_file.FeatureFileError) as cm:
            feature_file.verify(dup, self.key.public_key(), client=SLUG, now=NOW)
        self.assertEqual(cm.exception.reason, 'bad_json')

    def test_duplicate_payload_key_even_when_signed(self):
        payload = (f'{{"client":"{SLUG}","version":5,"version":6,"issued_at":{NOW - 60},'
                   f'"expires_at":{NOW + 3600},"enabled":[]}}').encode()
        sig = self.key.sign(feature_file.SIGNING_PREFIX + payload)
        raw = ('{"format": "edtech-features/1", "payload": "%s", "signature": "%s"}' % (
            feature_file.b64url_encode(payload), feature_file.b64url_encode(sig))).encode()
        with self.assertRaises(feature_file.FeatureFileError) as cm:
            feature_file.verify(raw, self.key.public_key(), client=SLUG, now=NOW)
        self.assertEqual(cm.exception.reason, 'bad_payload')

    def test_signed_files_still_verify(self):
        payload = feature_file.verify(sign(self.key, version=8), self.key.public_key(), client=SLUG, now=NOW)
        self.assertEqual(payload.version, 8)


class InstalledVersionTests(SimpleTestCase):
    def setUp(self):
        self.key = Ed25519PrivateKey.generate()

    def test_valid_and_expired_files_count(self):
        self.assertEqual(fv.installed_version(sign(self.key, version=9), self.key.public_key(), client=SLUG), 9)
        expired = sign(self.key, version=11, issued_at=NOW - 9999, expires_at=NOW - 1)
        self.assertEqual(fv.installed_version(expired, self.key.public_key(), client=SLUG), 11)

    def test_junk_other_key_other_client_count_zero(self):
        pub = self.key.public_key()
        self.assertEqual(fv.installed_version(b'junk', pub, client=SLUG), 0)
        self.assertEqual(fv.installed_version(sign(Ed25519PrivateKey.generate(), version=9), pub, client=SLUG), 0)
        self.assertEqual(fv.installed_version(sign(self.key, version=9, client='other'), pub, client=SLUG), 0)


class CommandLineTests(SimpleTestCase):
    def setUp(self):
        self.key = Ed25519PrivateKey.generate()
        self.pub = feature_file.public_key_text(self.key.public_key())

    def run_main(self, argv, stdin: bytes):
        out = io.StringIO()
        fake_stdin = mock.Mock()
        fake_stdin.buffer = io.BytesIO(stdin)
        with mock.patch('sys.stdin', fake_stdin), contextlib.redirect_stdout(out), \
                mock.patch.object(fv.time, 'time', return_value=NOW):
            rc = fv.main(argv)
        return rc, out.getvalue()

    def check_argv(self, **kw):
        args = {'floor': '0', 'marker': 'absent', 'installed-version': '0', 'installed-sha256': '-', **kw}
        # Always the --opt=value form, as the host script does: a random base64url key starts with '-' about one
        # time in 64, and argparse would read '--public-key -abc' as a missing value (a CI flake).
        argv = ['check', f'--client={SLUG}', f'--public-key={self.pub}']
        for k, v in args.items():
            argv.append(f'--{k}={v}')
        return argv

    def test_check_prints_one_parseable_line(self):
        raw = sign(self.key, version=3)
        rc, out = self.run_main(self.check_argv(), raw)
        self.assertEqual(rc, 0)
        self.assertEqual(out, f'install - 3 {hashlib.sha256(raw).hexdigest()} - 0\n')
        # The exact pattern the host script accepts (scripts/server/features-install.sh).
        self.assertRegex(out.strip(), r'^(install|unchanged|refused) ([a-z_]+|-) ([0-9]{1,19}|-) ([0-9a-f]{64}) '
                                      r'([0-9]{1,19}|-) ([01])$')

    def test_installed_mode(self):
        rc, out = self.run_main(['installed', f'--client={SLUG}', f'--public-key={self.pub}'], sign(self.key, version=4))
        self.assertEqual((rc, out), (0, 'version 4\n'))
        rc, out = self.run_main(['installed', f'--client={SLUG}', f'--public-key={self.pub}'], b'junk')
        self.assertEqual((rc, out), (0, 'version 0\n'))

    def test_bad_public_key(self):
        rc, out = self.run_main(['installed', f'--client={SLUG}', '--public-key=nope'], b'x')
        self.assertEqual(out, 'refused bad_public_key\n')
        self.pub = 'nope'
        rc, out = self.run_main(self.check_argv(), b'x')
        self.assertTrue(out.startswith('refused bad_public_key - '), out)

    def test_a_public_key_starting_with_a_dash_in_equals_form(self):
        # About 1 key in 64 starts with "-" in base64url; the installer passes every option as --opt=value.
        while not feature_file.public_key_text(self.key.public_key()).startswith('-'):
            self.key = Ed25519PrivateKey.generate()
        self.pub = feature_file.public_key_text(self.key.public_key())
        raw = sign(self.key, version=3)
        argv = ['check', f'--client={SLUG}', f'--public-key={self.pub}', '--floor=0', '--marker=absent',
                '--installed-version=0', '--installed-sha256=-']
        rc, out = self.run_main(argv, raw)
        self.assertEqual((rc, out.split()[0]), (0, 'install'))
        rc, out = self.run_main(['installed', f'--client={SLUG}', f'--public-key={self.pub}'], raw)
        self.assertEqual(out, 'version 3\n')
        # The two-word form is exactly what breaks, so the script must never use it.
        with self.assertRaises(SystemExit), contextlib.redirect_stderr(io.StringIO()):
            self.run_main(['installed', '--client', SLUG, '--public-key', self.pub], raw)

    def test_the_installer_passes_every_verifier_option_in_equals_form(self):
        script = INSTALLER.read_text()
        calls = re.findall(r'verifier core\.feature_(?:rotation_)?verify (?:installed|check)[^)]*\)', script, re.S)
        self.assertEqual(len(calls), 3, calls)   # installed, check, and the rotation's check (P-ROT-b)
        for call in calls:
            options = re.findall(r'--[a-z0-9-]+=?', call)
            self.assertTrue(options and all(o.endswith('=') for o in options), call)

    def test_bad_arguments_exit_2(self):
        for kw in ({'installed-version': 'x'}, {'installed-sha256': 'zz'}):
            with self.subTest(kw), self.assertRaises(SystemExit) as cm, contextlib.redirect_stderr(io.StringIO()):
                self.run_main(self.check_argv(**kw), b'x')
            self.assertEqual(cm.exception.code, 2)

    def test_every_reason_has_its_own_exit_code_in_the_installer(self):
        script = INSTALLER.read_text()
        table = dict(re.findall(r'\b([a-z_]+)\) echo (\d+) ;;', script))
        from core import feature_rotation_verify as frv
        for reason in fv.REASONS + frv.REASONS + ('trust_inconsistent', 'runtime_too_old', 'rotation_unpaired',
                                                  'env_update_failed'):
            with self.subTest(reason):
                self.assertIn(reason, table)
        codes = list(table.values())
        self.assertEqual(len(codes), len(set(codes)), table)   # one code per reason
        self.assertNotIn('0', codes)


@override_settings(REDIS_URL='', HEALTH_TOKEN='h' * 40, APP_VERSION='1.2.3')
class HealthFeaturesBlockTests(_FeaturesBase):
    PUBLIC = {'HTTP_X_FORWARDED_FOR': '203.0.113.7', 'HTTP_X_REAL_IP': '203.0.113.7'}

    def detailed(self):
        resp = self.client.get('/api/health/', HTTP_X_HEALTH_TOKEN='h' * 40, **self.PUBLIC)
        self.assertEqual(resp.status_code, 200)
        return resp.json()['features']

    def test_public_answer_is_unchanged(self):
        self.write(self.signed(version=3))
        resp = self.client.get('/api/health/', **self.PUBLIC)
        self.assertEqual(resp.json(), {'status': 'ok'})

    def test_valid_file(self):
        self.write(self.signed(version=3, expires_at=NOW + 3600))
        fp = feature_file.fingerprint(self.key.public_key())
        self.assertEqual(self.detailed(), {'valid': True, 'version': 3, 'expires_at': NOW + 3600, 'suspended': False,
                                           'trusted_fingerprint': fp, 'trust_source': 'env', 'envelope': mock.ANY})

    def test_inside_the_container_too(self):
        self.write(self.signed(version=3))
        self.assertEqual(self.client.get('/api/health/').json()['features']['version'], 3)

    def test_suspended_file(self):
        self.write(self.signed(version=4, enabled=['suspended_mode']))
        self.assertIs(self.detailed()['suspended'], True)

    def test_the_host_marker_reports_suspended_even_without_a_valid_file(self):
        marker = self.path.with_name('suspended')
        marker.write_text('7\n')
        self.assertIs(self.detailed()['suspended'], True)
        self.write(self.signed(version=8))
        self.tick()
        block = self.detailed()
        self.assertEqual((block['valid'], block['suspended']), (True, True))
        marker.unlink()
        self.tick()   # core.suspension.is_suspended() is cached for CACHE_SECONDS, like the verdict
        self.assertIs(self.detailed()['suspended'], False)

    def test_no_file(self):
        self.assertEqual(self.detailed(), {'valid': False, 'version': None, 'expires_at': None, 'suspended': False,
                                           'trusted_fingerprint': feature_file.fingerprint(self.key.public_key()),
                                           'trust_source': 'env',
                                           'envelope': None})

    def test_wrongly_signed_file_reports_nothing_from_it(self):
        self.write(self.signed(version=9, key=Ed25519PrivateKey.generate(), enabled=['suspended_mode']))
        block = self.detailed()
        self.assertEqual((block['valid'], block['version'], block['suspended']), (False, None, False))

    def test_grace_reports_the_version_but_not_valid(self):
        self.write(self.signed(version=5, expires_at=NOW + 10))
        self.assertTrue(self.detailed()['valid'])
        self.now = NOW + 20
        self.tick()
        block = self.detailed()
        self.assertEqual((block['valid'], block['version'], block['expires_at']), (False, 5, NOW + 10))
        self.now = NOW + 10 + fe.GRACE_SECONDS
        self.tick()
        self.assertEqual(self.detailed()['version'], None)

    def test_no_or_bad_key_has_no_fingerprint(self):
        for key in ('', 'not-a-key'):
            with self.subTest(key):
                self.configure(public_key=key)
                fe.reset_cache()
                self.assertIsNone(self.detailed()['trusted_fingerprint'])

    def test_block_never_breaks_health(self):
        with mock.patch.object(fe, 'enabled_features', side_effect=RuntimeError('boom')), \
                self.assertLogs('features', level='ERROR'):
            resp = self.client.get('/api/health/', HTTP_X_HEALTH_TOKEN='h' * 40, **self.PUBLIC)
        self.assertEqual(resp.status_code, 200)
        self.assertFalse(resp.json()['features']['valid'])

    def test_envelope_only_behind_the_token(self):
        raw = self.signed(version=3)
        self.write(raw)
        self.assertEqual(self.detailed()['envelope'], raw.decode())
        self.assertNotIn('envelope', self.client.get('/api/health/').json()['features'])   # in-container caller
        self.assertNotIn('features', self.client.get('/api/health/', **self.PUBLIC).json())
        wrong = self.client.get('/api/health/', HTTP_X_HEALTH_TOKEN='x' * 40, **self.PUBLIC).json()
        self.assertEqual(wrong, {'status': 'ok'})

    def test_envelope_of_an_invalid_file_is_still_served_as_is(self):
        self.write(b'not a signed file')
        block = self.detailed()
        self.assertEqual((block['envelope'], block['valid']), ('not a signed file', False))

    def test_envelope_none_when_absent_oversize_or_not_utf8(self):
        self.assertIsNone(self.detailed()['envelope'])
        self.write(b' ' * (feature_file.MAX_FILE_BYTES + 1))
        self.assertIsNone(self.detailed()['envelope'])
        self.write(b'\xff\xfe')
        self.assertIsNone(self.detailed()['envelope'])

    def test_never_the_key_or_the_file(self):
        self.write(self.signed(version=3))
        body = self.client.get('/api/health/').content.decode()   # in-container: no envelope
        self.assertNotIn(feature_file.public_key_text(self.key.public_key()), body)
        self.assertNotIn('signature', body)
        self.assertNotIn('payload', body)
        with_token = self.client.get('/api/health/', HTTP_X_HEALTH_TOKEN='h' * 40, **self.PUBLIC).content.decode()
        self.assertNotIn(feature_file.public_key_text(self.key.public_key()), with_token)
