"""Unit tests for the release scripts (CI job "release guards"): python3 -m unittest discover -s scripts/tests"""
import contextlib
import importlib.util
import io
import json
import subprocess
import sys
import tarfile
import tempfile
import unittest
from pathlib import Path
from unittest import mock

SCRIPTS = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(SCRIPTS))


def load(name):
    spec = importlib.util.spec_from_file_location(name.replace('-', '_'), SCRIPTS / f'{name}.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


release = load('release')
check_image = load('check-image')
changelog = load('changelog')
FAKE_KEY = ('-----BEGIN OPENSSH PRIVATE KEY-----\n' + 'b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAAB' * 2 +
            '\n-----END OPENSSH PRIVATE KEY-----\n')


class PlanTests(unittest.TestCase):
    def plan(self, version, client=None):
        with contextlib.redirect_stdout(io.StringIO()):
            return release.plan(version, client, 'ghcr.io/owner')

    def test_versions(self):
        self.assertTrue(self.plan('v1.0.0')['stable'])
        self.assertFalse(self.plan('v0.0.0-test.1')['stable'])
        for bad in ['1.0.0', 'v1.0', 'v01.0.0', 'latest', 'v1.0.0-', 'v1.0.0+build', 'v1.0.0;id', 'v1.0.0 ']:
            with self.subTest(bad=bad), self.assertRaises(SystemExit):
                self.plan(bad)

    def test_full_plan_covers_every_client_folder_except_template(self):
        result = self.plan('v1.2.3')
        folders = sorted(p.parent.name for p in (release.CLIENTS).glob('*/brand.ts') if not p.parent.name.startswith('_'))
        built = {i['client'] for i in result['images'] if i['client']}
        skipped = {s['client'] for s in result['skipped']}
        self.assertEqual(sorted(built | skipped), folders)
        self.assertEqual(built & skipped, set())
        self.assertEqual([i['id'] for i in result['images'] if i['app'] == 'backend'], ['backend'])
        for item in result['images']:
            self.assertEqual(item['build_args']['PLATFORM_VERSION'], 'v1.2.3')
            if item['client']:
                self.assertEqual(item['image'], f'ghcr.io/owner/edtech-{item["app"]}-{item["client"]}')
                self.assertTrue(item['build_args']['VITE_API_URL'].startswith('https://'))
        self.assertEqual(result['tags'], ['v1.2.3', result['git_sha']])

    def test_single_client_plan(self):
        built = [p.parent.name for p in release.CLIENTS.glob('*/build.json')
                 if not p.parent.name.startswith('_') and json.loads(p.read_text())['apiOrigin']]
        result = self.plan('v1.2.3', built[0])
        self.assertEqual(sorted(i['app'] for i in result['images']), ['dashboard', 'frontend'])
        with self.assertRaises(SystemExit):
            self.plan('v1.2.3', '_template')
        with self.assertRaises(SystemExit):
            self.plan('v1.2.3', 'no-such-client')

    def test_manifest_refuses_a_partial_release(self):
        the_plan = self.plan('v1.2.3')
        with tempfile.TemporaryDirectory() as d:
            for item in the_plan['images'][:-1]:
                Path(d, item['id'] + '.json').write_text(json.dumps({
                    'id': item['id'], 'digest': 'sha256:' + 'a' * 64, 'version': 'v1.2.3',
                    'git_sha': the_plan['git_sha']}))
            with self.assertRaises(SystemExit):
                release.resolve_images(the_plan, Path(d))
            last = the_plan['images'][-1]
            Path(d, last['id'] + '.json').write_text(json.dumps({
                'id': last['id'], 'digest': 'sha256:' + 'b' * 64, 'version': 'v1.2.3', 'git_sha': the_plan['git_sha']}))
            images = release.resolve_images(the_plan, Path(d))
        self.assertEqual(len(images), len(the_plan['images']))


    def test_manifest_refuses_duplicate_or_unplanned_fragments(self):
        the_plan = self.plan('v1.2.3')
        def write(d, name, item_id):
            Path(d, name).write_text(json.dumps({'id': item_id, 'digest': 'sha256:' + 'a' * 64,
                                                 'version': 'v1.2.3', 'git_sha': the_plan['git_sha']}))
        with tempfile.TemporaryDirectory() as d:
            for item in the_plan['images']:
                write(d, item['id'] + '.json', item['id'])
            self.assertEqual(len(release.resolve_images(the_plan, Path(d))), len(the_plan['images']))
            write(d, 'zzz.json', the_plan['images'][0]['id'])
            with self.assertRaises(SystemExit):
                release.resolve_images(the_plan, Path(d))
            Path(d, 'zzz.json').unlink()
            write(d, 'zzz.json', 'not-planned')
            with self.assertRaises(SystemExit):
                release.resolve_images(the_plan, Path(d))

    def test_server_scripts_lists_every_file_with_its_sha256_at_the_commit(self):
        import hashlib
        sha = release.git('rev-parse', 'HEAD')
        listed = release.server_scripts(sha)
        self.assertIn('scripts/server/edtech-ops-setup.sh', listed)
        self.assertIn('scripts/server/deploy.sh', listed)
        self.assertFalse(any(p.startswith(('scripts/server/tests', 'scripts/server/systemd')) for p in listed))
        for path, digest in listed.items():
            blob = subprocess.check_output(['git', 'cat-file', 'blob', f'{sha}:{path}'], cwd=release.ROOT)
            self.assertEqual(digest, hashlib.sha256(blob).hexdigest(), path)
        self.assertEqual(list(listed), sorted(listed))

    def test_server_files_pin_each_fixed_role_with_its_sha256_at_the_commit(self):
        import hashlib
        sha = release.git('rev-parse', 'HEAD')
        listed = release.server_files(sha)
        self.assertEqual([f['path'] for f in listed], [path for path, _, _ in release.SERVER_FILES])
        roles = [f['dest'] for f in listed]
        self.assertEqual(len(roles), len(set(roles)), 'one path per role')
        for f in listed:
            self.assertEqual(set(f), {'path', 'sha256', 'mode', 'dest'})
            self.assertRegex(f['dest'], r'^[a-z][a-z_]*$', 'a role name, never a path')
            self.assertIn(f['mode'], ('0644', '0755'))
            blob = subprocess.check_output(['git', 'cat-file', 'blob', f'{sha}:{f["path"]}'], cwd=release.ROOT)
            self.assertEqual(f['sha256'], hashlib.sha256(blob).hexdigest(), f['path'])
        # the scripts are executable in git, so the role's mode matches what the repository ships
        for f in listed:
            git_mode = release.git('ls-tree', sha, f['path']).split()[0]
            self.assertEqual(f['mode'] == '0755', git_mode == '100755', f['path'])

    def test_server_files_refuses_a_commit_without_one_of_them(self):
        sha = release.git('rev-parse', 'HEAD')
        table = release.SERVER_FILES + (('deploy/nginx/no-such-file.conf', 'nginx_missing', '0644'),)
        with mock.patch.object(release, 'SERVER_FILES', table), self.assertRaises(SystemExit):
            release.server_files(sha)

    def test_server_files_refuses_a_git_mode_that_differs_from_the_table(self):
        # deploy/backup.sh is 100755 in git: a table saying 0644 (or a symlink, 120000) must stop the manifest
        sha = release.git('rev-parse', 'HEAD')
        table = tuple((p, d, '0644' if p == 'deploy/backup.sh' else m) for p, d, m in release.SERVER_FILES)
        with mock.patch.object(release, 'SERVER_FILES', table), self.assertRaises(SystemExit):
            release.server_files(sha)


def released_folders():
    return sorted(p.parent.name for p in release.CLIENTS.glob('*/brand.ts') if not p.parent.name.startswith('_'))


class CheckBuildTests(unittest.TestCase):
    """`release.py check`: the pull-request image build of every client folder (client-images.yml)."""

    def test_every_client_folder_gets_both_web_images_and_no_backend(self):
        result = release.check()
        self.assertEqual(sorted((i['client'], i['app']) for i in result['images']),
                         sorted((c, a) for c in released_folders() for a in release.APPS))
        for item in result['images']:
            self.assertEqual(item['id'], f'{item["app"]}-{item["client"]}')
            self.assertEqual(item['build_args']['VITE_CLIENT'], item['client'])
            self.assertEqual(item['build_args']['PLATFORM_VERSION'], release.CHECK_VERSION)
            self.assertTrue(release.ORIGIN_RE.match(item['build_args']['VITE_API_URL']))

    def test_releasable_clients_build_with_the_release_plan_arguments(self):
        planned = {i['id']: i for i in release.plan('v1.2.3', None, 'ghcr.io/owner')['images']}
        for item in release.check()['images']:
            with self.subTest(id=item['id']):
                self.assertEqual(item['releasable'], item['id'] in planned)
                if item['releasable']:
                    for key in ('VITE_CLIENT', 'VITE_API_URL', 'GIT_SHA'):
                        self.assertEqual(item['build_args'][key], planned[item['id']]['build_args'][key])
                else:
                    self.assertEqual(item['build_args']['VITE_API_URL'], release.CHECK_ORIGIN)

    def test_check_origin_never_reaches_a_release_plan(self):
        self.assertNotIn(release.CHECK_ORIGIN, json.dumps(release.plan('v1.2.3', None, 'ghcr.io/owner')))

    def test_github_output_matrix(self):
        with tempfile.TemporaryDirectory() as d:
            out = Path(d, 'out')
            release.write_check_output(str(out), release.check())
            lines = dict(line.split('=', 1) for line in out.read_text().splitlines())
        matrix = json.loads(lines['matrix'])['include']
        self.assertEqual(len(matrix), 2 * len(released_folders()))
        for row in matrix:
            self.assertIn(f'VITE_CLIENT={row["client"]}', row['args'].split('\n'))
        self.assertEqual(lines['version'], release.CHECK_VERSION)


class IncompleteClientTests(unittest.TestCase):
    """A client folder without an apiOrigin: skipped by releases with its reason, built by the PR check."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name)
        for slug, origin in [('_template', None), ('demo-ready', 'https://api.ready.example'), ('demo-new', None)]:
            (root / slug).mkdir()
            (root / slug / 'brand.ts').write_text('export {}\n')
            (root / slug / 'build.json').write_text(json.dumps({'apiOrigin': origin}))
        (root / 'demo-nofile').mkdir()
        (root / 'demo-nofile' / 'brand.ts').write_text('export {}\n')
        patcher = mock.patch.object(release, 'CLIENTS', root)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.addCleanup(self.tmp.cleanup)

    def test_release_plan_skips_it_with_the_reason(self):
        result = release.plan('v1.2.3', None, 'ghcr.io/owner')
        self.assertEqual([i['id'] for i in result['images']], ['backend', 'frontend-demo-ready', 'dashboard-demo-ready'])
        self.assertEqual([s['client'] for s in result['skipped']], ['demo-new', 'demo-nofile'])
        for s in result['skipped']:
            self.assertIn('no apiOrigin', s['reason'])
        with self.assertRaises(SystemExit):
            release.plan('v1.2.3', 'demo-new', 'ghcr.io/owner')

    def test_pr_check_still_builds_it_but_not_as_releasable(self):
        rows = {i['id']: i for i in release.check()['images']}
        self.assertEqual(sorted(rows), sorted(f'{a}-{c}' for c in ('demo-new', 'demo-nofile', 'demo-ready')
                                              for a in release.APPS))
        self.assertTrue(rows['frontend-demo-ready']['releasable'])
        self.assertEqual(rows['frontend-demo-ready']['build_args']['VITE_API_URL'], 'https://api.ready.example')
        for cid in ('frontend-demo-new', 'dashboard-demo-nofile'):
            self.assertFalse(rows[cid]['releasable'])
            self.assertEqual(rows[cid]['build_args']['VITE_API_URL'], release.CHECK_ORIGIN)


class ErrorReportingBuildTests(unittest.TestCase):
    """clients/<slug>/build.json "errorReportingDsn" (docs/ERROR_MONITORING.md): null = off and no build argument at
    all; a DSN = the client's VITE_SENTRY_DSN, in the release plan and the PR check alike. Made-up hosts only."""

    DSN = 'https://0123456789abcdef0123456789abcdef@errors.example.invalid/7'

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        for slug, dsn in [('demo-off', None), ('demo-on', self.DSN)]:
            (self.root / slug).mkdir()
            (self.root / slug / 'brand.ts').write_text('export {}\n')
            self.write(slug, {'apiOrigin': f'https://api.{slug}.example', 'errorReportingDsn': dsn})
        patcher = mock.patch.object(release, 'CLIENTS', self.root)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.addCleanup(self.tmp.cleanup)

    def write(self, slug, data):
        (self.root / slug / 'build.json').write_text(json.dumps(data))

    def test_only_a_configured_client_gets_the_dsn(self):
        for result in (release.plan('v1.2.3', None, 'ghcr.io/owner'), release.check()):
            args = {i['id']: i['build_args'] for i in result['images']}
            for app in release.APPS:
                self.assertNotIn('VITE_SENTRY_DSN', args[f'{app}-demo-off'])
                self.assertEqual(args[f'{app}-demo-on']['VITE_SENTRY_DSN'], self.DSN)
            self.assertNotIn('VITE_SENTRY_DSN', args.get('backend', {}))

    def test_a_missing_field_is_off(self):
        self.write('demo-off', {'apiOrigin': 'https://api.demo-off.example'})
        args = {i['id']: i['build_args'] for i in release.plan('v1.2.3', 'demo-off', 'ghcr.io/owner')['images']}
        self.assertNotIn('VITE_SENTRY_DSN', args['frontend-demo-off'])

    def test_invalid_dsns_are_refused(self):
        for bad in ['http://0123456789abcdef0123456789abcdef@errors.example.invalid/7',     # not https
                    'https://0123456789abcdef:secretsecretsecret@errors.example.invalid/7',  # key:secret
                    'https://errors.example.invalid/7',                                       # no key
                    'https://0123456789abcdef0123456789abcdef@errors.example.invalid/',       # no project id
                    'https://0123456789abcdef0123456789abcdef@errors.example.invalid/7?x=1',
                    'https://0123456789abcdef0123456789abcdef@localhost/7', '', 7, True]:
            with self.subTest(bad=bad):
                self.write('demo-on', {'apiOrigin': 'https://api.demo-on.example', 'errorReportingDsn': bad})
                with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
                    release.plan('v1.2.3', None, 'ghcr.io/owner')

    def test_accepted_dsn_forms(self):
        for good in [self.DSN, 'https://0123456789abcdef0123456789abcdef@o1.ingest.example.invalid:8443/sub/path/42']:
            with self.subTest(good=good):
                self.write('demo-on', {'apiOrigin': 'https://api.demo-on.example', 'errorReportingDsn': good})
                self.assertEqual(release.error_reporting_args('demo-on'), {'VITE_SENTRY_DSN': good})

    def test_unknown_keys_are_still_refused(self):
        self.write('demo-on', {'apiOrigin': None, 'errorReportingDSN': self.DSN})
        with self.assertRaises(SystemExit):
            release.build_config('demo-on')


class ReleasePlanUnchangedTests(unittest.TestCase):
    """The release plan (and so every released client's image names, tags and build arguments) is byte-for-byte
    what the merge base with origin/main produces. A deliberate plan change must say so here."""

    def test_plan_output_matches_the_merge_base(self):
        try:
            base = release.git('merge-base', 'HEAD', 'origin/main')
            old_source = release.git('show', f'{base}:scripts/release.py')
        except (subprocess.CalledProcessError, FileNotFoundError):
            self.skipTest('origin/main is not available in this checkout')
        with tempfile.TemporaryDirectory() as d:
            Path(d, 'release_base.py').write_text(old_source + '\n')
            spec = importlib.util.spec_from_file_location('release_base', Path(d, 'release_base.py'))
            old = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(old)
        old.ROOT = release.ROOT
        # The client folders as the base script reads them. A build.json key set to null means "off" (for example
        # errorReportingDsn) and must not change the plan, so it is left out for a base that predates the key.
        mirror = tempfile.TemporaryDirectory()
        self.addCleanup(mirror.cleanup)
        for brand in release.CLIENTS.glob('*/brand.ts'):
            folder = Path(mirror.name, brand.parent.name)
            folder.mkdir()
            (folder / 'brand.ts').write_text('export {}\n')
            build = brand.parent / 'build.json'
            if build.is_file():
                data = json.loads(build.read_text())
                (folder / 'build.json').write_text(json.dumps(
                    {k: v for k, v in data.items() if v is not None or k == 'apiOrigin'}))
        old.CLIENTS = Path(mirror.name)
        for version in ('v1.2.3', 'v0.0.0-test.1'):
            with self.subTest(version=version):
                self.assertEqual(json.dumps(old.plan(version, None, 'ghcr.io/owner'), indent=2),
                                 json.dumps(release.plan(version, None, 'ghcr.io/owner'), indent=2))
        for slug in [c for c in released_folders() if release.api_origin(c)]:
            with self.subTest(client=slug):
                self.assertEqual(json.dumps(old.plan('v1.2.3', slug, 'ghcr.io/owner'), indent=2),
                                 json.dumps(release.plan('v1.2.3', slug, 'ghcr.io/owner'), indent=2))


class ThirdPartyMigrationTests(unittest.TestCase):
    INVENTORY = [{'name': 'auth.0001_initial', 'source': 'third-party'},
                 {'name': 'core.0001_x', 'source': 'project'},
                 {'name': 'auth.0013_new', 'source': 'third-party', 'reason': 'r'}]

    def test_added_since_previous_release_are_needs_review(self):
        added = release.third_party_added(self.INVENTORY, {'migration_inventory': ['auth.0001_initial', 'core.0001_x']})
        self.assertEqual([(m['name'], m['source'], m['policy']) for m in added],
                         [('auth.0013_new', 'third-party', 'needs-review')])

    def test_first_release_lists_all_third_party(self):
        self.assertEqual([m['name'] for m in release.third_party_added(self.INVENTORY, None)],
                         ['auth.0001_initial', 'auth.0013_new'])

    def test_previous_without_inventory_fails(self):
        with self.assertRaises(SystemExit):
            release.third_party_added(self.INVENTORY, {'version': 'v1.0.0'})

    def test_release_notes_list_them(self):
        added = release.third_party_added(self.INVENTORY, {'migration_inventory': []})
        self.assertIn('### Third-party migrations (2, needs review)', release.notes('## v1\n', added, False))
        self.assertEqual(release.notes('## v1\n', [], False), '## v1\n')


class BrandPreviewArtifactTests(unittest.TestCase):
    """artifacts.brand_preview in release.json (CP contract W-1b v1): measured from the file, re-checked at publish."""

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        self.tar = self.dir / 'brand-preview-v1.2.3.tar.gz'
        self.tar.write_bytes(b'preview bytes')

    def expected(self):
        import hashlib
        return {'file': self.tar.name, 'sha256': hashlib.sha256(b'preview bytes').hexdigest(), 'size': 13}

    def test_measured_from_the_file(self):
        self.assertEqual(release.brand_preview(self.tar, 'v1.2.3'), self.expected())

    def test_refuses_a_wrong_name_a_link_an_empty_or_oversized_file(self):
        with self.assertRaises(SystemExit):
            release.brand_preview(self.tar, 'v1.2.4')
        link = self.dir / 'brand-preview-v9.9.9.tar.gz'
        link.symlink_to(self.tar)
        with self.assertRaises(SystemExit):
            release.brand_preview(link, 'v9.9.9')
        self.tar.write_bytes(b'')
        with self.assertRaises(SystemExit):
            release.brand_preview(self.tar, 'v1.2.3')
        with mock.patch.object(release, 'BRAND_PREVIEW_MAX_BYTES', 4):
            self.tar.write_bytes(b'12345')
            with self.assertRaises(SystemExit):
                release.brand_preview(self.tar, 'v1.2.3')

    def manifest(self, preview):
        sha = release.git('rev-parse', 'HEAD')
        the_plan = {'version': 'v1.2.3', 'stable': True, 'git_sha': sha, 'skipped': [], 'images': []}
        images = [{'app': 'backend', 'client': None, 'image': 'x/edtech-backend', 'digest': 'sha256:' + 'a' * 64}]
        changelog_data = {'migrations': [], 'changes': [], 'markdown': '## v1.2.3\n', 'previous': None}
        with mock.patch.object(release, 'resolve_images', return_value=images):
            return release.manifest(the_plan, self.dir, changelog_data, [], {'migration_inventory': []}, preview)

    def test_manifest_has_it_top_level_and_never_under_images(self):
        result = self.manifest(self.tar)
        self.assertEqual(result['artifacts'], {'brand_preview': self.expected()})
        self.assertNotIn('brand_preview', json.dumps(result['images']))
        self.assertNotIn('artifacts', self.manifest(None))

    def test_merge_client_keeps_it(self):
        existing = {'version': 'v1.2.3', 'git_sha': 'abc', 'images': {'clients': {}}, 'skipped_clients': [],
                    'artifacts': {'brand_preview': self.expected()}}
        image = {'app': 'frontend', 'client': 'some-client', 'image': 'x', 'digest': 'sha256:' + 'b' * 64}
        with mock.patch.object(release, 'resolve_images', return_value=[image]):
            merged = release.merge_client(existing, {'version': 'v1.2.3', 'git_sha': 'abc'}, self.dir)
        self.assertEqual(merged['artifacts'], {'brand_preview': self.expected()})

    def test_verify_artifacts_before_publish(self):
        good = {'artifacts': {'brand_preview': self.expected()}}
        self.assertEqual(release.verify_artifacts(good, self.dir), [str(self.tar)])
        self.assertEqual(release.verify_artifacts({}, self.dir), [])
        bad = [
            {**self.expected(), 'sha256': 'c' * 64},
            {**self.expected(), 'size': 14},
            {**self.expected(), 'file': '../brand-preview-v1.2.3.tar.gz'},
            {**self.expected(), 'file': 'release.json'},
            {**self.expected(), 'size': True},
            {**self.expected(), 'extra': 1},
            {**self.expected(), 'file': 'brand-preview-v0.0.0.tar.gz'},
        ]
        for entry in bad:
            with self.subTest(entry=entry), self.assertRaises(SystemExit):
                release.verify_artifacts({'artifacts': {'brand_preview': entry}}, self.dir)
        with self.assertRaises(SystemExit):
            release.verify_artifacts({'artifacts': []}, self.dir)
        self.tar.write_bytes(b'preview bytez')
        with self.assertRaises(SystemExit):
            release.verify_artifacts(good, self.dir)


def fake_image(path, layers, env=('PATH=/usr/bin',), history=('RUN build',)):
    """A minimal `docker save` archive: manifest.json, config, one tar per layer."""
    with tarfile.open(path, 'w') as out:
        def add(name, data):
            info = tarfile.TarInfo(name)
            info.size = len(data)
            out.addfile(info, io.BytesIO(data))
        names = []
        for i, files in enumerate(layers):
            buf = io.BytesIO()
            with tarfile.open(fileobj=buf, mode='w') as layer:
                for fname, content in files.items():
                    info = tarfile.TarInfo(fname)
                    info.size = len(content)
                    layer.addfile(info, io.BytesIO(content))
            add(f'layer{i}.tar', buf.getvalue())
            names.append(f'layer{i}.tar')
        config = {'config': {'Env': list(env), 'Labels': {}},
                  'history': [{'created_by': h} for h in history] + [{'created_by': 'x'}] * len(layers)}
        add('config.json', json.dumps(config).encode())
        add('manifest.json', json.dumps([{'Config': 'config.json', 'Layers': names}]).encode())


class CheckImageTests(unittest.TestCase):
    def run_check(self, **kwargs):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d, 'image.tar')
            fake_image(path, **kwargs)
            with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()) as err:
                return check_image.main(str(path)), err.getvalue()

    def test_clean_image_passes(self):
        code, _ = self.run_check(layers=[{'app/manage.py': b'print(1)', 'etc/ssl/certs/ca.pem': b'CERT'}])
        self.assertEqual(code, 0)

    def test_env_file_and_client_config_fail(self):
        code, err = self.run_check(layers=[{'app/.env.prod': b'X=1', 'app/client-config.json': b'{}'}])
        self.assertEqual(code, 1)
        self.assertIn('.env file', err)
        self.assertIn('client-config.json', err)

    def test_deleted_key_in_lower_layer_still_fails(self):
        code, err = self.run_check(layers=[{'app/deploy_key.txt': FAKE_KEY.encode()},
                                           {'app/.wh.deploy_key.txt': b''}])
        self.assertEqual(code, 1)
        self.assertIn('credential content', err)

    def test_token_in_env_or_history_fails(self):
        token = 'ghp_' + 'A1b2' * 9
        self.assertEqual(self.run_check(layers=[{}], env=(f'GITHUB_TOKEN={token}',))[0], 1)
        self.assertEqual(self.run_check(layers=[{}], history=('|1 DB_PASSWORD=hunter2 /bin/sh -c x',))[0], 1)
        self.assertEqual(self.run_check(layers=[{}], env=('HEALTH_TOKEN=',))[0], 0)

    def test_system_library_content_is_name_checked_only(self):
        code, _ = self.run_check(layers=[{'usr/lib/x86_64-linux-gnu/libgnutls.so': FAKE_KEY.encode()}])
        self.assertEqual(code, 0)
        code, _ = self.run_check(layers=[{'usr/share/nginx/html/assets/a.js': FAKE_KEY.encode()}])
        self.assertEqual(code, 1)


