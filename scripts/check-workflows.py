#!/usr/bin/env python3
"""CI guard: GitHub Actions only builds and publishes; core release files never name a client.

  check-workflows.py

Workflows (.github/workflows/*.yml) must not reach a server: no ssh/scp/sftp/rsync, no SSH actions or keys,
no remote Docker (DOCKER_HOST, docker context), no IP addresses, no deploy job or deploy script, and no secret
other than the built-in GITHUB_TOKEN (servers' credentials never live in GitHub). One exception, the release
signing key (P10, docs/RELEASES.md "Signed release.json"): `secrets.RELEASE_SIGNING_KEY` only inside a job that
declares `environment: release` (the environment with the owner as required reviewer) and an explicit read-only
`permissions:` block (no `write`, no `write-all`). Secrets reached any other way (`secrets[...]`,
`toJSON(secrets)`, `secrets: inherit`) are refused everywhere.
Workflows, the production compose file, the release Dockerfiles and scripts/ must not name a client: each
client's slug, names (clients/<slug>/brand.ts) and API host (clients/<slug>/build.json) are forbidden there,
because the client list always comes from the clients/ folder. Production compose and workflows never use
the `latest` tag.
Release artifacts (docs/RELEASES.md, `artifacts`): no job that writes release.json (`release.py manifest` or
`merge-client`) runs npm, npx, node or vite, so a dependency's install script or build plugin can never edit the
manifest before it is signed; and release.yml's `gh release create` job runs `release.py verify-artifacts` first.
"""
import re
import sys
from pathlib import Path

from client_terms import client_terms

ROOT = Path(__file__).resolve().parent.parent
WORKFLOWS = sorted((ROOT / '.github/workflows').glob('*.y*ml'))
CORE_RELEASE_FILES = [ROOT / 'docker-compose.prod.yml', *sorted((ROOT / 'docker').glob('*/Dockerfile.prod')),
                      *sorted((ROOT / 'docker').glob('*.sh')), *sorted((ROOT / 'scripts').rglob('*.py')),
                      *sorted((ROOT / 'scripts').rglob('*.sh'))]

SERVER_ACCESS = [
    (r'\bssh\b|\bscp\b|\bsftp\b|\brsync\b', 'remote shell or copy'),
    (r'ssh-action|ssh-agent|webfactory|appleboy|known_hosts|authorized_keys|id_rsa|id_ed25519|PRIVATE_KEY',
     'SSH action or key'),
    (r'DOCKER_HOST|docker\s+context|\bansible\b|\bkubectl\b|\bterraform\b', 'remote orchestration'),
    (r'(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])', 'IP address'),
    (r'deploy\.sh|^\s*deploy[\w-]*\s*:|environment\s*:\s*\S*prod', 'deploy job or script'),
]
LATEST = re.compile(r':latest\b|\btype=raw,value=latest\b|flavor:\s*latest=true')
SECRET = re.compile(r'secrets\.(\w+)')
SIGNING_SECRET = 'RELEASE_SIGNING_KEY'
SIGNING_ENVIRONMENT = 'release'
JOB = re.compile(r'^  ([A-Za-z0-9_-]+):\s*$')
INDIRECT_SECRETS = [(re.compile(r'secrets\s*\['), 'secrets[...] (a computed secret name)'),
                    (re.compile(r'toJSON\(\s*secrets\b', re.I), 'toJSON(secrets) (every secret at once)'),
                    (re.compile(r'secrets:\s*inherit\b'), 'secrets: inherit (every secret to a called workflow)')]


def jobs_of(lines: list[str]) -> list[str | None]:
    """The job each line belongs to (None outside `jobs:`), from the two-space job keys under `jobs:`."""
    owner, current, in_jobs = [], None, False
    for line in lines:
        if re.match(r'^\S', line):
            in_jobs = line.startswith('jobs:')
            current = None
        elif in_jobs and JOB.match(line):
            current = JOB.match(line).group(1)
        owner.append(current)
    return owner


