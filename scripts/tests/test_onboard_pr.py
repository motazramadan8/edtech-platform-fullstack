"""scripts/check-onboard-pr.py: an onboarding PR adds exactly one new client folder, as new_client.py writes it."""
import importlib.util
import json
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
        self.assertEqual(guard.KIND, 'new')

    def test_a_change_outside_the_folder_is_refused(self):
        (self.repo / 'README.md').write_text('changed\n')
        self.assert_refused('README.md: outside clients/example-academy/')

    def test_a_workflow_or_checker_change_is_refused(self):
        (self.repo / '.github' / 'workflows').mkdir(parents=True)
        (self.repo / '.github' / 'workflows' / 'x.yml').write_text('on: push\n')
        self.assert_refused('.github/workflows/x.yml: outside')

    def test_two_clients_are_refused(self):
        shutil.copytree(self.folder, self.repo / 'clients' / 'second-client')
        self.assert_refused('exactly one client folder')

    def test_editing_a_hand_made_client_is_refused(self):
        (self.repo / 'clients' / 'existing-client' / 'brand.ts').write_text('// changed\n')
        shutil.rmtree(self.folder)
        self.assert_refused('a hand-made client folder is never edited')

    def test_an_existing_slug_is_refused(self):
        git(self.repo, 'checkout', '-q', 'main')
        (self.repo / 'clients' / SLUG).mkdir(exist_ok=True)
        (self.repo / 'clients' / SLUG / 'old.txt').write_text('x')
        git(self.repo, 'add', f'clients/{SLUG}/old.txt')
        git(self.repo, 'commit', '-q', '-m', 'old client')
        self.base = git(self.repo, 'rev-parse', 'HEAD')
        git(self.repo, 'checkout', '-q', 'onboard')
        git(self.repo, 'rebase', '-q', 'main')
        self.assert_refused('a hand-made client folder is never edited')  # it exists, without GENERATED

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
                git(self.repo, 'commit', '-q', '--amend', '-m', 'client + extra')  # one commit, as the panel opens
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
        self.assert_refused('README.md: outside clients/example-academy/ (M) in commit')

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



