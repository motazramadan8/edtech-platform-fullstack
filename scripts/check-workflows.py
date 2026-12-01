#!/usr/bin/env python3
"""CI guard: GitHub Actions only builds and publishes; core release files never name a client.

  check-workflows.py

Workflows (.github/workflows/*.yml) must not reach a server: no ssh/scp/sftp/rsync, no SSH actions or keys,
no remote Docker (DOCKER_HOST, docker context), no IP addresses, no deploy job or deploy script, and no secret
other than the built-in GITHUB_TOKEN (servers' credentials never live in GitHub).
Workflows, the production compose file, the release Dockerfiles and scripts/ must not name a client: each
client's slug, names (clients/<slug>/brand.ts) and API host (clients/<slug>/build.json) are forbidden there,
because the client list always comes from the clients/ folder. Production compose and workflows never use
the `latest` tag.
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
    (r'secrets\.(?!GITHUB_TOKEN\b)\w+', 'a secret other than GITHUB_TOKEN'),
]
LATEST = re.compile(r':latest\b|\btype=raw,value=latest\b|flavor:\s*latest=true')


def main() -> int:
    errors = []
    terms = client_terms()
    for path in WORKFLOWS:
        rel = path.relative_to(ROOT)
        for number, line in enumerate(path.read_text().splitlines(), 1):
            code = line.split(' #', 1)[0] if not line.lstrip().startswith('#') else ''
            for pattern, why in SERVER_ACCESS:
                if re.search(pattern, code, re.I if why != 'a secret other than GITHUB_TOKEN' else 0):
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
