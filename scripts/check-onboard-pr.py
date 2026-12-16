#!/usr/bin/env python3
"""The onboarding PR guard (client-onboard-guard; Supervisor 16 Dec 13:40, the server-side half of the panel's
auto-merge exception for a new client).

  python3 -I scripts/check-onboard-pr.py <base sha> <head sha>     run in a checkout of BASE that has <head> fetched

The guard's code (this file, new_client.py, check-brand.py, the schemas, clients/_template) is the base checkout's:
a PR cannot change the rules it is judged by. The PR is read only from git objects (ls-tree / cat-file), never from a
working tree, so nothing in it (symlinks, .gitattributes, odd names) is ever materialised by git.

A PR the control plane opens for a new client may only ADD one new client folder, exactly as scripts/new_client.py
writes it. This fails when:
  - the PR history has a merge commit, or any commit changes anything but adding files under clients/<slug>/
    (so a rebase-merge, which replays the commits, cannot bring in more than the final tree shows);
  - more than one slug, a reserved or bad slug, or clients/<slug> already exists on <base>;
  - an entry is not a plain file (symlink, submodule, executable);
  - the folder has a landing.json (the wizard sends no landing content yet: owner, 16 Dec 13:36);
  - the folder's set of paths and their bytes are not exactly what new_client.py makes from the folder's own
    brand.json and public files (which also runs scripts/check-brand.py: schema, asset types, SVG allowlist,
    sizes, nothing unlisted in public/). Exact path sets: no ignore list, every name counts.
Exit 0 ok, 1 refused (reasons on stdout, one per line), 2 bad arguments or an error.
"""
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SLUG_RE = re.compile(r'[a-z0-9][a-z0-9-]{1,38}[a-z0-9]')
PLAIN_FILE = '100644'


def git(repo, *args, raw=False):
    result = subprocess.run(['git', '-C', str(repo), *args], capture_output=True)
    if result.returncode != 0:
        raise RuntimeError(f'git {" ".join(args)}: {result.stderr.decode(errors="replace").strip()}')
    return result.stdout if raw else result.stdout.decode('utf-8', errors='surrogateescape')


def changes(repo, a, b):
    """[(status, path)] between two commits, -z so no name is quoted or split."""
    fields = [f for f in git(repo, 'diff', '--no-renames', '--no-ext-diff', '--name-status', '-z', a, b).split('\0')
              if f != '']
    return list(zip(fields[0::2], fields[1::2]))


def show(path):
    """A path as text, quoted only when it holds something other than plain visible ASCII."""
    return path if re.fullmatch(r'[\x21-\x7e]+', path) else repr(path)


def folder_problem(path, status):
    parts = path.split('/')
    if len(parts) < 3 or parts[0] != 'clients':
        return f'{show(path)}: outside clients/<slug>/ ({status})'
    if status != 'A':
        return f'{show(path)}: {status} (an onboarding PR only adds files)'
    return None


def tree_files(root: Path):
    """{relative path: bytes} of every file below root (symlinks are not followed and count as files)."""
    out = {}
    for dirpath, dirnames, filenames in os.walk(root, followlinks=False):
        for name in filenames + [d for d in dirnames if (Path(dirpath) / d).is_symlink()]:
            full = Path(dirpath) / name
            out[full.relative_to(root).as_posix()] = b'<symlink>' if full.is_symlink() else full.read_bytes()
    return out


def check(repo: Path, base: str, head: str):
    repo = repo.resolve()
    if git(repo, 'rev-list', '--merges', f'{base}..{head}').strip():
        return ['the PR history has a merge commit (rebase it onto the base branch)']
    final = changes(repo, git(repo, 'merge-base', base, head).strip(), head)
    if not final:
        return ['the PR changes nothing']
    problems = []
    for status, path in final:
        reason = folder_problem(path, status)
        if reason:
            problems.append(reason)
    # Each commit too: a rebase-merge replays them, so a change undone later must still be refused.
    for commit in git(repo, 'rev-list', '--reverse', f'{base}..{head}').split():
        for status, path in changes(repo, f'{commit}^', commit):
            reason = folder_problem(path, status)
            if reason and reason not in problems:
                problems.append(f'{reason} in commit {commit[:12]}')
    slugs = {path.split('/')[1] for _, path in final if path.startswith('clients/') and path.count('/') >= 2}
    if len(slugs) != 1:
        return problems + [f'the PR must add exactly one client folder (found: {sorted(slugs) or "none"})']
    slug = slugs.pop()
    if not SLUG_RE.fullmatch(slug):
        return problems + [f'clients/{show(slug)}: not a client slug']
    if git(repo, 'ls-tree', base, f'clients/{slug}').strip():
        problems.append(f'clients/{slug} already exists on the base branch (onboarding never edits a client)')

    prefix = f'clients/{slug}/'
    files = {}
    for entry in git(repo, 'ls-tree', '-r', '-z', '--full-tree', head, prefix).split('\0'):
        if not entry:
            continue
        meta, path = entry.split('\t', 1)
        mode, kind, sha = meta.split(' ')
        if mode != PLAIN_FILE or kind != 'blob':
            problems.append(f'{show(path)}: not a plain file (mode {mode})')
            continue
        files[path[len(prefix):]] = sha
    if 'landing.json' in files:
        problems.append(f'{prefix}landing.json: the wizard sends no landing content yet')
    if 'brand.json' not in files:
        problems.append(f'{prefix}brand.json: missing')
    if problems:
        return problems

    with tempfile.TemporaryDirectory() as tmp:
        pr = {}
        for rel, sha in files.items():
            if any(part in ('', '.', '..') for part in rel.split('/')):
                return [f'{prefix}{show(rel)}: not a plain path']
            pr[rel] = git(repo, 'cat-file', 'blob', sha, raw=True)
        src = Path(tmp) / 'input'
        (src / 'public').mkdir(parents=True)
        (src / 'brand.json').write_bytes(pr['brand.json'])
        for rel, data in pr.items():
            if rel.startswith('public/'):
                target = src / rel
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(data)
        clients = Path(tmp) / 'clients'
        clients.mkdir()
        made = subprocess.run([sys.executable, '-I', str(ROOT / 'scripts' / 'new_client.py'), slug, '--from', str(src),
                               '--clients-dir', str(clients)], capture_output=True, text=True)
        if made.returncode != 0:
            reasons = [line for line in made.stderr.splitlines() if line.strip()]
            return [f'clients/{slug}: {line}' for line in reasons] or [f'clients/{slug}: the generator refused it']
        expected = tree_files(clients / slug)
    problems += [f'{prefix}{rel}: missing (the generator writes it)' for rel in sorted(expected.keys() - pr.keys())]
    problems += [f'{prefix}{show(rel)}: not something the generator writes' for rel in sorted(pr.keys() - expected.keys())]
    problems += [f'{prefix}{rel}: differs from what the generator writes'
                 for rel in sorted(expected.keys() & pr.keys()) if expected[rel] != pr[rel]]
    return problems


def main(argv):
    if len(argv) != 2:
        print(__doc__.strip().split('\n\n')[1])
        return 2
    try:
        problems = check(Path.cwd(), *argv)
    except (RuntimeError, OSError, subprocess.SubprocessError, ValueError) as exc:
        print(f'check-onboard-pr: {exc}')
        return 2
    for line in problems:
        print(line)
    if not problems:
        print('check-onboard-pr: ok (one new client folder, exactly as scripts/new_client.py writes it)')
    return 1 if problems else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
