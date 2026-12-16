"""scripts/brand-apply.py: a wizard edit's file changes are exactly what the onboarding guard accepts."""
import base64
import importlib.util
import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
EXAMPLE = ROOT / 'scripts' / 'tests' / 'brand' / 'example'
SLUG = 'example-academy'
BRANCH = f'panel/brand-{SLUG}-1'


def load(name, file):
    spec = importlib.util.spec_from_file_location(name, ROOT / 'scripts' / file)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


apply_tool = load('brand_apply', 'brand-apply.py')
guard = load('check_onboard_pr', 'check-onboard-pr.py')


def git(repo, *args):
    return subprocess.run(['git', '-C', str(repo), *args], check=True, capture_output=True, text=True).stdout.strip()


def b64(data: bytes):
    return base64.b64encode(data).decode('ascii')


class BrandApplyTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.tmp = Path(tmp.name)
        self.repo = self.tmp / 'repo'
        (self.repo / 'clients').mkdir(parents=True)
        src = self.tmp / 'src'
        shutil.copytree(EXAMPLE, src)
        (src / 'landing.json').unlink(missing_ok=True)
        (src / 'brand.json').write_text((EXAMPLE / 'brand.json').read_text().replace('"example"', f'"{SLUG}"', 1))
        subprocess.run([sys.executable, str(ROOT / 'scripts' / 'new_client.py'), SLUG, '--from', str(src),
                        '--clients-dir', str(self.repo / 'clients')], check=True, capture_output=True)
        self.folder = self.repo / 'clients' / SLUG
        (self.folder / 'i18n').mkdir(exist_ok=True)
        (self.folder / 'i18n' / 'own.json').write_text('{"x": "the client\'s own text"}\n')
        git(self.tmp, 'init', '-q', '-b', 'main', str(self.repo))
        git(self.repo, 'config', 'user.email', 'ci@example.invalid')
        git(self.repo, 'config', 'user.name', 'ci')
        git(self.repo, 'add', '-A')
        git(self.repo, 'commit', '-q', '-m', 'base with a generated client')
        self.base = git(self.repo, 'rev-parse', 'HEAD')
        self.brand = json.loads((self.folder / 'brand.json').read_text())

    def run_apply(self, brand=None, files=None, slug=SLUG, request=None):
        raw = request if request is not None else json.dumps(
            {'v': 1, 'brand': brand if brand is not None else self.brand, 'files': files or {}}).encode()
        return apply_tool.apply(self.repo, slug, self.base, raw)

    def commit_changes(self, result):
        """What the panel does: one commit with exactly result's changes on the base, from panel/brand-<slug>-<n>."""
        git(self.repo, 'checkout', '-q', '-b', BRANCH, self.base)
        for change in result['changes']:
            path = self.repo / change['path']
            if change['action'] == 'delete':
                path.unlink()
            else:
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(base64.b64decode(change['base64']))
        git(self.repo, 'add', '-A')
        git(self.repo, 'commit', '-q', '-m', 'wizard edit')
        return guard.check(self.repo, self.base, git(self.repo, 'rev-parse', 'HEAD'), head_ref=BRANCH)

    def assert_refused(self, result, fragment):
        self.assertEqual(result['status'], 'refused', result)
        self.assertTrue(any(fragment in p for p in result['problems']), result['problems'])

    def test_a_recolour_and_a_new_logo_pass_the_guard(self):
        brand = json.loads(json.dumps(self.brand))
        brand['colors']['primary'] = '#0b4aa8' if brand['colors'].get('primary') != '#0b4aa8' else '#0a3d8f'
        logo = (EXAMPLE / 'public' / 'student' / 'logo-dark.svg').read_bytes().replace(b'</svg>', b'<g/></svg>', 1)
        brand['assets']['logoDark'] = '/logo-new.svg'
        result = self.run_apply(brand, {'public/student/logo-new.svg': b64(logo)})
        self.assertEqual(result['status'], 'ok', result)
        self.assertEqual(result['base'], self.base)
        actions = {c['path'].removeprefix(f'clients/{SLUG}/'): c['action'] for c in result['changes']}
        self.assertEqual(actions['public/student/logo-new.svg'], 'add')
        self.assertEqual(actions['public/student/logo-dark.svg'], 'delete')  # no longer named: dropped
        self.assertEqual(actions['brand.json'], 'modify')
        self.assertIn('brand.ts', actions)  # regenerated, as the guard requires
        self.assertNotIn('i18n/own.json', actions)  # what the wizard does not own stays
        self.assertEqual(self.commit_changes(result), [])
        self.assertEqual(guard.KIND, 'edit')

    def test_the_same_brand_changes_nothing(self):
        result = self.run_apply()
        self.assertEqual((result['status'], result['changes']), ('unchanged', []))

    def test_owner_only_fields_are_refused_before_a_push(self):
        for key, value, fragment in (('apiOrigin', 'https://api.other.example', 'apiOrigin changes'),
                                     ('slug', 'other-academy', 'slug must stay')):
            with self.subTest(key):
                brand = dict(self.brand, **{key: value})
                self.assert_refused(self.run_apply(brand), fragment)

    def test_a_hand_made_or_missing_folder_is_refused(self):
        self.assert_refused(self.run_apply(slug='no-such-client'), 'does not exist')
        self.assert_refused(self.run_apply(slug='Bad_Slug'), 'not a client slug')
        (self.folder / 'GENERATED').unlink()
        git(self.repo, 'commit', '-q', '-am', 'hand-made')
        self.base = git(self.repo, 'rev-parse', 'HEAD')
        self.assert_refused(self.run_apply(), 'never edited by the wizard')

    def test_hand_work_in_a_generated_folder_is_refused(self):
        (self.folder / 'brand.ts').write_text((self.folder / 'brand.ts').read_text() + '// hand edit\n')
        git(self.repo, 'commit', '-q', '-am', 'hand edit')
        self.base = git(self.repo, 'rev-parse', 'HEAD')
        self.assert_refused(self.run_apply(), 'not exactly what the generator writes')

    def test_bad_requests_are_refused(self):
        cases = {
            'not json': (b'{', 'not UTF-8 JSON'),
            'extra key': (json.dumps({'v': 1, 'brand': {}, 'files': {}, 'landing': {}}).encode(), 'nothing else'),
            'wrong version': (json.dumps({'v': 2, 'brand': {}}).encode(), 'nothing else'),
            'brand not an object': (json.dumps({'v': 1, 'brand': []}).encode(), 'brand.json object'),
        }
        for name, (raw, fragment) in cases.items():
            with self.subTest(name):
                self.assert_refused(self.run_apply(request=raw), fragment)
        for path in ('brand.ts', 'public/../x.svg', 'public/student/../../x.svg', 'i18n/ar.json', '/public/student/a.svg',
                     'public/other/a.svg', 'public/student/a b.svg'):
            with self.subTest(path):
                self.assert_refused(self.run_apply(files={path: b64(b'<svg/>')}), 'not a public/student/')
        self.assert_refused(self.run_apply(files={'public/student/a.svg': 'not base64!'}), 'not base64')

    def test_uploads_replace_drop_and_favicon_twice(self):
        logo = (EXAMPLE / 'public' / 'student' / 'logo-dark.svg').read_bytes().replace(b'</svg>', b'<g/></svg>', 1)
        result = self.run_apply(files={'public/student/logo-dark.svg': b64(logo),  # same name, new bytes
                                       'public/student/unnamed.svg': b64(logo)})  # named by nothing: dropped
        actions = {c['path'].removeprefix(f'clients/{SLUG}/'): c['action'] for c in result['changes']}
        self.assertEqual(actions, {'public/student/logo-dark.svg': 'modify'})
        fav = (EXAMPLE / 'public' / 'student' / 'favicon.svg').read_bytes().replace(b'</svg>', b'<g/></svg>', 1)
        brand = dict(self.brand, assets=dict(self.brand['assets'], favicon='/fav2.svg'))
        self.assert_refused(self.run_apply(brand, {'public/student/fav2.svg': b64(fav)}), 'dashboard/fav2.svg')
        result = self.run_apply(brand, {'public/student/fav2.svg': b64(fav), 'public/dashboard/fav2.svg': b64(fav)})
        self.assertEqual(result['status'], 'ok', result)
        self.assertEqual(self.commit_changes(result), [])

    def test_odd_json_is_a_refusal_not_an_error(self):
        for raw in (b'{"v": 1, "brand": {"x": "\\ud800"}}', b'[' * 100000 + b']' * 100000,
                    json.dumps({'v': True, 'brand': self.brand}).encode()):
            with self.subTest(raw[:30]):
                self.assertEqual(self.run_apply(request=raw)['status'], 'refused')

    def test_an_upload_the_checker_refuses_is_refused(self):
        brand = json.loads(json.dumps(self.brand))
        brand['assets']['logoDark'] = '/evil.svg'
        result = self.run_apply(brand, {'public/student/evil.svg': b64(b'<svg><script>alert(1)</script></svg>')})
        self.assertEqual(result['status'], 'refused', result)

    def test_main_prints_one_json_line_and_exits_by_status(self):
        script = ROOT / 'scripts' / 'brand-apply.py'

        def run(request, *args):
            done = subprocess.run([sys.executable, '-I', str(script), *args], input=request, capture_output=True,
                                  cwd=self.repo)
            return done.returncode, json.loads(done.stdout)

        code, out = run(json.dumps({'v': 1, 'brand': self.brand}).encode(), SLUG, '--base', self.base)
        self.assertEqual((code, out['status']), (0, 'unchanged'))
        code, out = run(json.dumps({'v': 1, 'brand': dict(self.brand, apiOrigin='https://x.example')}).encode(), SLUG)
        self.assertEqual((code, out['status']), (1, 'refused'))
        code, out = run(b'{}', SLUG, '--base', 'no-such-commit')
        self.assertEqual(code, 2)
        self.assertEqual(subprocess.run([sys.executable, '-I', str(script)], capture_output=True).returncode, 2)


if __name__ == '__main__':
    unittest.main()
