#!/usr/bin/env python3
"""CI: the neutral template's build output carries no real client's branding.

  check-template-neutral.py <build-dir>

Searches every file (text and binary, case-insensitive, also as JS \\uXXXX escapes) and every file name in the
build for the words that identify each real client (scripts/client_terms.py: names, slug, contact email,
API domain, all read from clients/<slug>/), so this guard itself never names a client.
"""
import sys
from pathlib import Path

from client_terms import client_terms


def escaped(word: str) -> str:
    return ''.join(c if ord(c) < 128 else f'\\u{ord(c):04x}' for c in word)


def main(build: Path) -> int:
    hits = []
    terms = {slug: words for slug, words in client_terms().items()}
    files = [p for p in build.rglob('*') if p.is_file()]
    for path in files:
        data = path.read_bytes().lower()
        rel = str(path.relative_to(build)).lower()
        for slug, words in terms.items():
            for word in words:
                if word in rel or word.encode() in data or escaped(word).encode() in data:
                    hits.append(f'{path.relative_to(build)}: {slug} ({word!r})')
    print(f'checked {len(files)} files against {len(terms)} clients')
    if hits:
        print('template build leaks client branding:\n' + '\n'.join(sorted(set(hits))), file=sys.stderr)
        return 1
    print('template build is brand-neutral')
    return 0


if __name__ == '__main__':
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    sys.exit(main(Path(sys.argv[1])))