def secret_errors(rel, text: str) -> list[str]:
    """Secrets other than GITHUB_TOKEN, except the signing key in a write-less job of the `release` environment."""
    lines = text.splitlines()
    owner = jobs_of(lines)
    env_jobs = {owner[i] for i, line in enumerate(lines)
                if owner[i] and re.match(rf'^\s+environment:\s*["\']?{SIGNING_ENVIRONMENT}["\']?\s*$', line)}
    errors = []
    key_jobs = set()
    for number, line in enumerate(lines, 1):
        code = line.split(' #', 1)[0] if not line.lstrip().startswith('#') else ''
        job = owner[number - 1]
        for pattern, why in INDIRECT_SECRETS:
            if pattern.search(code):
                errors.append(f'{rel}:{number}: {why}: {line.strip()}')
        if SIGNING_SECRET in SECRET.findall(code):
            key_jobs.add(job)
        for name in SECRET.findall(code):
            if name == 'GITHUB_TOKEN':
                continue
            if name == SIGNING_SECRET and job in env_jobs:
                continue
            why = (f'{SIGNING_SECRET} outside a job with environment: {SIGNING_ENVIRONMENT}' if name == SIGNING_SECRET
                   else 'a secret other than GITHUB_TOKEN')
            errors.append(f'{rel}:{number}: {why}: {line.strip()}')
        if job in env_jobs and re.search(r':\s*write(-all)?\b', code):
            errors.append(f'{rel}:{number}: the {SIGNING_ENVIRONMENT} environment job "{job}" must not have a write '
                          f'permission: {line.strip()}')
    for job in sorted(j for j in key_jobs if j):
        block = [i for i, line in enumerate(lines) if owner[i] == job and re.match(r'^    permissions:', line)]
        if not block:
            errors.append(f'{rel}: job "{job}" uses {SIGNING_SECRET} without an explicit read-only permissions: block')
            continue
        head = lines[block[0]].split('permissions:', 1)[1].split(' #', 1)[0].strip()
        if head and head not in ('read-all', '{}'):
            errors.append(f'{rel}: job "{job}" permissions must be read-only, got {head!r}')
    return errors


MANIFEST_WRITER = re.compile(r'release\.py\s+(manifest|merge-client)\b')
JS_TOOLING = re.compile(r'\bnpm\b|\bnpx\b|\bnode\b|\bvite\b|setup-node')


def artifact_errors(rel, text: str, release_workflow: bool) -> list[str]:
    """No JS tooling in a job that writes release.json; release.yml verifies artifacts before creating the release."""
    lines = text.splitlines()
    owner = jobs_of(lines)
    code = [line.split(' #', 1)[0] if not line.lstrip().startswith('#') else '' for line in lines]
    errors = []
    writers = {owner[i] for i, c in enumerate(code) if owner[i] and MANIFEST_WRITER.search(c)}
    for i, c in enumerate(code):
        if owner[i] in writers and JS_TOOLING.search(c):
            errors.append(f'{rel}:{i + 1}: npm/node/vite in job "{owner[i]}", which writes release.json: '
                          f'{lines[i].strip()}')
    if release_workflow:
        create = [i for i, c in enumerate(code) if re.search(r'\bgh\s+release\s+create\b', c)]
        if not create:
            errors.append(f'{rel}: no `gh release create`')
        for i in create:
            verified = [j for j in range(i) if owner[j] == owner[i] and 'release.py verify-artifacts' in code[j]]
            if not verified:
                errors.append(f'{rel}:{i + 1}: `gh release create` without `release.py verify-artifacts` before it '
                              f'in job "{owner[i]}"')
    return errors


def main() -> int:
    errors = []
    terms = client_terms()
    for path in WORKFLOWS:
        rel = path.relative_to(ROOT)
        text = path.read_text()
        errors += secret_errors(rel, text)
        errors += artifact_errors(rel, text, path.name == 'release.yml')
        for number, line in enumerate(text.splitlines(), 1):
            code = line.split(' #', 1)[0] if not line.lstrip().startswith('#') else ''
            for pattern, why in SERVER_ACCESS:
                if re.search(pattern, code, re.I):
                    errors.append(f'{rel}:{number}: {why}: {line.strip()}')
            if LATEST.search(code):
                errors.append(f'{rel}:{number}: "latest" tag: {line.strip()}')
    compose = ROOT / 'docker-compose.prod.yml'
    for number, line in enumerate(compose.read_text().splitlines(), 1):
        if LATEST.search(line):
            errors.append(f'docker-compose.prod.yml:{number}: "latest" tag: {line.strip()}')
    for path in [*WORKFLOWS, *CORE_RELEASE_FILES]:
        text = path.read_text(encoding='utf-8').lower()
        for slug, words in terms.items():
            for word in words:
                if word in text:
                    errors.append(f'{path.relative_to(ROOT)}: names client "{slug}" ({word!r})')
    print(f'checked {len(WORKFLOWS)} workflows and {len(CORE_RELEASE_FILES)} release files against '
          f'{len(terms)} clients')
    if errors:
        print('\n'.join(errors), file=sys.stderr)
        return 1
    print('ok: no server access, no client names, no latest tag')
    return 0


if __name__ == '__main__':
    sys.exit(main())