class NewlyGatedTests(unittest.TestCase):
    CATALOG_BEFORE = """CATALOG = (
    Feature('exams', 'Exams.', released=True),
    Feature('reports', 'Reports.', released=True),
)"""
    CATALOG_AFTER = """CATALOG = (
    # a comment
    Feature('exams', 'Exams and quizzes: assessments, attempts.',
            released=True, gated_since='v1.3.0'),
    Feature('reports', 'Reports.', released=True),
    Feature('online_sales', 'Sales.', released=True, gated_since='v1.1.0'),
)"""

    def fake_show(self, mapping):
        def show(args, **kwargs):
            ref = args[2].split(':')[0]
            if ref not in mapping:
                raise subprocess.CalledProcessError(128, args)
            return mapping[ref]
        return mock.patch.object(changelog.subprocess, 'check_output', side_effect=show)

    def test_keys_gated_at_end_but_not_before(self):
        before = self.CATALOG_BEFORE.replace(
            "    Feature('reports'", "    Feature('online_sales', 'Sales.', released=True, gated_since='v1.1.0'),\n"
                                    "    Feature('reports'")
        with self.fake_show({'v1.2.0': before, 'HEAD': self.CATALOG_AFTER}):
            self.assertEqual(changelog.newly_gated('v1.2.0', 'HEAD'), [{'key': 'exams', 'gated_since': 'v1.3.0'}])

    def test_no_catalog_at_the_previous_ref(self):
        with self.fake_show({'HEAD': self.CATALOG_AFTER}):
            self.assertEqual([g['key'] for g in changelog.newly_gated('v0.9.0', 'HEAD')], ['exams', 'online_sales'])
        self.assertEqual(changelog.gated_keys(None), {})

    def test_markdown_lists_them_only_when_there_are_some(self):
        with mock.patch.object(changelog, 'git', side_effect=lambda *a: '2026-12-08' if a[0] == 'show' else 'abc'):
            plain = changelog.markdown('v1.3.0', 'v1.2.0', 'HEAD', [], [])
            gated = changelog.markdown('v1.3.0', 'v1.2.0', 'HEAD', [], [],
                                       [{'key': 'exams', 'gated_since': 'v1.3.0'}])
        self.assertNotIn('Newly gated', plain)
        self.assertIn('### Newly gated modules (1)', gated)
        self.assertIn('- `exams` (gated_since v1.3.0)', gated)


