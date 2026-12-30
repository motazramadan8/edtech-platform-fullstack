"""VStream signing, pure (no Django, no network, no database): webhook verification and the local playback token.

Design: docs/VSTREAM_CLIENT.md (LMS_VSTREAM_DESIGN sections 6.2 and 8.2). Two encodings on purpose:
  * webhook signature: HEX of HMAC-SHA256 over b"<t>." + raw body, header `X-VStream-Signature: t=<unix>,v1=<hex>`;
  * playback token: `vst.<b64url(json)>.<b64url(raw HMAC-SHA256 digest of the first part)>`, no padding.
Both layouts come from the VStream guide as read in the design; the real vectors MUST be confirmed in the VStream
sandbox (design section 18, ASSUMPTION list) before the feature leaves OFF.

Secrets never appear in an exception message, a result or a log line from this module.
"""
import base64
import binascii
import hashlib
import hmac
import json
import re
import time
from dataclasses import dataclass

WEBHOOK_HEADER = 'X-VStream-Signature'
WEBHOOK_TOLERANCE_SECONDS = 300     # a signature older than this is refused (replay window)
WEBHOOK_FUTURE_SKEW_SECONDS = 30    # clocks differ a little; further in the future is refused

TOKEN_PREFIX = 'vst'
DEFAULT_TTL_SECONDS = 600           # Supervisor 24 Dec 15:44: 10 minutes is fine
MIN_TTL_SECONDS = 60                # the API variant's lower bound (ASSUMPTION A2: the same for local exp - iat)
MAX_TTL_SECONDS = 4 * 3600          # hard ceiling; playback asks for the lecture's length plus a margin (Supervisor 30 Dec)

# Webhook outcomes (`WebhookCheck.reason`). `ok` is the only accepting one.
OK = 'ok'
MISSING_HEADER = 'missing_header'
MALFORMED_HEADER = 'malformed_header'
BAD_SIGNATURE = 'bad_signature'
STALE = 'stale'
FUTURE = 'future'
NOT_CONFIGURED = 'not_configured'

_HEADER_RE = re.compile(r'\At=(\d{1,12}),v1=([0-9a-fA-F]{64})\Z')   # strict: no spaces, exactly one of each part


@dataclass(frozen=True)
class WebhookCheck:
    """The verdict on one webhook delivery. Never raises; `ok` is the only thing a caller needs to branch on, `reason`
    is for a counter / a log line (it never carries the body, the header or a secret). The library check
    (`library_uuid` in the body must be ours) is NOT here: it needs the parsed body and belongs to the view/service."""
    ok: bool
    reason: str
    timestamp: int = 0

    def __bool__(self):
        return self.ok


def _b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b'=').decode('ascii')


def _as_bytes(value):
    if isinstance(value, bytes):
        return value
    if isinstance(value, str):
        return value.encode('utf-8')
    return None


def _webhook_digest(secret: bytes, timestamp: int, raw_body: bytes) -> str:
    return hmac.new(secret, str(timestamp).encode('ascii') + b'.' + raw_body, hashlib.sha256).hexdigest()


def sign_webhook(raw_body, secret, *, now=None) -> str:
    """The header value VStream would send for `raw_body`: for the Fake/Demo client and the tests only."""
    body, key = _as_bytes(raw_body), _as_bytes(secret)
    if body is None or not key:
        raise ValueError('body and secret are required')
    t = int(time.time() if now is None else now)
    return f't={t},v1={_webhook_digest(key, t, body)}'


def verify_webhook(raw_body, header, secret, *, now=None, tolerance=WEBHOOK_TOLERANCE_SECONDS,
                   future_skew=WEBHOOK_FUTURE_SKEW_SECONDS) -> WebhookCheck:
    """Check `X-VStream-Signature` against the raw request bytes. Order: header shape, then the constant-time
    signature compare, then the time window (so a forged header never learns anything from the time check).
    `raw_body` must be the bytes exactly as received (read `request.body` before any parser)."""
    try:
        key = _as_bytes(secret)
        if not key:
            return WebhookCheck(False, NOT_CONFIGURED)
        if header is None or header == '':
            return WebhookCheck(False, MISSING_HEADER)
        body = _as_bytes(raw_body)
        if body is None or not isinstance(header, str):
            return WebhookCheck(False, MALFORMED_HEADER)
        match = _HEADER_RE.match(header)
        if not match:
            return WebhookCheck(False, MALFORMED_HEADER)
        t, given = int(match.group(1)), match.group(2).lower()
        expected = _webhook_digest(key, t, body)
        if not hmac.compare_digest(expected.encode('ascii'), given.encode('ascii')):
            return WebhookCheck(False, BAD_SIGNATURE, t)
        current = int(time.time() if now is None else now)
        if current - t > tolerance:
            return WebhookCheck(False, STALE, t)
        if t - current > future_skew:
            return WebhookCheck(False, FUTURE, t)
        return WebhookCheck(True, OK, t)
    except Exception:   # defensive: a verifier must answer, never blow up a request
        return WebhookCheck(False, MALFORMED_HEADER)


