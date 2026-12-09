"""Which public key the runtime verifies the signed flags file with (P-ROT; control-plane docs/design/signer.md
§6.1; the platform's design check P-ROT.md §4.5; owner answer Q10).

The trust files sit next to the flags file, in the folder the host mounts read-only into `django` and `worker`
(/etc/edtech/features on the host = /run/edtech/features in the containers). Only the root installer writes them,
when it accepts a signed rotation file (docs/FEATURES_INSTALL.md, P-ROT-b):

    trusted_key.pub   one line: the trusted public key, 43 base64url characters (the 32 raw bytes, no padding)
    rotated           one line: that key's fingerprint (core.feature_file.fingerprint), written after the first
                      rotation and never removed

The rules, in this order:
  * `rotated` exists: `trusted_key.pub` must exist, parse, and have exactly that fingerprint. Anything else is a
    TrustError: the server has no valid key (every feature OFF, CRITICAL). FEATURES_PUBLIC_KEY is never read.
  * only `trusted_key.pub` exists (a crash between the installer's two writes): that key, with a WARNING. The
    runtime prefers the file whenever it exists (Q10), never the env key.
  * neither exists (the server never rotated): FEATURES_PUBLIC_KEY from the env, as before P-ROT.
  * a symlink, a non-regular file, an unreadable or oversize file, or junk content where a trust file should be:
    TrustError. Fail closed, never a fallback to the env.

Only the exact names count: the installer's temp files (dot-prefixed) and any other name in the folder are ignored.
The trust lives in files, not in the database, so a database restore never changes it.
"""
import errno
import logging
import os
import stat
from dataclasses import dataclass

from django.conf import settings
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

from core import feature_file

logger = logging.getLogger('features')

KEY_FILE = 'trusted_key.pub'
MARKER_FILE = 'rotated'
MAX_TRUST_FILE_BYTES = 256      # one line either way; anything longer is not a trust file

# trust_source values (health, features_status)
SOURCE_ENV = 'env'              # no trust file: FEATURES_PUBLIC_KEY
SOURCE_ROTATED = 'rotated'      # the marker and a matching trusted_key.pub
SOURCE_UNMARKED = 'unmarked'    # trusted_key.pub without the marker (WARNING)
SOURCE_INCONSISTENT = 'inconsistent'


class TrustError(Exception):
    """The trust files disagree or cannot be read: the server trusts no key. `reason` is always
    'trust_inconsistent'; the message says why (never key material)."""
    reason = 'trust_inconsistent'

    def __init__(self, detail: str):
        self.detail = detail
        super().__init__(f'trust_inconsistent: {detail}')


@dataclass(frozen=True)
class Trust:
    source: str                          # SOURCE_ENV | SOURCE_ROTATED | SOURCE_UNMARKED
    key: Ed25519PublicKey | None         # None only for SOURCE_ENV: FEATURES_PUBLIC_KEY empty or invalid
    problem: str = ''                    # SOURCE_ENV without a key: 'empty' or the load error's reason

    @property
    def fingerprint(self) -> str | None:
        return feature_file.fingerprint(self.key) if self.key is not None else None


def trust_dir() -> str:
    """The folder of FEATURES_FILE_PATH ('' when no flags file is configured: then only the env key exists)."""
    path = getattr(settings, 'FEATURES_FILE_PATH', '') or ''
    return os.path.dirname(path) if path else ''


def _env_trust() -> Trust:
    key_text = (getattr(settings, 'FEATURES_PUBLIC_KEY', '') or '').strip()
    if not key_text:
        return Trust(SOURCE_ENV, None, 'empty')
    try:
        return Trust(SOURCE_ENV, feature_file.load_public_key(key_text))
    except feature_file.FeatureFileError as exc:
        return Trust(SOURCE_ENV, None, exc.reason)


