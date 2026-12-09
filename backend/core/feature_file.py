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
- Other payload fields are ignored: only `enabled` can switch a feature on, so ignoring a field can never enable more.

The signature is checked BEFORE any payload field is read, so nothing an attacker writes is trusted.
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
_B64URL = re.compile(r'^[A-Za-z0-9_-]*={0,2}$')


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
                   enabled=tuple(dict.fromkeys(enabled)))


def read_signed_payload(raw: bytes, public_key: Ed25519PublicKey) -> dict:
    """The signed payload as a dict, checking only the envelope and the signature (not client, version or expiry).
    For operator tooling that reports what a file says (features_status, the signing script's --previous).
    Raises FeatureFileError like verify()."""
    if len(raw) > MAX_FILE_BYTES:
        raise FeatureFileError('too_large', f'{len(raw)} bytes')
    try:
        envelope = _loads(raw)
    except _PARSE_ERRORS as exc:
        raise FeatureFileError('bad_json', exc.__class__.__name__) from exc
    if not isinstance(envelope, dict) or envelope.get('format') != FORMAT:   # (duplicate keys: bad_json above)
        raise FeatureFileError('bad_format', f'expected an object with "format": "{FORMAT}"')
    if 'signature' not in envelope or 'payload' not in envelope:
        raise FeatureFileError('unsigned', 'no "signature" / "payload"')
    try:
        payload_bytes = b64url_decode(envelope['payload'])
        signature = b64url_decode(envelope['signature'])
    except (ValueError, binascii.Error) as exc:
        raise FeatureFileError('bad_encoding', exc.__class__.__name__) from exc
    try:
        public_key.verify(signature, SIGNING_PREFIX + payload_bytes)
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
         enabled: list[str]) -> bytes:
    """Build a signed file (dev tooling and tests; the real signer is the control plane)."""
    payload = json.dumps({'client': client, 'version': version, 'issued_at': issued_at, 'expires_at': expires_at,
                          'enabled': list(enabled)}, separators=(',', ':'), sort_keys=True).encode('utf-8')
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
