"""The verifier the root installer's `rotate` mode (P-ROT-b) runs inside the deployed backend image, for a signed key
rotation and, delivered with it, the features file signed by the new key (owner answers Q6, Q7, Q8).

    docker run --rm -i --network none --read-only --entrypoint python <image id> -m core.feature_rotation_verify \\
        check --client=<slug> --trusted-key=<key> --rotation-length=<N> \\
              --state-issued-at=<N|absent|unreadable> --state-sha256=<hex|-> \\
              --floor=<N|missing|unreadable> --marker=<N|absent|unreadable> \\
              --installed-version=<N> --installed-sha256=<hex|->

The same conventions as core.feature_verify (#162): no Django, no network, no file I/O, stdin in and one line out;
options as --opt=value (a key may start with "-"); exit 2 (argparse) on bad arguments; exit 0 otherwise.

stdin: the rotation file's N bytes (--rotation-length), immediately followed by the paired features file (the rest of
stdin, possibly empty: then there is no paired file). The installer resolves:
  --trusted-key        the key it trusts now (P-ROT.md §4.3: /var/lib/edtech/features/trusted_key after a rotation,
                       FEATURES_PUBLIC_KEY before the first one);
  --state-issued-at    rotation_state: the issued_at of the last rotation it accepted (absent: none ever;
  --state-sha256       unreadable: refused, state_unreadable) and the sha256 of that file (- when absent);
  the rest             exactly as core.feature_verify check, for the paired file.

Output, one line of 13 fields:

    <rotate|unchanged|refused> <reason|-> <rotation sha256> <issued_at|-> <old fingerprint|-> <new fingerprint|->
        <new public key|-> <paired file: the 6 fields of core.feature_verify's line>

  rotate     the rotation verifies (core.feature_file.verify_rotation, every check including the anti-replay
             against --state-issued-at); install the new key, then the paired file when its decision is install
  unchanged  the very rotation file accepted last time (same sha256 as rotation_state) and the installer already
             trusts its new key: a retry after a lost result, nothing to write for the rotation
  refused    nothing may be written. reason: a core.feature_file.ROTATION_REASONS code, bad_public_key,
             state_unreadable, or paired_refused (the rotation verifies but the paired file does not: the paired
             fields carry its reason; installing the key alone would switch every feature OFF)

The paired file is checked against the NEW key, with the floor rules of core.feature_verify.decide. Its 6 fields are
`absent - - - - 0` when stdin carries no paired file, and `skipped - - <sha256> - 0` when the rotation is refused
first. Whether a rotation without a paired file may be installed is the installer's rule (P-ROT-b), not this one's.
The new public key is printed because the installer writes it into the trust files; it is public.
"""
import argparse
import hashlib
import json
import re
import sys
import time
from dataclasses import dataclass

from core import feature_file
from core import feature_verify
from core.feature_file import FeatureFileError

_SHA256 = re.compile(r'^[0-9a-f]{64}$')

REASONS = ('bad_public_key', 'state_unreadable', 'paired_refused') + feature_file.ROTATION_REASONS


@dataclass(frozen=True)
class RotationDecision:
    decision: str                       # 'rotate' | 'unchanged' | 'refused'
    reason: str = ''
    sha256: str = ''                    # of the rotation file
    rotation: feature_file.RotationPayload | None = None
    paired: str = 'absent - - - - 0'    # core.feature_verify.Decision.line() of the paired file

    def line(self) -> str:
        r = self.rotation
        fields = [self.decision, self.reason or '-', self.sha256]
        if r is None:
            fields += ['-'] * 4
        else:
            fields += [str(r.issued_at), r.old_fingerprint, r.new_fingerprint, r.new_public_key_text]
        return ' '.join(fields) + ' ' + self.paired


def _skipped(paired_raw: bytes | None) -> str:
    if paired_raw is None:
        return 'absent - - - - 0'
    return f'skipped - - {hashlib.sha256(paired_raw).hexdigest()} - 0'


def _accepted_before(raw: bytes) -> feature_file.RotationPayload | None:
    """The payload of a rotation file whose bytes equal the one this server accepted last (rotation_state's sha256):
    it was verified when it was accepted, so it is read without the key it was signed with, which this server may
    no longer trust. None if it cannot be read (refused then, never assumed)."""
    try:
        payload = feature_file.b64url_decode(feature_file._loads(raw)['payload'])
        data = feature_file._loads(payload)
        new_raw = feature_file.b64url_decode(data['new_public_key'])
        return feature_file.RotationPayload(
            client=data['client'], old_fingerprint=data['old_fingerprint'], new_public_key=new_raw,
            new_fingerprint=data['new_fingerprint'], issued_at=data['issued_at'], not_before=data['not_before'],
            expires_at=data['expires_at'])
    except (KeyError, TypeError, ValueError, RecursionError, json.JSONDecodeError):
        return None


