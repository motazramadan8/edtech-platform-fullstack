#!/usr/bin/env python3
"""The onboarding PR guard (client-onboard-guard; Supervisor 16 Dec 13:40, the server-side half of the panel's
auto-merge exception for a new client).

  python3 <base checkout>/scripts/check-onboard-pr.py <base sha> <head sha>   run in the repository at <head>

The guard's code (this file, new_client.py, check-brand.py, the schemas, clients/_template) is taken from where THIS
file lives, which CI checks out from the base commit: a PR cannot change the rules it is judged by. The PR's ".onboard-
guard" folder name is outside clients/, so it is refused like any other path.

A PR the control plane opens for a new client (labelled `onboard`, or from the panel's bot) may only ADD one new client
folder, exactly as scripts/new_client.py writes it. This fails when:
  - anything outside clients/<slug>/ changes (added, modified, deleted, renamed, mode-changed), or more than one slug;
  - clients/<slug> already exists on <base> (an onboarding PR never edits a client) or the slug is reserved (_...);
  - an entry is not a plain file (symlink, submodule, executable);
  - the folder has a landing.json (the wizard sends no landing content yet: owner, 16 Dec 13:36);
  - the folder is not byte for byte what new_client.py makes from the folder's own brand.json and public files
    (that covers brand.ts, build.json, Landing.tsx, i18n/ and GENERATED, and runs scripts/check-brand.py: schema,
    asset types, SVG allowlist, sizes, nothing unlisted in public/).
Exit 0 ok, 1 refused (reasons on stdout, one per line), 2 bad arguments or git failure.
"""
import filecmp
import re
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SLUG_RE = re.compile(r'^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$')
PLAIN_FILE = '100644'


def git(repo, *args):
    result = subprocess.run(['git', '-C', str(repo), *args], capture_output=True, text=True)
    if result.returncode != 0:
        raise RuntimeError(f'git {" ".join(args)}: {result.stderr.strip()}')
    return result.stdout


def compare(expected: Path, actual: Path, rel=''):
    """Differences between two folder trees (names and bytes), as readable lines."""
    out = []
    cmp = filecmp.dircmp(expected, actual)
    out += [f'{rel}{name}: missing (the generator writes it)' for name in sorted(cmp.left_only)]
    out += [f'{rel}{name}: not something the generator writes' for name in sorted(cmp.right_only)]
    for name in sorted(cmp.common_files):
        if not filecmp.cmp(expected / name, actual / name, shallow=False):
            out.append(f'{rel}{name}: differs from what the generator writes')
    out += [f'{rel}{name}: file and folder mixed up' for name in sorted(cmp.common_funny)]
    for name in sorted(cmp.common_dirs):
        out += compare(expected / name, actual / name, f'{rel}{name}/')
    return out


def check(repo: Path, base: str, head: str):
    repo = repo.resolve()
    problems = []
    changes = [line.split('\t') for line in
               git(repo, 'diff', '--no-renames', '--name-status', f'{base}...{head}').splitlines() if line]
    if not changes:
        return ['the PR changes nothing']
    slugs = set()
    for status, *paths in changes:
        for path in paths:
            parts = path.split('/')
            if len(parts) < 3 or parts[0] != 'clients':
                problems.append(f'{path}: outside clients/<slug>/ ({status})')
            else:
                slugs.add(parts[1])
        if status != 'A':
            problems.append(f'{paths[-1]}: {status} (an onboarding PR only adds files)')
    if len(slugs) != 1:
        return problems + [f'the PR must add exactly one client folder (found: {sorted(slugs) or "none"})']
    slug = slugs.pop()
    if not SLUG_RE.match(slug) or slug.startswith('_'):
        return problems + [f'clients/{slug}: not a client slug']
    if git(repo, 'ls-tree', base, f'clients/{slug}').strip():
        problems.append(f'clients/{slug} already exists on the base branch (onboarding never edits a client)')
    for line in git(repo, 'ls-tree', '-r', head, f'clients/{slug}/').splitlines():
        mode, _, rest = line.split(' ', 2)
        if mode != PLAIN_FILE:
            problems.append(f'{rest.split(chr(9), 1)[1]}: not a plain file (mode {mode})')
    folder = repo / 'clients' / slug
    if (folder / 'landing.json').exists():
        problems.append(f'clients/{slug}/landing.json: the wizard sends no landing content yet')
    if problems or not (folder / 'brand.json').is_file():
        return problems + ([] if (folder / 'brand.json').is_file() else [f'clients/{slug}/brand.json: missing'])

    # Regenerate from the PR's own inputs and require the folder to be exactly that.
    with tempfile.TemporaryDirectory() as tmp:
        src = Path(tmp) / 'input'
        (src / 'public').mkdir(parents=True)
        (src / 'brand.json').write_bytes((folder / 'brand.json').read_bytes())
        if (folder / 'public').is_dir():
            subprocess.run(['cp', '-R', f'{folder / "public"}/.', str(src / 'public')], check=True)
        clients = Path(tmp) / 'clients'
        clients.mkdir()
        made = subprocess.run([sys.executable, '-I', str(ROOT / 'scripts' / 'new_client.py'), slug, '--from', str(src),
                               '--clients-dir', str(clients)], capture_output=True, text=True)
        if made.returncode != 0:
            reasons = [line for line in made.stderr.splitlines() if line.strip()]
            return [f'clients/{slug}: {line}' for line in reasons] or [f'clients/{slug}: the generator refused it']
        problems += [f'clients/{slug}/{line}' for line in compare(clients / slug, folder)]
    return problems


def main(argv):
    if len(argv) != 2:
        print(__doc__.strip().split('\n\n')[1])
        return 2
    try:
        problems = check(Path.cwd(), *argv)
    except RuntimeError as exc:
        print(f'check-onboard-pr: {exc}')
        return 2
    for line in problems:
        print(line)
    if not problems:
        print('check-onboard-pr: ok (one new client folder, exactly as scripts/new_client.py writes it)')
    return 1 if problems else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
