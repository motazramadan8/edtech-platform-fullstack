#!/usr/bin/env python3
"""The owner's signer for the signed flags file (docs/FEATURES_SIGNING.md). WITHDRAWN except for its last act.

The control plane's signer (its docs/design/signer.md §1) signs every features file now. This script stays only for
the owner's key's last act (signer.md §6.4 step 2): one signed rotation file per server that moves it to the panel's
key (`sign --rotation`), and for dev and tests.

Runs ONLY on the owner's own computer, never on a server and never in CI with a real key. Uses the backend's own
format, signer and catalog (backend/core/feature_file.py, backend/core/features.py), so what it writes is exactly
what the server verifies. Needs the `cryptography` package (the backend's virtualenv has it).

  python3 scripts/features_sign.py keygen --out ~/edtech-signing
      writes <out>/features-signing-ed25519.pem (mode 600) and prints ONLY the public key (for FEATURES_PUBLIC_KEY).
      Refuses to overwrite a key, and refuses any folder inside a git checkout.

  python3 scripts/features_sign.py sign --key ~/edtech-signing/features-signing-ed25519.pem \\
      --client <slug> --version 2 --enable lecture_chapters interactive_questions \\
      [--expires-days 365] [--previous ~/edtech-signed/<slug>/features.json] --out ~/edtech-signed/<slug>/features.json \\
      [--force]   (replace an existing --out; never the key)
  python3 scripts/features_sign.py sign ... --all ...
      --all enables every released feature in backend/core/features.py and never a control switch (suspended_mode).

  python3 scripts/features_sign.py sign --rotation <new public key text, or a file holding it> \
      --key ~/edtech-signing/features-signing-ed25519.pem --client <slug> --out ~/edtech-signed/<slug>/rotation.json \
      [--lifetime-days 7] [--force]
      A signed key rotation (edtech-features-rotation/1, core/feature_file.py) from the key in --key (the one the
      server trusts now) to the new public key. Both fingerprints are computed from the keys. Not with --enable,
      --all, --version, --previous or --expires-days. Prints the two fingerprints and the file's sha256, no key.

The private key is never printed, logged, or written anywhere but the keygen folder. Error messages never quote it.
"""
import argparse
import hashlib
import os
import re
import sys
import tempfile
import time
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO / 'backend'))
# Pure modules (no Django): the file format and signer, and the feature catalog.
try:
    from core import feature_file  # noqa: E402
except ModuleNotFoundError as exc:   # pragma: no cover - depends on the operator's Python
    sys.exit(f'features_sign.py needs the {exc.name!r} package: run it with the backend\'s virtualenv '
             '(source backend/venv/bin/activate)')
from core.features import CATALOG, missing_requirements, released_keys  # noqa: E402

KEY_NAME = 'features-signing-ed25519.pem'
DAY = 86400
MAX_EXPIRES_DAYS = 3650
MAX_ROTATION_DAYS = 7          # core.feature_file.MAX_ROTATION_LIFETIME: the server refuses a longer rotation
_KEY_TEXT = re.compile(r'^[A-Za-z0-9_-]{43}\Z')
MAX_KEY_FILE_BYTES = 256


class Refused(Exception):
    """A request the script will not carry out. The message never contains key material."""


def _inside_checkout(path: Path) -> Path | None:
    for parent in (path, *path.parents):
        if (parent / '.git').exists() or parent == REPO:
            return parent
    return None


def _outside_checkout(path: Path, what: str, verb: str = 'write') -> Path:
    resolved = path.expanduser().resolve()
    found = _inside_checkout(resolved)
    if found is not None:
        raise Refused(f'refusing to {verb} {what} inside {found} (a git checkout); use a folder outside any repository')
    return resolved


def _client_slugs() -> list[str]:
    return sorted(p.name for p in (REPO / 'clients').iterdir()
                  if p.is_dir() and not p.name.startswith('_') and (p / 'brand.ts').exists())


