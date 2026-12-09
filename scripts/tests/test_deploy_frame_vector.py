"""The shared deploy-frame test vector (backend/core/test_vectors/deploy_frame/, see its README).

The control plane copies these files verbatim and asserts that its writer produces frame.bin byte for byte, so a
silent change to any of them must fail here: each file is pinned by sha256. The frame is then fed to deploy.sh's own
read_frame (scripts/server/tests/frame-vector.sh, which cuts the function out of deploy.sh); the throwaway-server
suite (run.sh) also runs deploy.sh's release_check on it as root on Ubuntu. No private key exists anywhere: the
test key's private half was deleted right after signing."""
import hashlib
import json
import re
import shutil
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
VECTOR = ROOT / 'backend' / 'core' / 'test_vectors' / 'deploy_frame'
DEPLOY = ROOT / 'scripts' / 'server' / 'deploy.sh'
HARNESS = ROOT / 'scripts' / 'server' / 'tests' / 'frame-vector.sh'
sys.path.insert(0, str(ROOT / 'scripts'))
import release_sign  # noqa: E402

SHA256 = {
    'allowed_signers': 'b327ea7bfd0dc1a04db93be91e5780bd874dc7a8940f1c408e63d8b137038450',
    'frame.bin': 'cfd1538df9354ed854f81dc07f52f07dc302d5b9eb504813d6e551c084484f9d',
    'release.json': 'dedc3fb1c90675bab3737cad844010da42bbd45a2299f98b98846a338f458b8c',
    'release.json.sig': '49686763aeddebce296a5fd95f15fcf0739ee78325a165b04e1434ed98c0158b',
    'test_signer.pub': '0f8c002a73265f8409049ca6de98807e938dda21939da7f2f00b0e64d850844c',
    'token.txt': 'ce74a78225e710e4387caab92e2596a7bd41d00e0ab6e3ddc24a0b14c7c2977b',
}
UNPINNED = {'README.md'}


def read(name: str) -> bytes:
    return (VECTOR / name).read_bytes()


class FrameVectorFilesTests(unittest.TestCase):
    def test_exactly_these_files(self):
        self.assertEqual(sorted(p.name for p in VECTOR.iterdir()), sorted(set(SHA256) | UNPINNED))

    def test_pinned_by_sha256(self):
        for name, digest in SHA256.items():
            with self.subTest(name):
                self.assertEqual(hashlib.sha256(read(name)).hexdigest(), digest)

    def test_readme_states_every_sha256(self):
        readme = read('README.md').decode()
        for name, digest in SHA256.items():
            with self.subTest(name):
                self.assertIn(f'{digest}  {name}', readme)

    def test_frame_layout(self):
        token, rel, sig = read('token.txt'), read('release.json'), read('release.json.sig')
        frame = token + b'\n' + str(len(rel)).encode() + b'\n' + rel + str(len(sig)).encode() + b'\n' + sig
        self.assertEqual(read('frame.bin'), frame)
        self.assertTrue(1 <= len(rel) <= 1048576 and 1 <= len(sig) <= 16384)

    def test_token(self):
        token = read('token.txt')
        self.assertEqual(len(token), 43)
        self.assertRegex(token.decode('ascii'), r'\A[A-Za-z0-9_-]{43}\Z')   # urlsafe, no newline
        self.assertRegex(token.decode('ascii'), r'\A[A-Za-z0-9._~+/=:-]{8,4096}\Z')   # deploy.sh's set_token

    def test_release_json_is_what_deploy_sh_accepts(self):
        raw = read('release.json')
        self.assertTrue(raw.endswith(b'\n'))
        self.assertNotEqual(len(raw), len(raw.decode('utf-8')), 'keeps a non-ASCII byte: L counts bytes')
        doc = json.loads(raw)
        self.assertEqual((doc['schema'], doc['version'], doc['stable']), (1, 'v1.4.0', True))
        self.assertEqual(list(doc['images']['clients']), ['sample-client'])
        apps = {'backend': doc['images']['backend'], **doc['images']['clients']['sample-client']}
        self.assertEqual(sorted(apps), ['backend', 'dashboard', 'frontend'])
        for app, image in apps.items():
            with self.subTest(app):
                self.assertRegex(image['digest'], r'^sha256:[0-9a-f]{64}$')
                repo = 'edtech-backend' if app == 'backend' else f'edtech-{app}-sample-client'
                self.assertEqual(image['image'].rsplit('/', 1)[1], repo)
                self.assertEqual(image['ref'], f'{image["image"]}@{image["digest"]}')

    def test_signature_and_test_key(self):
        sig = read('release.json.sig').decode('ascii')
        self.assertTrue(sig.startswith('-----BEGIN SSH SIGNATURE-----\n'))
        self.assertTrue(sig.endswith('-----END SSH SIGNATURE-----\n'))
        self.assertEqual(read('allowed_signers').decode(), release_sign.allowed_signers_line(VECTOR / 'test_signer.pub'))
        for name in SHA256:
            self.assertNotIn(b'PRIVATE KEY', read(name), name)
        pinned_real = ROOT / 'scripts' / 'server' / 'release-signing.pub'
        if pinned_real.exists():   # never the real release key
            self.assertNotEqual(release_sign.public_key(pinned_real), release_sign.public_key(VECTOR / 'test_signer.pub'))

    @unittest.skipUnless(shutil.which('ssh-keygen'), 'ssh-keygen not installed')
    def test_verifies_like_a_server(self):
        r = subprocess.run(['ssh-keygen', '-Y', 'verify', '-f', str(VECTOR / 'allowed_signers'), '-I', 'edtech-release',
                            '-n', 'edtech-release-v1', '-s', str(VECTOR / 'release.json.sig')],
                           input=read('release.json'), capture_output=True)
        self.assertEqual(r.returncode, 0, r.stderr)


@unittest.skipUnless(shutil.which('ssh-keygen') and shutil.which('bash'), 'needs bash and ssh-keygen')
class DeployReadFrameTests(unittest.TestCase):
    def test_deploy_sh_read_frame_returns_the_files(self):
        """deploy.sh's own read_frame on frame.bin (cut out of deploy.sh by name): exit 0, byte-identical files."""
        r = subprocess.run(['bash', str(HARNESS), str(DEPLOY), str(VECTOR)], capture_output=True, text=True,
                           timeout=120)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        for check in ('read_frame accepts frame.bin (exit 0)', 'read_frame: release.json byte-identical',
                      'read_frame: release.json.sig byte-identical',
                      "the read signature verifies with the vector's allowed_signers"):
            self.assertRegex(r.stdout, rf'(?m)^PASS  {re.escape(check)}')
        self.assertNotRegex(r.stdout, r'(?m)^FAIL')


if __name__ == '__main__':
    unittest.main()