class ChangelogTests(unittest.TestCase):
    def test_first_release_lists_every_project_migration(self):
        result = changelog.migrations(None, 'HEAD')
        on_disk = sorted(str(p.relative_to(SCRIPTS.parent)) for p in
                         (SCRIPTS.parent / 'backend').glob('*/migrations/[0-9]*.py'))
        tracked = subprocess.check_output(['git', 'ls-files', 'backend/*/migrations/[0-9]*.py'],
                                          cwd=SCRIPTS.parent, text=True).split()
        self.assertEqual(sorted(m['path'] for m in result), sorted(set(on_disk) & set(tracked)))

    def test_write_is_idempotent(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d, 'CHANGELOG.md')
            changelog.write(path, 'v1.0.0', '## v1.0.0 (2026-01-01)\n\nfirst\n')
            changelog.write(path, 'v1.1.0', '## v1.1.0 (2026-02-01)\n\nsecond\n')
            changelog.write(path, 'v1.0.0', '## v1.0.0 (2026-01-01)\n\nfirst again\n')
            text = path.read_text()
        self.assertEqual(text.count('## v1.0.0'), 1)
        self.assertIn('first again', text)
        self.assertLess(text.index('## v1.1.0'), text.index('## v1.0.0'))


if __name__ == '__main__':
    unittest.main()
