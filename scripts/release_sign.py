#!/usr/bin/env python3
"""Sign and verify a release's release.json with the release key (P10; docs/RELEASES.md "Signed release.json").

  release_sign.py sign --manifest release.json --public-key scripts/server/release-signing.pub
                       --version vX.Y.Z --out release.json.sig
      The release workflow's `sign` job (GitHub environment `release`). The private key comes from the environment
      variable RELEASE_SIGNING_KEY (the environment secret of the same name, OpenSSH Ed25519, no passphrase). It is
      written to a 0600 file in a 0700 temporary folder, used for `ssh-keygen -Y sign` with namespace
      edtech-release-v1, and removed whatever happens. Before signing: the manifest is schema 1 for --version, and
      the key matches --public-key. After signing: the signature verifies against --public-key, exactly as a
      server's deploy.sh checks it. Exit 0 with a signature written, or non-zero with nothing written.

  release_sign.py verify --manifest release.json --signature release.json.sig --public-key <file>
      The same check as deploy.sh: `ssh-keygen -Y verify` with identity edtech-release, namespace edtech-release-v1.

  release_sign.py allowed-signers --public-key <file>
      Prints the allowed_signers line a server pins at /etc/edtech/release_signers (edtech-ops-setup.sh writes the
      same line).

The real key exists only in the GitHub environment secret and the owner's backup (the owner's one-time procedure, outside this repo); tests
use throwaway keys. Standard library only; needs ssh-keygen (OpenSSH 8.0 or newer).
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

NAMESPACE = 'edtech-release-v1'
IDENTITY = 'edtech-release'
KEY_ENV = 'RELEASE_SIGNING_KEY'
VERSION_RE = re.compile(r'^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z]+(\.[0-9A-Za-z]+)*)?$')
PUB_RE = re.compile(r'^(ssh-ed25519) ([A-Za-z0-9+/=]+)( .*)?$')
MAX_MANIFEST = 1048576   # deploy.sh's limit for the framed release.json


def fail(msg: str):
    sys.exit(f'release_sign.py: {msg}')


def public_key(path: Path) -> tuple[str, str]:
    """(type, base64) of the one ssh-ed25519 key line in the file."""
    lines = [ln.strip() for ln in path.read_text().splitlines() if ln.strip() and not ln.lstrip().startswith('#')]
    if len(lines) != 1 or not PUB_RE.match(lines[0]):
        fail(f'{path}: must hold exactly one ssh-ed25519 public key line')
    m = PUB_RE.match(lines[0])
    return m.group(1), m.group(2)


def allowed_signers_line(path: Path) -> str:
    kind, b64 = public_key(path)
    return f'{IDENTITY} namespaces="{NAMESPACE}" {kind} {b64}\n'


def check_manifest(path: Path, version: str | None):
    data = path.read_bytes()
    if len(data) > MAX_MANIFEST:
        fail(f'{path}: {len(data)} bytes, above the {MAX_MANIFEST} a server accepts')
    try:
        manifest = json.loads(data)
    except ValueError as e:
        fail(f'{path}: not JSON ({e})')
    if not isinstance(manifest, dict) or manifest.get('schema') != 1:
        fail(f'{path}: not a schema 1 release.json')
    if not isinstance(manifest.get('version'), str) or not VERSION_RE.match(manifest['version']):
        fail(f'{path}: no release version')
    if version is not None and manifest['version'] != version:
        fail(f'{path}: is for {manifest["version"]}, not {version}')


def run(args: list[str], stdin: bytes | None = None) -> subprocess.CompletedProcess:
    return subprocess.run(args, input=stdin, capture_output=True)


def verify(manifest: Path, signature: Path, pub: Path) -> str:
    """The server's check. Returns ssh-keygen's message; exits non-zero when the signature does not verify."""
    with tempfile.TemporaryDirectory(prefix='release-verify.') as tmp:
        signers = Path(tmp, 'allowed_signers')
        signers.write_text(allowed_signers_line(pub))
        r = run(['ssh-keygen', '-Y', 'verify', '-f', str(signers), '-I', IDENTITY, '-n', NAMESPACE,
                 '-s', str(signature)], stdin=manifest.read_bytes())
    msg = (r.stdout + r.stderr).decode(errors='replace').strip()
    if r.returncode != 0:
        fail(f'signature does not verify against {pub}: {msg}')
    return msg


def sign(manifest: Path, pub: Path, version: str, out: Path):
    key = os.environ.get(KEY_ENV, '')
    if not key.strip():
        fail(f'{KEY_ENV} is empty: the release environment secret is missing (nothing signed)')
    check_manifest(manifest, version)
    kind, b64 = public_key(pub)
    tmp = tempfile.mkdtemp(prefix='release-sign.')
    try:
        os.chmod(tmp, 0o700)
        key_file = os.path.join(tmp, 'key')
        fd = os.open(key_file, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, 'w') as f:
            f.write(key.replace('\r\n', '\n').strip('\n') + '\n')
        derived = run(['ssh-keygen', '-y', '-f', key_file])
        if derived.returncode != 0:
            fail(f'{KEY_ENV} is not a readable OpenSSH private key without a passphrase')
        got = PUB_RE.match(derived.stdout.decode().strip())
        if not got or (got.group(1), got.group(2)) != (kind, b64):
            fail(f'{KEY_ENV} does not match {pub} (nothing signed)')
        r = run(['ssh-keygen', '-Y', 'sign', '-f', key_file, '-n', NAMESPACE], stdin=manifest.read_bytes())
        if r.returncode != 0 or not r.stdout.startswith(b'-----BEGIN SSH SIGNATURE-----'):
            fail(f'ssh-keygen -Y sign failed: {r.stderr.decode(errors="replace").strip()}')
        sig = r.stdout
    finally:
        key_path = os.path.join(tmp, 'key')
        if os.path.exists(key_path):
            with open(key_path, 'r+b') as f:   # overwrite before removing (best effort on a CI runner's disk)
                f.write(b'\0' * os.path.getsize(key_path))
        shutil.rmtree(tmp, ignore_errors=True)
    out.write_bytes(sig)
    try:
        print(verify(manifest, out, pub))
    except SystemExit:
        out.unlink(missing_ok=True)
        raise
    print(f'signed {manifest} ({version}) -> {out}')


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest='cmd', required=True)
    s = sub.add_parser('sign')
    s.add_argument('--manifest', required=True, type=Path)
    s.add_argument('--public-key', required=True, type=Path)
    s.add_argument('--version', required=True)
    s.add_argument('--out', required=True, type=Path)
    v = sub.add_parser('verify')
    v.add_argument('--manifest', required=True, type=Path)
    v.add_argument('--signature', required=True, type=Path)
    v.add_argument('--public-key', required=True, type=Path)
    a = sub.add_parser('allowed-signers')
    a.add_argument('--public-key', required=True, type=Path)
    args = p.parse_args(argv)
    if shutil.which('ssh-keygen') is None and args.cmd != 'allowed-signers':
        fail('ssh-keygen not found')
    if args.cmd == 'sign':
        if not args.public_key.is_file():
            fail(f'{args.public_key} not found: nothing to sign against')
        sign(args.manifest, args.public_key, args.version, args.out)
    elif args.cmd == 'verify':
        print(verify(args.manifest, args.signature, args.public_key))
    else:
        sys.stdout.write(allowed_signers_line(args.public_key))


if __name__ == '__main__':
    main()
