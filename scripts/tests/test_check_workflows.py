"""Tests for the release signing key rule of scripts/check-workflows.py (P10)."""
import importlib.util
import sys
import unittest
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SCRIPTS))
_spec = importlib.util.spec_from_file_location('check_workflows', SCRIPTS / 'check-workflows.py')
check_workflows = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(check_workflows)

SIGN_JOB = '''on: push
jobs:
  sign:
    runs-on: ubuntu-latest
    environment: release
    permissions:
      contents: read
    steps:
      - env:
          RELEASE_SIGNING_KEY: ${{ secrets.RELEASE_SIGNING_KEY }}
        run: python3 scripts/release_sign.py sign
  publish:
    permissions:
      contents: write
    steps:
      - env:
          GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}
        run: true
'''


class SigningSecretRuleTests(unittest.TestCase):
    def errors(self, text):
        return check_workflows.secret_errors('w.yml', text)

    def test_signing_key_in_the_release_environment_job_is_allowed(self):
        self.assertEqual(self.errors(SIGN_JOB), [])

    def test_signing_key_in_another_job_is_refused(self):
        text = SIGN_JOB.replace('GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}', 'K: ${{ secrets.RELEASE_SIGNING_KEY }}')
        self.assertEqual(len(self.errors(text)), 1)
        self.assertIn('outside a job with environment: release', self.errors(text)[0])

    def test_signing_key_without_the_environment_is_refused(self):
        self.assertEqual(len(self.errors(SIGN_JOB.replace('    environment: release\n', ''))), 1)

    def test_release_environment_job_cannot_write(self):
        text = SIGN_JOB.replace('      contents: read\n    steps', '      contents: write\n    steps', 1)
        self.assertTrue(any('must not have a write permission' in e for e in self.errors(text)))

    def test_other_secrets_are_still_refused(self):
        text = SIGN_JOB.replace('secrets.RELEASE_SIGNING_KEY', 'secrets.SERVER_SSH')
        self.assertTrue(any('a secret other than GITHUB_TOKEN' in e for e in self.errors(text)))

    def test_indirect_secret_access_is_refused(self):
        for bad in ("X: ${{ secrets['RELEASE_SIGNING_KEY'] }}", 'X: ${{ toJSON(secrets) }}', 'X: ${{ toJson( secrets ) }}'):
            text = SIGN_JOB.replace('GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}', bad)
            self.assertTrue(self.errors(text), bad)
        called = 'on: push\njobs:\n  call:\n    uses: ./.github/workflows/x.yml\n    secrets: inherit\n'
        self.assertTrue(any('secrets: inherit' in e for e in self.errors(called)))

    def test_signing_job_needs_an_explicit_read_only_permissions_block(self):
        no_block = SIGN_JOB.replace('    permissions:\n      contents: read\n    steps:\n      - env:\n          RELEASE',
                                    '    steps:\n      - env:\n          RELEASE', 1)
        self.assertNotEqual(no_block, SIGN_JOB)
        self.assertTrue(any('explicit read-only permissions' in e for e in self.errors(no_block)))
        write_all = SIGN_JOB.replace('    permissions:\n      contents: read\n    steps:\n      - env:\n          RELEASE',
                                     '    permissions: write-all\n    steps:\n      - env:\n          RELEASE', 1)
        self.assertTrue(self.errors(write_all))

    def test_repository_workflows_pass(self):
        for path in sorted((SCRIPTS.parent / '.github/workflows').glob('*.yml')):
            self.assertEqual(self.errors(path.read_text()), [], path.name)


if __name__ == '__main__':
    unittest.main()