def decide(rotation_raw: bytes, paired_raw: bytes | None, trusted_key, *, client: str, now: float,
           state_issued_at: str, state_sha256: str | None, floor: str, marker: str, installed_version: int,
           installed_sha256: str | None) -> RotationDecision:
    """rotate, unchanged or refused (module docstring). `trusted_key`: the Ed25519PublicKey the installer trusts."""
    sha = hashlib.sha256(rotation_raw).hexdigest()
    skipped = _skipped(paired_raw)

    if state_issued_at == 'absent':
        last = None
    else:
        last = feature_verify.parse_count(state_issued_at)
        if last is None:
            return RotationDecision('refused', 'state_unreadable', sha, paired=skipped)

    trusted_fp = feature_file.fingerprint(trusted_key)
    if last is not None and state_sha256 is not None and state_sha256 == sha:
        # The file accepted last time, again (a lost result). Unchanged only when its new key is the one trusted now;
        # otherwise the trust moved on since and this is a replay.
        before = _accepted_before(rotation_raw)
        if before is None or before.new_fingerprint != trusted_fp:
            return RotationDecision('refused', 'rotation_rollback', sha, paired=skipped)
        if before.client != client:
            return RotationDecision('refused', 'wrong_client', sha, paired=skipped)
        rotation, decision, new_key = before, 'unchanged', trusted_key   # its new key IS the trusted one
    else:
        try:
            rotation = feature_file.verify_rotation(rotation_raw, trusted_key, client=client, now=now,
                                                    last_issued_at=last)
        except FeatureFileError as exc:
            return RotationDecision('refused', exc.reason, sha, paired=skipped)
        decision, new_key = 'rotate', feature_file.load_public_key(rotation.new_public_key_text)

    if paired_raw is None:
        return RotationDecision(decision, '', sha, rotation)
    paired = feature_verify.decide(paired_raw, new_key, client=client, now=now, floor=floor, marker=marker,
                                   installed_version=installed_version, installed_sha256=installed_sha256)
    if paired.decision == 'refused':
        return RotationDecision('refused', 'paired_refused', sha, rotation, paired.line())
    return RotationDecision(decision, '', sha, rotation, paired.line())


def _split(data: bytes, length: int) -> tuple[bytes, bytes | None]:
    rotation, rest = data[:length], data[length:]
    return rotation, (rest or None)


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(prog='python -m core.feature_rotation_verify')
    sub = parser.add_subparsers(dest='mode', required=True)
    p = sub.add_parser('check')
    for name in ('client', 'trusted-key', 'rotation-length', 'state-issued-at', 'state-sha256', 'floor', 'marker',
                 'installed-version', 'installed-sha256'):
        p.add_argument(f'--{name}', required=True)
    args = parser.parse_args(argv)
    if not args.client:
        parser.error('--client is empty')
    length = feature_verify.parse_count(args.rotation_length)
    if length is None or not 1 <= length <= feature_file.MAX_FILE_BYTES + 1:
        parser.error(f'--rotation-length must be from 1 to {feature_file.MAX_FILE_BYTES + 1}')
    state_sha = args.state_sha256 if _SHA256.match(args.state_sha256) else None
    if state_sha is None and args.state_sha256 != '-':
        parser.error('--state-sha256 must be 64 hex digits or -')
    inst_v = feature_verify.parse_count(args.installed_version)
    if inst_v is None:
        parser.error('--installed-version must be a whole number')
    inst_sha = args.installed_sha256 if _SHA256.match(args.installed_sha256) else None
    if inst_sha is None and args.installed_sha256 != '-':
        parser.error('--installed-sha256 must be 64 hex digits or -')

    # Bounded: at most one oversize rotation (refused too_large) and one oversize paired file (refused too_large).
    data = sys.stdin.buffer.read(length + feature_file.MAX_FILE_BYTES + 1)
    if len(data) < length:
        parser.error(f'stdin has {len(data)} bytes, fewer than --rotation-length')
    rotation_raw, paired_raw = _split(data, length)
    try:
        trusted_key = feature_file.load_public_key(args.trusted_key)   # as core.feature_verify: base64 or base64url
    except FeatureFileError:
        print(RotationDecision('refused', 'bad_public_key', hashlib.sha256(rotation_raw).hexdigest(),
                               paired=_skipped(paired_raw)).line())
        return 0
    print(decide(rotation_raw, paired_raw, trusted_key, client=args.client, now=time.time(),
                 state_issued_at=args.state_issued_at, state_sha256=state_sha, floor=args.floor, marker=args.marker,
                 installed_version=inst_v, installed_sha256=inst_sha).line())
    return 0


if __name__ == '__main__':
    sys.exit(main())
