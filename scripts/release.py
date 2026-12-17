#!/usr/bin/env python3
"""Release planning and the release manifest (docs/RELEASES.md). Standard library only.

  release.py plan --version vX.Y.Z [--client <slug>] [--namespace ghcr.io/<owner>] [--github-output FILE]
      Which images a release builds, with their build arguments. The client list always comes from clients/:
      every folder with a brand.ts, except folders starting with "_" (the template). A client is built only
      when clients/<slug>/build.json has an "apiOrigin" (the HTTPS origin baked into its two SPAs); a client
      without one (no server yet) is listed under "skipped" with the reason, never built half-configured.
      Browser error reporting (docs/ERROR_MONITORING.md) is off unless build.json has an "errorReportingDsn" (null
      by default): then that DSN is the client's VITE_SENTRY_DSN build argument. Without one the argument is not
      passed at all, and the build ships no reporting code.
      --client selects one client (build-client workflow): its frontend + dashboard, no backend.

  release.py manifest --plan plan.json --images DIR --changelog changelog.json --inventory inventory.json
                      [--previous-manifest previous-release.json] [--brand-preview brand-preview-<version>.tar.gz]
                      --out release.json
      Joins the plan, one JSON fragment per pushed image (written by the image job), the changelog and the
      backend image's migration inventory (`manage.py migration_inventory`) into release.json. Fails unless
      EVERY planned image has a digest: a partial release is never published.
      Migrations: the project migrations from the changelog (source "project", classified), plus the Django and
      library migrations this release adds compared with the previous release's inventory (source
      "third-party", policy "needs-review": listed for review, never blocking a deploy; docs/MIGRATION_POLICY.md).
      --brand-preview (the panel wizard's preview bundle, scripts/build-brand-preview.mjs) adds the top-level
      artifacts.brand_preview = {"file", "sha256", "size"}, measured here from the file itself, so the signed
      release.json pins the exact tarball the panel downloads beside it. It must be named
      brand-preview-<version>.tar.gz and be a regular file of 1 byte to 15 MB.

  release.py verify-artifacts --manifest release.json --dir DIR
      Publish job: every file release.json's "artifacts" names is in DIR with that size and sha256 (re-checked
      after the artifact hand-over between jobs, right before upload). Exits non-zero on any mismatch.

  release.py merge-client --manifest release.json --plan plan.json --images DIR --out release.json
                          [--signature release.json.sig --public-key scripts/server/release-signing.pub]
      build-client: replace one client's images in an existing release.json. With --public-key (the tag has a
      committed release key, so the release was published signed), the existing release.json must verify against
      --signature first (scripts/release_sign.py verify); a missing or bad signature refuses the merge, so a
      tampered asset is never re-signed.

  release.py check [--github-output FILE]
      Pull-request build check (workflow client-images.yml): the frontend + dashboard image of EVERY client
      folder, built and checked like a release image but never tagged as a release or pushed. A client whose
      build.json has no apiOrigin is still built, with the reserved origin https://api.invalid (RFC 6761: it
      never resolves) and "releasable": false; that origin exists only in this check, never in a plan or
      release.json, and such a client stays under "skipped" in the release plan until its apiOrigin is set.

Image names: <namespace>/edtech-backend, <namespace>/edtech-frontend-<slug>, <namespace>/edtech-dashboard-<slug>.
One repository per client image, so a registry can grant a client's pull account exactly its own images.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CLIENTS = ROOT / 'clients'
SCHEMA = 1
NUMBER = r'(0|[1-9][0-9]*)'
STABLE_RE = re.compile(rf'^v{NUMBER}\.{NUMBER}\.{NUMBER}$')
PRERELEASE_RE = re.compile(rf'^v{NUMBER}\.{NUMBER}\.{NUMBER}-[0-9A-Za-z]+(\.[0-9A-Za-z]+)*$')
SLUG_RE = re.compile(r'^[a-z0-9]+(-[a-z0-9]+)*$')
HOST = r'[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(:[0-9]{1,5})?'
ORIGIN_RE = re.compile(rf'^https://{HOST}$')
# A Sentry-protocol DSN (GlitchTip or Sentry): https://<public key>@<host>[:port][/<path>]/<project id>. The public
# key only: a "key:secret@" DSN is a server-side credential and never goes into a browser bundle.
DSN_RE = re.compile(rf'^https://[A-Za-z0-9]{{16,64}}@{HOST}(/[A-Za-z0-9._~-]+)*/[0-9]+$')
BUILD_KEYS = {'apiOrigin', 'errorReportingDsn'}
NAMESPACE_RE = re.compile(r'^[a-z0-9.-]+(:[0-9]+)?(/[a-z0-9._-]+)*$')
APPS = ('frontend', 'dashboard')
CHECK_VERSION = 'v0.0.0-check'
CHECK_NAMESPACE = 'ci.local'
CHECK_ORIGIN = 'https://api.invalid'


# The panel's limit for the brand preview tarball (CP contract W-1b v1, addition a), checked again here at release time.
BRAND_PREVIEW_MAX_BYTES = 15_000_000
SHA256_RE = re.compile(r'^[0-9a-f]{64}$')


def fail(msg: str):
    sys.exit(f'release.py: {msg}')


def check_version(version: str) -> bool:
    """True for a stable release, False for a pre-release; exits on anything else."""
    if len(version) <= 64 and STABLE_RE.match(version):
        return True
    if len(version) <= 64 and PRERELEASE_RE.match(version):
        return False
    fail(f'not a release version: {version!r} (expected vX.Y.Z or vX.Y.Z-<pre>)')


def clients() -> list[str]:
    found = sorted(p.parent.name for p in CLIENTS.glob('*/brand.ts') if not p.parent.name.startswith('_'))
    if not found:
        fail('no client folders under clients/')
    for slug in found:
        if not SLUG_RE.match(slug):
            fail(f'invalid client folder name: {slug!r}')
    return found


def build_config(slug: str) -> dict:
    """clients/<slug>/build.json, checked; {} when the file is missing."""
    path = CLIENTS / slug / 'build.json'
    if not path.is_file():
        return {}
    data = json.loads(path.read_text())
    if set(data) - BUILD_KEYS:
        fail(f'{path}: unknown keys {sorted(set(data) - BUILD_KEYS)}')
    origin = data.get('apiOrigin')
    if origin is not None and not (isinstance(origin, str) and ORIGIN_RE.match(origin)):
        fail(f'{path}: apiOrigin must be null or an https origin without path, got {origin!r}')
    dsn = data.get('errorReportingDsn')
    if dsn is not None and not (isinstance(dsn, str) and DSN_RE.match(dsn)):
        fail(f'{path}: errorReportingDsn must be null or a DSN https://<public key>@<host>/<project id> '
             f'(no secret), got {dsn!r}')
    return data


def api_origin(slug: str) -> str | None:
    return build_config(slug).get('apiOrigin')


def error_reporting_args(slug: str) -> dict:
    """The browser error-reporting build argument, only when a DSN is configured (absent, so off, otherwise)."""
    dsn = build_config(slug).get('errorReportingDsn')
    return {'VITE_SENTRY_DSN': dsn} if dsn else {}


def git(*args: str) -> str:
    return subprocess.check_output(['git', *args], cwd=ROOT, text=True).strip()


# The non-script files a server needs (R15, the control panel's Prepare stages; docs/RELEASES.md "server_files").
# Each has a FIXED role that the server scripts map to a fixed path on the server: no free paths, ever.
SERVER_FILES = (
    ('docker-compose.prod.yml', 'compose', '0644'),
    ('deploy/backup.sh', 'backup', '0755'),
    ('deploy/offsite-restic.sh', 'offsite_backup', '0755'),
    ('deploy/restore.sh', 'restore', '0755'),
    ('deploy/client-config.example.json', 'client_config_example', '0644'),
    ('deploy/nginx/frontend.conf', 'nginx_site_frontend', '0644'),
    ('deploy/nginx/dashboard.conf', 'nginx_site_dashboard', '0644'),
    ('deploy/nginx/api.conf', 'nginx_site_api', '0644'),
    ('deploy/nginx/rate-limit.conf', 'nginx_rate_limit', '0644'),
    ('deploy/nginx/00-default-deny.conf', 'nginx_default_deny', '0644'),
)


def server_files(sha: str) -> list:
    """[{path, sha256, mode, dest}] of SERVER_FILES at `sha`, in table order. A caller that installs them from the
    tag checks each one against this signed list; `dest` is the role, never a path."""
    out = []
    for path, dest, mode in SERVER_FILES:
        # a regular file only, whose git mode matches the table (a symlink would pin its target text, a submodule
        # nothing; an executable flag that changed would install with the wrong mode)
        entry = subprocess.run(['git', 'ls-tree', sha, '--', path], cwd=ROOT, capture_output=True, text=True).stdout
        git_mode = entry.split(None, 1)[0] if entry else ''
        if not git_mode:
            fail(f'{path} (server_files role {dest}) is missing at {sha}')
        if git_mode != {'0644': '100644', '0755': '100755'}[mode]:
            fail(f'{path} (server_files role {dest}) is git mode {git_mode} at {sha}, the table wants a regular {mode} file')
        try:
            blob = subprocess.check_output(['git', 'cat-file', 'blob', f'{sha}:{path}'], cwd=ROOT,
                                           stderr=subprocess.DEVNULL)
        except subprocess.CalledProcessError:
            fail(f'{path} (server_files role {dest}) is missing at {sha}')
        out.append({'path': path, 'sha256': hashlib.sha256(blob).hexdigest(), 'mode': mode, 'dest': dest})
    return out


def server_scripts(sha: str) -> dict:
    """{path: sha256 hex} of every file directly in scripts/server/ at `sha` (edtech-ops-setup.sh and the files it
    installs; release-signing.pub when committed). A caller that fetches them from the tag (the control panel's
    "prepare a new server") checks each one against this signed list before running anything."""
    import hashlib
    out = {}
    for line in git('ls-tree', sha, 'scripts/server/').splitlines():
        meta, path = line.split('\t', 1)
        if meta.split()[1] != 'blob':
            continue
        blob = subprocess.check_output(['git', 'cat-file', 'blob', f'{sha}:{path}'], cwd=ROOT)
        out[path] = hashlib.sha256(blob).hexdigest()
    if 'scripts/server/edtech-ops-setup.sh' not in out:
        fail(f'scripts/server/edtech-ops-setup.sh is missing at {sha}')
    return dict(sorted(out.items()))


def plan(version: str, client: str | None, namespace: str) -> dict:
    stable = check_version(version)
    if not NAMESPACE_RE.match(namespace):
        fail(f'invalid image namespace: {namespace!r}')
    names = clients()
    if client is not None and client not in names:
        fail(f'unknown client {client!r}; client folders: {", ".join(names)}')
    sha = git('rev-parse', 'HEAD')
    common = {'PLATFORM_VERSION': version, 'GIT_SHA': sha}
    images, skipped = [], []
    if client is None:
        images.append({'id': 'backend', 'app': 'backend', 'client': None,
                       'image': f'{namespace}/edtech-backend', 'build_args': dict(common)})
    for slug in ([client] if client else names):
        origin = api_origin(slug)
        if origin is None:
            if client:
                fail(f'clients/{slug}/build.json has no apiOrigin: set it before building this client')
            skipped.append({'client': slug, 'reason': 'clients/<slug>/build.json has no apiOrigin (no server yet)'})
            continue
        for app in APPS:
            images.append({'id': f'{app}-{slug}', 'app': app, 'client': slug,
                           'image': f'{namespace}/edtech-{app}-{slug}',
                           'build_args': {**common, 'VITE_CLIENT': slug, 'VITE_API_URL': origin,
                                          **error_reporting_args(slug)}})
    return {'schema': SCHEMA, 'version': version, 'stable': stable, 'git_sha': sha,
            'tags': [version, sha], 'images': images, 'skipped': skipped}


def check(namespace: str = CHECK_NAMESPACE) -> dict:
    """Every client folder's two web images for the pull-request build check (never pushed)."""
    sha = git('rev-parse', 'HEAD')
    images = []
    for slug in clients():
        origin = api_origin(slug)
        for app in APPS:
            images.append({'id': f'{app}-{slug}', 'app': app, 'client': slug,
                           'image': f'{namespace}/edtech-{app}-{slug}', 'releasable': origin is not None,
                           'build_args': {'PLATFORM_VERSION': CHECK_VERSION, 'GIT_SHA': sha,
                                          'VITE_CLIENT': slug, 'VITE_API_URL': origin or CHECK_ORIGIN,
                                          **error_reporting_args(slug)}})
    return {'version': CHECK_VERSION, 'git_sha': sha, 'images': images}


