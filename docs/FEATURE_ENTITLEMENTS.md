# Signed per-client features (control plane → server)

New features (in-video questions, chapters, AI speaking review, payment gateway, suspended mode, …) ship in the
same release to every client and stay **OFF** until the control plane switches them on for one client. It does
that by placing a **flags file signed with Ed25519** on that client's server. Core code never names a client.

This is a second, separate layer next to the server flags of [FEATURE_FLAGS.md](FEATURE_FLAGS.md):

| | Server flags (`core/flags.py`) | Signed features (`core/features.py`) |
|---|---|---|
| Who sets them | whoever writes `client-config.json` on the server | only the control plane (holds the private key) |
| Default | the platform's old behaviour (mostly ON) | **always OFF** |
| Bad file | startup error | **every feature OFF**, one log line, no crash |
| Reload | restart | within ~2 s of the file changing, no redeploy |
| Frontend endpoint | `GET /api/client-config/` → `flags` | `GET /api/features/` → list of enabled keys |

With no signed file (every server today), every catalog feature is OFF and nothing else changes: the server
flags, `client-config.json` and `/api/client-config/` are untouched.

## The catalog: `backend/core/features.py`

The only place a feature is declared (`key`, `description`, default OFF, enforced). Keys must not clash with a
server flag name. `released=True` marks a shipped feature (what `features_sign.py sign --all` enables), except
`opt_in=True` (`ai_speaking`: it costs money per use), which is switched on for a client only by its name;
`control=True` marks a control switch (`suspended_mode`), which can never be released, so `--all` never turns it on.
`requires` lists the features one needs (the signer refuses a file without them, `features_status` shows a gap);
the catalog refuses unknown or cyclic requirements, a released feature that needs an unreleased one, and a control
switch on either side. `gated_since` is the first release whose code checks the key (empty while nothing does). To
add one: add it there, run `python3 scripts/flags.py gen` (writes
`frontend|dashboard/src/lib/features.gen.ts`), gate the backend, hide the UI, add tests.

| Key | What it switches on |
|---|---|
| `interactive_questions` | questions that pause a lecture video until the student answers |
| `lecture_chapters` | chapter markers and a chapter list on lecture videos |
| `lecture_studio` | the staff lecture studio: upload with progress, processing status, preview, chapter and question editors |
| `ai_speaking` | AI review of a student's recorded speaking answer (requires `exams`; built: [AI_SPEAKING_LMS.md](AI_SPEAKING_LMS.md); env `AISR_URL` / `AISR_API_KEY`) |
| `device_limit` | a limit on how many devices a student may use, and the student's device list for staff ([DEVICE_LIMIT.md](DEVICE_LIMIT.md)) |
| `payment_gateway` | online card / wallet payment at checkout (requires `online_sales`) |
| `exams` | platform module: exams and quizzes (released; nothing gated yet) |
| `online_sales` | platform module: cart, checkout, orders, payment proofs, the staff Orders page (released; gated since v1.3.0: OFF without it; enrollments stay core) |
| `parent_portal` | platform module: parent sign-in and dashboard (released; nothing gated yet) |
| `student_tracking` | platform module: behaviour sessions and events, the tracker, the staff Behaviour page and the integrity, idle and watch-time reports (released; gated since v1.3.0: OFF without it; the server flag `behavior_tracking` stays its sub-switch; content protection stays core) |
| `student_notes` | platform module: staff notes on students (released; nothing gated yet) |
| `reports` | platform module: the staff Reports page (released; nothing gated yet) |
| `suspended_mode` | the platform is suspended ("service paused"): read through `core.suspension.is_suspended()`, never as a feature (below, **Suspended mode**) |

## The flags file

Backend env (`backend/.env.prod`; both optional, both unset = every feature OFF):

