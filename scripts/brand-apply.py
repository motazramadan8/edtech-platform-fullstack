#!/usr/bin/env python3
"""brand-apply: the exact file changes of a wizard EDIT of a generated client (overnight queue 7; the panel's W-2).

  python3 -I scripts/brand-apply.py <slug> [--base <commit>] < request.json > result.json
      run in a git checkout of the platform repository; <commit> (default HEAD) is the main tip the panel recorded

request.json (UTF-8, at most 16 MiB):
  {"v": 1,
   "brand": { the client's full edited brand.json object },
   "files": {"public/student/logo.svg": "<base64>", ...}}   only the uploads that are new or replaced; every other
                                                             public/ file stays as on <commit>, and one that the
                                                             new brand.json no longer names is removed

result.json, one JSON object on stdout:
  {"v": 1, "status": "ok", "slug": "...", "base": "<full sha of commit>",
   "changes": [{"path": "clients/<slug>/brand.ts", "action": "modify", "base64": "..."},
               {"path": "clients/<slug>/public/student/old.svg", "action": "delete"}, ...]}
  status "unchanged": the edit changes nothing ("changes" is []); "refused": "problems" lists the reasons.

The panel commits exactly "changes" as ONE commit on <commit> (branch panel/brand-<slug>-<n>). That commit is what
the onboarding guard (scripts/check-onboard-pr.py, EDIT kind) accepts: the result comes from the guard's own
generate() over the same inputs, and every rule the guard can check before a push is checked here first with the
guard's words. The guard still decides; this tool only saves a refused PR.
Exit 0 ok or unchanged, 1 refused (a bad request included), 2 bad arguments or an error (an unknown commit).
A new favicon goes in twice, as public/student/<file> and public/dashboard/<file>: the staff app has its own copy.
"""
import base64
import binascii
import importlib.util
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MAX_REQUEST = 16 * 1024 * 1024
UPLOAD = re.compile(r'public/(student|dashboard)/[A-Za-z0-9_-]+(/[A-Za-z0-9_-]+)*\.[a-z0-9]{2,5}')

_spec = importlib.util.spec_from_file_location('check_onboard_pr', ROOT / 'scripts' / 'check-onboard-pr.py')
guard = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(guard)


def dump(data):
    return json.dumps(data, ensure_ascii=False)


def refused(problems):
    return {'v': 1, 'status': 'refused', 'problems': problems}


def read_request(raw: bytes):
    """(brand.json bytes, {public/... : bytes}) or a list of problems."""
    if len(raw) > MAX_REQUEST:
        return [f'the request is over {MAX_REQUEST} bytes']
    try:
        request = json.loads(raw.decode('utf-8'))
    except (UnicodeDecodeError, ValueError, RecursionError):
        return ['the request is not UTF-8 JSON']
    if (not isinstance(request, dict) or type(request.get('v')) is not int or request['v'] != 1
            or set(request) - {'v', 'brand', 'files'}):
        return ['the request must be {"v": 1, "brand": {...}, "files": {...}} and nothing else']
    if not isinstance(request.get('brand'), dict):
        return ['"brand" must be the brand.json object']
    files = request.get('files', {})
    if not isinstance(files, dict):
        return ['"files" must map public/... paths to base64']
    problems, uploads = [], {}
    for rel, text in files.items():
        if not isinstance(rel, str) or not UPLOAD.fullmatch(rel):
            problems.append(f'files: {guard.show(str(rel))}: not a public/student/... or public/dashboard/... path')
            continue
        try:
            uploads[rel] = base64.b64decode(text, validate=True)
        except (binascii.Error, TypeError, ValueError):
            problems.append(f'files: {rel}: not base64')
    if problems:
        return problems
    try:
        brand = json.dumps(request['brand'], ensure_ascii=False, indent=2).encode('utf-8') + b'\n'
    except (UnicodeEncodeError, RecursionError, ValueError):
        return ['"brand" holds text that is not valid Unicode (a lone surrogate) or is nested too deep']
    return brand, uploads


