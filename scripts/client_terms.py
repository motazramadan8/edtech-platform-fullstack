"""Words that identify each client, read from its own folder (clients/<slug>/brand.ts and build.json).

Used by guards that must stay client-neutral themselves: scripts/check-workflows.py (core release files never
name a client) and scripts/check-template-neutral.py (the template build carries no client's branding).
"""
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PLACEHOLDER_EMAIL = re.compile(r'@(example\.(com|org|net)|.*\.example|.*\.invalid)$')


def client_terms(include_template: bool = False) -> dict:
    """client slug -> sorted lower-case words (slug, display name, first name word, legal names, team name,
    contact email unless a placeholder, API registrable domain)."""
    terms = {}
    for brand in sorted((ROOT / 'clients').glob('*/brand.ts')):
        slug = brand.parent.name
        if slug.startswith('_') and not include_template:
            continue
        text = brand.read_text(encoding='utf-8')
        words = {slug}
        for key in ('legalName', 'legalNameEn', 'teamName'):
            words.update(re.findall(rf'\b{key}\s*:\s*"([^"]+)"', text))
        name = re.search(r'\bname\s*:\s*\{\s*primary\s*:\s*"([^"]*)"\s*,\s*accent\s*:\s*"([^"]*)"', text)
        if name:
            words.update({f'{name.group(1)} {name.group(2)}'.strip(), name.group(1)})
        email = re.search(r'\bemail\s*:\s*"([^"]+)"', text)
        if email and not PLACEHOLDER_EMAIL.search(email.group(1)):
            words.add(email.group(1))
        build = brand.parent / 'build.json'
        origin = json.loads(build.read_text()).get('apiOrigin') if build.is_file() else None
        if origin:
            host = origin.split('://', 1)[1].split(':')[0]
            domain = host.split('.', 1)[1] if host.count('.') >= 2 else host
            words.update({domain, domain.split('.')[0]})
        terms[slug] = sorted({w.strip().lower() for w in words if len(w.strip()) >= 4})
    return terms
