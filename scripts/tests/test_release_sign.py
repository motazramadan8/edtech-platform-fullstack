"""Tests for scripts/release_sign.py (P10): throwaway Ed25519 keys made here, never the real release key."""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / 'scripts' / 'release_sign.py'
HAVE_SSH_KEYGEN = shutil.which('ssh-keygen') is not None


def keygen(directory: Path, name: str) -> tuple[Path, Path]:
    key = directory / name
    subprocess.run(['ssh-keygen', '-q', '-t', 'ed25519', '-N', '', '-C', 'edtech-release', '-f', str(key)], check=True)
    return key, key.with_suffix('.pub')


@unittest.skipUnless(HAVE_SSH_KEYGEN, 'ssh-keygen not installed')
class ReleaseSignTests(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp(prefix='release-sign-test.'))
        self.addCleanup(shutil.rmtree, self.dir, True)
        self.tmp = self.dir / 'tmp'
        self.tmp.mkdir()
        self.key, self.pub = keygen(self.dir, 'k')
        self.other, self.other_pub = keygen(self.dir, 'x')
        self.manifest = self.dir / 'release.json'
        self.manifest.write_text(json.dumps({'schema': 1, 'version': 'v1.2.3', 'stable': True,
                                             'images': {'backend': {'digest': 'sha256:' + 'a' * 64}}}, indent=2) + '\n')
        self.sig = self.dir / 'release.json.sig'

    def run_script(self, *args, key: Path | None = None):
        env = {k: v for k, v in os.environ.items() if k != 'RELEASE_SIGNING_KEY'}
        env['TMPDIR'] = str(self.tmp)
        if key is not None:
            env['RELEASE_SIGNING_KEY'] = key.read_text()
        return subprocess.run([sys.executable, str(SCRIPT), *args], env=env, capture_output=True, text=True)

    def sign(self, key=None, version='v1.2.3', pub=None):
        return self.run_script('sign', '--manifest', str(self.manifest), '--public-key', str(pub or self.pub),
                               '--version', version, '--out', str(self.sig), key=key)

    def verify(self, pub=None):
        return self.run_script('verify', '--manifest', str(self.manifest), '--signature', str(self.sig),
                               '--public-key', str(pub or self.pub))

    def test_sign_then_verify_like_a_server(self):
        r = self.sign(key=self.key)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertTrue(self.sig.read_text().startswith('-----BEGIN SSH SIGNATURE-----\n'))
        self.assertEqual(self.verify().returncode, 0)
        # The server's own check: allowed_signers as edtech-ops-setup.sh writes it, identity + namespace fixed.
        signers = self.dir / 'release_signers'
        signers.write_text(self.run_script('allowed-signers', '--public-key', str(self.pub)).stdout)
        self.assertRegex(signers.read_text(), r'^edtech-release namespaces="edtech-release-v1" ssh-ed25519 \S+\n$')
        ok = subprocess.run(['ssh-keygen', '-Y', 'verify', '-f', str(signers), '-I', 'edtech-release',
                             '-n', 'edtech-release-v1', '-s', str(self.sig)], input=self.manifest.read_bytes(),
                            capture_output=True)
        self.assertEqual(ok.returncode, 0, ok.stderr)

    def test_no_key_file_left_behind(self):
        self.assertEqual(self.sign(key=self.key).returncode, 0)
        self.assertEqual(list(self.tmp.iterdir()), [])

    def test_missing_secret_signs_nothing(self):
        r = self.sign(key=None)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('RELEASE_SIGNING_KEY is empty', r.stderr)
        self.assertFalse(self.sig.exists())

    def test_key_that_does_not_match_the_committed_public_key(self):
        r = self.sign(key=self.other)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('does not match', r.stderr)
        self.assertFalse(self.sig.exists())
        self.assertEqual(list(self.tmp.iterdir()), [])

    def test_wrong_version_is_not_signed(self):
        r = self.sign(key=self.key, version='v1.2.4')
        self.assertNotEqual(r.returncode, 0)
        self.assertFalse(self.sig.exists())

    def test_missing_public_key_file(self):
        r = self.sign(key=self.key, pub=self.dir / 'absent.pub')
        self.assertNotEqual(r.returncode, 0)
        self.assertFalse(self.sig.exists())

    def test_verify_refuses_a_tampered_manifest(self):
        self.assertEqual(self.sign(key=self.key).returncode, 0)
        self.manifest.write_text(self.manifest.read_text().replace('v1.2.3', 'v1.2.4'))
        self.assertNotEqual(self.verify().returncode, 0)

    def test_verify_refuses_another_key(self):
        self.assertEqual(self.sign(key=self.key).returncode, 0)
        self.assertNotEqual(self.verify(pub=self.other_pub).returncode, 0)

    def test_verify_refuses_another_namespace(self):
        r = subprocess.run(['ssh-keygen', '-Y', 'sign', '-f', str(self.key), '-n', 'file'],
                           input=self.manifest.read_bytes(), capture_output=True)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.sig.write_bytes(r.stdout)
        self.assertNotEqual(self.verify().returncode, 0)

    def test_public_key_file_must_be_one_ed25519_line(self):
        bad = self.dir / 'bad.pub'
        bad.write_text(self.pub.read_text() * 2)
        r = self.run_script('allowed-signers', '--public-key', str(bad))
        self.assertNotEqual(r.returncode, 0)