def keygen(out: str) -> str:
    """Write a new private key (0600) into `out`; return the public key text. Never overwrites."""
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
    from cryptography.hazmat.primitives.serialization import Encoding, NoEncryption, PrivateFormat

    folder = _outside_checkout(Path(out), 'a private key')
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    target = folder / KEY_NAME
    key = Ed25519PrivateKey.generate()
    pem = key.private_bytes(Encoding.PEM, PrivateFormat.PKCS8, NoEncryption())
    try:
        fd = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)   # never overwrite an existing key
    except FileExistsError:
        raise Refused(f'{target} already exists: refusing to overwrite a signing key') from None
    try:
        with os.fdopen(fd, 'wb') as fh:
            fh.write(pem)
        os.chmod(target, 0o600)   # whatever the umask
    except BaseException:
        target.unlink(missing_ok=True)   # a partial key would block the next keygen and is useless anyway
        raise
    return feature_file.public_key_text(key.public_key())


def _load_private_key(path: str):
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
    from cryptography.hazmat.primitives.serialization import load_pem_private_key

    try:
        data = Path(path).expanduser().read_bytes()
    except OSError as exc:
        raise Refused(f'cannot read the private key file: {exc.strerror or exc.__class__.__name__}') from None
    try:
        key = load_pem_private_key(data, password=None)
    except (ValueError, TypeError) as exc:   # the library's message never quotes the key; ours names only the class
        raise Refused(f'the key file is not a readable private key ({exc.__class__.__name__})') from None
    finally:
        del data
    if not isinstance(key, Ed25519PrivateKey):
        raise Refused('the key file is not an Ed25519 private key')
    return key


def _previous_version(path: str, public_key, client: str) -> int:
    """The version of a file signed earlier with this same key, for this client (its expiry does not matter)."""
    try:
        raw = Path(path).expanduser().read_bytes()
    except OSError as exc:
        raise Refused(f'cannot read --previous: {exc.strerror or exc.__class__.__name__}') from None
    try:
        data = feature_file.read_signed_payload(raw, public_key)
    except feature_file.FeatureFileError as exc:
        raise Refused(f'--previous is not a file signed with this key ({exc.reason})') from None
    if data.get('client') != client:
        raise Refused('--previous was signed for another client')
    version = data.get('version')
    if type(version) is not int or version < 1:
        raise Refused('--previous has no valid version')
    return version


def _require_complete(keys: list[str]) -> list[str]:
    """Refuse a list that enables a feature without the features it requires (core/features.py `requires`)."""
    missing = missing_requirements(keys)
    if missing:
        raise Refused('incomplete --enable: ' + '; '.join(f'{k} requires {", ".join(m)}' for k, m in missing.items())
                      + ' (add them, or use --all)')
    return keys


def enabled_keys(enable: list[str] | None, use_all: bool) -> list[str]:
    if use_all:
        keys = released_keys()
        if 'suspended_mode' in keys or any(CATALOG[k].control for k in keys):   # belt and braces: never via --all
            raise Refused('--all must never enable a control switch')
        return _require_complete(keys)   # complete by construction (the catalog checks it); checked again here
    keys = list(dict.fromkeys(k.strip() for item in (enable or []) for k in item.split(',') if k.strip()))
    unknown = [k for k in keys if k not in CATALOG]
    if unknown:
        raise Refused(f'unknown feature key(s): {", ".join(unknown)} (known: {", ".join(sorted(CATALOG))})')
    return _require_complete(keys)


def _output_path(out: str, key_path: Path, force: bool) -> Path:
    """Where the signed file goes. Never the signing key (by path, symlink or hard link), never through a symlink,
    never inside a checkout, and an existing file only with --force."""
    given = Path(out).expanduser()
    if given.is_symlink():
        raise Refused('--out is a symbolic link: give the real file path')
    target = _outside_checkout(given, 'a signed flags file')
    if target == key_path or (target.exists() and os.path.samefile(target, key_path)):
        raise Refused('--out is the signing key itself: refusing to overwrite it (with or without --force)')
    if os.path.lexists(target) and not force:
        raise Refused(f'{target} already exists: pass --force to replace it')
    if target.exists() and not target.is_file():
        raise Refused(f'{target} is not a regular file')
    return target


def _write_atomic(target: Path, data: bytes) -> None:
    """A new temp file (O_CREAT|O_EXCL, unique name, same folder: no existing file or symlink is ever opened),
    then an atomic rename over the target."""
    target.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=f'.{target.name}.', suffix='.tmp', dir=target.parent)
    try:
        with os.fdopen(fd, 'wb') as fh:
            fh.write(data)
        os.chmod(tmp, 0o644)   # not secret: the containers (uid 1000) read it
        os.replace(tmp, target)   # atomic: a reader never sees half a file
    except BaseException:
        Path(tmp).unlink(missing_ok=True)
        raise