class SigningError(Exception):
    """A playback token cannot be issued (bad input or not configured). The message never holds a secret."""


class AccessEnded(SigningError):
    """The student's course access has no time left: no token (the caller answers 404 like any refusal)."""


@dataclass(frozen=True)
class SignedToken:
    token: str
    issued_at: int
    expires_at: int
    ttl_seconds: int

    def __repr__(self):   # the token is a credential: never print it
        return f'SignedToken(issued_at={self.issued_at}, expires_at={self.expires_at}, ttl_seconds={self.ttl_seconds})'


def effective_ttl(requested=DEFAULT_TTL_SECONDS, access_seconds_left=None) -> int:
    """min(requested, MAX_TTL, remaining access), but never below MIN_TTL. `access_seconds_left=None` means unlimited
    access. No time left (<= 0) raises AccessEnded. When 0 < remaining < MIN_TTL the floor wins (VStream's lower bound),
    so a token can outlive the access by at most MIN_TTL seconds: accepted, same order as the HLS signed URLs."""
    if isinstance(requested, bool) or not isinstance(requested, int):
        raise SigningError('ttl must be an integer')
    ttl = min(requested, MAX_TTL_SECONDS)
    if access_seconds_left is not None:
        if access_seconds_left <= 0:
            raise AccessEnded('no access time left')
        ttl = min(ttl, int(access_seconds_left))
    return max(ttl, MIN_TTL_SECONDS)


def _positive_int(value, name):
    if isinstance(value, bool) or not isinstance(value, int) or value <= 0:
        raise SigningError(f'{name} must be a positive integer')
    return value


def sign_playback_token(*, signing_secret, key_id, library_uuid, video_uuid, user_id, domain, now=None,
                        ttl_seconds=DEFAULT_TTL_SECONDS, access_seconds_left=None, watermark=None) -> SignedToken:
    """The local-HMAC playback token (design 8.2). Claims, exactly and only: kid, lib, vid, sub (`lms-u<id>`, opaque),
    wmk (`watermark`, the text the player moves over the picture; `u<id>` when none is given), dom, iat, exp. Never `dl`, `device_id` or offline fields."""
    key = _as_bytes(signing_secret)
    if not key:
        raise SigningError('signing secret not configured')
    for name, value in (('key_id', key_id), ('library_uuid', library_uuid), ('video_uuid', video_uuid), ('domain', domain)):
        if not isinstance(value, str) or not value.strip():
            raise SigningError(f'{name} is required')
    uid = _positive_int(user_id, 'user_id')
    ttl = effective_ttl(ttl_seconds, access_seconds_left)
    iat = int(time.time() if now is None else now)
    claims = {'kid': key_id, 'lib': library_uuid, 'vid': video_uuid, 'sub': f'lms-u{uid}', 'wmk': watermark or f'u{uid}',
              'dom': domain, 'iat': iat, 'exp': iat + ttl}
    payload = _b64url(json.dumps(claims, ensure_ascii=False, separators=(',', ':')).encode('utf-8'))
    signature = _b64url(hmac.new(key, payload.encode('ascii'), hashlib.sha256).digest())
    return SignedToken(f'{TOKEN_PREFIX}.{payload}.{signature}', iat, iat + ttl, ttl)


def decode_token_claims(token: str) -> dict:
    """Read the claims of a token WITHOUT checking the signature (tests and debugging aids only; never authorise on it)."""
    try:
        _, payload, _ = token.split('.')
        padded = payload + '=' * (-len(payload) % 4)
        return json.loads(base64.urlsafe_b64decode(padded))
    except (ValueError, binascii.Error):
        raise SigningError('not a playback token') from None