| Key | Value |
|---|---|
| `FEATURES_FILE_PATH` | path of the signed file inside the backend containers. Production: set by `docker-compose.prod.yml` to `/run/edtech/features/features.json` (host folder `/etc/edtech/features/`, read-only) |
| `FEATURES_PUBLIC_KEY` | the Ed25519 **public** key the server trusts until its first key rotation: 32 raw bytes, base64url (or base64). Not a secret. After a rotation the runtime never reads it again (below) |

The **private** key exists only with the signer: the control plane's signer (its `docs/design/signer.md`). The
owner's own key (FEATURES_SIGNING.md, `scripts/features_sign.py`) has one act left, the signed rotation to the
panel's key. A private key is never in this repo, in an image, in CI, or on a client server.

File (UTF-8 JSON, at most 64 KiB):

```json
{
  "format": "edtech-features/1",
  "payload": "<base64url of the payload bytes>",
  "signature": "<base64url of Ed25519(\"edtech-features/1\\n\" + payload bytes)>"
}
```

Payload (the bytes inside `payload`, UTF-8 JSON):

```json
{"client": "<slug>", "version": 7, "issued_at": 1764800000, "expires_at": 1767392000,
 "enabled": ["lecture_chapters", "interactive_questions"]}
```

- `client` must equal this server's slug (`settings.CLIENT['SLUG']`): one client's file never works on another.
- `version` is an integer ≥ 1 that the control plane raises with every new file. The server stores the highest
  version it ever accepted in the database (`core.FeatureFileState`), shared by every worker and kept across
  restarts; a lower version is rejected, so an old file cannot be replayed to switch a feature back on (or off).
- `issued_at`, `expires_at`: Unix seconds. `issued_at` more than 300 s in the future → OFF. Expired → see
  **Grace** below: a file this server accepted keeps its features for 7 more days, then everything is OFF; an
  expired file the server never accepted is OFF at once. The control plane must re-issue the file (with a higher
  version) before it expires.
- `enabled`: catalog keys. Unknown keys are ignored and logged once per process (a newer control plane may know
  features an older release does not).
- `support_whatsapp_url` (optional string): the client's Khatwa Support WhatsApp group link, shown only to staff
  while the server is paused (**Suspended mode** below). Allow-listed exactly like the control plane's
  `fleet/validators.py` `SUPPORT_WHATSAPP`: `https://chat.whatsapp.com/` plus 20 to 24 letters or digits, at most
  64 characters, no user, port, path, query or fragment (`core.feature_file.SUPPORT_WHATSAPP`). Absent, or present
  but not allow-listed, it is `null`; it **never** fails the file, so files with or without it are both valid
  (no format bump). A file without it is byte-for-byte the 5-field form above.
- The signature covers a fixed prefix plus the exact payload bytes, so no JSON canonicalisation is involved, and is
  checked before any payload field is read. Other extra payload fields are ignored: only `enabled` can switch
  anything on.

### Which key the server trusts (P-ROT, `core/feature_trust.py`)

The key is rotated with a signed rotation file (control-plane `docs/design/signer.md` §6), never by editing the env.
The root installer (FEATURES_INSTALL.md) verifies it and writes two trust files next to `features.json`, in the
folder mounted read-only into `django` and `worker`:

| File (host `/etc/edtech/features/`) | Content |
|---|---|
| `trusted_key.pub` | one line: the trusted public key, 43 base64url characters (no padding) |
| `rotated` | one line: that key's fingerprint, `sha256:` + hex(SHA-256(32 raw key bytes)); written at the first rotation and never removed |