def apply(repo: Path, slug: str, base: str, raw: bytes):
    base = guard.git(repo, 'rev-parse', '--verify', f'{base}^{{commit}}').strip()  # an unknown commit: an error (2)
    if not guard.SLUG_RE.fullmatch(slug):
        return refused([f'clients/{guard.show(slug)}: not a client slug'])
    read = read_request(raw)
    if isinstance(read, list):
        return refused(read)
    brand_bytes, uploads = read
    prefix = f'clients/{slug}/'
    problems = []
    base_files = guard.plain_files(repo, base, prefix, problems)
    if not base_files:
        return refused([f'clients/{slug} does not exist on {base[:12]}: a new client is not an edit'])
    if guard.MARKER not in base_files:
        problems.append(f'clients/{slug} was not made by scripts/new_client.py (no {guard.MARKER} on the base): '
                        'a hand-made client folder is never edited by the wizard')
    if problems:
        return refused(problems)
    old = guard.blobs(repo, base_files, prefix)
    if old is None or 'brand.json' not in old:
        return refused([f'clients/{slug} on the base has no brand.json: not a folder the wizard can edit'])

    new_brand = json.loads(brand_bytes)
    try:
        old_brand = json.loads(old['brand.json'])
    except ValueError:
        old_brand = None
    if not isinstance(old_brand, dict):
        return refused([f'clients/{slug}/brand.json on the base is not a JSON object'])
    if new_brand.get('slug') != slug:
        problems.append(f'brand.json: slug must stay "{slug}" (the folder name)')
    if new_brand.get('apiOrigin') != old_brand.get('apiOrigin'):
        problems.append(f'{prefix}brand.json: apiOrigin changes (a live client would call another host): '
                        'that goes to the owner, never auto-merged')
    if problems:
        return refused(problems)

    made, base_again = guard.generate(slug, old, old, old)
    if made is not None:
        return refused([f'clients/{slug} on the base: {line}' for line in made])
    drift = sorted(rel for rel in base_again.keys() | old.keys() if base_again.get(rel) != old.get(rel))
    if drift:
        return refused([f'clients/{slug} on the base is not exactly what the generator writes '
                        f'({", ".join(map(guard.show, drift[:5]))}{" …" if len(drift) > 5 else ""}): '
                        'an edit would undo that hand work, so it is not auto-edited'])

    # The guard's inputs: the PR's brand.json and public/ files. Here: the base's public/ files with the uploads on
    # top; the generator keeps only those the new brand.json (and the base's landing.json) name.
    inputs = {rel: data for rel, data in old.items() if rel.startswith('public/')}
    inputs.update(uploads)
    inputs['brand.json'] = brand_bytes
    made, expected = guard.generate(slug, inputs, old, old)
    if made is not None:
        return refused([f'clients/{slug}: {line}' for line in made])

    changes = []
    for rel in sorted(expected.keys() | old.keys()):
        if rel not in expected:
            changes.append({'path': prefix + rel, 'action': 'delete'})
        elif expected[rel] != old.get(rel):
            changes.append({'path': prefix + rel, 'action': 'add' if rel not in old else 'modify',
                            'base64': base64.b64encode(expected[rel]).decode('ascii')})
    return {'v': 1, 'status': 'ok' if changes else 'unchanged', 'slug': slug, 'base': base, 'changes': changes}


def main(argv):
    base = 'HEAD'
    if len(argv) == 3 and argv[1] == '--base':
        argv, base = argv[:1], argv[2]
    if len(argv) != 1 or argv[0].startswith('-'):
        print(__doc__.strip().split('\n\n')[1], file=sys.stderr)
        return 2
    try:
        result = apply(Path.cwd(), argv[0], base, sys.stdin.buffer.read(MAX_REQUEST + 1))
    except (RuntimeError, OSError, ValueError) as exc:
        print(dump({'v': 1, 'status': 'error', 'problems': [f'brand-apply: {exc}']}))
        return 2
    print(dump(result))
    return 1 if result['status'] == 'refused' else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
