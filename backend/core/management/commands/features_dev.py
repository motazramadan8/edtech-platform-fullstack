"""Dev / test tooling for the signed flags file (docs/FEATURE_ENTITLEMENTS.md). Never used on a real server.

    python manage.py features_dev keygen --out-dir ~/.edtech-dev-keys
    python manage.py features_dev sign --key ~/.edtech-dev-keys/features-dev-ed25519.pem \
        --version 1 --enable lecture_chapters,interactive_questions --ttl 3600 --out ~/edtech-dev/features.json

`keygen` writes a THROWAWAY keypair. It refuses any directory inside a git checkout or the backend folder, so a
key can never land in this repository. The real signing key exists only in the control plane.
"""
import os
import time
from pathlib import Path

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives.serialization import (
    Encoding, NoEncryption, PrivateFormat, load_pem_private_key,
)
from django.conf import settings
from django.core.management.base import BaseCommand, CommandError

from core import feature_file
from core.features import CATALOG

BACKEND_DIR = Path(__file__).resolve().parents[3]
KEY_NAME = 'features-dev-ed25519.pem'
PUB_NAME = 'features-dev-ed25519.pub'


def _refuse_inside_checkout(path: Path, what: str) -> Path:
    resolved = path.expanduser().resolve()
    for parent in (resolved, *resolved.parents):
        if parent == BACKEND_DIR or (parent / '.git').exists():
            raise CommandError(f'refusing to write {what} inside {parent} (a git checkout / the backend); '
                               'use a directory outside the repository')
    return resolved


def _write_new(path: Path, data: bytes, mode: int) -> None:
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, mode)   # never overwrite an existing file
    with os.fdopen(fd, 'wb') as fh:
        fh.write(data)


class Command(BaseCommand):
    help = 'Dev/test only: make a throwaway Ed25519 keypair, or sign a flags file with it.'

    def add_arguments(self, parser):
        sub = parser.add_subparsers(dest='action', required=True)
        k = sub.add_parser('keygen', help='write a throwaway dev keypair outside the repository')
        k.add_argument('--out-dir', required=True)
        s = sub.add_parser('sign', help='sign a flags file with a dev private key')
        s.add_argument('--key', required=True, help=f'path of {KEY_NAME}')
        s.add_argument('--client', help="client slug (default: this backend's CLIENT['SLUG'])")
        s.add_argument('--version', type=int, required=True, help='>= 1; must not be lower than the last accepted')
        s.add_argument('--enable', default='', help='comma-separated feature keys (core/features.py)')
        s.add_argument('--ttl', type=int, default=3600, help='seconds until it expires (default 3600)')
        s.add_argument('--issued-at', type=int, help='Unix seconds (default: now)')
        s.add_argument('--out', required=True, help='where to write the signed file (outside the repository)')

    def handle(self, *args, **opts):
        return self._keygen(opts) if opts['action'] == 'keygen' else self._sign(opts)

    def _keygen(self, opts):
        out_dir = _refuse_inside_checkout(Path(opts['out_dir']), 'a private key')
        out_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
        key = Ed25519PrivateKey.generate()
        pem = key.private_bytes(Encoding.PEM, PrivateFormat.PKCS8, NoEncryption())
        public = feature_file.public_key_text(key.public_key())
        try:
            _write_new(out_dir / KEY_NAME, pem, 0o600)
        except FileExistsError as exc:
            raise CommandError(f'{out_dir / KEY_NAME} already exists; pick another --out-dir') from exc
        _write_new(out_dir / PUB_NAME, (public + '\n').encode(), 0o644)
        self.stdout.write(f'private key (dev only, never commit): {out_dir / KEY_NAME}')
        self.stdout.write(f'public key: {out_dir / PUB_NAME}')
        self.stdout.write(f'set in the backend env:  FEATURES_PUBLIC_KEY={public}')

    def _sign(self, opts):
        out = _refuse_inside_checkout(Path(opts['out']), 'a signed flags file')
        try:
            key = load_pem_private_key(Path(opts['key']).expanduser().read_bytes(), password=None)
        except (OSError, ValueError, TypeError) as exc:
            raise CommandError(f'cannot read the private key: {exc}') from exc
        if not isinstance(key, Ed25519PrivateKey):
            raise CommandError('the key is not an Ed25519 private key')
        if opts['version'] < 1 or opts['ttl'] < 1:
            raise CommandError('--version and --ttl must be >= 1')
        enabled = [k.strip() for k in opts['enable'].split(',') if k.strip()]
        for k in enabled:
            if k not in CATALOG:
                self.stderr.write(f'warning: {k!r} is not in core/features.py; the server will ignore it')
        issued_at = opts['issued_at'] if opts['issued_at'] is not None else int(time.time())
        data = feature_file.sign(key, client=opts['client'] or settings.CLIENT['SLUG'], version=opts['version'],
                                 issued_at=issued_at, expires_at=issued_at + opts['ttl'], enabled=enabled)
        tmp = out.with_name(f'.{out.name}.tmp')
        tmp.write_bytes(data)
        os.replace(tmp, out)   # atomic, like the control plane should do
        self.stdout.write(f'wrote {out} (version {opts["version"]}, expires {issued_at + opts["ttl"]})')