def sign(*, key: str, client: str, version: int, enable: list[str] | None, use_all: bool, expires_days: int,
         out: str, previous: str | None = None, now: int | None = None, force: bool = False) -> dict:
    """Sign a flags file and write it atomically to `out` (mode 0644). Returns what was signed (no key material)."""
    if client not in _client_slugs():
        raise Refused(f'unknown client {client!r}: it must be a folder in clients/ ({", ".join(_client_slugs())})')
    if version < 1:
        raise Refused('--version must be 1 or more')
    if not 1 <= expires_days <= MAX_EXPIRES_DAYS:
        raise Refused(f'--expires-days must be from 1 to {MAX_EXPIRES_DAYS}')
    keys = enabled_keys(enable, use_all)
    key_path = _outside_checkout(Path(key), 'a private key', verb='read')
    target = _output_path(out, key_path, force)
    private_key = _load_private_key(str(key_path))
    if previous:
        before = _previous_version(previous, private_key.public_key(), client)
        if version <= before:
            raise Refused(f'--version {version} must be higher than the previous file\'s version {before}')
    issued_at = int(time.time()) if now is None else now
    expires_at = issued_at + expires_days * DAY
    data = feature_file.sign(private_key, client=client, version=version, issued_at=issued_at,
                             expires_at=expires_at, enabled=keys)
    public_key = private_key.public_key()
    del private_key
    # Check the result with the server's own verifier before writing it.
    feature_file.verify(data, public_key, client=client, now=issued_at)
    if target.exists() and os.path.samefile(target, key_path):
        raise Refused('--out is the signing key itself')   # re-checked right before writing
    _write_atomic(target, data)
    return {'client': client, 'version': version, 'enabled': keys, 'issued_at': issued_at, 'expires_at': expires_at,
            'out': str(target)}


def _new_public_key(value: str):
    """The new public key: its text (43 base64url characters), or a file holding exactly that one line. A file that
    holds anything else (a private key, a PEM) is refused without quoting it."""
    text = value.strip()
    if not _KEY_TEXT.match(text):
        path = Path(value).expanduser()
        try:
            if path.is_symlink() or not path.is_file():
                raise Refused('--rotation is neither a public key (43 base64url characters) nor a regular file')
            with open(path, 'rb') as fh:
                data = fh.read(MAX_KEY_FILE_BYTES + 1)
        except OSError as exc:
            raise Refused(f'cannot read --rotation: {exc.strerror or exc.__class__.__name__}') from None
        try:
            text = data.decode('ascii').strip() if len(data) <= MAX_KEY_FILE_BYTES else ''
        except UnicodeDecodeError:
            text = ''
        del data
        if not _KEY_TEXT.match(text):
            raise Refused('the --rotation file does not hold one public key (43 base64url characters)')
    try:
        return feature_file.load_key_text_strict(text)
    except feature_file.FeatureFileError:
        raise Refused('--rotation is not a valid public key') from None


