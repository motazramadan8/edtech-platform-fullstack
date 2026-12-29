"""The signed flags file: format, verification and (dev/test only) signing. No Django, no I/O.

File (UTF-8 JSON, at most MAX_FILE_BYTES):

    {"format": "edtech-features/1", "payload": "<base64url>", "signature": "<base64url>"}

`signature` is an Ed25519 signature over SIGNING_PREFIX + the exact payload bytes (base64url-decoded). The
payload bytes are UTF-8 JSON:

    {"client": "<slug>", "version": 7, "issued_at": 1764800000, "expires_at": 1767392000,
     "enabled": ["lecture_chapters", "interactive_questions"]}

- `client`: the slug of the one server this file is for (settings.CLIENT['SLUG']).
- `version`: integer >= 1, raised by the control plane on every new file. The server remembers the highest
  version it accepted and rejects anything lower (core/feature_entitlements.py), so an old file cannot be replayed.
- `issued_at` / `expires_at`: Unix seconds. Rejected when expired, when issued more than MAX_CLOCK_SKEW seconds in
  the future, or when expires_at <= issued_at.
- `enabled`: feature keys (core/features.py). Unknown keys are ignored by the caller (and logged once).
- `support_whatsapp_url` (optional, P2 "service paused"): the client's Khatwa Support WhatsApp group link, shown
  only to staff while the server is paused (core/suspension.py). Read after the signature and checked against
  SUPPORT_WHATSAPP; absent or not allow-listed is None and never fails the file (it cannot enable anything).
- `powered_by_khatwa` (optional): the per-client "Powered by Khatwa" footer switch. Only the JSON literal `false`
  hides it; absent or any other value (the string "false", 0, null, ...) shows it and never fails the file. The panel
  writes the field only when the switch is OFF, so an ON file is byte-for-byte what it signed before the switch.
- Other payload fields are ignored: only `enabled` can switch a feature on, so ignoring a field can never enable more.

The signature is checked BEFORE any payload field is read, so nothing an attacker writes is trusted.

The signed key-rotation file (format `edtech-features-rotation/1`, P-ROT) is defined at the end of this module:
verify_rotation(), sign_rotation(). Which key the server trusts is core/feature_trust.py.
"""
import base64
import binascii
import json
import re
from dataclasses import dataclass

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey

FORMAT = 'edtech-features/1'
SIGNING_PREFIX = b'edtech-features/1\n'   # domain separation: a signature made for anything else never verifies
MAX_FILE_BYTES = 64 * 1024
MAX_CLOCK_SKEW = 300                       # seconds an issued_at may lie in the future (clock drift)
MAX_INT = 2 ** 63 - 1                      # every integer field fits a signed 64-bit column
# json.loads on hostile bytes: bad UTF-8 / JSON, an integer over 4300 digits (ValueError), deep nesting
# (RecursionError), and anything else the parser may raise. All of them mean "not a valid file".
_PARSE_ERRORS = (UnicodeDecodeError, ValueError, RecursionError, OverflowError, TypeError, MemoryError)
_B64URL = re.compile(r'^[A-Za-z0-9_-]*={0,2}\Z')
# The support WhatsApp link's allow-list, the same rule as the control plane's fleet/validators.py SUPPORT_WHATSAPP:
# exactly https://chat.whatsapp.com/<20-24 letters or digits>; no user, port, path, query or fragment; at most 64.
SUPPORT_WHATSAPP = re.compile(r'\Ahttps://chat\.whatsapp\.com/[A-Za-z0-9]{20,24}\Z')
SUPPORT_WHATSAPP_MAX = 64


def support_link(value) -> str | None:
    """`value` if it is an allow-listed support WhatsApp link (SUPPORT_WHATSAPP), else None. Never raises."""
    if isinstance(value, str) and len(value) <= SUPPORT_WHATSAPP_MAX and SUPPORT_WHATSAPP.match(value):
        return value
    return None


def _no_duplicate_keys(pairs):
    """json object_pairs_hook: a key given twice is refused (ValueError), never "the last one wins", so two parsers
    can never read different values from the same signed bytes."""
    obj = {}
    for key, value in pairs:
        if key in obj:
            raise ValueError(f'duplicate key {key!r}')
        obj[key] = value
    return obj


def _loads(raw: bytes):
    return json.loads(raw.decode('utf-8'), object_pairs_hook=_no_duplicate_keys)


class FeatureFileError(ValueError):
    """The file is not a valid, correctly signed flags file for this server. `reason` is a short stable code."""

    def __init__(self, reason: str, detail: str = ''):
        self.reason = reason
        super().__init__(f'{reason}: {detail}' if detail else reason)