def write_check_output(path: str, the_check: dict):
    matrix = {'include': [{'id': i['id'], 'app': i['app'], 'client': i['client'], 'image': i['image'],
                           'releasable': i['releasable'],
                           'args': '\n'.join(f'{k}={v}' for k, v in i['build_args'].items())}
                          for i in the_check['images']]}
    with open(path, 'a') as out:
        out.write(f'matrix={json.dumps(matrix)}\nversion={the_check["version"]}\nsha={the_check["git_sha"]}\n')


def load_fragments(directory: Path) -> dict:
    out = {}
    for path in sorted(directory.rglob('*.json')):
        frag = json.loads(path.read_text())
        if frag['id'] in out:
            fail(f'two image fragments for {frag["id"]} ({path.name}): refusing to pick one')
        out[frag['id']] = frag
    return out


def resolve_images(the_plan: dict, directory: Path) -> list[dict]:
    fragments = load_fragments(directory)
    unplanned = sorted(set(fragments) - {item['id'] for item in the_plan['images']})
    if unplanned:
        fail(f'image fragments not in the plan: {", ".join(unplanned)}')
    images, missing = [], []
    for item in the_plan['images']:
        frag = fragments.get(item['id'])
        if not frag or not re.match(r'^sha256:[0-9a-f]{64}$', frag.get('digest', '')):
            missing.append(item['id'])
            continue
        if frag.get('version') != the_plan['version'] or frag.get('git_sha') != the_plan['git_sha']:
            fail(f'{item["id"]}: fragment is for {frag.get("version")}/{frag.get("git_sha")}, not this release')
        images.append({'app': item['app'], 'client': item['client'], 'image': item['image'],
                       'tags': the_plan['tags'], 'digest': frag['digest'],
                       'ref': f'{item["image"]}@{frag["digest"]}', 'size_bytes': frag.get('size_bytes')})
    if missing:
        fail(f'images missing or without digest: {", ".join(missing)}; no manifest for a partial release')
    return images


