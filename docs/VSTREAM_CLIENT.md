# VStream client and signing (PR-V2)

Design: `LMS_VSTREAM_DESIGN.md` (sections 6, 8, 10, 15). This PR adds pure building blocks under `backend/vstream/`:
no models, no routes, no settings, no app registration, nothing at import time touches the network. The feature
flag, `VSTREAM_*` settings and `get_client()` come with PR-V1.

## `signing.py` (pure, no Django)
- `verify_webhook(raw_body, header, secret, now=None)` returns a `WebhookCheck(ok, reason, timestamp)`; it never raises.
  Header `X-VStream-Signature: t=<unix>,v1=<hex>`; `v1 = hex(HMAC_SHA256(webhook_secret, "<t>." + raw body))`;
  constant-time compare; refused when `t` is more than 300 s old or more than 30 s in the future. Reasons:
  `ok missing_header malformed_header bad_signature stale future not_configured`. The header must be exactly
  `t=<digits>,v1=<64 hex>` with NO spaces (ASSUMPTION: confirm VStream sends no space after the comma; if it does,
  relax the regex in one place). Pass the bytes exactly as received (`request.body` before any parser).
- NOT here (higher layer, PR-V3): the body's `library_uuid` must equal `VSTREAM_LIBRARY_UUID`, replay by `event_id`,
  monotonic state.
- `sign_playback_token(...)` returns `SignedToken(token, issued_at, expires_at, ttl_seconds)`:
  `vst.<b64url(json)>.<b64url(raw HMAC-SHA256 digest of the first part)>`, no padding, compact JSON
  (`ensure_ascii=False`). Claims exactly: `kid lib vid sub wmk dom iat exp`; `sub = lms-u<id>`, `wmk = u<id>`
  (no phone digits, Supervisor 24 Dec 15:44). TTL: default 600 s, hard maximum 600, floor 60, capped by the seconds
  of course access left (`access_seconds_left`, `None` = unlimited). No time left raises `AccessEnded`. When the
  access left is under 60 s the floor wins (VStream's lower bound), so a token can outlive access by at most 60 s.
- `SignedToken.__repr__` hides the token; errors never carry a secret.

## `client.py`
- `VStreamClient` interface; `RealVStreamClient(base_url, api_key, library_uuid, timeout=8)` on urllib3 (connect 3 s,
  read 8 s, no retries, **redirects never followed**, `AccessKey` header, https required except localhost).
  Errors: `VStreamError(transient, status, op)` -> `NotConfigured`, `KeyRejected` (401/403), `NotFound` (404),
  `Rejected` (400/422/other 4xx), `RateLimited` (429, `retry_after` from `Retry-After`, default 60, max 120; the
  client then refuses to send until that time passes), `Unavailable` (5xx, unreachable, unreadable answer), `Timeout`.
- Logs carry only the operation name and the status. `repr` shows `key=<set>`. Messages hold no URL, query or body.
- `FakeVStreamClient` (tests): in-memory, deterministic uuids, `fail_with` / `fail_next(exc)`, `finish(...)`,
  `emit_webhook(...)` signs a delivery with a TEST secret.
- `DemoVStreamClient` (local demo, offline, canned videos, "uploads" ready at once): `demo_mode()` is true only with
  setting `VSTREAM_MODE == 'demo'`, `DEBUG` on and no `DEPLOY_CLIENT_SLUG` (same guards as `speaking.client`). The
  setting does not exist yet: PR-V1 adds it; absent means off.

## Tests and the sandbox
`python manage.py test vstream.tests_signing_client` (pure unit, socket connect forbidden during the Real client tests).
The golden vectors in that file were computed with plain `hmac`/`base64`/`json`, independently of the code. They only
prove the layout the design reads from the VStream guide; **the real vector and the API paths/field names must be
confirmed in the VStream sandbox** (design section 18, ASSUMPTIONs A1..A9) before the feature leaves OFF.