@dataclass(frozen=True)
class Payload:
    client: str
    version: int
    issued_at: int
    expires_at: int
    enabled: tuple[str, ...]
    support_whatsapp_url: str | None = None   # optional, allow-listed (support_link); None when absent or invalid
    powered_by_khatwa: bool = True            # False only for the literal JSON false; anything else shows it


def b64url_decode(text: str) -> bytes:
    if not isinstance(text, str) or not _B64URL.match(text):
        raise ValueError('not base64url')
    return base64.urlsafe_b64decode(text + '=' * (-len(text) % 4))


def b64url_encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b'=').decode('ascii')


def load_public_key(text: str) -> Ed25519PublicKey:
    """The public key from env: the 32 raw key bytes, base64 or base64url. Raises FeatureFileError('bad_public_key')."""
    try:
        cleaned = (text or '').strip()
        raw = base64.b64decode(cleaned, validate=True) if ('+' in cleaned or '/' in cleaned) else b64url_decode(cleaned)
        if len(raw) != 32:
            raise ValueError(f'{len(raw)} bytes, expected 32')
        return Ed25519PublicKey.from_public_bytes(raw)
    except (ValueError, binascii.Error) as exc:
        raise FeatureFileError('bad_public_key', str(exc)) from exc


def _int(data: dict, name: str, minimum: int = 0) -> int:
    value = data.get(name)
    if type(value) is not int or not minimum <= value <= MAX_INT:   # bool is an int subclass: rejected on purpose
        raise FeatureFileError('bad_payload', f'"{name}" must be an integer from {minimum} to 2^63-1')
    return value


def verify(raw: bytes, public_key: Ed25519PublicKey, *, client: str, now: float, grace: int = 0) -> Payload:
    """Return the verified payload, or raise FeatureFileError. Version (rollback) is checked by the caller.

    `grace` (seconds): a file past `expires_at` but less than `grace` seconds past it is returned instead of being
    rejected as expired. The caller decides what that means (core/feature_entitlements.py keeps a file it had
    already accepted for its grace period, and never newly accepts an expired one)."""
    data = read_signed_payload(raw, public_key)   # the signature is checked before any payload field is read
    # From here on the bytes come from the control plane.
    if not isinstance(data.get('client'), str) or not data['client']:
        raise FeatureFileError('bad_payload', '"client" must be a non-empty string')
    version = _int(data, 'version', minimum=1)
    issued_at = _int(data, 'issued_at')
    expires_at = _int(data, 'expires_at')
    enabled = data.get('enabled')
    if not isinstance(enabled, list) or not all(isinstance(k, str) for k in enabled):
        raise FeatureFileError('bad_payload', '"enabled" must be a list of strings')

    if data['client'] != client:
        raise FeatureFileError('wrong_client', f'the file is signed for another client, this server is {client!r}')
    if expires_at <= issued_at:
        raise FeatureFileError('bad_payload', 'expires_at is not after issued_at')
    if issued_at > now + MAX_CLOCK_SKEW:
        raise FeatureFileError('not_yet_valid', f'issued_at {issued_at} is in the future')
    if now >= expires_at + max(grace, 0):
        raise FeatureFileError('expired', f'expired at {expires_at}')
    return Payload(client=data['client'], version=version, issued_at=issued_at, expires_at=expires_at,
                   enabled=tuple(dict.fromkeys(enabled)),
                   support_whatsapp_url=support_link(data.get('support_whatsapp_url')),
                   powered_by_khatwa=data.get('powered_by_khatwa') is not False)


def read_signed_payload(raw: bytes, public_key: Ed25519PublicKey, *, fmt: str = FORMAT,
                        prefix: bytes = SIGNING_PREFIX) -> dict:
    """The signed payload as a dict, checking only the envelope and the signature (not client, version or expiry).
    For operator tooling that reports what a file says (features_status, the signing script's --previous).
    `fmt` / `prefix`: the envelope's format string and the signed bytes' domain prefix (a rotation file passes
    ROTATION_FORMAT / ROTATION_PREFIX). Raises FeatureFileError like verify()."""
    return _read_envelope(raw, fmt, (public_key, prefix))