def _read_line(path: str, name: str) -> str | None:
    """The one line of a trust file; None when it does not exist. Never follows a symlink."""
    try:
        st = os.lstat(path)
    except FileNotFoundError:
        return None
    except OSError as exc:
        raise TrustError(f'{name} cannot be read ({exc.strerror or exc.__class__.__name__})') from None
    if stat.S_ISLNK(st.st_mode):
        raise TrustError(f'{name} is a symbolic link')
    if not stat.S_ISREG(st.st_mode):
        raise TrustError(f'{name} is not a regular file')
    try:
        fd = os.open(path, os.O_RDONLY | getattr(os, 'O_NOFOLLOW', 0) | getattr(os, 'O_NONBLOCK', 0))
    except OSError as exc:
        if exc.errno == errno.ELOOP:
            raise TrustError(f'{name} is a symbolic link') from None
        raise TrustError(f'{name} cannot be read ({exc.strerror or exc.__class__.__name__})') from None
    try:
        if not stat.S_ISREG(os.fstat(fd).st_mode):
            raise TrustError(f'{name} is not a regular file')
        with os.fdopen(fd, 'rb') as fh:
            fd = -1
            raw = fh.read(MAX_TRUST_FILE_BYTES + 1)
    except OSError as exc:
        raise TrustError(f'{name} cannot be read ({exc.strerror or exc.__class__.__name__})') from None
    finally:
        if fd >= 0:
            os.close(fd)
    if len(raw) > MAX_TRUST_FILE_BYTES:
        raise TrustError(f'{name} is larger than {MAX_TRUST_FILE_BYTES} bytes')
    try:
        text = raw.decode('ascii')
    except UnicodeDecodeError:
        raise TrustError(f'{name} is not one ASCII line') from None
    line = text[:-1] if text.endswith('\n') else text
    if '\n' in line or '\r' in line or line != line.strip():
        raise TrustError(f'{name} is not one line')
    return line


_unmarked_logged: set[str] = set()


def trusted_public_key() -> Trust:
    """The key the runtime trusts now (rules above). Raises TrustError when the trust files are inconsistent."""
    folder = trust_dir()
    if not folder:
        return _env_trust()
    marker = _read_line(os.path.join(folder, MARKER_FILE), MARKER_FILE)
    key_line = _read_line(os.path.join(folder, KEY_FILE), KEY_FILE)
    if marker is None and key_line is None:
        return _env_trust()
    if marker is not None and not feature_file.is_fingerprint(marker):
        raise TrustError(f'{MARKER_FILE} does not hold a fingerprint')
    if key_line is None:
        raise TrustError(f'{MARKER_FILE} exists but {KEY_FILE} is missing')
    try:
        key = feature_file.load_key_text_strict(key_line)
    except feature_file.FeatureFileError:
        raise TrustError(f'{KEY_FILE} does not hold a public key') from None
    if marker is None:
        if folder not in _unmarked_logged:
            _unmarked_logged.add(folder)
            logger.warning('features: trust marker missing: using %s without %s (fingerprint %s); the next '
                           'features install writes the marker', KEY_FILE, MARKER_FILE, feature_file.fingerprint(key))
        return Trust(SOURCE_UNMARKED, key)
    if feature_file.fingerprint(key) != marker:
        raise TrustError(f'{KEY_FILE} does not match the fingerprint in {MARKER_FILE}')
    return Trust(SOURCE_ROTATED, key)


def stat_identity() -> tuple:
    """lstat keys of the two trust files, for the entitlements cache: a rotation is seen within its CACHE_SECONDS,
    with no restart."""
    folder = trust_dir()
    if not folder:
        return ()
    out = []
    for name in (KEY_FILE, MARKER_FILE):
        try:
            st = os.lstat(os.path.join(folder, name))
            out.append((st.st_mode, st.st_ino, st.st_size, st.st_mtime_ns, st.st_ctime_ns))
        except FileNotFoundError:
            out.append(None)
        except OSError as exc:
            out.append(('error', exc.errno))
    return tuple(out)


def reset_logged() -> None:
    _unmarked_logged.clear()
