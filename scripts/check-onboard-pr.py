#!/usr/bin/env python3
"""The onboarding PR guard (client-onboard-guard; Supervisor 16 Dec 13:40, the server-side half of the panel's
auto-merge exception for a new client; owner 16 Dec 17:11: and for a wizard EDIT of a client the generator made).

  python3 -I scripts/check-onboard-pr.py <base sha> <head sha> [--head-ref <branch>]
      run in a checkout of BASE that has <head> fetched; --head-ref is the PR's head branch (in this repository)

The guard's code (this file, new_client.py, check-brand.py, the schemas, clients/_template) is the base checkout's:
a PR cannot change the rules it is judged by. The PR is read only from git objects (ls-tree / cat-file), never from a
working tree, so nothing in it (symlinks, .gitattributes, odd names) is ever materialised by git.

A PR the control plane opens touches exactly ONE client folder, clients/<slug>/, and is one of two kinds:
  NEW   clients/<slug> does not exist on <base>: the PR may only ADD files, and the folder must be exactly what
        `new_client.py <slug>` makes from the folder's own brand.json and public files.
  EDIT  clients/<slug> exists on <base> AND has GENERATED there (a hand-made client folder is never auto-merged):
        the PR may add, modify or remove files inside it, its head branch must be panel/brand-<slug>-<n>, and the
        folder must be exactly what `new_client.py <slug> --update` makes from the BASE folder plus the PR's
        brand.json and public files. So what the wizard does not own (i18n/, legal texts, build.json's error
        reporting DSN, landing.json) stays byte for byte as on <base>, and brand.json's slug stays the folder's.
Either kind fails when:
  - the PR history has a merge commit, or any commit changes anything outside clients/<slug>/ (so a rebase-merge,
    which replays the commits, cannot bring in more than the final tree shows), or uses a status its kind forbids;
  - more than one slug, or a reserved or bad slug;
  - an entry is not a plain file (symlink, submodule, executable);
  - landing.json is added or changed (the wizard sends no landing content yet: owner, 16 Dec 13:36);
  - the folder's set of paths and their bytes differ from the generator's (which also runs scripts/check-brand.py:
    schema, asset types, SVG allowlist, sizes, nothing unlisted in public/). Exact path sets: no ignore list.
Exit 0 ok, 1 refused (reasons on stdout, one per line), 2 bad arguments or an error.
"""
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SLUG_RE = re.compile(r'[a-z0-9][a-z0-9-]{1,38}[a-z0-9]')
PLAIN_FILE = '100644'
MARKER = 'GENERATED'  # new_client.py's: a folder the generator made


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


def folder_problem(path, status, prefix, edit):
    if not path.startswith(prefix) or path == prefix:
        return f'{show(path)}: outside {prefix} ({status})'
    if edit and status not in ('A', 'M', 'D'):
        return f'{show(path)}: {status} (an edit only adds, modifies or removes files)'
    if not edit and status != 'A':
        return f'{show(path)}: {status} (an onboarding PR only adds files)'
    return None


def plain_files(repo, commit, prefix, problems):
    """{path below prefix: blob sha} of the tree at commit; anything but a plain file is a problem."""
    files = {}
    for entry in git(repo, 'ls-tree', '-r', '-z', '--full-tree', commit, prefix).split('\0'):
        if not entry:
            continue
        meta, path = entry.split('\t', 1)
        mode, kind, sha = meta.split(' ')
        if mode != PLAIN_FILE or kind != 'blob':
            problems.append(f'{show(path)}: not a plain file (mode {mode})')
            continue
        files[path[len(prefix):]] = sha
    return files


def blobs(repo, files, prefix):
    """{relative path: bytes}; None when a path is not a plain relative path."""
    out = {}
    for rel, sha in files.items():
        if any(part in ('', '.', '..') for part in rel.split('/')):
            return None
        out[rel] = git(repo, 'cat-file', 'blob', sha, raw=True)
    return out


def write_tree(root: Path, files):
    for rel, data in files.items():
        target = root / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)


def tree_files(root: Path):
    """{relative path: bytes} of every file below root (symlinks are not followed and count as files)."""
    out = {}
    for dirpath, dirnames, filenames in os.walk(root, followlinks=False):
        for name in filenames + [d for d in dirnames if (Path(dirpath) / d).is_symlink()]:
            full = Path(dirpath) / name
            out[full.relative_to(root).as_posix()] = b'<symlink>' if full.is_symlink() else full.read_bytes()
    return out