def _read_envelope(raw: bytes, fmt: str, check) -> dict:
    """read_signed_payload's steps; `check` None skips the signature (read_rotation_payload_unverified only)."""
    if len(raw) > MAX_FILE_BYTES:
        raise FeatureFileError('too_large', f'{len(raw)} bytes')
    try:
        envelope = _loads(raw)
    except _PARSE_ERRORS as exc:
        raise FeatureFileError('bad_json', exc.__class__.__name__) from exc
    if not isinstance(envelope, dict) or envelope.get('format') != fmt:   # (duplicate keys: bad_json above)
        raise FeatureFileError('bad_format', f'expected an object with "format": "{fmt}"')
    if 'signature' not in envelope or 'payload' not in envelope:
        raise FeatureFileError('unsigned', 'no "signature" / "payload"')
    try:
        payload_bytes = b64url_decode(envelope['payload'])
        signature = b64url_decode(envelope['signature'])
    except (ValueError, binascii.Error) as exc:
        raise FeatureFileError('bad_encoding', exc.__class__.__name__) from exc
    if check is not None:
        public_key, prefix = check
        try:
            public_key.verify(signature, prefix + payload_bytes)
        except InvalidSignature as exc:
            raise FeatureFileError('bad_signature') from exc
    try:
        data = _loads(payload_bytes)
    except _PARSE_ERRORS as exc:
        raise FeatureFileError('bad_payload', exc.__class__.__name__) from exc
    if not isinstance(data, dict):
        raise FeatureFileError('bad_payload', 'payload is not an object')
    return data


def sign(private_key: Ed25519PrivateKey, *, client: str, version: int, issued_at: int, expires_at: int,
         enabled: list[str], support_whatsapp_url: str | None = None, powered_by_khatwa: bool = True) -> bytes:
    """Build a signed file (dev tooling and tests; the real signer is the control plane). `support_whatsapp_url`
    None leaves the field out, so the payload is exactly the 5-field form. `powered_by_khatwa` is written only when False (the ON file is unchanged)."""
    fields = {'client': client, 'version': version, 'issued_at': issued_at, 'expires_at': expires_at,
              'enabled': list(enabled)}
    if support_whatsapp_url is not None:
        fields['support_whatsapp_url'] = support_whatsapp_url
    if powered_by_khatwa is False:
        fields['powered_by_khatwa'] = False
    payload = json.dumps(fields, separators=(',', ':'), sort_keys=True).encode('utf-8')
    signature = private_key.sign(SIGNING_PREFIX + payload)
    envelope = {'format': FORMAT, 'payload': b64url_encode(payload), 'signature': b64url_encode(signature)}
    return (json.dumps(envelope, indent=2) + '\n').encode('utf-8')


def public_key_text(public_key: Ed25519PublicKey) -> str:
    from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
    return b64url_encode(public_key.public_bytes(Encoding.Raw, PublicFormat.Raw))


def fingerprint(public_key: Ed25519PublicKey) -> str:
    """The key's fingerprint, the one form used everywhere (health, features_status, the control plane's
    SigningKey.fingerprint; owner decision Q2): "sha256:" + lowercase hex of SHA-256 over the 32 raw key bytes."""
    import hashlib
    from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
    return 'sha256:' + hashlib.sha256(public_key.public_bytes(Encoding.Raw, PublicFormat.Raw)).hexdigest()


def fingerprint_raw(raw: bytes) -> str:
    """fingerprint() of the 32 raw key bytes."""
    import hashlib
    return 'sha256:' + hashlib.sha256(raw).hexdigest()


def _raw(public_key: Ed25519PublicKey) -> bytes:
    from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
    return public_key.public_bytes(Encoding.Raw, PublicFormat.Raw)


# ── The signed key-rotation file (P-ROT; control-plane docs/design/signer.md §6.1, the format agreed with the panel
# (owner answers Q1-Q3), the platform's design check P-ROT.md §4.1) ────────────────────────────────────────────────
#
#     {"format": "edtech-features-rotation/1", "payload": "<base64url>", "signature": "<base64url>"}
#
# `signature` is Ed25519, by the key the server trusts NOW, over ROTATION_PREFIX + the exact payload bytes. That is
# its own domain prefix: a features signature never verifies as a rotation, nor the reverse. The payload (compact,
# sorted keys from our signer and the panel's; the verifier ignores extra fields):
#
#     {"client": "<slug>", "old_fingerprint": "sha256:<hex>", "new_public_key": "<43 base64url chars, no padding>",
#      "new_fingerprint": "sha256:<hex>", "issued_at": <int>, "not_before": <int>, "expires_at": <int>}
#
# The checks of verify_rotation(), in this order, each with its stable reason code (the panel's port,
# control-plane backend/tests/features/platform_verifier.py, applies the same order):
#   1. size, envelope and signature against the trusted key (too_large, bad_json, bad_format, unsigned,
#      bad_encoding, bad_signature); then the fields' types (bad_payload);
#   2. client is this server (wrong_client);
#   3. old_fingerprint is the trusted key's (stale_rotation);
#   4. new_public_key is 43 base64url characters = 32 bytes, and new_fingerprint is its fingerprint (bad_new_key);
#   5. a new key (same_key);
#   6. issued_at <= not_before < expires_at (bad_payload);
#   7. issued_at at most MAX_CLOCK_SKEW in the future, 8. now >= not_before - MAX_CLOCK_SKEW (not_yet_valid);
#   9. now < expires_at (expired);
#  10. expires_at - issued_at <= MAX_ROTATION_LIFETIME, 7 days (lifetime_too_long);
#  11. anti-replay: issued_at > the last accepted rotation's (rotation_rollback; the installer's rotation_state,
#      P-ROT.md §4.3, passed as last_issued_at).