class EditGuardTests(unittest.TestCase):
    """Owner 16 Dec 17:11: a wizard edit of a client the generator made, from panel/brand-<slug>-<n>."""
    BRANCH = f'panel/brand-{SLUG}-7'

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.tmp = Path(tmp.name)
        self.repo = self.tmp / 'repo'
        (self.repo / 'clients').mkdir(parents=True)
        (self.repo / 'README.md').write_text('base\n')
        self.src = self.tmp / 'src'
        shutil.copytree(EXAMPLE, self.src)
        (self.src / 'landing.json').unlink(missing_ok=True)
        self.generate()
        self.folder = self.repo / 'clients' / SLUG
        (self.folder / 'i18n' / 'own.json').parent.mkdir(exist_ok=True)
        (self.folder / 'i18n' / 'own.json').write_text('{"x": "the client\'s own text"}\n')
        git(self.tmp, 'init', '-q', '-b', 'main', str(self.repo))
        git(self.repo, 'config', 'user.email', 'ci@example.invalid')
        git(self.repo, 'config', 'user.name', 'ci')
        git(self.repo, 'add', '-A')
        git(self.repo, 'commit', '-q', '-m', 'base with a generated client')
        self.base = git(self.repo, 'rev-parse', 'HEAD')
        git(self.repo, 'checkout', '-q', '-b', self.BRANCH)

    def generate(self, update=False):
        args = [sys.executable, str(ROOT / 'scripts' / 'new_client.py'), SLUG, '--from', str(self.src),
                '--clients-dir', str(self.repo / 'clients')]
        subprocess.run(args + (['--update'] if update else []), check=True, capture_output=True)

    def recolour(self):
        original = (EXAMPLE / 'brand.json').read_text()
        brand = original.replace('"#194e6b"', '"#0b4aa8"', 1)
        self.assertNotEqual(brand, original)
        (self.src / 'brand.json').write_text(brand)
        self.generate(update=True)

    def commit(self, ref=BRANCH):
        git(self.repo, 'add', '-A')
        git(self.repo, 'commit', '-q', '--allow-empty', '-m', 'edit')
        return guard.check(self.repo, self.base, git(self.repo, 'rev-parse', 'HEAD'), head_ref=ref)

    def assert_refused(self, fragment, ref=BRANCH):
        problems = self.commit(ref)
        self.assertTrue(any(fragment in p for p in problems), problems)

    def test_a_generated_edit_passes(self):
        self.recolour()
        self.assertEqual(self.commit(), [])
        self.assertEqual(guard.KIND, 'edit')

    def test_the_head_branch_must_be_the_panels(self):
        self.recolour()
        head = self.commit_head()
        for ref in (None, 'main', f'panel/brand-{SLUG}-', 'panel/brand-other-slug-1', f'panel/brand-{SLUG}-1x'):
            with self.subTest(ref):
                problems = guard.check(self.repo, self.base, head, head_ref=ref)
                self.assertTrue(any('comes from panel/brand-' in p for p in problems), problems)

    def commit_head(self):
        git(self.repo, 'add', '-A')
        git(self.repo, 'commit', '-q', '--allow-empty', '-m', 'edit')
        return git(self.repo, 'rev-parse', 'HEAD')

    def test_what_the_wizard_does_not_own_stays(self):
        cases = {
            'i18n': lambda: (self.folder / 'i18n' / 'own.json').write_text('{"x": "changed"}\n'),
            'dsn': lambda: (self.folder / 'build.json').write_text(
                (self.folder / 'build.json').read_text().replace('null', '"https://k@o1.ingest.example.invalid/1"')),
            'hand edit': lambda: (self.folder / 'brand.ts').write_text('export const BRAND = {};\n'),
        }
        clean = self.base
        for name, change in cases.items():
            with self.subTest(name):
                git(self.repo, 'reset', '-q', '--hard', clean)
                self.recolour()
                change()
                problems = self.commit()
                self.assertTrue(any('differs from what the generator writes' in p for p in problems), problems)

    def test_landing_content_is_refused(self):
        self.recolour()
        (self.folder / 'landing.json').write_text('{}')
        self.assert_refused('landing.json: the wizard sends no landing content yet')

    def test_the_slug_cannot_change(self):
        brand = (self.folder / 'brand.json').read_text().replace(f'"{SLUG}"', '"other-academy"', 1)
        (self.folder / 'brand.json').write_text(brand)
        self.assert_refused('slug')

    def test_a_named_asset_cannot_be_dropped(self):
        self.recolour()
        (self.folder / 'public' / 'student' / 'iconmark.svg').unlink()
        self.assert_refused('iconmark.svg does not exist')

    def test_removing_the_folder_is_refused(self):
        shutil.rmtree(self.folder)
        self.assert_refused('brand.json: missing')

    def test_a_file_moved_out_of_the_folder_is_refused(self):
        self.recolour()
        os.rename(self.folder / 'i18n' / 'own.json', self.repo / 'clients' / 'own.json')
        self.assert_refused('outside clients/example-academy/')

    def test_a_second_client_touched_in_one_commit_is_refused(self):
        self.recolour()
        (self.repo / 'clients' / 'other-academy').mkdir()
        (self.repo / 'clients' / 'other-academy' / 'x').write_text('x')
        git(self.repo, 'add', '-A')
        git(self.repo, 'commit', '-q', '-m', 'two')
        os.remove(self.repo / 'clients' / 'other-academy' / 'x')
        self.assert_refused('in commit')

    def test_a_symlink_in_an_edit_is_refused(self):
        self.recolour()
        os.symlink('/etc/hosts', self.folder / 'public' / 'student' / 'link')
        self.assert_refused('not a plain file (mode 120000)')


    def test_an_extra_file_in_a_kept_place_is_refused(self):
        for rel in ('i18n/new.json', 'legal/terms.md', 'Extra.tsx'):
            with self.subTest(rel):
                git(self.repo, 'reset', '-q', '--hard', self.base)
                git(self.repo, 'clean', '-qfd')
                self.recolour()
                (self.folder / rel).parent.mkdir(parents=True, exist_ok=True)
                (self.folder / rel).write_text('x\n')
                problems = self.commit()
                self.assertTrue(any('not something the generator writes' in p for p in problems), problems)

    def test_api_origin_cannot_change_in_an_edit(self):
        brand = (EXAMPLE / 'brand.json').read_text().replace('"apiOrigin": null', '"apiOrigin": "https://api.evil.example"')
        self.assertIn('api.evil.example', brand)
        (self.src / 'brand.json').write_text(brand)
        self.generate(update=True)
        self.assert_refused('apiOrigin changes')

    def test_hand_work_in_a_generated_folder_is_not_auto_edited(self):
        git(self.repo, 'checkout', '-q', 'main')
        (self.folder / 'Landing.tsx').write_text('export default function Landing() { return null; } // custom\n')
        git(self.repo, 'commit', '-qam', 'custom landing on main')
        self.base = git(self.repo, 'rev-parse', 'HEAD')
        git(self.repo, 'checkout', '-q', '-B', self.BRANCH)
        (self.folder / 'Landing.tsx').write_text('export default function Landing() { return null; } // custom\n')
        self.recolour()  # --update resets Landing.tsx to the template: the guard must refuse, not undo the work
        self.assert_refused('an edit would undo that hand work')

    def test_more_than_one_commit_is_refused(self):
        self.recolour()
        (self.folder / 'brand.ts').write_text('export const EVIL = 1;\n')
        git(self.repo, 'add', '-A')
        git(self.repo, 'commit', '-q', '-m', 'evil in between')
        self.recolour()
        self.assert_refused('it must be exactly one')

    def test_main_prints_the_kind_line_the_workflow_reads(self):
        self.recolour()
        head = self.commit_head()
        run = subprocess.run([sys.executable, '-I', str(ROOT / 'scripts' / 'check-onboard-pr.py'), self.base, head,
                              '--head-ref', self.BRANCH], cwd=self.repo, capture_output=True, text=True)
        self.assertEqual(run.returncode, 0, run.stdout + run.stderr)
        self.assertIn('kind=edit', run.stdout.splitlines())


class GeneratorPathTests(unittest.TestCase):
    def test_an_asset_path_outside_public_is_never_copied(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            src, clients = tmp / 'src', tmp / 'repo' / 'clients'
            shutil.copytree(EXAMPLE, src)
            (src / 'landing.json').unlink(missing_ok=True)
            (tmp / 'secret.txt').write_text('secret')
            brand = json.loads((src / 'brand.json').read_text())
            brand['assets']['iconmark'] = '/../../secret.txt'
            (src / 'brand.json').write_text(json.dumps(brand))
            clients.mkdir(parents=True)
            run = subprocess.run([sys.executable, str(ROOT / 'scripts' / 'new_client.py'), SLUG, '--from', str(src),
                                  '--clients-dir', str(clients)], capture_output=True, text=True)
            self.assertNotEqual(run.returncode, 0)
            self.assertIn('not a plain path', run.stderr)
            copies = [p for p in tmp.rglob('secret.txt') if p != tmp / 'secret.txt']
            self.assertEqual(copies, [])


if __name__ == '__main__':
    unittest.main()