def check(repo: Path, base: str, head: str, head_ref: str | None = None):
    """Problems (empty: accepted). The kind ('new' or 'edit') is in the last call's KIND."""
    global KIND
    KIND = None
    repo = repo.resolve()
    if git(repo, 'rev-list', '--merges', f'{base}..{head}').strip():
        return ['the PR history has a merge commit (rebase it onto the base branch)']
    final = changes(repo, git(repo, 'merge-base', base, head).strip(), head)
    if not final:
        return ['the PR changes nothing']
    slugs = {path.split('/')[1] for _, path in final if path.startswith('clients/') and path.count('/') >= 2}
    if len(slugs) != 1:
        outside = [f'{show(path)}: outside clients/<slug>/ ({status})' for status, path in final
                   if not (path.startswith('clients/') and path.count('/') >= 2)]
        return outside + [f'the PR must touch exactly one client folder (found: {sorted(slugs) or "none"})']
    slug = slugs.pop()
    if not SLUG_RE.fullmatch(slug):
        return [f'clients/{show(slug)}: not a client slug']
    prefix = f'clients/{slug}/'
    edit = bool(git(repo, 'ls-tree', base, f'clients/{slug}').strip())

    problems = []
    for status, path in final:
        reason = folder_problem(path, status, prefix, edit)
        if reason:
            problems.append(reason)
    # Each commit too: a rebase-merge replays them, so a change undone later must still be refused.
    for commit in git(repo, 'rev-list', '--reverse', f'{base}..{head}').split():
        for status, path in changes(repo, f'{commit}^', commit):
            reason = folder_problem(path, status, prefix, edit)
            if reason and reason not in problems:
                problems.append(f'{reason} in commit {commit[:12]}')

    base_files = {}
    if edit:
        if not head_ref or not re.fullmatch(rf'panel/brand-{re.escape(slug)}-[0-9]{{1,9}}', head_ref):
            problems.append(f'head branch {show(head_ref or "(unknown)")}: an edit of clients/{slug} comes from '
                            f'panel/brand-{slug}-<n>')
        base_files = plain_files(repo, base, prefix, problems)
        if MARKER not in base_files:
            problems.append(f'clients/{slug} was not made by scripts/new_client.py (no {MARKER} on the base): '
                            'a hand-made client folder is never edited by the wizard')
    files = plain_files(repo, head, prefix, problems)
    if edit:
        if files.get('landing.json') != base_files.get('landing.json'):
            problems.append(f'{prefix}landing.json: the wizard sends no landing content yet (it stays as on the base)')
    elif 'landing.json' in files:
        problems.append(f'{prefix}landing.json: the wizard sends no landing content yet')
    if 'brand.json' not in files:
        problems.append(f'{prefix}brand.json: missing')
    if problems:
        return problems

    pr, old = blobs(repo, files, prefix), blobs(repo, base_files, prefix)
    if pr is None or old is None:
        return [f'{prefix}: a path that is not a plain relative path']
    with tempfile.TemporaryDirectory() as tmp:
        src = Path(tmp) / 'input'
        (src / 'public').mkdir(parents=True)
        (src / 'brand.json').write_bytes(pr['brand.json'])
        if 'landing.json' in old:  # an edit keeps the base's landing; a new client has none
            (src / 'landing.json').write_bytes(old['landing.json'])
        write_tree(src, {rel: data for rel, data in pr.items() if rel.startswith('public/')})
        clients = Path(tmp) / 'clients'
        clients.mkdir()
        template = ROOT / 'clients' / '_standard-landing'
        if template.is_dir():  # new_client.py needs it beside the folder for a landing.json
            shutil.copytree(template, clients / '_standard-landing')
        args = [sys.executable, '-I', str(ROOT / 'scripts' / 'new_client.py'), slug, '--from', str(src),
                '--clients-dir', str(clients)]
        if edit:
            write_tree(clients / slug, old)
            args.append('--update')
        made = subprocess.run(args, capture_output=True, text=True)
        if made.returncode != 0:
            reasons = [line for line in made.stderr.splitlines() if line.strip()]
            return [f'clients/{slug}: {line}' for line in reasons] or [f'clients/{slug}: the generator refused it']
        expected = tree_files(clients / slug)
    problems += [f'{prefix}{rel}: missing (the generator writes it)' for rel in sorted(expected.keys() - pr.keys())]
    problems += [f'{prefix}{show(rel)}: not something the generator writes' for rel in sorted(pr.keys() - expected.keys())]
    problems += [f'{prefix}{rel}: differs from what the generator writes'
                 for rel in sorted(expected.keys() & pr.keys()) if expected[rel] != pr[rel]]
    if not problems:
        KIND = 'edit' if edit else 'new'
    return problems


KIND = None


def main(argv):
    head_ref = None
    if len(argv) == 4 and argv[2] == '--head-ref':
        argv, head_ref = argv[:2], argv[3]
    if len(argv) != 2:
        print(__doc__.strip().split('\n\n')[1])
        return 2
    try:
        problems = check(Path.cwd(), *argv, head_ref=head_ref)
    except (RuntimeError, OSError, subprocess.SubprocessError, ValueError) as exc:
        print(f'check-onboard-pr: {exc}')
        return 2
    for line in problems:
        print(line)
    if not problems and KIND == 'edit':
        print('check-onboard-pr: ok (an edit of one generated client folder, exactly as new_client.py --update writes it)')
    elif not problems:
        print('check-onboard-pr: ok (one new client folder, exactly as scripts/new_client.py writes it)')
    return 1 if problems else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
