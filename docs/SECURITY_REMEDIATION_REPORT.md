# Security Remediation Report

Scope: findings of `CAPTAIN_ENGLISH_TECHNICAL_DUE_DILIGENCE.md` re-verified on `main@c3102cc`, fixed on
branch `remediation/engineering-program`. Every "Fixed" row has an automated test unless stated.

## 1. Findings and status

| ID | Finding | Status | Fix | Test |
|---|---|---|---|---|
| C-1 | Parent accounts: password = phone | **Kept by business requirement — mitigated** (see §2) | phone normalization, per-phone + per-IP login throttles, security logging, explicit parent links, token revocation | `accounts.tests.ParentLoginTests`, `LoginSecurityTests` |
| C-2 | All media public (ID docs, paid content) | **Fixed (config + code)** | private storage + signed URLs; Nginx serves only public prefixes; `internal` X-Accel location | `courses.tests.PrivateMediaTests`, `students.tests…documents_hidden…` |
| H-1 | Answer key (`is_correct`) sent to students | **Fixed** | student serializers without keys; server-side grading; review only after submit | `GradingTests.test_student_payload_has_no_answer_key…` |
| H-2 | Approval only enforced in localStorage | **Fixed** | `IsApprovedStudentOrStaff` on all content/commerce endpoints; dashboard approval also activates user | `ApprovalEnforcementTests` |
| H-3 | Weak/default student passwords (blank ⇒ phone, min 4) | **Fixed** | password required, Django validators (min 8, common, numeric, similarity), not equal to phone | `SchoolRegistrationTests.test_weak_or_missing_password_rejected` |
| H-4 | Secrets/DB/PII committed; insecure defaults | **Partly fixed** — code/config fixed; **history cleanup + key rotation are manual** (§4) | `DEBUG` default False; `SECRET_KEY` mandatory in prod and, since SEC-1, refused with `ImproperlyConfigured` when DEBUG=False if it starts with `django-insecure-`, is shorter than 50 characters or has fewer than 5 distinct characters (Django's W009 criteria, now blocking; `project/secret_key.py`); `seed_admin` reads env; `.gitignore`/`.dockerignore` | `manage.py check` fail-fast verified; `core.tests_secret_key` |
| M-1 | Any staff could create superusers | **Fixed** | role groups (Django perms); staff management superuser-only; `is_superuser` writable only by superusers | `StaffRBACTests` |
| M-2 | Logout no-op; 30-day refresh; 1-day access | **Fixed** | `token_blacklist` app, rotation + blacklist-after-rotation, access 30 min, dashboard stores rotated tokens | `test_logout_revokes_refresh_token`, `test_refresh_rotation_blacklists_old_token` |
| M-3 | No rate limiting | **Fixed** | DRF scoped throttles (login IP/phone, register, refresh, tracking, media) + Nginx `limit_req` | `test_login_is_throttled_per_phone` |
| M-4 | Registration could attach profile to an existing account | **Fixed** | existing phone rejected; registration atomic | `test_existing_phone_cannot_be_hijacked…`, `test_invalid_document_rejected` (atomicity) |
| M-5 | HTTPS / proxy hardening absent | **Fixed** | proxy SSL header, secure cookies, SSL redirect, nosniff, referrer policy, `X_FRAME_OPTIONS`, HSTS via env | `check --deploy`: 2 opt-in HSTS warnings remain |
| M-6 | Tracking trusted client session ids | **Fixed** | session bound to user, event types validated, batch ≤ 200, metadata ≤ 2 KB, throttled | covered indirectly; no dedicated test |
| L-1 | `int()` on input → 500 | **Fixed** | validated parsing → 400 | `test_malformed_input_is_400_not_500` |
| L-2 | `CORS_ALLOW_ALL_ORIGINS=True` | **Fixed** | explicit `CORS_ALLOWED_ORIGINS` in prod; allow-all only in DEBUG without a list | — |
| L-4 | Arbitrary document types | **Fixed** | extension allow-list + magic-byte sniffing + size limits | `VideoSourceTests`, `test_invalid_document_rejected` |
| L-5 | Containers as root | **Fixed** (backend image, uid 1000) | — | build verified |
| new | Account enumeration on login | **Fixed** | identical 401 body for unknown phone / wrong password; constant-time-ish dummy hash | `test_unknown_phone_and_wrong_password_give_identical_errors` |
| new | Phone number embedded in JWT | **Fixed** | claim removed | `test_jwt_does_not_embed_phone_number` |
| new | Identity documents echoed in registration response / visible to any staff | **Fixed** | minimal registration response; signed doc URLs only with `media_access.view_student_documents` | `test_registration_creates_student…`, `test_identity_documents_hidden_without_permission` |

## 2. Parent password = phone number (explicit business requirement) — residual risk

**Preserved, not changed.** Auto-created parent accounts (`students/services.py::ensure_parent_links`) still
use the normalized phone as password, and parents log in exactly as before (any phone format is accepted).

Mitigations added:
* **Per-target throttle:** 10 login attempts/hour per phone number regardless of source IP
  (`THROTTLE_LOGIN_PHONE`), plus 20/min per IP. Throttles use Redis in production so all gunicorn workers share counters.
* **Security logging:** `login_success/login_failed/login_throttled/logout/parent_account_created` with
  masked phone (`********678`), never passwords or tokens.
* **Enumeration resistance** on login (identical errors).
* **Revocable sessions:** logout blacklists the refresh token; refresh tokens rotate; access tokens live 30 min.
* **Least data:** parents see only explicitly linked children (`ParentStudentLink`), not phone-matched students.

**Residual risk (honest statement):** anyone who knows a parent's phone number can still log in as that
parent and see the linked child's name, phone, school, activity and exam answers. Throttling only slows
automated guessing; it does not protect against a targeted attacker who already knows the number. This
password policy **is not secure**. Recommended when the business allows: OTP-by-SMS/WhatsApp login for
parents, or forcing a password change on first login.

## 3. Remaining risks (not fixed in this program)

| Risk | Why not fixed | Recommendation |
|---|---|---|
| Tokens in `localStorage` (both SPAs) | needs auth redesign (httpOnly cookies + CSRF) touching both apps | move refresh token to httpOnly cookie; add CSP |
| No Content-Security-Policy | landing page uses inline styles/3rd-party fonts; needs audit | add CSP in Nginx after inventory |
| Signed video URL shareable for 4 h | inherent to URL capabilities | shorter TTL + CloudFront signed cookies if leakage observed |
| Behavior tracking SDK collects copied text, devtools usage (minors) | product/legal decision; SDK still **not initialized** in the frontend | privacy review (Egypt PDPL 151/2020) before enabling; `FEATURE_BEHAVIOR_TRACKING` flag exists |
| `createtestdata` creates test students with phone passwords | dev-only command | **Guarded (SEC-2):** `createtestdata`, `seed_behavior`, `seed_demo` and `seed_coverage` refuse to run with DEBUG=False or when `DEPLOY_CLIENT_SLUG` is set (a deployed stack); there is no override flag (`core/dev_seed.py`, test `core.tests_dev_seed`) |
| Server-side assessment time limit not enforced | needs an attempt-start record | add `AttemptStart` + deadline check |
| Dependency CVEs | shipped code is now audited **blocking** in CI (SEC-4): `pip-audit -r requirements-prod.txt` (includes `requirements.txt`) and `npm audit --omit=dev --audit-level=high` for both web apps; the full npm audit including dev tooling stays a non-blocking report | triage any non-blocking dev-tooling advisory with `npm audit fix` (no `--force`) |

## 4. Secrets committed to Git — rotation & cleanup checklist (MANUAL)

Tracked files containing secrets/PII on `main`: `backend/.env` (SECRET_KEY flagged weak), `backend/db.sqlite3`
(29 users incl. password hashes), `backend/media/student_docs/**`, `backend/media/courses/**`.
Removing them from the latest commit does **not** remove them from history.

1. **Rotate** `SECRET_KEY` in production (`backend/.env.prod`) if it ever equalled the committed value.
   Effect: all JWTs and signed media URLs become invalid → everyone re-logs in (expected).
2. **Reset passwords** of any real accounts present in the committed `db.sqlite3` (admins first).
3. **Stop tracking** (on a branch, then merge):
   `git rm --cached -r backend/.env backend/db.sqlite3 backend/media '**/__pycache__'`
   ⚠️ **Before merging, back up `/opt/<deploy>/backend/media` and the server DB.** When the server runs
   `git pull`, Git deletes files that were tracked and are now removed — i.e. the committed sample files
   under `backend/media/` on the server. User uploads that were never committed are not affected, but take
   the backup anyway.
4. **Purge history** (coordinate with every clone; force-push required):
   `git filter-repo --path backend/.env --path backend/db.sqlite3 --path backend/media --invert-paths`
   then rotate any GitHub tokens used for clones, and ask collaborators to re-clone.
5. Treat the repository as having leaked these artifacts: assume the committed password hashes and the
   sample identity images are exposed.

These steps were **not executed** (destructive to history / outward-facing; require your decision).