def third_party_added(inventory: list, previous: dict | None) -> list:
    """Django/library migrations in this release's inventory that the previous release did not ship."""
    if previous is not None and 'migration_inventory' not in previous:
        fail('the previous release.json has no migration_inventory')
    before = set(previous['migration_inventory']) if previous else set()
    return [{'name': m['name'], 'source': 'third-party', 'policy': 'needs-review', 'operations': [],
             'reason': m.get('reason', '')} for m in inventory
            if m.get('source') == 'third-party' and m['name'] not in before]


def notes(markdown: str, third_party: list, first: bool) -> str:
    if not third_party:
        return markdown
    lines = ['', f'### Third-party migrations ({len(third_party)}, needs review)', '']
    if first:
        lines += ['First release: Django and library migrations up to this tag (already applied on existing servers).', '']
    lines += [f'- `{m["name"]}`: needs-review' for m in third_party]
    return markdown.rstrip('\n') + '\n' + '\n'.join(lines) + '\n'


def sha256_of(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open('rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            digest.update(chunk)
    return digest.hexdigest()


def brand_preview(path: Path, version: str) -> dict:
    """artifacts.brand_preview, measured from the tarball itself (never copied from the builder's output)."""
    name = f'brand-preview-{version}.tar.gz'
    if path.name != name:
        fail(f'brand preview must be named {name}, got {path.name}')
    if path.is_symlink() or not path.is_file():
        fail(f'{path}: brand preview is not a regular file')
    size = path.stat().st_size
    if not 0 < size <= BRAND_PREVIEW_MAX_BYTES:
        fail(f'{path}: brand preview is {size} bytes (allowed: 1 to {BRAND_PREVIEW_MAX_BYTES})')
    return {'file': name, 'sha256': sha256_of(path), 'size': size}


def verify_artifacts(the_manifest: dict, directory: Path) -> list[str]:
    """The files release.json's artifacts name, checked in `directory`; returns their paths for upload."""
    artifacts = the_manifest.get('artifacts', {})
    if not isinstance(artifacts, dict):
        fail('release.json: artifacts is not an object')
    paths = []
    for key, entry in sorted(artifacts.items()):
        if not isinstance(entry, dict) or set(entry) != {'file', 'sha256', 'size'}:
            fail(f'release.json: artifacts.{key} must have exactly file, sha256 and size')
        name, sha, size = entry['file'], entry['sha256'], entry['size']
        if not isinstance(name, str) or not re.match(r'^[A-Za-z0-9][A-Za-z0-9._-]*$', name) or name.endswith('.json'):
            fail(f'release.json: artifacts.{key}.file is not a plain asset name: {name!r}')
        if not isinstance(sha, str) or not SHA256_RE.match(sha) or type(size) is not int or size <= 0:
            fail(f'release.json: artifacts.{key} has a bad sha256 or size')
        path = directory / name
        if path.is_symlink() or not path.is_file():
            fail(f'{path}: missing (release.json artifacts.{key})')
        if path.stat().st_size != size or sha256_of(path) != sha:
            fail(f'{path}: size or sha256 differs from release.json artifacts.{key}')
        paths.append(str(path))
    return paths


def manifest(the_plan: dict, images_dir: Path, changelog: dict, inventory: list, previous: dict | None,
             preview: Path | None = None) -> dict:
    images = resolve_images(the_plan, images_dir)
    third_party = third_party_added(inventory, previous)
    project = [{**m, 'source': 'project'} for m in changelog['migrations']]
    artifacts = {'brand_preview': brand_preview(preview, the_plan['version'])} if preview else {}
    result = {
        'schema': SCHEMA,
        'version': the_plan['version'],
        'stable': the_plan['stable'],
        'git_sha': the_plan['git_sha'],
        'previous_version': changelog.get('previous'),
        'date': git('show', '-s', '--format=%cI', the_plan['git_sha']),
        'images': {
            'backend': next(i for i in images if i['app'] == 'backend'),
            'clients': {c: {i['app']: i for i in images if i['client'] == c}
                        for c in sorted({i['client'] for i in images if i['client']})},
        },
        'skipped_clients': the_plan['skipped'],
        'server_scripts': server_scripts(the_plan['git_sha']),
        'server_files': server_files(the_plan['git_sha']),
        'migrations': project + third_party,
        'migration_inventory': [m['name'] for m in inventory],
        'changes': changelog['changes'],
        'changelog_markdown': notes(changelog['markdown'], third_party, previous is None),
    }
    if artifacts:
        result['artifacts'] = artifacts
    return result


def verify_existing(manifest: Path, signature: Path | None, public_key: Path):
    """The published release.json is genuine before build-client merges into it (and the sign job re-signs it)."""
    if signature is None or not signature.is_file():
        fail(f'{manifest}: the release is signed (a release key is committed) but no release.json.sig was given')
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import release_sign
    print(release_sign.verify(manifest, signature, public_key))


def merge_client(existing: dict, the_plan: dict, images_dir: Path) -> dict:
    if existing.get('version') != the_plan['version'] or existing.get('git_sha') != the_plan['git_sha']:
        fail('release.json and the build-client plan are for different releases')
    images = resolve_images(the_plan, images_dir)
    slug = images[0]['client']
    existing['images']['clients'][slug] = {i['app']: i for i in images}
    existing['images']['clients'] = dict(sorted(existing['images']['clients'].items()))
    existing['skipped_clients'] = [s for s in existing.get('skipped_clients', []) if s['client'] != slug]
    return existing


def write_github_output(path: str, the_plan: dict):
    matrix = {'include': [{'id': i['id'], 'app': i['app'], 'client': i['client'] or ''} for i in the_plan['images']]}
    with open(path, 'a') as out:
        out.write(f'matrix={json.dumps(matrix)}\nversion={the_plan["version"]}\n')
        out.write(f'sha={the_plan["git_sha"]}\nstable={str(the_plan["stable"]).lower()}\n')


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest='cmd', required=True)
    sp = sub.add_parser('plan')
    sp.add_argument('--version', required=True)
    sp.add_argument('--client')
    sp.add_argument('--namespace', default='ghcr.io/local')
    sp.add_argument('--github-output')
    sm = sub.add_parser('manifest')
    sm.add_argument('--plan', required=True, type=Path)
    sm.add_argument('--images', required=True, type=Path)
    sm.add_argument('--changelog', required=True, type=Path)
    sm.add_argument('--inventory', required=True, type=Path)
    sm.add_argument('--previous-manifest', type=Path)
    sm.add_argument('--brand-preview', type=Path)
    sm.add_argument('--out', required=True, type=Path)
    sc = sub.add_parser('merge-client')
    sc.add_argument('--manifest', required=True, type=Path)
    sc.add_argument('--plan', required=True, type=Path)
    sc.add_argument('--images', required=True, type=Path)
    sc.add_argument('--out', required=True, type=Path)
    sc.add_argument('--signature', type=Path)
    sc.add_argument('--public-key', type=Path)
    sv = sub.add_parser('verify-artifacts')
    sv.add_argument('--manifest', required=True, type=Path)
    sv.add_argument('--dir', required=True, type=Path)
    sk = sub.add_parser('check')
    sk.add_argument('--github-output')
    a = p.parse_args(argv)
    if a.cmd == 'check':
        result = check()
        if a.github_output:
            write_check_output(a.github_output, result)
        print(json.dumps(result, indent=2))
    elif a.cmd == 'plan':
        result = plan(a.version, a.client, a.namespace.lower())
        if a.github_output:
            write_github_output(a.github_output, result)
        print(json.dumps(result, indent=2))
    elif a.cmd == 'manifest':
        previous = json.loads(a.previous_manifest.read_text()) if a.previous_manifest else None
        result = manifest(json.loads(a.plan.read_text()), a.images, json.loads(a.changelog.read_text()),
                          json.loads(a.inventory.read_text()), previous, a.brand_preview)
        a.out.write_text(json.dumps(result, indent=2, ensure_ascii=False) + '\n')
    elif a.cmd == 'verify-artifacts':
        print('\n'.join(verify_artifacts(json.loads(a.manifest.read_text()), a.dir)))
    else:
        if a.public_key is not None:
            verify_existing(a.manifest, a.signature, a.public_key)
        elif a.signature is not None:
            fail('--signature needs --public-key')
        result = merge_client(json.loads(a.manifest.read_text()), json.loads(a.plan.read_text()), a.images)
        a.out.write_text(json.dumps(result, indent=2, ensure_ascii=False) + '\n')


if __name__ == '__main__':
    main()
