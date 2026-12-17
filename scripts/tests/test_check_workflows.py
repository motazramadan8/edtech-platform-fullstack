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


class ReleaseArtifactRuleTests(unittest.TestCase):
    GOOD = (
        'jobs:\n'
        '  brand-preview:\n'
        '    steps:\n'
        '      - run: npm ci --prefix frontend && node scripts/build-brand-preview.mjs v1 out\n'
        '  manifest:\n'
        '    steps:\n'
        '      - run: python3 scripts/release.py manifest --brand-preview x --out release.json\n'
        '  publish:\n'
        '    steps:\n'
        '      - run: |\n'
        '          files=$(python3 scripts/release.py verify-artifacts --manifest m --dir d)\n'
        '          gh release create v1 release.json $files\n'
    )

    def errors(self, text, release_workflow=True):
        return check_workflows.artifact_errors('w.yml', text, release_workflow)

    def test_build_in_its_own_job_and_verified_publish_pass(self):
        self.assertEqual(self.errors(self.GOOD), [])

    def test_js_tooling_in_a_job_that_writes_release_json_is_refused(self):
        for tool in ('npm ci', 'npx vite build', 'node build.mjs', 'vite build'):
            text = self.GOOD.replace('      - run: python3 scripts/release.py manifest',
                                     f'      - run: {tool}\n      - run: python3 scripts/release.py manifest')
            with self.subTest(tool=tool):
                self.assertEqual(len(self.errors(text)), 1)
        merge = 'jobs:\n  add:\n    steps:\n      - uses: actions/setup-node@v4\n      - run: python3 scripts/release.py merge-client\n'
        self.assertEqual(len(self.errors(merge, False)), 1)

    def test_publish_without_verify_artifacts_first_is_refused(self):
        dropped = self.GOOD.replace('          files=$(python3 scripts/release.py verify-artifacts --manifest m --dir d)\n', '')
        self.assertEqual(len(self.errors(dropped)), 1)
        after = dropped + '      - run: python3 scripts/release.py verify-artifacts --manifest m --dir d\n'
        self.assertEqual(len(self.errors(after)), 1)
        self.assertEqual(self.errors(dropped, release_workflow=False), [])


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