ROTATION_FORMAT = 'edtech-features-rotation/1'
ROTATION_PREFIX = b'edtech-features-rotation/1\n'
MAX_ROTATION_LIFETIME = 7 * 86400
_KEY_TEXT = re.compile(r'^[A-Za-z0-9_-]{43}\Z')
_FINGERPRINT = re.compile(r'^sha256:[0-9a-f]{64}\Z')
ROTATION_REASONS = (
    'too_large', 'bad_json', 'bad_format', 'unsigned', 'bad_encoding', 'bad_signature', 'bad_payload',
    'wrong_client', 'stale_rotation', 'bad_new_key', 'same_key', 'not_yet_valid', 'expired', 'lifetime_too_long',
    'rotation_rollback',
)


@dataclass(frozen=True)
class RotationPayload:
    client: str
    old_fingerprint: str
    new_public_key: bytes      # the 32 raw bytes
    new_fingerprint: str
    issued_at: int
    not_before: int
    expires_at: int

    @property
    def new_public_key_text(self) -> str:
        return b64url_encode(self.new_public_key)


def is_fingerprint(text) -> bool:
    return isinstance(text, str) and bool(_FINGERPRINT.match(text))


def load_key_text_strict(text: str) -> Ed25519PublicKey:
    """A key exactly as the rotation file and the trust files carry it: 43 base64url characters (no padding) = 32
    bytes. Raises FeatureFileError('bad_public_key')."""
    if not isinstance(text, str) or not _KEY_TEXT.match(text):
        raise FeatureFileError('bad_public_key', 'not 43 base64url characters')
    return load_public_key(text)


def rotation_payload_bytes(*, client: str, old_fingerprint: str, new_public_key: str, new_fingerprint: str,
                           issued_at: int, not_before: int, expires_at: int) -> bytes:
    """The canonical payload bytes: compact UTF-8 JSON with sorted keys (the panel's signer writes the same)."""
    return json.dumps({'client': client, 'old_fingerprint': old_fingerprint, 'new_public_key': new_public_key,
                       'new_fingerprint': new_fingerprint, 'issued_at': issued_at, 'not_before': not_before,
                       'expires_at': expires_at}, separators=(',', ':'), sort_keys=True).encode('utf-8')


def rotation_signed_bytes(payload: bytes) -> bytes:
    """The exact bytes the signature covers."""
    return ROTATION_PREFIX + payload


