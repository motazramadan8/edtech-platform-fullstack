#!/usr/bin/env python3
"""Keep the Cloudflare ranges in deploy/nginx/rate-limit.conf equal to Cloudflare's published lists.

    python3 scripts/cloudflare-ips.py            # compare with https://www.cloudflare.com/ips-v4 and /ips-v6 (exit 1 if different)
    python3 scripts/cloudflare-ips.py --write    # rewrite the block between the BEGIN/END markers
    python3 scripts/cloudflare-ips.py --check-format   # offline: the block is well formed (used by CI)

Cloudflare changes the list rarely (a few times in a decade). Run --write, review the diff, open a PR. The list is
public data; nothing secret is read or written.
"""
import ipaddress
import re
import sys
import urllib.request
from pathlib import Path

CONF = Path(__file__).resolve().parent.parent / 'deploy' / 'nginx' / 'rate-limit.conf'
URLS = ('https://www.cloudflare.com/ips-v4', 'https://www.cloudflare.com/ips-v6')
BLOCK = re.compile(r'(# BEGIN cloudflare-ranges\n)(.*?)(# END cloudflare-ranges\n)', re.S)
LINE = re.compile(r'^set_real_ip_from (\S+);$')


def current(text):
    m = BLOCK.search(text)
    if not m:
        raise SystemExit('markers "# BEGIN/END cloudflare-ranges" not found in ' + str(CONF))
    ranges = []
    for line in m.group(2).splitlines():
        mm = LINE.match(line)
        if not mm:
            raise SystemExit('unexpected line in the ranges block: ' + line)
        ranges.append(mm.group(1))
    return m, ranges


def fetch():
    out = []
    for url in URLS:
        try:
            with urllib.request.urlopen(url, timeout=20) as r:
                out += [ln.strip() for ln in r.read().decode().splitlines() if ln.strip()]
        except OSError as e:  # includes URLError and TLS errors (a Python without CA certificates)
            raise SystemExit(f'could not fetch {url}: {e}')
    for n in out:
        ipaddress.ip_network(n)  # raises on anything that is not a network
    if len(out) < 10:
        raise SystemExit('refusing a suspiciously short list: ' + repr(out))
    return out


def main(argv):
    text = CONF.read_text()
    m, have = current(text)
    if '--check-format' in argv:
        nets = [ipaddress.ip_network(r) for r in have]
        bad = [str(n) for n in nets if n.prefixlen == 0 or (n.version == 4 and n.prefixlen < 12) or (n.version == 6 and n.prefixlen < 29)]
        if bad or len(set(have)) != len(have) or not have:
            raise SystemExit('bad ranges (too wide, duplicate or empty): ' + repr(bad))
        if 'real_ip_header CF-Connecting-IP;' not in text or 'real_ip_recursive' in text.replace('No `real_ip_recursive`', ''):
            raise SystemExit('real_ip_header missing or real_ip_recursive present')
        print(f'cloudflare ranges: {len(have)} well formed')
        return 0
    want = fetch()
    if want == have:
        print(f'rate-limit.conf matches Cloudflare ({len(want)} ranges)')
        return 0
    print('added:', sorted(set(want) - set(have)), 'removed:', sorted(set(have) - set(want)))
    if '--write' in argv:
        new = ''.join(f'set_real_ip_from {r};\n' for r in want)
        CONF.write_text(text[:m.start(2)] + new + text[m.end(2):])
        print('rewritten; review the diff')
        return 0
    return 1


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