def sign_rotation(*, key: str, client: str, new_public_key: str, out: str, lifetime_days: int = MAX_ROTATION_DAYS,
                  now: int | None = None, force: bool = False) -> dict:
    """Sign a key rotation (the trusted key in `key` → `new_public_key`) and write it atomically to `out` (0644).
    Returns what was signed: fingerprints and the sha256, no key material."""
    if client not in _client_slugs():
        raise Refused(f'unknown client {client!r}: it must be a folder in clients/ ({", ".join(_client_slugs())})')
    if not 1 <= lifetime_days <= MAX_ROTATION_DAYS:
        raise Refused(f'--lifetime-days must be from 1 to {MAX_ROTATION_DAYS}')
    new_key = _new_public_key(new_public_key)
    key_path = _outside_checkout(Path(key), 'a private key', verb='read')
    target = _output_path(out, key_path, force)
    private_key = _load_private_key(str(key_path))
    old_key = private_key.public_key()
    old_fp, new_fp = feature_file.fingerprint(old_key), feature_file.fingerprint(new_key)
    if old_fp == new_fp:
        del private_key
        raise Refused('--rotation is the key in --key itself: a rotation needs a new key')
    issued_at = int(time.time()) if now is None else now
    expires_at = issued_at + lifetime_days * DAY
    data = feature_file.sign_rotation(private_key, client=client, new_public_key=new_key, issued_at=issued_at,
                                      expires_at=expires_at)
    del private_key
    # Check the result with the server's own verifier before writing it.
    feature_file.verify_rotation(data, old_key, client=client, now=issued_at)
    if target.exists() and os.path.samefile(target, key_path):
        raise Refused('--out is the signing key itself')   # re-checked right before writing
    _write_atomic(target, data)
    return {'client': client, 'old_fingerprint': old_fp, 'new_fingerprint': new_fp, 'issued_at': issued_at,
            'expires_at': expires_at, 'sha256': hashlib.sha256(data).hexdigest(), 'out': str(target)}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description='The owner\'s signer for the signed flags file and its last act, the key '
                                                 'rotation (owner\'s computer only).')
    sub = parser.add_subparsers(dest='action', required=True)
    k = sub.add_parser('keygen', help='create the signing key; prints only the public key')
    k.add_argument('--out', required=True, help='folder for the private key (outside any git checkout)')
    s = sub.add_parser('sign', help='sign a flags file for one client')
    s.add_argument('--key', required=True, help=f'path of {KEY_NAME}')
    s.add_argument('--client', required=True, help='client slug (a folder in clients/)')
    s.add_argument('--version', type=int, help='higher than every file signed before for this client')
    which = s.add_mutually_exclusive_group(required=True)
    which.add_argument('--enable', nargs='+', metavar='KEY', help='feature keys to switch on (backend/core/features.py)')
    which.add_argument('--all', action='store_true', help='every released feature; never suspended_mode')
    which.add_argument('--rotation', metavar='NEW_PUBLIC_KEY',
                       help='sign a key rotation to this public key (its text, or a file holding it) instead of a '
                            'flags file')
    s.add_argument('--expires-days', type=int, help='days until the file expires (default 365)')
    s.add_argument('--lifetime-days', type=int,
                   help=f'--rotation only: days until the rotation expires (1 to {MAX_ROTATION_DAYS}, default '
                        f'{MAX_ROTATION_DAYS})')
    s.add_argument('--previous', help='the file signed last for this client: --version must be higher than its version')
    s.add_argument('--out', required=True, help='where to write the signed file (outside any git checkout)')
    s.add_argument('--force', action='store_true', help='replace an existing --out file (never the signing key)')
    args = parser.parse_args(argv)
    try:
        if args.action == 'keygen':
            print(keygen(args.out))
            return 0
        if args.rotation is not None:
            extra = [name for name, value in (('--version', args.version), ('--previous', args.previous),
                                              ('--expires-days', args.expires_days)) if value is not None]
            if extra:
                raise Refused(f'--rotation signs a rotation, not a flags file: drop {", ".join(extra)}')
            done = sign_rotation(key=args.key, client=args.client, new_public_key=args.rotation, out=args.out,
                                 lifetime_days=MAX_ROTATION_DAYS if args.lifetime_days is None else args.lifetime_days,
                                 force=args.force)
            print(f'signed rotation {done["out"]}: client {done["client"]}, expires in '
                  f'{(done["expires_at"] - done["issued_at"]) // DAY} days')
            print(f'old fingerprint: {done["old_fingerprint"]}')
            print(f'new fingerprint: {done["new_fingerprint"]}')
            print(f'sha256: {done["sha256"]}')
            print('next: deliver it with the installer\'s rotate mode (docs/FEATURES_INSTALL.md), then confirm the '
                  'new fingerprint in the detailed health answer (docs/FEATURES_SIGNING.md)')
            return 0
        if args.lifetime_days is not None:
            raise Refused('--lifetime-days is for --rotation only')
        if args.version is None:
            raise Refused('--version is required to sign a flags file')
        expires_days = 365 if args.expires_days is None else args.expires_days
        done = sign(key=args.key, client=args.client, version=args.version, enable=args.enable, use_all=args.all,
                    expires_days=expires_days, out=args.out, previous=args.previous, force=args.force)
    except Refused as exc:
        print(f'refused: {exc}', file=sys.stderr)
        return 2
    print(f'signed {done["out"]}: client {done["client"]}, version {done["version"]}, '
          f'enabled {", ".join(done["enabled"]) or "(none)"}, expires in {expires_days} days')
    print('next: copy it to the server as /etc/edtech/features/features.json, then run features_status '
          '(docs/FEATURES_SIGNING.md)')
    return 0


if __name__ == '__main__':
    sys.exit(main())