def rotation_fields(data: dict, *, client: str, trusted_key: Ed25519PublicKey | None = None) -> RotationPayload:
    """The checks of a rotation payload that need no clock and no state: the fields' types (bad_payload), client
    (wrong_client), old_fingerprint against `trusted_key` (stale_rotation), the new key and its fingerprint
    (bad_new_key), a new key (same_key), issued_at <= not_before < expires_at (bad_payload). Raises FeatureFileError.

    `trusted_key` None: the payload of a file this server accepted before, re-read without its signature
    (core.feature_rotation_verify's `unchanged`): stale_rotation is skipped, old_fingerprint must still be a
    well-formed fingerprint, and same_key compares old_fingerprint with new_fingerprint (it always does)."""
    for name in ('client', 'old_fingerprint', 'new_public_key', 'new_fingerprint'):
        if not isinstance(data.get(name), str) or not data[name]:
            raise FeatureFileError('bad_payload', f'"{name}" must be a non-empty string')
    issued_at = _int(data, 'issued_at')
    not_before = _int(data, 'not_before')
    expires_at = _int(data, 'expires_at')
    if data['client'] != client:
        raise FeatureFileError('wrong_client', f'the rotation is for another client, this server is {client!r}')
    trusted_raw = _raw(trusted_key) if trusted_key is not None else None
    if trusted_raw is None:
        if not is_fingerprint(data['old_fingerprint']):
            raise FeatureFileError('bad_payload', '"old_fingerprint" is not a fingerprint')
    elif data['old_fingerprint'] != fingerprint_raw(trusted_raw):
        raise FeatureFileError('stale_rotation', 'old_fingerprint is not the key this server trusts')
    try:
        new_raw = _raw(load_key_text_strict(data['new_public_key']))
    except FeatureFileError as exc:
        raise FeatureFileError('bad_new_key', str(exc)) from exc
    if fingerprint_raw(new_raw) != data['new_fingerprint']:
        raise FeatureFileError('bad_new_key', 'new_fingerprint does not match new_public_key')
    if trusted_raw is not None and new_raw == trusted_raw:
        raise FeatureFileError('same_key')
    # Also without a trusted key (the `unchanged` re-read): a rotation from a key to itself is never a rotation.
    if data['old_fingerprint'] == data['new_fingerprint']:
        raise FeatureFileError('same_key', 'old_fingerprint equals new_fingerprint')
    if not issued_at <= not_before < expires_at:
        raise FeatureFileError('bad_payload', 'issued_at <= not_before < expires_at does not hold')
    return RotationPayload(client=data['client'], old_fingerprint=data['old_fingerprint'], new_public_key=new_raw,
                           new_fingerprint=data['new_fingerprint'], issued_at=issued_at, not_before=not_before,
                           expires_at=expires_at)


def verify_rotation(raw: bytes, trusted_key: Ed25519PublicKey, *, client: str, now: float,
                    last_issued_at: int | None = None) -> RotationPayload:
    """Return the verified rotation, or raise FeatureFileError (checks and order above). `last_issued_at`: the
    issued_at of the last rotation this server accepted (None: none ever)."""
    data = read_signed_payload(raw, trusted_key, fmt=ROTATION_FORMAT, prefix=ROTATION_PREFIX)
    # From here on the bytes come from the key this server trusts.
    r = rotation_fields(data, client=client, trusted_key=trusted_key)
    if r.issued_at > now + MAX_CLOCK_SKEW:
        raise FeatureFileError('not_yet_valid', f'issued_at {r.issued_at} is in the future')
    if now < r.not_before - MAX_CLOCK_SKEW:
        raise FeatureFileError('not_yet_valid', f'not before {r.not_before}')
    if now >= r.expires_at:
        raise FeatureFileError('expired', f'expired at {r.expires_at}')
    if r.expires_at - r.issued_at > MAX_ROTATION_LIFETIME:
        raise FeatureFileError('lifetime_too_long', f'{r.expires_at - r.issued_at} s, at most {MAX_ROTATION_LIFETIME}')
    if last_issued_at is not None and r.issued_at <= last_issued_at:
        raise FeatureFileError('rotation_rollback', f'issued_at {r.issued_at} is not after the last accepted '
                                                    f'rotation ({last_issued_at})')
    return r


def read_rotation_payload_unverified(raw: bytes) -> dict:
    """The payload of a rotation file WITHOUT checking its signature: size, JSON (duplicate keys refused), format,
    encoding, payload object, with the same reason codes as read_signed_payload. Only for a file whose sha256 equals
    one this server verified and accepted before (core.feature_rotation_verify's `unchanged`); everything read from
    it still goes through rotation_fields()."""
    return _read_envelope(raw, ROTATION_FORMAT, None)


def sign_rotation(private_key: Ed25519PrivateKey, *, client: str, new_public_key: Ed25519PublicKey,
                  issued_at: int, expires_at: int, not_before: int | None = None) -> bytes:
    """Build a signed rotation file (the signing script's --rotation and tests; the real signer is the control
    plane). Both fingerprints are computed from the keys, never taken from a caller."""
    new_raw = _raw(new_public_key)
    payload = rotation_payload_bytes(
        client=client, old_fingerprint=fingerprint(private_key.public_key()), new_public_key=b64url_encode(new_raw),
        new_fingerprint=fingerprint_raw(new_raw), issued_at=issued_at,
        not_before=issued_at if not_before is None else not_before, expires_at=expires_at)
    signature = private_key.sign(rotation_signed_bytes(payload))
    envelope = {'format': ROTATION_FORMAT, 'payload': b64url_encode(payload), 'signature': b64url_encode(signature)}
    return (json.dumps(envelope, indent=2) + '\n').encode('utf-8')