The runtime (`enabled_features`, the deploy gate's `file_report`, `features_status` and the health answer) reads
the trust the same way, in this order:

1. `rotated` exists: `trusted_key.pub` must exist, be one valid key line and match the marker's fingerprint.
   Otherwise the trust is **inconsistent**: every feature OFF (`invalid`), one CRITICAL log line,
   `features_status` exit 1, health `trust_source: "inconsistent"`. `FEATURES_PUBLIC_KEY` is never a fallback.
2. Only `trusted_key.pub` exists (a crash between the installer's two writes): that key, with one WARNING.
3. Neither exists (never rotated): `FEATURES_PUBLIC_KEY`. That is why the installer also rewrites
   `FEATURES_PUBLIC_KEY` to the new key on every rotation (P-ROT-b; the break-glass does the same): deleting both
   trust files must never bring the old key back.

A symlink, a folder, an unreadable or oversize file where a trust file should be is inconsistent too. Only these two
exact names count (the installer's dot-prefixed temp files are ignored). A rotation is seen within the 2-second
cache, with no restart. Once a rotation is installed, a features file signed by the old key no longer verifies,
so the panel delivers the new key's file with the rotation (owner answer Q7): `ssh edtech-ops@<server> features
rotate`, the rotation file then the paired file on stdin (FEATURES_INSTALL.md "Key rotation"). The installer
keeps its own copy in `/var/lib/edtech/features/` (`trusted_key`, `rotated`, `rotation_state`; never mounted) as the
source of truth, repairs the `/etc` pair from it, and refuses everything when the two disagree. A suspected leak is
handled by the root-only break-glass `features-trust-reset.sh` (SERVER_CONTRACT.md §4.2), never by a file signed
by the leaked key.

The rotation file, `edtech-features-rotation/1` (`core.feature_file.verify_rotation`):

```json
{"format": "edtech-features-rotation/1", "payload": "<base64url>", "signature": "<base64url of Ed25519(\"edtech-features-rotation/1\\n\" + payload bytes)>"}
```

The payload is compact JSON with sorted keys: `client`, `old_fingerprint`, `new_public_key` (43 base64url
characters), `new_fingerprint`, `issued_at`, `not_before`, `expires_at` (Unix seconds). Signed by the key the
server trusts now. Refused, each with its reason code: another key (`bad_signature`), another client
(`wrong_client`), an `old_fingerprint` that is not the trusted key (`stale_rotation`), a new key or fingerprint
that does not match (`bad_new_key`), the same key (`same_key`), times out of order (`issued_at <= not_before <
expires_at`, `bad_payload`), before `not_before - 300 s` or an `issued_at` over 300 s ahead (`not_yet_valid`),
expired, a lifetime over 7 days (`lifetime_too_long`), and an `issued_at` not after the last accepted rotation
(`rotation_rollback`, the installer's `rotation_state`). Duplicate JSON keys and files over 64 KiB are refused as
for a features file. The control plane's shared rotation vector is committed in
`backend/core/test_vectors/features_rotation/` and checked byte for byte by `core/tests_features_rotation.py`.

### Fail closed

Every one of these turns **every** feature OFF, logs one line on logger `features` (once per change of state,
not per request) and never raises: path unset; public key unset or invalid; file missing, unreadable (also a
directory) or over 64 KiB; not JSON; not the envelope above; no signature; signature invalid (other key, payload
edited, signed without the prefix); payload malformed; another client's slug; expired (after the grace period,
or at once for a file never accepted); not yet valid; version older than the highest accepted; a database error
while checking the version (retried after the cache window); any unexpected error.

### Effective features

A key whose requirement (`requires`) is not ON is OFF too, also transitively, and is logged once per process
(`… is enabled by the flags file but OFF: it requires …`). `enabled_features()`, `is_feature_enabled()` and
`GET /api/features/` all return the effective keys. Only a hand-made file can lack a requirement (the signer refuses
one); `--all` always names every requirement, so for it nothing changes.

### Grace

A file this server **accepted while it was valid** (its version is the one recorded in `FeatureFileState`) and that
is now only past `expires_at` keeps its whole verdict for **7 days**: every key it names stays ON. Meanwhile the
backend logs a CRITICAL line on logger `features` (`features: GRACE: …`, at most once an hour per process),
`features_status` exits **4** (`GRACE: expired <date>, every feature OFF on <date>`) and the staff endpoint below
reports `grace`. After the 7 days every feature is OFF (logged at ERROR). The grace survives a restart (the version
is in the database) and never applies to a file that is invalid for any other reason (signature, client, version,
format), nor to an expired file the server never accepted: an expired file is never newly accepted and never raises
the recorded version. Non-payment is handled by `suspended_mode`, not by letting a file expire.

### Staff state endpoint

**`GET /api/dashboard/features-state/`**: core, staff only (any dashboard role or a superuser; others 401/403),
`Cache-Control: private, no-store`. Body: `{"state": …, "days_left": …, "suspended": …, "support_whatsapp_url": …}`, never
the file, its version, its client or a key. `suspended` is `core.suspension.is_suspended()`; `support_whatsapp_url`
is the signed file's allow-listed link or `null` (**Suspended mode** below). `state` is `valid` (10 days or more left), `warning` (under 10), `critical` (under 3), `grace` (expired,
features still ON; `days_left` counts to the day everything turns OFF), `expired` (grace over, all OFF), `invalid`
or `none` (no file); `days_left` is whole days, `null` for the last three. The staff banner that reads it is a
later frontend change.

A missing file is logged at INFO (the normal state of a server without signed features, even with no public key);
the rest at ERROR. Log lines give the reason only: never the file's contents, the parser's message (which can
quote the file), the client named in a rejected file, or any key. `manage.py features_status` shows the same
verdict on demand (read-only).

### Suspended mode (`core/suspension.py`; design P2 "service paused", PRs P2-1 and P2-2)

One function answers "is this server paused?", and every gate, page and report uses it:

```
is_suspended() = the host marker <features folder>/suspended exists (any entry by that name: fail closed)
              OR the accepted file (valid, or in its 7-day grace) enables suspended_mode
              (the backend latch, phase-3 §4.3 item 1, joins this OR when it is built: P2-5)
```

- **Never read it as a feature** (`is_feature_enabled('suspended_mode')`, `useFeature('suspended_mode')`): a
  suspended file past its grace, or invalid, has an empty verdict, and only the marker still says paused. The
  client's modules stay ON while paused (`enabled_features()` is unchanged).
- **Cached** per process for 2 s (`CACHE_SECONDS`), like the verdict: the marker is `lexists()`ed at most once per
  2 s. **Never raises**: on an unexpected error it logs and keeps the last answer, or answers `False` with an ERROR
  line when there is none (a broken check must not lock staff out). `FEATURES_FILE_PATH` unset: `False`.
- **Lifted** only when the installer has put a higher file without `suspended_mode` in place and removed the
  marker; within 2 s `is_suspended()` is `False`. An expired, deleted, junk or older file never lifts it (the
  marker stays).
- **Where it shows:** the detailed health answer's `features.suspended` (`health_block()` calls it, so the panel's
  confirmation and the runtime never disagree); **`GET /api/status/`** (`service-status`; public, no
  authentication, `Cache-Control: no-store`, body exactly `{"suspended": true|false}`) for the student app's
  paused page; and `features-state` (staff, above).
- **The support link** (`core.suspension.support_link()`): the accepted file's `support_whatsapp_url`. When no file
  is accepted (past its grace, invalid, or expired and never accepted while the marker keeps the server paused) the
  installed file is re-read and only its signature and client are checked, ignoring expiry and version, as the
  installer's floor logic does. Otherwise `null`. There is no environment-variable fallback. It is a join
  credential: it appears **only** in `features-state` (staff with dashboard access) and in the signed envelope
  behind `X-Health-Token`; never in `/api/status/`, `/api/client-config/`, `/api/features/`, a log line or the
  student app. `features_status` prints `support link: present|absent`, never the value.
- **The read-only gate** (`core.suspension.SuspensionMiddleware`, right after `AuthenticationMiddleware`; PR P2-2).
  Not paused, it does nothing: its first line is the cached `is_suspended()` (no database hit, no token decode).
  Paused, it resolves the caller's JWT itself. No Authorization header (or one that is not a Bearer token) is
  anonymous. A Bearer token that is present but refused (expired, invalid, the wrong type, an inactive user) gets
  the same **401** DRF gives (`token_not_valid` …), so the apps' 401 → refresh → retry keeps staff reading after the
  30-minute access lifetime (`auth-token-refresh` is in `ALWAYS`). Otherwise it refuses with
  **`403 {"detail": "<Arabic>", "code": "service_suspended"}`** (the message names no vendor or client: students
  can see it too),
  `Cache-Control: no-store` (403, not 503: a paused client must not trip error-rate monitoring). The rule is data in
  `core/suspension.py`, keyed by URL name:

  | Caller | Safe methods (GET/HEAD/OPTIONS) | Unsafe methods |
  |---|---|---|
  | Staff with dashboard access (`has_dashboard_access`, superusers included) | allowed (normal permissions apply) | refused, except `ALWAYS` and `STAFF_UNSAFE` (`auth-change-password`) |
  | Student, parent, staff with no role, anonymous | refused, except `ALWAYS` | refused, except `ALWAYS` |
  | Django admin (session; namespace `admin`) | allowed for active `is_staff` users | refused for everyone, superusers included, except `ADMIN_ALWAYS` (`admin:login`, `admin:logout`) |

  - `ALWAYS` (any caller, any method): `health`, `features`, `client-config`, `service-status`, `auth-login`,
    `auth-token-refresh`, `auth-logout`, `internal-stats`.
  - `VIEW_DECIDES` (passed to the view, which has no JWT; each with its reason in the code): `hls-master` and
    `hls-key` (`courses.hls_views._resolve` answers 404 to anyone but content staff while paused: student playback
    stops at the next master or key load, staff previews keep playing), `hls-variant` (useless without the key),
    `media-signed-file` (not user-bound; staff screens need it; the tail is at most the signed-URL TTL, 1 h).
  - The student app's `/terms` and `/return-policy` stay drawable: they read only `client-config` and `features`.
  - A future payment-gateway webhook must join `ALWAYS`, with a test, so money really received is recorded.
  - `core/tests_suspension_gate.py` walks every URL pattern for every caller class and method.
- **Not built yet (P2-3 to P2-5):** the student paused page, the staff banner, the latch. Until P2-3 and P2-4 ship
  (in the same release as the gate), a paused client sees raw 403 errors. Later outbound senders (email, SMS,
  WhatsApp, reminders) must skip their work while paused (a `suspension_skip` task decorator next to
  `feature_task`); none exists today.

### Reload

Each process caches its verdict for 2 s. After that it `stat()`s the file and rereads it only when its inode,
size, mtime or ctime changed (ctime cannot be set back by `touch`). Expiry is checked on every call, so a file
turns OFF exactly when it expires. On a server, the file is installed only by `features install`
([FEATURES_INSTALL.md](FEATURES_INSTALL.md)), which verifies it first and keeps a version floor. Write the file
**atomically** (write a temp file in the same directory, then `rename`), and mount the **directory** into the containers, not the single file: a single-file bind mount keeps
the old inode and does not see a renamed replacement (see Follow-ups).

## Using a feature

**Backend (the authority).** A disabled feature answers **404**, not 403, so it does not advertise itself:

```python
from core.feature_entitlements import feature_required, is_feature_enabled, requires_feature

class ChaptersView(APIView):
    permission_classes = [requires_feature('lecture_chapters'), IsAuthenticated]   # first: 404 even anonymous

@feature_required('ai_speaking')       # plain Django views
def review(request): ...

if is_feature_enabled('payment_gateway'): ...
```

An unknown key raises `KeyError` (at import for `requires_feature` / `feature_required`), and
`python3 scripts/flags.py check` (CI) fails on any key used in code that is not in the catalog.

**`GET /api/features/`**: public, no authentication (a stale token cannot turn it into a 401), `Cache-Control:
max-age=30`. Body: the sorted list of enabled catalog keys, e.g. `["ai_speaking", "lecture_chapters"]`, and
nothing else: no version, signature, expiry or slug.

**Student app / dashboard.** UI hiding only:

```tsx
import { useFeature } from '@/lib/features'
const on = useFeature('lecture_chapters')
<Route path="/x" element={<FeatureRoute feature="lecture_chapters"><X /></FeatureRoute>} />
<FeatureGate feature="ai_speaking"><MenuItem /></FeatureGate>
```

Everything is OFF until `/api/features/` answers, on error, and if the answer is not a list. `FeatureRoute`
renders nothing while loading, then the page or the 404 page (student) / the overview (dashboard). No existing
component calls these yet, so the apps do not request `/api/features/` until the first feature uses them.

## Gating a whole module (plumbing; nothing uses it yet)

For the platform modules (docs/design/all-modules-behind-flags.md §4.1), `core/feature_entitlements.py` also has:

| Helper | Where | While the key is OFF |
|---|---|---|
| `gated(key, view)` / `gated(key, include(...))` | URL table | **404 before the view runs** (before DRF authentication: a bad token also gets 404), for anonymous, students and superusers alike |
| `gated_viewset(key, ViewSet)` | `router.register(...)` | every router route of the viewset (list, detail, actions) as above |
| `module_fields(key, name=value_or_callable, ...)` | a response that also carries another module's data | `{}`: the fields are left out; callables are not even called |
| `module_items(key, queryset_or_list)` | the same, for lists | `.none()` (still filterable) or `[]` |
| `GatedAdminMixin` (`feature_key = ...`) | a `ModelAdmin` | the model is hidden from the admin index and every one of its admin URLs answers 404 |
| `@feature_task(key)` (under `@shared_task`) | a Celery task | checked when the task **runs**: one log line on `features.tasks`, returns `None`, changes no row |

`core/modules.py` is the ownership table: each module key → its routes (URL names or router basenames), admin
models, own models (the tables that mean "this server uses the module") and tasks; every core route, admin model
and task with a one-line reason; and `READS`, the other modules each route reads. It is data, not logic.
`core/module_walkers.py` compares it with the code (URL table, admin registry, Celery registry), and
`core/tests_modules.py` runs those walkers plus a run-time reads check (a database execute wrapper records the
tables each GET reads with every key ON). Today they only **report** (findings printed in the test log, never
failing); a later change makes them strict. `scripts/flags.py check` also validates the keys passed to these
helpers.

## Local testing: `manage.py features_dev`

```bash
cd backend
python manage.py features_dev keygen --out-dir ~/.edtech-dev-keys
#   prints FEATURES_PUBLIC_KEY=…  (writes features-dev-ed25519.pem 0600 and .pub; never overwrites)
python manage.py features_dev sign --key ~/.edtech-dev-keys/features-dev-ed25519.pem \
    --version 1 --enable lecture_chapters --ttl 3600 --out ~/edtech-dev/features.json
FEATURES_FILE_PATH=~/edtech-dev/features.json FEATURES_PUBLIC_KEY=… python manage.py runserver
curl -s http://127.0.0.1:8000/api/features/      # ["lecture_chapters"]
```

The key is a throwaway dev key. Both subcommands refuse to write inside a git checkout or the backend folder, and
`.gitignore` ignores key files (`*.pem`, `*.key`, `*ed25519*`, …) and `features.json`. `--client` defaults to
this backend's slug; re-signing needs a higher `--version` than the last one the local database accepted.

## Follow-ups (not in this change)

- **DONE: server wiring.** `docker-compose.prod.yml` mounts the host folder `/etc/edtech/features/` read-only into
  `django` and `worker` at `/run/edtech/features` and sets `FEATURES_FILE_PATH`; `FEATURES_PUBLIC_KEY` is in
  `backend/.env.prod.example` (empty). The folder is created empty when missing, so no server needs a manual step
  and a server without a file is all OFF (not a major release). Install and check: TESTING_AND_DEPLOYMENT_GUIDE.md
  §4.1, `manage.py features_status`. The owner's signer, FEATURES_SIGNING.md (`scripts/features_sign.py`), is
  withdrawn except for its last act, the rotation to the panel's key.
- **DONE: control plane signer and key rotation.** The control plane signs every file (its `docs/design/signer.md`).
  Rotation is one trusted key at a time, moved by a signed rotation file (P-ROT, above). It replaces the earlier
  "key id plus a list of accepted keys" proposal (signer.md §9 S4). Platform side: P-ROT-a (the format, the
  runtime trust, the in-image verifier, `features_sign.py --rotation`); P-ROT-b (the installer's `rotate` mode and
  `features rotate` verb, `deploy.sh`'s `features_trust` guard, the break-glass `features-trust-reset.sh`). The
  panel's delivery of the pair over SSH (its 3h) is still to be built on its side.
- **Rollback state and database restores.** Restoring a database backup lowers the stored version; an older file
  that has not expired could then be accepted again. Expiry bounds the window; keep lifetimes short.
- **Maximum lifetime.** The server accepts any `expires_at`; the control plane should keep it short (days).
- **First feature using it.** Add `feature?: FeatureKey` to the dashboard sidebar items when the first staff page
  is gated; frontends then start requesting `/api/features/`.
- **Pre-existing flaky test (unrelated).** `accounts.tests.LoginFailureGuardTests.test_throttled_response_has_retry_after`
  expects `Retry-After: 3600` exactly; on a slow machine a second passes between requests and it reads `3599`.
  Reproduced on `main` at `0782c28` (3 of 5 runs failed locally). It should assert a range (e.g. 3590–3600).

### Review notes (independent read-only review of `fd8d69e`, no BLOCKER)

- **FIXED (`core.tests_features_hardening`): version write inside an outer transaction.** Now written with
  `atomic(durable=True)`, or on a separate connection when an outer transaction is open. Original note: `_accept_version` uses a savepoint, which only contains DB
  errors: if an outer transaction rolls back after a newer version was accepted, the stored version is rolled
  back while that worker's cache keeps the new one. Latent today (`ATOMIC_REQUESTS` off, no gated view runs inside
  `atomic()`). Before the first gated view ships, record the version with `atomic(durable=True)` or a separate
  connection.
- **Same version, different content** is accepted (`version >= highest`). Safe only while the control plane bumps
  the version on every re-sign; it must never re-sign an existing version.
- **Not-yet-valid file** (`issued_at` > now + 300 s) is cached as all-OFF until the file changes; it should be
  retried after the cache window, like a database error.
- **FIXED (`core.tests_features_hardening`): parser errors outside the caught set.** All parser errors are
  `bad_json` / `bad_payload`, integers are capped at 2^63−1, and any unexpected error is a stored verdict. Original note: (huge integers, deep nesting, a version above 2^63 on SQLite) fail
  closed through the generic handler but are not cached, so the file is reread and a traceback is logged on every
  call. Catch `ValueError` / `RecursionError` / `OverflowError` and cache the verdict; cap `version` at 2^63−1.
- **Coarse ctime filesystems** (some network or FAT mounts) could miss a same-size swap within one tick: a stale
  verdict, never an unverified file. Use a local filesystem for the flags directory.
- **401 before 404.** DRF authentication runs before permissions, so a bad JWT on a disabled-feature endpoint gets
  401, not 404. Use `authentication_classes` order or a middleware-level gate if that matters for a feature.
- **Frontend stale data.** After a refetch error RTK Query keeps the last answer, so the UI may show a feature the
  server has since turned off (UI only; the backend gate decides).
- **`features_dev` outside a git checkout** (e.g. an extracted release tree) still refuses only the backend folder;
  `frontend/` or `dashboard/` would be allowed. Dev tooling only.