if __name__ == '__main__':
    unittest.main()


@unittest.skipUnless(HAVE_SSH_KEYGEN, 'ssh-keygen not installed')
class MergeClientVerifiesTheSignedReleaseTests(unittest.TestCase):
    """build-client: release.py merge-client verifies a signed release's existing release.json before merging."""

    def setUp(self):
        self.dir = Path(tempfile.mkdtemp(prefix='merge-client-test.'))
        self.addCleanup(shutil.rmtree, self.dir, True)
        self.key, self.pub = keygen(self.dir, 'k')
        sha = 'a' * 40
        self.manifest = self.dir / 'release.json'
        self.manifest.write_text(json.dumps({
            'schema': 1, 'version': 'v1.2.3', 'stable': True, 'git_sha': sha,
            'images': {'backend': {'digest': 'sha256:' + '1' * 64}, 'clients': {}},
            'skipped_clients': [{'client': 'zz-test', 'reason': 'no apiOrigin'}]}, indent=2) + '\n')
        self.sig = self.dir / 'release.json.sig'
        r = subprocess.run(['ssh-keygen', '-Y', 'sign', '-f', str(self.key), '-n', 'edtech-release-v1'],
                           input=self.manifest.read_bytes(), capture_output=True)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.sig.write_bytes(r.stdout)
        self.plan = self.dir / 'plan.json'
        self.plan.write_text(json.dumps({'version': 'v1.2.3', 'git_sha': sha, 'tags': ['v1.2.3', sha], 'images': [
            {'id': f'{app}-zz-test', 'app': app, 'client': 'zz-test', 'image': f'ghcr.io/x/edtech-{app}-zz-test'}
            for app in ('frontend', 'dashboard')]}))
        self.images = self.dir / 'images'
        self.images.mkdir()
        for n, app in enumerate(('frontend', 'dashboard'), 2):
            (self.images / f'{app}.json').write_text(json.dumps(
                {'id': f'{app}-zz-test', 'digest': 'sha256:' + str(n) * 64, 'version': 'v1.2.3', 'git_sha': sha}))
        self.out = self.dir / 'merged.json'

    def merge(self, *extra):
        return subprocess.run([sys.executable, str(ROOT / 'scripts' / 'release.py'), 'merge-client',
                               '--manifest', str(self.manifest), '--plan', str(self.plan), '--images', str(self.images),
                               '--out', str(self.out), *extra], capture_output=True, text=True)

    def test_a_verified_release_is_merged(self):
        r = self.merge('--signature', str(self.sig), '--public-key', str(self.pub))
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn('zz-test', json.loads(self.out.read_text())['images']['clients'])

    def test_a_tampered_release_is_refused(self):
        self.manifest.write_text(self.manifest.read_text().replace('"stable": true', '"stable": false'))
        r = self.merge('--signature', str(self.sig), '--public-key', str(self.pub))
        self.assertNotEqual(r.returncode, 0)
        self.assertFalse(self.out.exists())

    def test_a_signed_release_without_its_signature_is_refused(self):
        r = self.merge('--signature', str(self.dir / 'absent.sig'), '--public-key', str(self.pub))
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('no release.json.sig', r.stderr)
        self.assertFalse(self.out.exists())

    def test_another_key_is_refused(self):
        _, other_pub = keygen(self.dir, 'x')
        r = self.merge('--signature', str(self.sig), '--public-key', str(other_pub))
        self.assertNotEqual(r.returncode, 0)
        self.assertFalse(self.out.exists())

    def test_unsigned_release_merges_as_before(self):
        self.assertEqual(self.merge().returncode, 0)
