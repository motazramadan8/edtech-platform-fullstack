"""The verifier the root features installer runs inside the deployed backend image (control-plane phase-3 §3.6).

    docker run --rm -i --network none --read-only --entrypoint python <image id> -m core.feature_verify <mode> ...

scripts/server/features-install.sh resolves the image itself (docs/FEATURES_INSTALL.md) and gives this module the
file on stdin and the rest as arguments; the client server needs no Python package of its own (owner decision Q6).
No Django, no network, no file I/O: stdin in, one line out, so the decision below is the whole of the policy and
is unit-tested in core/tests_feature_verify.py.

Modes:

    installed --client=<slug> --public-key=<key>
        stdin: the currently installed features.json. Prints `version <N>`: its version when its signature verifies
        and it names this client, EVEN WHEN IT IS EXPIRED (it still counts toward the floor); `version 0` for a junk,
        unsigned, wrongly signed or other-client file (it never lowers the floor and never raises it).
        `refused bad_public_key` when the key cannot be loaded.

    check --client=<slug> --public-key=<key> --floor=<N|missing|unreadable> --marker=<N|absent|unreadable>
          --installed-version=<N> --installed-sha256=<hex|->
        stdin: the candidate file. Prints one line:
            <install|unchanged|refused> <reason|-> <version|-> <sha256 of stdin> <highest of the other sources|-> <0|1>
        The last field is 1 when the verified candidate's `enabled` names suspended_mode (the installer then writes the
        suspended marker, phase-3 §4.3), 0 otherwise (always 0 when refused). Options are passed as --opt=value
        (a key may start with "-"). It exits 0. The host script turns it into the JSON result line and the exit code.

Exit 2 (argparse) on bad arguments; anything but one well-formed line is a failure for the host script.
"""
import argparse
import hashlib
import re
import sys
import time
from dataclasses import dataclass

from core import feature_file
from core.feature_file import MAX_INT, FeatureFileError

SUSPENDED_KEY = 'suspended_mode'
_DIGITS = re.compile(r'^[0-9]{1,19}\Z')
_SHA256 = re.compile(r'^[0-9a-f]{64}\Z')

# Every reason this module can print (the host script maps each to its own exit code; a test checks the table).
REASONS = (
    'bad_public_key', 'too_large', 'bad_json', 'bad_format', 'unsigned', 'bad_encoding', 'bad_signature',
    'bad_payload', 'wrong_client', 'not_yet_valid', 'expired', 'older_version', 'equal_version_differs',
    'floor_missing', 'floor_unreadable', 'marker_unreadable',
)


@dataclass(frozen=True)
class Decision:
    decision: str              # 'install' | 'unchanged' | 'refused'
    reason: str = ''           # one of REASONS when refused
    version: int | None = None     # the candidate's version, only once its signature and payload verified
    sha256: str = ''
    others: int | None = None      # floor_missing / floor_unreadable: the highest of the other two floor sources
    suspended: bool = False        # install / unchanged: the verified payload enables suspended_mode

    def line(self) -> str:
        dash = lambda v: '-' if v in (None, '') else str(v)   # noqa: E731
        return (f'{self.decision} {dash(self.reason)} {dash(self.version)} {self.sha256} {dash(self.others)} '
                f'{int(self.suspended)}')


def parse_count(text: str) -> int | None:
    """A floor or marker value: 1 to 19 digits, at most 2^63-1. None for anything else."""
    if not isinstance(text, str) or not _DIGITS.match(text):
        return None
    value = int(text)
    return value if value <= MAX_INT else None


def installed_version(raw: bytes, public_key, *, client: str) -> int:
    """The installed file's version for the floor: its signature verifies and it names this client, whatever its
    dates say (an expired file still counts). 0 when it does not qualify: it never lowers the floor."""
    try:
        data = feature_file.read_signed_payload(raw, public_key)
    except FeatureFileError:
        return 0
    version = data.get('version')
    if data.get('client') != client or type(version) is not int or not 1 <= version <= MAX_INT:
        return 0
    return version


def decide(raw: bytes, public_key, *, client: str, now: float, floor: str, marker: str,
           installed_version: int, installed_sha256: str | None) -> Decision:
    """Install, unchanged, or refused, exactly the checks of phase-3 §3.6. The floor is the highest of the floor file,
    the installed file's verified version and the suspended marker; a missing or unreadable floor file, or an
    unreadable marker, refuses whatever the candidate is (nothing is ever assumed to be 0)."""
    sha = hashlib.sha256(raw).hexdigest()

    if marker == 'absent':
        marker_v = 0
    else:
        marker_v = parse_count(marker)
        if marker_v is None:
            return Decision('refused', 'marker_unreadable', sha256=sha)
    others = max(installed_version, marker_v)
    if floor == 'missing':
        return Decision('refused', 'floor_missing', sha256=sha, others=others)
    floor_v = parse_count(floor)
    if floor_v is None:
        return Decision('refused', 'floor_unreadable', sha256=sha, others=others)

    try:
        payload = feature_file.verify(raw, public_key, client=client, now=now)   # size, envelope, signature, dates
    except FeatureFileError as exc:
        return Decision('refused', exc.reason, sha256=sha)

    # The control switch as signed (not after requirements): the marker follows exactly what the file says.
    suspended = SUSPENDED_KEY in payload.enabled
    effective = max(floor_v, others)
    if payload.version < effective:
        return Decision('refused', 'older_version', payload.version, sha)
    if payload.version == effective:
        # A retry after a lost result: the very file that is installed (same version, same bytes) is a no-op.
        if installed_version == payload.version and installed_sha256 == sha:
            return Decision('unchanged', '', payload.version, sha, suspended=suspended)
        return Decision('refused', 'equal_version_differs', payload.version, sha)
    return Decision('install', '', payload.version, sha, suspended=suspended)


def _read_stdin() -> bytes:
    return sys.stdin.buffer.read(feature_file.MAX_FILE_BYTES + 1)


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(prog='python -m core.feature_verify', allow_abbrev=False)
    sub = parser.add_subparsers(dest='mode', required=True)
    for name in ('installed', 'check'):
        p = sub.add_parser(name, allow_abbrev=False)
        p.add_argument('--client', required=True)
        p.add_argument('--public-key', required=True)
        if name == 'check':
            p.add_argument('--floor', required=True)
            p.add_argument('--marker', required=True)
            p.add_argument('--installed-version', required=True)
            p.add_argument('--installed-sha256', required=True)
    args = parser.parse_args(argv)
    if not args.client:
        parser.error('--client is empty')

    raw = _read_stdin()
    try:
        public_key = feature_file.load_public_key(args.public_key)
    except FeatureFileError:
        if args.mode == 'installed':
            print('refused bad_public_key')
        else:
            print(Decision('refused', 'bad_public_key', sha256=hashlib.sha256(raw).hexdigest()).line())
        return 0

    if args.mode == 'installed':
        print(f'version {installed_version(raw, public_key, client=args.client)}')
        return 0

    inst_v = parse_count(args.installed_version)
    if inst_v is None and args.installed_version != '0':
        parser.error('--installed-version must be a whole number')
    inst_sha = args.installed_sha256 if _SHA256.match(args.installed_sha256) else None
    if inst_sha is None and args.installed_sha256 != '-':
        parser.error('--installed-sha256 must be 64 hex digits or -')
    print(decide(raw, public_key, client=args.client, now=time.time(), floor=args.floor, marker=args.marker,
                 installed_version=inst_v or 0, installed_sha256=inst_sha).line())
    return 0


if __name__ == '__main__':
    sys.exit(main())
