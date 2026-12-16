"""scripts/check-onboard-pr.py: an onboarding PR adds exactly one new client folder, as new_client.py writes it."""
import importlib.util
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
EXAMPLE = ROOT / 'scripts' / 'tests' / 'brand' / 'example'
SLUG = 'example-academy'

spec = importlib.util.spec_from_file_location('check_onboard_pr', ROOT / 'scripts' / 'check-onboard-pr.py')
guard = importlib.util.module_from_spec(spec)
spec.loader.exec_module(guard)


def git(repo, *args):
    return subprocess.run(['git', '-C', str(repo), *args], check=True, capture_output=True, text=True).stdout.strip()


class OnboardGuardTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.repo = Path(tmp.name) / 'repo'
        (self.repo / 'clients' / 'existing-client').mkdir(parents=True)
        (self.repo / 'clients' / 'existing-client' / 'brand.ts').write_text('// hand-made\n')
        (self.repo / 'README.md').write_text('base\n')
        git(self.repo.parent, 'init', '-q', '-b', 'main', str(self.repo))
        git(self.repo, 'config', 'user.email', 'ci@example.invalid')
        git(self.repo, 'config', 'user.name', 'ci')
        git(self.repo, 'add', '-A')
        git(self.repo, 'commit', '-q', '-m', 'base')
        self.base = git(self.repo, 'rev-parse', 'HEAD')
        git(self.repo, 'checkout', '-q', '-b', 'onboard')
        src = Path(tmp.name) / 'src'
        shutil.copytree(EXAMPLE, src)
        (src / 'landing.json').unlink(missing_ok=True)  # the wizard sends no landing content yet (owner 13:36)
        subprocess.run([sys.executable, str(ROOT / 'scripts' / 'new_client.py'), SLUG, '--from', str(src),
                        '--clients-dir', str(self.repo / 'clients')], check=True, capture_output=True)
        self.folder = self.repo / 'clients' / SLUG

    def commit(self):
        git(self.repo, 'add', '-A')
        git(self.repo, 'commit', '-q', '--allow-empty', '-m', 'head')
        return guard.check(self.repo, self.base, git(self.repo, 'rev-parse', 'HEAD'))

    def assert_refused(self, fragment):
        problems = self.commit()
        self.assertTrue(any(fragment in p for p in problems), problems)

    def test_a_generated_folder_passes(self):
        self.assertEqual(self.commit(), [])

    def test_a_change_outside_the_folder_is_refused(self):
        (self.repo / 'README.md').write_text('changed\n')
        self.assert_refused('README.md: outside clients/<slug>/')

    def test_a_workflow_or_checker_change_is_refused(self):
        (self.repo / '.github' / 'workflows').mkdir(parents=True)
        (self.repo / '.github' / 'workflows' / 'x.yml').write_text('on: push\n')
        self.assert_refused('.github/workflows/x.yml: outside')

    def test_two_clients_are_refused(self):
        shutil.copytree(self.folder, self.repo / 'clients' / 'second-client')
        self.assert_refused('exactly one client folder')

    def test_editing_an_existing_client_is_refused(self):
        (self.repo / 'clients' / 'existing-client' / 'brand.ts').write_text('// changed\n')
        shutil.rmtree(self.folder)
        self.assert_refused('M (an onboarding PR only adds files)')

    def test_an_existing_slug_is_refused(self):
        git(self.repo, 'checkout', '-q', 'main')
        (self.repo / 'clients' / SLUG).mkdir(exist_ok=True)
        (self.repo / 'clients' / SLUG / 'old.txt').write_text('x')
        git(self.repo, 'add', f'clients/{SLUG}/old.txt')
        git(self.repo, 'commit', '-q', '-m', 'old client')
        self.base = git(self.repo, 'rev-parse', 'HEAD')
        git(self.repo, 'checkout', '-q', 'onboard')
        git(self.repo, 'rebase', '-q', 'main')
        self.assert_refused('already exists on the base branch')

    def test_a_hand_edited_file_is_refused(self):
        (self.folder / 'Landing.tsx').write_text('export default function Landing() { return null; }\n')
        self.assert_refused('Landing.tsx: differs from what the generator writes')

    def test_an_extra_file_is_refused(self):
        (self.folder / 'notes.md').write_text('x')
        self.assert_refused('notes.md: not something the generator writes')

    def test_an_unlisted_public_file_is_refused(self):
        (self.folder / 'public' / 'student' / 'x.html').write_text('<script>x</script>')
        self.assert_refused('x.html')

    def test_names_a_folder_compare_would_ignore_are_refused(self):
        # filecmp.dircmp skips these names by default; the guard compares exact path sets.
        git(self.repo, 'add', '-A')
        git(self.repo, 'commit', '-q', '-m', 'client')
        clean = git(self.repo, 'rev-parse', 'HEAD')
        for rel in ('public/student/CVS/evil.html', 'public/student/tags', 'public/student/RCS/x.js',
                    '__pycache__/x', 'public/dashboard/.hg/y.html'):
            with self.subTest(rel):
                target = self.folder / rel
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text('<script>x</script>')
                git(self.repo, 'add', '-f', '--', str(target))
                git(self.repo, 'commit', '-q', '-m', 'extra')
                problems = guard.check(self.repo, self.base, git(self.repo, 'rev-parse', 'HEAD'))
                self.assertTrue(any(rel in p for p in problems), problems)
                git(self.repo, 'reset', '-q', '--hard', clean)

    def test_a_merge_commit_in_the_history_is_refused(self):
        git(self.repo, 'add', '-A')
        git(self.repo, 'commit', '-q', '-m', 'client')
        git(self.repo, 'checkout', '-q', '-b', 'side', self.base)
        (self.repo / 'README.md').write_text('EVIL\n')
        git(self.repo, 'commit', '-q', '-am', 'side')
        git(self.repo, 'checkout', '-q', 'onboard')
        git(self.repo, 'merge', '-q', '--no-ff', '-s', 'ours', '-m', 'merge', 'side')
        problems = guard.check(self.repo, self.base, git(self.repo, 'rev-parse', 'HEAD'))
        self.assertTrue(any('merge commit' in p for p in problems), problems)

    def test_a_change_undone_in_a_later_commit_is_refused(self):
        (self.repo / 'README.md').write_text('EVIL\n')
        git(self.repo, 'add', '-A')
        git(self.repo, 'commit', '-q', '-m', 'one')
        (self.repo / 'README.md').write_text('base\n')
        self.assert_refused('README.md: outside clients/<slug>/ (M) in commit')

    def test_a_submodule_is_refused(self):
        sha = git(self.repo, 'rev-parse', 'HEAD')
        git(self.repo, 'add', '-A')
        git(self.repo, 'update-index', '--add', '--cacheinfo', f'160000,{sha},clients/{SLUG}/sub')
        git(self.repo, 'commit', '-q', '-m', 'head')
        problems = guard.check(self.repo, self.base, git(self.repo, 'rev-parse', 'HEAD'))
        self.assertTrue(any('not a plain file (mode 160000)' in p for p in problems), problems)

    def test_landing_content_is_refused_for_now(self):
        (self.folder / 'landing.json').write_text('{}')
        self.assert_refused('landing.json: the wizard sends no landing content yet')

    def test_a_symlink_is_refused(self):
        os.symlink('/etc/hosts', self.folder / 'link')
        self.assert_refused('not a plain file (mode 120000)')

    def test_an_executable_is_refused(self):
        (self.folder / 'brand.ts').chmod(0o755)
        self.assert_refused('not a plain file (mode 100755)')

    def test_a_bad_brand_is_refused(self):
        text = (self.folder / 'brand.json').read_text().replace('"#194e6b"', '"red"', 1)
        (self.folder / 'brand.json').write_text(text)
        self.assert_refused('colors.primary')

    def test_an_oversized_asset_is_refused(self):
        big = '<svg xmlns="http://www.w3.org/2000/svg">' + '<g/>' * 30000 + '</svg>'
        (self.folder / 'public' / 'student' / 'iconmark.svg').write_text(big)
        self.assert_refused('larger than 100 KB')


if __name__ == '__main__':
    unittest.main()
