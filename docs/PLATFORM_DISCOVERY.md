# Platform Discovery: one codebase, many client instances

Snapshot: `main@57055a5` (2026-11-25 merge), branch `discovery/multi-client`, written 2026-11-26.
Mode: **read-only discovery**. No application code, config, migrations, CI or Docker files were changed and no
server was accessed.

Labels used on every statement: **[V]** VERIFIED (read in code or ran a read-only command) · **[I]** INFERRED
(reasoned from verified facts) · **[U]** UNKNOWN (could not be checked). Citations are `file:line` on `main`.

Supporting documents:
[`FEATURE_INVENTORY.md`](FEATURE_INVENTORY.md) ·
[`CLIENT_COUPLING_INVENTORY.md`](CLIENT_COUPLING_INVENTORY.md) ·
[`CONFIG_REFERENCE.md`](CONFIG_REFERENCE.md) ·
[`SERVER_INSPECTION_CHECKLIST.md`](SERVER_INSPECTION_CHECKLIST.md)

---

## Executive summary

1. The platform is a complete LMS: three registration tracks, staff approval, a content library and course builder, a question bank, graded exams, encrypted HLS video, manual payments with proof upload, a parent view, reports and Arabic/English. It is already split into one backend plus two React apps. [V]
2. A white-label layer exists (`clients/<slug>/brand.ts`, a `CLIENT_*`/`FEATURE_*` env block, one deployment per client). It only covers names, titles, favicon and four colours. [V]
3. Many brand-file fields are declared but unused: fonts, currency, social links, cart and the parent flag. Neither app reads the runtime `/api/client-config/` endpoint. [V]
4. Client #2 would still get client #1's assets, landing page, Egyptian phone/currency/legal rules and about 860 hard-coded colours. The `_template` client is a copy of client #1. [V]
5. **Urgent hygiene:** `backend/.env` (dev secret key) and 22 sample media files are still tracked on `main`, including sample identity-document images. Older history also holds a SQLite DB with password hashes, and the `loadtest/capacity` branch on GitHub still tracks that DB. [V]
6. Releases have no versions, tags (except `remediation-v1`), image registry or deploy script. Every server builds from source, and `main` is 10 commits ahead of GitHub. [V]
7. Deploys restart containers that run `migrate` on boot, so each deploy has about 18 s of downtime. Rollback means restoring the database. [V, measured in the capacity test]
8. Backups exist as a script, but no cron, offsite copy, monitoring, log rotation or working Sentry are in place. [V in repo / U on server]
9. The safest path is small steps: make the brand layer complete, move client #1 specifics into `clients/captain-english/`, add one typed flag schema, build one versioned backend image, then add a registry-driven deploy script with auto-rollback. [I]
10. Before client #2 starts, the owner needs to decide on Git history cleanup, the parent password policy, behaviour tracking (minors' data) and the per-client build model. See "Questions for the owner". [I]

**ملخص بالعربي:**
* المنصة كاملة (تسجيل بثلاث مسارات، موافقة، مكتبة محتوى، بنك أسئلة، امتحانات، فيديو مشفّر، دفع يدوي، ولي أمر، تقارير، عربي/إنجليزي).
* فيه بداية لنظام "عميل لكل نسخة"، لكنه بيغيّر الاسم والألوان بس. صفحة الهبوط والصور وقواعد مصر (الموبايل، الجنيه، القوانين) لسه مكتوبة جوّه الكود.
* **مشكلة عاجلة:** ملف `.env` بتاع التطوير وصور بطاقات تجريبية لسه موجودين في Git، وقاعدة بيانات قديمة فيها hashes لكلمات السر موجودة في التاريخ وفي فرع على GitHub.
* مفيش أرقام إصدارات ولا سكريبت نشر ولا مراقبة ولا نسخ احتياطي خارج السيرفر.
* الخطة: خطوات صغيرة. نكمّل ملف العميل، وننقل حاجات العميل الأول لفولدره، ونعمل نظام مفاتيح موحّد للمزايا، ونبني صورة Docker واحدة لكل إصدار، وبعدين سكريبت نشر فيه backup وتراجع تلقائي.

---

## 1. Repository map

### 1.1 Layout [V]

| Path | What | Size (lines, `git ls-files`) |
|---|---|---|
| `backend/` | Django 6 project `project/` + 9 apps | ≈13.6k Python non-test, ≈2.7k test |
| `backend/accounts` | custom `User` (phone login), JWT views, throttling, roles, parent API | 969 py + 342 tests, 5 migrations |
| `backend/students` | 3 student-track profiles, parent links, notes, registration, approval | 1,117 + 472, 7 migrations |
| `backend/settings_app` | lookups: nationality, governorate, education system, contact slot, English level, note category | 578 + 0, 4 migrations |
| `backend/courses` | courses, library (modules/lectures/documents/assessments), questions, grading, tree, HLS, progress | 4,198 + 675, 11 migrations |
| `backend/payments` | cart, orders, payment proof, enrollments | 603 + 66, 3 migrations |
| `backend/tracking` | behaviour sessions/events, content-protection status | 491 + 0, 2 migrations |
| `backend/dashboard_api` | staff API (library, academics, reports, staff/RBAC, settings) | 3,704 + 997, no models |
| `backend/media_access` | private storage, signed URLs, upload validation, S3 migration command | 357, 1 migration |
| `backend/core` | phone rules, permissions, mixins, client-config view, `seed_demo`, `DemoRecord` | 1,197 + 114, 1 migration |
| `frontend/` | student/parent SPA (React 19, Vite, Tailwind 4, RTK Query, i18next) | ≈20.6k TS/TSX/CSS |
| ↳ `src/components/landing` | client #1 landing | ≈3.0k |
| ↳ `src/components/reactbits` | visual effects library | ≈5.6k |
| ↳ `src/pages` | app screens | ≈5.0k |
| `dashboard/` | staff SPA | ≈12.7k (pages ≈8.4k) |
| `clients/` | `brand.types.ts`, `vite-brand-plugin.ts`, `captain-english/`, `_template/` | 166 |
| `docker/` | `backend/{Dockerfile,Dockerfile.prod,entrypoint.sh}`, `frontend|dashboard/{Dockerfile,Dockerfile.prod,nginx.spa.conf}` | |
| `docker-compose.yml` / `docker-compose.prod.yml` | dev stack / one-client prod stack | |
| `deploy/` | `backup.sh`, `restore.sh`, `nginx/{api,frontend,dashboard,rate-limit}.conf` templates | |
| `.github/workflows/ci.yml` | the only workflow | |
| `docs/` | 8 architecture/remediation docs (+ these discovery docs) | |
| root docs | `DEPLOY.md` (first-time setup, partly outdated by its own note `DEPLOY.md:3-7`), `PRD.md`, `Captain_English_PRD.docx`, `CAPTAIN_ENGLISH_TECHNICAL_DUE_DILIGENCE.md`, `CLAUDE.md` | |
| `loadtests/` | **untracked on main** (only `results/`, 3 MB); the tooling itself lives on branch `loadtest/capacity` | |
| `.claude/` | Claude Code skills (excluded from Docker by `.dockerignore`) | |

Total tracked files: 645 [V].

### 1.2 Branches, tags, history [V]

| Ref | State |
|---|---|
| `main` | 61 commits (2026-04-20 → 2026-11-25), 3 merge commits. **10 commits ahead of `origin/main`** (`git log origin/main..main`). Per the deploy log, production runs this unpushed `main@57055a5`, shipped by `git bundle` (U: live server state not checked). |
| `feat/academics-protection-payments` | merged into main |
| `remediation/engineering-program` (local + origin) | merged into main |
| `loadtest/capacity` (local + origin) | **not merged**: 19+ commits of k6 tooling, `docs/CAPACITY_REPORT.md`, `docs/PERFORMANCE_FINDINGS.md`, `docs/AUDIT_REPORT.md`. Its tip `5e5465c` **re-adds `backend/db.sqlite3` and `.pyc` files** because it branched before they were untracked (`30c6f5e`, 2026-11-24). |
| tag `remediation-v1` | 2026-11-20, the only tag |

Commit cadence: 24 commits in April, 6 in July, 31 in November 2026 [V]. CI runs on pushes to `main` and `remediation/**` and on PRs (`.github/workflows/ci.yml:3-7`) [V].

### 1.3 Dead or experimental code [V unless marked]

* Legacy course editor at dashboard route `courses/:courseId/legacy` (`dashboard/src/router/index.tsx:41`) and the
  legacy `/api/dashboard/{modules,lectures,…}` endpoints. Kept for compatibility (`docs/TARGET_ARCHITECTURE.md` "Compatibility").
* Legacy model columns marked "(قديم)" (old) in `courses/migrations/0006_content_library_schema.py:285-307`, kept read-only by design.
* `SkillsSection` is commented out in the landing (`frontend/src/pages/landing/LandingPage.tsx:6`) and uses `placehold.co` images.
* Declared-but-unused brand fields (see CONFIG_REFERENCE §5).
* `sentry-sdk` integration code without the dependency (`settings.py:295-301`, absent from `requirements-prod.txt`).
* A stale `core/__pycache__/tests_probe_tmp.cpython-314.pyc` with no source (local only, untracked).
* `CLAUDE.md` describes an older system: registration at `/api/auth/`, `is_active` approval, 1-day tokens, open CORS, a TEACHER user type and 4 routes. All of that is now different (V, matching audit §6).

---

## 2. Feature inventory (summary)

Full table: [`FEATURE_INVENTORY.md`](FEATURE_INVENTORY.md). Highlights:

* **CORE (every client):** phone login with lockout, JWT refresh/rotation/revocation, registration and approval,
  content library and course builder, question bank, assessments with server-side grading and teacher review,
  lecture progress, private documents, HLS video with external-URL fallback, free/paid courses with manual payment
  proof, order review, enrollments, staff RBAC (5 roles + superuser), reports, lookups, AR/EN with RTL. [V]
* **Flag candidates:** student tracks (SCHOOL/IG/ADULT), parent dashboard and parent login policy, behaviour
  tracking, content protection, DevTools blocker, video watermark, cart, landing promos, identity-document
  requirements, future online payments and notifications. [V exists / I classification]
* **Absent:** online payment gateway, email/SMS/WhatsApp notifications, any third-party analytics. [V by grep:
  no `send_mail`, no SMS SDK, no gtag/GTM/pixel]
* **Inconsistent flags:** `FEATURE_STUDENT_TRACKS` is exposed but not enforced. `FEATURE_PARENT_DASHBOARD` is
  backend-only. Content protection has two independent switches (backend env + `brand.ts`). The tracker SDK starts
  regardless of `FEATURE_BEHAVIOR_TRACKING` (`frontend/src/components/TrackerBridge.tsx:21-29`). [V]

---

## 3. Per-client coupling (summary)

Full table with file:line and proposed homes: [`CLIENT_COUPLING_INVENTORY.md`](CLIENT_COUPLING_INVENTORY.md).
The biggest items:

| Area | Finding | Label |
|---|---|---|
| Assets | `frontend/public/` (logos, photos, 2 MP4s) ships in every client build. Brand assets have no per-client folder. | V |
| Landing | About 3k lines of client #1 landing live in shared `frontend/src/components/landing/`. | V |
| Copy | Brand name inside 5 translation keys per locale; hard-coded "© 2025 Captain English" (`Footer.tsx:174`). | V |
| Colours | ≈128 hex literals in the student SPA, ≈729 in the dashboard. | V |
| Fonts | hard-coded in both `index.html:10`. `brand.fonts` is unused. | V |
| Market | Egyptian phone regex in 3 places (backend, frontend, dashboard). EGP and `ar-EG` hard-coded in about 8 places. `'مصرية'` as the local nationality. Grades 1-3 as code choices. Egyptian governorates/education systems in seeds. Legal text cites Egyptian law. | V |
| Template | `clients/_template/brand.ts` is Captain English. The CI "no-branding" check is `continue-on-error` (`ci.yml:78-79`). | V |
| Infra | Domains and the VPS IP appear in `DEPLOY.md` and the deploy guide. Nginx templates use `/opt/lms` while the docs say `/opt/captain-english`. | V |

---

## 4. Configuration surface

Full reference: [`CONFIG_REFERENCE.md`](CONFIG_REFERENCE.md).

### 4.1 How it works today [V]

* **Backend runtime:** about 60 env vars read by `python-decouple` in `backend/project/settings.py`. Client data sits in the
  `settings.CLIENT` dict (`settings.py:253-274`), with `FEATURES` inside it. The prod env file is `backend/.env.prod`,
  plus Compose-injected `DB_*`/`REDIS_URL`.
* **Frontend build time:** `VITE_CLIENT` picks `clients/<slug>/` in each `vite.config.ts:8-10` (aliased as `@client`).
  `brandHtml()` rewrites `index.html` (lang, title, favicon, meta description, a `<style>` with 4 colour vars). `VITE_API_URL`
  is baked in. Both come from Compose build args (`docker-compose.prod.yml:80-82,93-95`).
* **Runtime bridge:** `GET /api/client-config/` (`core/views.py:7-20`) is public and used as the healthcheck. **No
  SPA consumes it.** [V by grep]
* **DB config:** lookups in `settings_app` are editable in the dashboard. Roles are defined in code (`accounts/roles.py`) and synced to groups.
* **Selection of brand files** happens only at image build. Changing a brand value means rebuilding both SPA images on that server.

### 4.2 Problems [V]

1. Three sources of truth for the same thing (`brand.ts`, `CLIENT_*` env, DB lookups) with no cross-check. Example: currency is in all three and used in none.
2. Silent defaults to client #1 everywhere (`settings.py:254-256`, `vite.config.ts:8`, `Dockerfile.prod:16`). A misconfigured client #2 quietly becomes Captain English.
3. No schema validation. A typo in `FEATURE_*` is silently ignored. Boolean env parsing differs per var.
4. `LOCAL_NATIONALITY_NAME` is read via `getattr` but never defined, so it cannot be configured without code.

### 4.3 Proposed single typed config schema (proposal only, not implemented)

One file per client, `clients/<slug>/client.yml`, validated by a JSON Schema / Pydantic model in CI and at backend
start. **Public** keys go to the SPAs. **Secret** keys never live here: they stay in `backend/.env.prod` or a secret store.

```yaml
schema_version: 1
slug: acme-academy                # [a-z0-9-], unique, = image/env name
display:
  name: { primary: "Acme", accent: "Academy" }
  legal_name: { ar: "…", en: "…" }
  contact: { email: "info@…", phone: "+20…", whatsapp: "+20…", address: { ar: "…", en: "…" } }
  social: { facebook: "", instagram: "", youtube: "", tiktok: "" }
theme:
  colors: { primary: "#…", secondary: "#…", accent: "#…", cta: "#…" }
  fonts: { href: "https://fonts.googleapis.com/…", body: "…", display: "…" }
  assets: { logo: logo.svg, logo_dark: logo-dark.svg, iconmark: iconmark.png, favicon: favicon.svg }  # in clients/<slug>/public/
locale:
  market: EG                      # selects core/markets/eg.py (phone, seeds, documents)
  default_language: ar            # ar | en
  languages: [ar, en]
  currency: { code: EGP, symbol: { ar: "ج.م", en: "EGP" } }
  number_locale: { ar: ar-EG, en: en-EG }
  time_zone: Africa/Cairo
features:                         # one list for backend + student SPA + dashboard
  student_tracks: [SCHOOL, IG, ADULT]
  parent_dashboard: true
  parent_login: phone_password    # phone_password | set_password_on_first_login | otp (future)
  behavior_tracking: false
  content_protection: true
  block_devtools: true
  video_watermark: true
  cart: true
  payment_methods: [INSTAPAY, WALLET]
  landing_promo: null
payments:                         # public instructions only
  instapay_handle: ""
  wallet_number: ""
  instructions: { ar: "", en: "" }
deploy:                           # non-secret ops data (could live in an ops repo instead)
  domains: { site: acme.example, dashboard: dashboard.acme.example, api: api.acme.example }
  target: vps                     # vps | aws
  path: /opt/acme
  release_channel: stable         # canary | stable
```

How each layer reads it: the backend loads `client.yml` (mounted read-only or baked into the image per client),
merges env overrides and exposes the public subset at `/api/client-config/`. Each SPA either reads it at build time
(option B) or fetches `/config.json` at boot (option A, recommended below).

---

## 5. Data model

### 5.1 Models and relations [V]

| App | Models (key relations) |
|---|---|
| accounts | `User` (`phone_number` unique, `user_type` STUDENT/PARENT/ADMIN, `student_type` SCHOOL/ADULT/IG, suspension fields, FK `suspended_by`). Groups and permissions for RBAC. |
| students | `GeneralSecondaryStudent` (1:1 User; FK Nationality, Governorate, EducationSystem, ContactTimeSlot; `personal_phone` unique; ID-document image fields), `IGStudent` (1:1 User; `whatsapp_number` unique), `AdultLearner` (1:1 User; FK EnglishLevel; `phone_number` unique), `ParentStudentLink` (parent User ↔ student User, unique `(parent, student, relation)`), `StudentNote` (FK NoteCategory, `visible_to_family`). |
| settings_app | `Nationality`, `Governorate`, `EducationSystem`, `ContactTimeSlot`, `EnglishLevel`, `NoteCategory` (bilingual names). |
| courses | `Course` (price, M2M EducationSystem legacy, FK EnglishLevel, `created_by`), `CourseAudience` (course × system × grade, unique), `CourseModule` (self-FK `parent`, legacy FK course), `Lecture` (video source/provider, metadata, `hls_status/hls_dir/hls_renditions/hls_key`), `Document`, `Assessment` (type, reveal policy, M2M Question through `AssessmentQuestion`), `QuestionTopic` (`name` unique), `Question`, `QuestionChoice`, `AssessmentQuestion` (marks, unique pair), `AssessmentAttempt` (user, assessment PROTECT, course, review fields), `AnswerReview`, `ContentPlacement` (adjacency list: course or parent_module → module/lecture/document/assessment with conditional unique constraints), `LectureProgress` (unique user × course × lecture). |
| payments | `Enrollment` (unique user × course, source PURCHASE/FREE/ADMIN, FK order), `Cart` (1:1 user), `CartItem`, `Order` (`reference` unique, status, method, proof fields, reviewer), `OrderItem` (price snapshot). |
| tracking | `BehaviorSession` (`session_id` unique, user), `BehaviorEvent` (24 event types incl. `copy_text`, `devtools_open`, `adblock_detected`). |
| media_access | `MediaPermission` (permission holder only: `view_student_documents`). |
| core | `DemoRecord` (generic FK, marks seeded demo rows so they can be removed). |

### 5.2 Single-client assumptions [V / I]

* Global uniqueness of `User.phone_number`, the student phone fields, `QuestionTopic.name` and `Order.reference`. This is fine for one DB per client [I]. For a future shared DB it would need `(tenant, phone)` uniqueness.
* Choices in code: grades `1/2/3` (`students/choices.py:3-7`), student tracks, user types, payment methods, video providers, event types. Adding a value means a code change and a migration (choices are stored in migration state) [V].
* Reference data seeded by **data migrations** that run on every new instance: Arabic nationality list (`settings_app/migrations/0002,0003`), legacy staff roles (`accounts/0003`) [V].
* HLS AES keys stored in plaintext in the DB (`courses/models.py:180`) [V], so DB backups are content-sensitive [I].

### 5.3 Data classes

| Class | Tables | Per-client handling |
|---|---|---|
| User / PII | accounts_user, students_*, ParentStudentLink, StudentNote, AssessmentAttempt, AnswerReview, LectureProgress, tracking_*, payments_* (orders, proofs), media `student_docs/**`, `payment_proofs` | never leaves the instance; backups encrypted |
| Client content | courses_* (except attempts), media `courses/**`, HLS output | teacher-owned; export/import tooling useful [I] |
| Reference data | settings_app_*, auth_group (roles) | seeded per market, then edited per client |
| Platform data | django_migrations, token_blacklist_*, sessions | core |

### 5.4 Migration history and risk [V operations / I compatibility]

34 migrations. Operation counts per file were read with grep (see "Commands run"). Risky ones:

| Migration | Ops | Risk for independent client upgrades |
|---|---|---|
| `courses/0006_content_library_schema` | 4 CreateModel, 50 AddField, 16 AlterField, 14 AddConstraint, 3 AddIndex | Large. Constraints and indexes without `CONCURRENTLY` lock tables; fine at today's size [I]. |
| `courses/0007_content_library_data` | RunPython with backwards | Converts legacy structure. Data-dependent runtime [I]. |
| `courses/0009_attempt_teacher_review` | RunPython (`noop` reverse) + 6 AddField | Not reversible in data [V]. |
| `students/0006_notecategory_fk` | RunPython + RemoveField + RenameField | **Not backward-compatible**: the previous release's code reads a column that no longer exists [I]. |
| `settings_app/0002,0003` | RunPython seed (`noop` reverse) | Egypt-specific data inserted into every client [V]. |
| `accounts/0003`, `students/0003` | RunPython (`noop` reverse) | irreversible backfills [V] |
| Several `AddField` with Python defaults (e.g. `accounts/0004` ×4, `payments/0003` ×8) | | Django drops the DB default after adding the column, so previous-release code that inserts rows without the field fails. Mixed-version running and "code rollback without DB restore" are therefore unsafe [I, standard Django behaviour; not tested here]. |

`makemigrations --check --dry-run`: **No changes detected** [V]. There is no policy or CI check for backward-compatible ("expand/contract") migrations [V].
Rollback today = restore the pre-deploy dump (`docs/TESTING_AND_DEPLOYMENT_GUIDE.md` §5) [V].

---

## 6. Integrations and external dependencies

| Dependency | Used for | Where | Client must supply | Label |
|---|---|---|---|---|
| PostgreSQL 17.2 | DB | `docker-compose.prod.yml:5` | nothing (container) | V |
| Redis 7.4 (no persistence) | cache/throttles + Celery broker | `docker-compose.prod.yml:19-27` | nothing | V |
| Celery 5.5 + ffmpeg/ffprobe | video metadata + HLS transcoding | `docker/backend/Dockerfile.prod:7`, `courses/tasks.py` | CPU time | V |
| Local disk media (default) / S3-compatible + optional CloudFront | private + public media | `settings.py:210-243`, `media_access/storage.py` | AWS account, buckets, IAM role or keys, CloudFront key pair (if S3) | V |
| Host Nginx + Certbot (Let's Encrypt) | TLS, static/public media, X-Accel | `deploy/nginx/*` | domains + DNS | V |
| Google Fonts (fonts.googleapis.com / gstatic) | fonts in both SPAs | `frontend/index.html:8-10`, `dashboard/index.html:8-10` | nothing (privacy note) | V |
| YouTube / YouTube-nocookie / Vimeo players | external lecture video | `frontend/src/components/video/engines.ts:119,146,194` | their channel accounts | V |
| `pagead2.googlesyndication.com` probe | ad-block detection | `frontend/src/lib/contentProtection.ts:15` | — (privacy note) | V |
| `placehold.co` | landing placeholders | `GradesSection.tsx:157` | — (remove) | V |
| `wa.me` links | staff → student WhatsApp | `StudentActions.tsx:14` | — | V |
| Manual payments: InstaPay handle / wallet number | shown to students | `PAYMENT_*` env, `payments/serializers.py:71` | their own handles | V |
| Payment gateway | — | none | (future: merchant account per client) | V absent |
| Email / SMS / WhatsApp API | — | none (no `EMAIL_*` settings) | (future: sender domain, SMS sender ID) | V absent |
| Sentry | errors | `settings.py:295-301` | DSN, but the SDK is missing | V |
| GitHub | code transport (clone/pull) | docs | a read-only deploy key per server (recommended in guide §3.3) | V doc |

---

## 7. Deployment architecture today

### 7.1 Topology (one VPS per client) [V repo / U live]

```
Internet ─► host Nginx :80/:443 (Certbot TLS, limit_req 20 r/s/IP)
             ├─ <domain>, www  ─► 127.0.0.1:8080  frontend  (nginx:alpine, static SPA)
             ├─ dashboard.<d>  ─► 127.0.0.1:8081  dashboard (nginx:alpine, static SPA)
             └─ api.<d>        ─► 127.0.0.1:8000  django (gunicorn, 2×CPU+1 workers default)
                                   /static/ and public /media/ prefixes from disk; /media/* else 404;
                                   /protected-media/ internal (X-Accel)
Compose project: pgdb (postgres_data volume) · redis (no persistence) · django · worker (celery) · frontend · dashboard
Bind mounts: ./backend/media (django, worker), ./backend/staticfiles (django)
```

* Services, ports and volumes: `docker-compose.prod.yml:3-103` [V]. Only the named volume `postgres_data`; media is a bind mount [V].
* Healthchecks: pgdb `pg_isready`, redis `ping`, django `backend/healthcheck.py` (GET `/api/client-config/`, no DB touch) [V]. None for worker/frontend/dashboard [V].
* Env file layout (names only): `./.env` (Compose: `DB_NAME, DB_USER, DB_PASSWORD, PUBLIC_API_URL, CLIENT_SLUG`) and `backend/.env.prod` (Django) [V].
* Logging: stdout only. No `logging:` limits in Compose (`docker-compose.prod.yml`, V). The server had no `daemon.json` per the capacity test (V from report / U now).
* Backups: `deploy/backup.sh` (pg_dump custom + media tar, 14-day retention, optional `OFFSITE_CMD`). Per the capacity report and deploy notes, no cron was installed on client #1 (U now). `deploy/restore.sh` is interactive and destructive [V].
* How a deploy happens: manual SSH runbook in `docs/TESTING_AND_DEPLOYMENT_GUIDE.md` §4. Backup → code via `git merge --ff-only` (or `git bundle`, because the server has no GitHub credential) → compare env key names → `docker compose build` **on the server** → `up -d` (entrypoint runs `migrate` + `collectstatic`) → curl checks [V doc].
* Rollback: §5 of the same guide. Check out the previous commit, restore env files, restore the DB dump, restore Nginx, rebuild [V doc]. Never rehearsed according to the docs [U].
* Access: SSH as root. Per the operator notes, password login and root login were still enabled on client #1 and a load-test SSH key may remain [U, not verified on the server; see SERVER_INSPECTION_CHECKLIST Part A].

### 7.2 VPS vs AWS targets [I]

| Concern | VPS (today) | AWS (one account per client) |
|---|---|---|
| Compute | Compose on one host | same Compose on EC2 (simplest), or ECS Fargate (more work: 4 services, task roles) |
| DB | container + volume | RDS PostgreSQL (automated backups/PITR); `DB_*` env only |
| Redis | container | ElastiCache, or keep the container |
| Media | bind mount + X-Accel | `MEDIA_BACKEND=s3` (exists) + CloudFront signed URLs (exists, untested in prod) |
| TLS / proxy | host Nginx + Certbot | ALB + ACM. **`NUM_PROXIES` must change**, and public-media and X-Accel rules move to CloudFront/S3 |
| Static SPAs | nginx containers | S3 + CloudFront (fits option A below) |
| Backups | script + cron | RDS snapshots + S3 versioning; `backup.sh` media tar becomes a no-op |
| Secrets | env files | SSM Parameter Store / Secrets Manager → env at start |
| Code transport | git on server | pull a versioned image from ECR/GHCR (no source on the server) |

---

## 8. Release and upgrade readiness

| Question | Today | Label |
|---|---|---|
| Versioning | `package.json` versions are `0.0.0`. No backend version. One tag (`remediation-v1`). No version endpoint. | V |
| Image build in CI | **No**. CI runs tests, builds the SPAs and discards the output. No `docker build`, no registry push (`ci.yml`). | V |
| Where images are built | on each production server (`docker compose build`) | V |
| Fix propagation to N clients | manual SSH runbook per server: N × (backup, ff-merge or bundle, build, up, curl) | V |
| Mixed versions across clients | harmless while instances share nothing [I]. The cost is support and doc drift. Nothing records which version a client runs. | I |
| Migration ordering across versions | linear per app. Skipping releases works as long as all migrations ship in the image [I]. Data migrations seed Egypt data (§5.4). | I |
| Backward-compatible migrations | not guaranteed (§5.4), so rollback needs a DB restore | I |
| Feature-flag mechanism | split: backend env, `brand.ts`, nothing in the dashboard; no runtime delivery to SPAs | V |
| Per-client smoke test / health | container health = `/api/client-config/` only (no DB/Redis/Celery check). A curl list exists in the guide §4. | V |
| Zero downtime | no. The entrypoint runs `migrate` + `collectstatic` before gunicorn (`entrypoint.sh:5-9`), so a container restart gave about 18 s of 502s in the capacity test; `kill -HUP` gave 0 errors | V (code) / V (report) |
| Frontend config change | requires rebuilding both SPA images (`VITE_*` baked) | V |

---

## 9. Security and data isolation per instance

### 9.1 Status of earlier findings on `main@57055a5`

From `docs/SECURITY_REMEDIATION_REPORT.md` (on main) and `docs/AUDIT_REPORT.md`, `docs/CAPACITY_REPORT.md`,
`docs/PERFORMANCE_FINDINGS.md` (**these three exist only on branch `loadtest/capacity`**, read with `git show`).

| ID | Finding | Status on main | Evidence | Label |
|---|---|---|---|---|
| H-4 | Secrets/PII committed | **Still open.** `backend/.env` is tracked (contains `SECRET_KEY`, `DEBUG`, `ALLOWED_HOSTS`; the value is a dev key per the security report). 22 files under `backend/media/**` are tracked, incl. **13 sample identity-document images** under `student_docs/` and `backend/test_fixtures/sample_doc.jpg`. `db.sqlite3` (password hashes of ≈29 users) was untracked on 2026-11-24 (`30c6f5e`) but remains in history, **and is tracked again on `origin/loadtest/capacity`** (`5e5465c`). History never purged. | `git ls-files`, `git log --all -- backend/db.sqlite3` | V |
| A1 | CI red under `DEBUG=False` | Fixed: `SECURE_SSL_REDIRECT` default `not TESTING` (`settings.py:186`) | code | V |
| A2 | Per-phone throttle counted successes | Fixed: `LoginFailureGuard` counts failures only (`accounts/throttling.py:19-92`, `settings.py:154-157`) | code | V |
| A3 | Student-app logout didn't revoke | Fixed: `DashboardHeader.tsx:29` calls `logout(token)` | code | V |
| A4 | 500s on malformed input | **Partly.** Login guards non-dict bodies (`accounts/views.py:19,28`). Dashboard filters still pass raw query params to `.filter()` (`dashboard_api/views.py:218,251,307,337`; `tracking/views.py:82`) | code; not probed | V code / I behaviour |
| A5 | Admin approve bypassed service | Fixed (`students/admin.py:9-22`) | code | V |
| A6 | `_template` is Captain English | **Open** (`clients/_template/brand.ts:6-27`); CI check still `continue-on-error` (`ci.yml:78-79`) | code | V |
| A7 | `FEATURE_BEHAVIOR_TRACKING` default True | **Open and worse.** Default still True (`settings.py:269`), and the frontend tracker now starts for every logged-in student (`TrackerBridge.tsx:21-29`), so the previous safeguard ("SDK not initialized") is gone | code | V. Prod env value U |
| C-1 | Parent password = phone | Kept by business decision; mitigated | `students/services.py:27-28` | V |
| §3 | Tokens in `localStorage` | **Partly.** The student app keeps the access token in memory (`TrackerBridge.tsx:25-26` comment) but the refresh token stays in `localStorage` (`frontend/src/services/baseApi.ts:36`). The dashboard stores tokens in Redux state (`dashboard/src/services/baseApi.ts:31`; persistence U) | code | V / U |
| §3 | No CSP | Open (no CSP header in `deploy/nginx/*`, no CSP middleware) | code | V |
| §3 | Server-side exam time limit | Open (I: no attempt-start deadline in `courses/`) | grep | I |
| §3 | Dependency CVEs | Audits still non-blocking (`ci.yml:53-55,95-97`) | code | V |
| Perf #1 | 3 gunicorn workers | Open (default 3, `entrypoint.sh:8`; prod env U) | code | V / U |
| Perf #3 | Tree loads all inactive ids | Open (`courses/tree.py:69-72`) | code | V |
| Perf #4 | Video URL signed twice in tree | Open (`courses/serializers.py:102-116`) | code | V |
| Perf #5 | Submit not idempotent | Open (no idempotency key anywhere) | grep | V |
| Perf #6 | Redis down → media 500 | Open (no fail-open handling) | grep | V |
| Perf #7 | No `CONN_HEALTH_CHECKS` | Open (`settings.py:90-100`) | code | V |
| Perf #8 | Deploy downtime | Open (`entrypoint.sh`) | code | V |
| Perf #9 | Media shares API rate limit | Open in template (`deploy/nginx/api.conf:12`); live U | code | V / U |
| Perf #10 | No log rotation | Open (`docker-compose.prod.yml`) | code | V |
| Perf #13 | No 429/503 backoff | Open (no 429/Retry-After handling in `frontend/src/services/baseApi.ts`) | grep | V |
| Perf #2, #11, #12 | PBKDF2 login cost, full-table staff search, parent dashboard in Python | Open (no hasher change, no trigram indexes, `parent_views.py` unchanged) | I (not each re-read line by line) | I |

### 9.2 Per-instance isolation [V code / I conclusions]

* **Secrets per instance:** `SECRET_KEY` signs JWTs, media URLs and HLS tokens (`media_access/signing.py:43`, `courses/hls.py:128`). Different keys per client means tokens cannot cross instances [I]. Reusing a key across clients would make one client's signed URLs valid on another domain only if the same storage paths exist; never reuse keys [I].
* **CORS/CSRF:** explicit per-domain lists (`settings.py:178-180`); `CORS_ALLOW_ALL_ORIGINS` only when DEBUG has no list [V].
* **Private media:** Nginx allows only 4 public prefixes (`deploy/nginx/api.conf:22-28`, matching `media_access/storage.py:52-57`). Identity documents need `media_access.view_student_documents` [V].
* **Admin:** `/admin/` is open on the API host to the internet (password only, no 2FA, no IP allow-list) [V template].
* **RBAC:** 5 role groups and superuser (`accounts/roles.py`). Staff management is superuser-only. Staff without a role are refused [V].
* **Throttles:** per instance (Redis per stack) and configurable by env [V].

**Ways one client's data or brand could leak into another's:** [V facts / I risk]

1. **Repo** (single private repo for all clients): client #1 sample media and identity images, the historical DB, the VPS IP and domains, and later every client's `clients/<slug>/` (contact data, payment handles if put there) are visible to anyone with repo access, including future contractors for client #2.
2. **Images:** `COPY ./clients /clients` copies every client folder into the SPA build stage (`docker/frontend/Dockerfile.prod:12`). The final stage only gets `dist/`, but `frontend/public/` (client #1 assets) lands in every build. Assets placed under `frontend/public/clients/<slug>/`, as `WHITE_LABEL_CONFIGURATION.md` §2 suggests, would ship **all** clients' assets in every client's bundle.
3. **Backend image:** `.dockerignore` excludes `backend/media`, `db.sqlite3`, `.env*`, `test_fixtures` (V), so the backend image does not carry tracked PII. A developer building from a dirty working tree would still not include them [V].
4. **Backups:** `backup.sh` writes to `/var/backups/lms` with default umask and no encryption. `OFFSITE_CMD` is free text. If several clients share one offsite bucket/prefix, a single credential reads all clients' PII and HLS keys [I].
5. **Shared CI secrets / registry:** none today [V]. In future, per-client secrets must not live as GitHub repo secrets readable by every workflow [I].
6. **Operator laptop:** `backend/db.sqlite3` and `backend/media/` exist locally with sample PII [V]. The untracked `loadtests/results/` (3 MB) contains server output from client #1's VPS and must not be committed [V: three files contain IP-like strings; not opened further].

---

## 10. Quality and tests

| Suite | Result (this run) | Notes | Label |
|---|---|---|---|
| Backend (`manage.py test`, local venv Python 3.14, SQLite, dev `.env`) | **Ran 212 tests in 176.7 s, OK (skipped=1)** | The skip is the ffmpeg HLS test when ffmpeg is missing (`courses/tests_hls.py:151`) | V |
| `manage.py check` | no issues | | V |
| `makemigrations --check --dry-run` | No changes detected | | V |
| `check --deploy` (`DEBUG=False`, throwaway key) | 1 warning: `security.W004` (HSTS) | | V |
| Frontend `vitest run` | 4 files, **39 passed** | | V |
| Dashboard `vitest run` | 5 files, **14 passed** | | V |
| CI (PostgreSQL 17, `DEBUG=False`, Python 3.13) | not run here | CI uses 3.13, the local venv 3.14 | U |

Tests per module (count of `def test_`): accounts 35, students 35, courses 54, dashboard_api 76, core 7, payments 5,
**tracking 0, settings_app 0, media_access 0** (covered indirectly in `courses/tests.py::PrivateMediaTests`) [V].

Gaps [V / I]: no browser E2E, no visual/RTL regression, nothing exercises a non-default client (the `_template`
build is only compiled), no test that `FEATURE_*` flags actually switch behaviour except content protection
(`courses/tests_hls.py:216`), no migration-compatibility test, no tests for Nginx rules, no restore test of backups,
lint and audits non-blocking. Known flaky tests: none observed in this single run [V]; flakiness history U.

**New-client smoke test should cover** (proposal): `/api/client-config/` returns the expected slug and flags · the
SPAs' `index.html` title/favicon/colour vars match the client and **contain no other client's strings** (make the
existing CI grep blocking and generalize it) · staff login + role gating · registration on each enabled track (and 404/403 on disabled
ones) · approve → student sees a course · open a lecture (HLS master 200 with token, key 403 without) and a document
(signed URL 200, raw `/media/` 404) · submit a quiz · parent login when enabled (404 when disabled) · order + proof
upload · `/admin/login/` 200 · CORS preflight echoes only the client's origins.

---

## 11. Operational gaps for running many instances

| Gap | Today | Label |
|---|---|---|
| Monitoring / uptime | none (guide §6 recommends external uptime) | V repo / U server |
| Error tracking | Sentry wired but dependency missing | V |
| Log rotation | none in Compose; no `daemon.json` (per report) | V / U |
| Metrics | none (no Prometheus/node exporter) | V |
| Backups | script only; cron and offsite not set up (per notes); no restore drill | V script / U server |
| Secrets management | hand-edited env files on each server; Compose `$` truncation gotcha | V doc |
| Inventory / registry | none: which client, which server, which version, which domains | V |
| Upgrade orchestration | manual SSH runbook | V |
| Per-client runbook | one runbook hard-coded to client #1 paths/domains | V |
| Access management | personal SSH keys/passwords; no per-person audit | U |
| Certificate expiry alerts | Certbot timer only | I |
| Cost model inputs | measured: 100 concurrent users on 4 vCPU/9 workers; ≈55 MiB per worker; DB 65→99 MB for 5k students; logs ≈14.6 MB/h at 100 users; video bound by VPS upload (1.2–120 Mbit/s); HLS storage ≈ sum of rendition bitrates × duration (5 MB/s top rung) | V (capacity report) / I |

---

## 12. Gap analysis vs "one codebase, N instances"

Effort = **estimate** (S ≤ 1 day, M ≤ 1 week, L > 1 week, for one developer). Ordered by dependency.

| # | Work | Priority | Effort (est.) | Risk | Depends on |
|---|---|---|---|---|---|
| 1 | Stop tracking `backend/.env`, `backend/media/**`, `backend/test_fixtures/`; rotate anything that ever matched; decide on history purge; delete or fix `loadtest/capacity`'s DB commit | **Must** | S (+M if purge) | purge rewrites history, so every clone and the server need re-cloning | owner decision Q1 |
| 2 | Push `main` to GitHub; give each server a read-only deploy key (or stop pulling source, see #9) | **Must** | S | low | — |
| 3 | Make `_template` neutral and the CI branding grep blocking; generalize it to "build for X contains no other client's strings" | **Must** | S | low | — |
| 4 | Per-client asset folder (`clients/<slug>/public/`) copied into only that build; move client #1 logos/photos/videos there | **Must** | S–M | broken asset paths | 3 |
| 5 | Move client #1 landing into `clients/captain-english/landing/`; keep `reactbits` as a shared kit | **Must** | M | import paths, bundle size | 4 |
| 6 | Wire unused brand fields (fonts, currency, social, locale) and remove brand strings from core locales (interpolate `{{brand}}`) | **Must** | M | i18n regressions | 3 |
| 7 | One typed client config + flag schema, validated in CI and at startup; remove silent Captain English defaults | **Must** | M | config drift during transition | Q4 |
| 8 | Enforce flags end-to-end: student tracks (backend + UI), parent dashboard (route), behaviour tracking (stop SDK), one content-protection switch, dashboard hides disabled areas | **Must** | M | behaviour change for client #1 if defaults change | 7 |
| 9 | CI builds and pushes **one versioned backend image per release** (semver tag + git SHA) to a registry; SPAs per option A/B | **Must** | M | registry credentials per server | Q6, Q7 |
| 10 | `/api/health/` (DB, Redis, Celery ping, version) and `/api/version`; keep `/api/client-config/` | **Must** | S | — | — |
| 11 | Single deploy script driven by a client registry: backup → pull image → migrate (one-off) → swap → health → auto-rollback | **Must** | M–L | data loss if rollback logic is wrong; rehearse on staging | 9, 10 |
| 12 | Migrations out of the web entrypoint (separate step) + expand/contract policy + CI check | Should | M | — | 11 |
| 13 | Ops baseline per instance: log rotation, cron backups, encrypted offsite per-client bucket/prefix, restore drill, uptime checks, Sentry dependency | **Must** before client #2 goes live | M | — | Q9 |
| 14 | Market pack (`core/markets/eg.py` + TS mirror): phone rules, seeds, document rules, local nationality flag in DB | Should (Must if client #2 is outside Egypt) | M | phone normalization regressions affect login | Q3 |
| 15 | Grades and payment methods as data instead of code choices | Should | M | migration on populated tables | 14 |
| 16 | Legal pages and landing copy per client (markdown in `clients/<slug>/legal/`) | **Must** | S | legal review | Q11 |
| 17 | Apply capacity findings (workers, CONN_HEALTH_CHECKS, fail-open throttles, media rate zone, idempotent submit, backoff) | Should | M | low | — |
| 18 | Privacy decision on behaviour tracking + content-protection probes (minors, PDPL 151/2020) | **Must** | S (decision) | legal | Q5 |
| 19 | Parent login policy option (set password on first login / OTP later) | Should | M | parent UX | Q2 |
| 20 | Admin hardening (IP allow-list or 2FA for `/admin/` and dashboard) | Should | S–M | lockout | — |
| 21 | Gradual hex → token cleanup in the dashboard | Could | L | visual regressions | 6 |
| 22 | Content export/import between instances (teacher migrates or reuses content) | Could | L | — | — |
| 23 | Update `CLAUDE.md` and retire outdated `DEPLOY.md` sections | Should | S | — | — |

---

## Proposals (not implemented)

### P1. Target repo layout

```
core (= today's backend/, frontend/, dashboard/ minus client specifics)
clients/
  _template/          client.yml, public/, landing/Landing.tsx, i18n/{ar,en}.json, legal/{terms,returns}.{ar,en}.md
  captain-english/    same shape; landing/ holds today's frontend/src/components/landing/*
  <slug>/             …
  schema/client.schema.json        ← single source of truth for config validation
backend/core/markets/eg.py         ← market rules (phone, seeds, documents)
backend/extensions/<name>/         ← optional Django apps for client-specific extras (see P7)
deploy/
  deploy.sh  rollback.sh  backup.sh  restore.sh  healthcheck.sh
  templates/nginx/*.conf.tmpl      ← rendered from the registry
ops/ (separate private repo recommended)   ← registry.yml, per-client inspection notes, runbooks; no secrets
```

Open question: should `clients/<slug>/` for real clients live in this repo or in the ops repo (Q8)? Recommendation:
keep `_template` and brand code in the app repo, and keep **client data** (contact details, payment handles, domains, IPs) in the
private ops repo. CI fetches it only when building that client (option B), or the server mounts it at runtime (option A).

### P2. Config schema
As in §4.3: one `client.yml`, JSON Schema in `clients/schema/`, validated by CI (`ajv`/`check-jsonschema`) and by
the backend at startup (fail fast). Secrets stay in env/secret stores and are referenced by name only.

### P3. Build pipeline

* On tag `vX.Y.Z` on `main`: run the tests, then build **one backend image** `ghcr.io/<owner>/lms-backend:X.Y.Z`
  (+ `:sha-<short>`) with the version baked in (`APP_VERSION`), and push it.
* SPAs: option A (below) builds **one** `lms-web:X.Y.Z` (both SPAs, brand-neutral) whose entrypoint renders
  `config.json` + `index.html` meta/colours/fonts from the mounted `client.yml` at container start.
* Release notes per tag list migrations, new env keys, new flags (default off) and one-off commands. This replaces the
  "One-off steps per release" prose in the deploy guide.

### P4. Client registry format (`ops/registry.yml`, no secrets)

```yaml
clients:
  captain-english:
    target: vps
    host: <ssh alias, not an IP>          # resolved from ~/.ssh/config on the operator machine
    path: /opt/captain-english
    domains: { site: awaad-english.com, dashboard: dashboard.awaad-english.com, api: api.awaad-english.com }
    channel: stable                        # canary | stable
    version: 1.4.2                         # desired; deploy.sh writes the actually deployed one back
    secrets: { source: server-env }        # or aws-ssm:/lms/<slug>/
    backups: { offsite: "s3://<bucket>/<slug>/", keep_days: 14 }
  staging:
    target: vps
    channel: canary
    …
```

### P5. Single deploy script design (`deploy/deploy.sh <slug> <version>`)

1. **Preflight** (operator machine): registry entry exists, version tag exists in the registry, CI green, release notes list new env keys → check key **names** on the server (`cut -d= -f1`).
2. **Backup**: `pg_dump -Fc` + `pg_restore --list` check, media tar or S3 versioning marker, env files, Nginx configs → `/root/backups/<slug>/predeploy-<ts>/`, then copy offsite. Abort on any failure.
3. **Pull**: `docker compose pull` with `IMAGE_TAG=<version>` (no source on the server).
4. **Migrate**: `docker compose run --rm django python manage.py migrate --noinput` while the old web keeps serving (requires the expand/contract policy; until then, put up a maintenance page for releases with contract migrations).
5. **Swap**: `docker compose up -d --no-deps django worker web`; gunicorn boot only (no migrate in the entrypoint).
6. **Health**: poll `/api/health/` (DB, Redis, Celery, `version == <version>`) and run the smoke list from §10 with a synthetic staff account. Timeout ≈ 2 min.
7. **Auto-rollback** on failure: previous image tag + `up -d`. If step 4 applied migrations that are not backward-compatible, restore the step-2 dump (scripted, with a clear log line). Then alert.
8. **Record**: write the deployed version and timestamp to the registry and to `/opt/<slug>/DEPLOYED_VERSION`.

### P6. Upgrade rollout policy

`staging` (a client-shaped instance with demo data from `seed_demo`) → client #1 (canary, lowest-traffic time; not during exam windows) →
wait 24–48 h → remaining clients one by one, never in parallel. Security fixes may skip the wait but never
staging. Clients may lag at most N minor versions (proposal: 2) so migrations stay linear and support stays simple.

### P7. Client-specific extra features without forking

* **Default: a feature flag in core.** The code is in core, default off, and enabled per client in `client.yml`. Use this when the feature could plausibly serve another client.
* **Truly bespoke: an extension app** in `backend/extensions/<name>/` + `frontend/src/extensions/<name>/`, registered
  only when listed in `client.yml` (`INSTALLED_APPS += enabled_extensions`; the SPA lazy-loads the route). Rules:
  extensions may depend on core and core never depends on them. Extension migrations still run everywhere (tables exist but stay empty) to keep the
  migration graph identical across clients. Extensions ship in the same image.
* **Never**: per-client branches or `if slug == "…"` in core.

### P8. Option A vs option B for the SPAs

| | **A. Runtime config, one SPA build for all clients** | **B. Per-client SPA build** |
|---|---|---|
| How | SPA fetches `/config.json` (or a script tag renders `window.__CLIENT__`) at boot. A container entrypoint renders `index.html` meta, colours and fonts. Landing pages are lazy-loaded chunks chosen by slug. | `VITE_CLIENT=<slug>` at build (today's model), done in CI, one image per client per release |
| Builds per release | 1 | N |
| Config change | restart the container (no rebuild) | rebuild + redeploy |
| Leakage | every client's landing chunk ships in the shared image (code splitting keeps it out of other clients' page loads, but the files exist). **Mitigation:** keep only the shared kit in the image and mount client landing/assets at runtime, or accept that landing code (not data) is shared. | none: only that client's code/assets in the bundle |
| SEO/first paint | needs server-side `index.html` templating for title/meta (an entrypoint script) | static, already works |
| Testing | one artefact tested once; per-client difference is data | N artefacts; each must be smoke-tested |
| Fit with today | needs a small runtime-config loader + entrypoint | already implemented (needs assets/landing per client) |

**Recommendation: B now, A later only if N grows past ≈5.** Reasons: B already works and is close to done (items 3–6). It
gives the strongest isolation between clients' brand data, which matters while all clients share one repo. It also keeps
SEO meta static. Make B cheap by building SPA images **in CI per client** (a matrix over the registry) and pushing them with the same
version tag, so servers never build. Revisit A if build time or the number of clients becomes painful. Brand data
placement (Q8) matters more than A vs B. (This is a recommendation; the decision is Q6.)

### P9. Migration plan in small, shippable steps

Each step is independently mergeable and leaves client #1 unchanged unless stated.

1. Repo hygiene: untrack `.env`, media, fixtures; fix `loadtest/capacity` (rebase or delete the DB commit); push `main`. *(owner decides on purge)*
2. Neutral `_template` + blocking CI "no foreign branding" check.
3. `clients/<slug>/public/` asset folder support in both Vite configs; move client #1 assets. Client #1 output is identical.
4. Move the client #1 landing into `clients/captain-english/landing/`. Client #1 output is identical.
5. Wire fonts/currency/social/locale from the brand file; `{{brand}}` in locales; client-i18n overlay.
6. `client.yml` + JSON Schema, generating today's `brand.ts` and env defaults (adapter, so nothing breaks); fail on missing values.
7. Flags end-to-end with defaults equal to client #1's current behaviour (except tracking, pending Q5).
8. `/api/health/` + `/api/version` + `APP_VERSION`.
9. CI: build and push the backend image and per-client SPA images on tags; Compose uses `image:` with `IMAGE_TAG`.
10. Migrations out of the entrypoint + expand/contract doc + CI check (e.g. `django-migration-linter` style rule, no destructive ops in the same release as code that stops using a column).
11. `deploy/deploy.sh` + registry + auto-rollback, rehearsed on a staging instance, then used for client #1.
12. Ops baseline (log rotation, cron backups, offsite per client, uptime, Sentry) via the same script.
13. Market pack + grades/payment methods as data (only if client #2 needs it).
14. Onboard client #2 using SERVER_INSPECTION_CHECKLIST → registry entry → `client.yml` → deploy.

### P10. Later: multi-tenant (note only)

Schema-per-tenant (e.g. `django-tenants`) would add a public schema with `Tenant`/`Domain`, move every current app into tenant
schemas, route by host, and run migrations per schema. The blockers are global media paths (need a `<tenant>/` prefix or
bucket per tenant), Redis key prefixes and throttles per tenant, Celery tasks carrying the tenant, `SECRET_KEY` shared
across tenants (signed tokens must include the tenant), and a single superuser/admin plane. The per-instance work above (typed
config, flags in data, market packs, versioned images, health endpoints) is a prerequisite either way, so nothing in
P1–P9 is wasted [I].

---

## Questions for the owner

Each has options and a recommendation. Nothing below has been decided or implemented.

| # | Decision | Options | Recommendation |
|---|---|---|---|
| Q1 | Git history containing a SQLite DB with password hashes, sample ID images and the dev `.env` | (a) untrack only; (b) untrack + `git filter-repo` purge + force-push + re-clone everywhere; (c) start a fresh repo from a clean snapshot | **(b)** before any contractor or client #2 work touches the repo; (c) if history isn't valuable. Rotate prod `SECRET_KEY` if it ever matched the committed one (U). |
| Q2 | Parent login (password = phone) for new clients | (a) keep; (b) set password on first login; (c) OTP via SMS/WhatsApp (needs a provider per client) | **(b)** as a per-client option; default (a) only for client #1 if required |
| Q3 | Is client #2 in Egypt with the same school system? | yes / no / partly (adults only, IG only…) | Needed to size item 14; if yes, defer the market pack |
| Q4 | Where config lives | (a) `client.yml` in repo; (b) env vars only; (c) DB settings editable by staff | **(a)** for brand/flags + (c) only for things teachers change themselves (payment instructions, lookups) |
| Q5 | Behaviour tracking of minors (copy text, devtools, tab blur…) | (a) off by default for all, opt-in per client after a privacy notice; (b) on for client #1 only; (c) remove | **(a)**; also decide on the ad-block probe |
| Q6 | SPA build model | A runtime / B per-client | **B now** (see P8) |
| Q7 | Image registry | GHCR (private) / Docker Hub / AWS ECR | **GHCR** (same GitHub account, deploy tokens per server) |
| Q8 | Where client data (contact, payment handles, domains, IPs) lives | app repo / separate private ops repo | **ops repo**; app repo keeps only `_template` |
| Q9 | Offsite backups | S3 bucket per client / one bucket with per-client prefix and per-client IAM / second VPS | **one bucket per client** (or prefix with a client-scoped IAM key), encrypted, with lifecycle |
| Q10 | Who has server access (you, the teacher, contractors)? | — | Only you + per-task keys; teachers use the dashboard |
| Q11 | Legal pages per client | (a) each teacher supplies terms/returns; (b) shared template reviewed once | (b) as the template, then (a) per client |
| Q12 | Payment gateway plans | none / Paymob / Fawry / Stripe; per client merchant account | Keep manual proofs; design `payment_methods` as data so a gateway can be added as a flag |
| Q13 | Version skew policy | always latest / max N behind / per-client pinning | **max 2 minor versions behind**, security fixes always |
| Q14 | Staging instance | separate small VPS / a second Compose project on client #1's server | **separate small VPS** (isolation) |
| Q15 | The `loadtest/capacity` branch | merge docs only / keep as-is / delete after copying reports | Copy the 3 reports to `docs/` on main; rebase the branch to drop the DB/pyc commit or delete it |
| Q16 | Language default per client | Arabic default for all / configurable | configurable (`default_language`) |
| Q17 | AWS vs VPS for client #2 | VPS (Contabo/Hetzner) / AWS EC2 + RDS + S3 | VPS for the first clients (cost, same runbook); keep `MEDIA_BACKEND=s3` ready |

### UNKNOWNs that block a decision

* **U1** Production env values: `FEATURE_BEHAVIOR_TRACKING`, `GUNICORN_WORKERS`, whether prod `SECRET_KEY` ever equalled the committed dev key, `SECURE_HSTS_SECONDS`. Blocks Q1 rotation and Q5. *(Check key names/values on the server by the owner; see checklist.)*
* **U2** Whether backups run on client #1 (cron, offsite). Blocks Q9 urgency.
* **U3** SSH state on client #1 (root/password login, leftover load-test key). Blocks Q10.
* **U4** Client #2's market, tracks, payment methods, domains, VPS specs. Blocks Q3, Q12, Q17 and sizing.
* **U5** Whether anyone besides the owner has (had) access to the GitHub repo. Changes the urgency of Q1.
* **U6** Whether production data is still demo-only (operator notes say so as of 2026-11-20). Affects rollback and purge risk.
* **U7** CI status of the last pushed commit and whether the unpushed 10 commits pass CI on PostgreSQL/Python 3.13.

---

## Finish: summary

The codebase is in good shape as a single-client LMS (212 backend + 53 frontend tests green, remediation mostly
landed). It is about halfway to "one codebase, N instances": the per-instance deployment model and a brand layer exist,
but brand coverage is shallow, flags are inconsistent, client #1 assets and landing are in shared code, and there is
no versioned artefact, deploy automation, monitoring or offsite backup. Repo hygiene (tracked `.env`, sample identity
images, DB in history) is the first thing to fix because the repo is about to be shared across clients.

### 10 most important findings

1. `backend/.env` and 22 media files (13 sample identity documents) are still tracked on `main`. A password-hash DB is in history and tracked again on `origin/loadtest/capacity`. [V]
2. `main` (which production runs) is 10 commits ahead of GitHub. [V]
3. There is no versioned image or registry, and every server builds from source. [V]
4. Deploys run migrations inside the web entrypoint, so there is downtime on every deploy and rollback needs a DB restore. [V]
5. Behaviour tracking defaults to on in the backend and the SDK now starts for every student (minors). [V]
6. `_template` is Captain English and the CI de-branding check is non-blocking. [V]
7. `frontend/public/` (client #1 logos/photos/videos) ships in every client build. The documented per-client asset path would ship all clients' assets to everyone. [V]
8. Flags are split across env, `brand.ts` and nothing. `FEATURE_STUDENT_TRACKS` is not enforced, and the SPAs never read `/api/client-config/`. [V]
9. Egyptian rules (phone, EGP, `ar-EG`, nationality `'مصرية'`, grades 1-3, governorates, legal text) are hard-coded in backend, frontend and dashboard. [V]
10. Ops basics are missing: log rotation, scheduled and offsite backups, uptime monitoring, working Sentry. Most capacity-test fixes are not applied. [V repo / U server]

### Honest limits of this discovery

* No server was accessed, so everything about live config, cron, SSH and Nginx state is UNKNOWN or taken from repo docs/operator notes.
* Tests ran on SQLite with Python 3.14 locally, not the CI matrix (PostgreSQL, 3.13).
* A4 (500s on malformed query params) was judged from code, not probed.
* Hex-colour counts are grep counts. They don't distinguish brand colours from neutral greys.
* The perf findings #2, #11 and #12 were confirmed open by absence of the fix, not by re-reading every line.
* I did not open `loadtests/results/*` contents beyond counting matches, or the committed `backend/.env` value.

### Commands run (all read-only)

```bash
git status --short; git branch -a; git tag; git log --oneline [-15]; git log --oneline | wc -l
git checkout -b discovery/multi-client
git log --oneline main..<branch>; git merge-base --is-ancestor <branch> main; git log -1 --format='%ci %s' <ref>
git tag -n remediation-v1; git log --format='%ci' | tail -1; git log --format='%ci' | cut -c1-7 | sort | uniq -c
git ls-files | grep -E 'sqlite|\.pyc$|^backend/media|\.env|\.pem|\.key$|secret'
git show HEAD:backend/.env | sed -E 's/=.*/=<redacted>/'          # key names only
git log --all --format=... -- backend/.env backend/db.sqlite3 backend/media
git show --stat 5e5465c 30c6f5e; git ls-tree -r --name-only <branch>
git show loadtest/capacity:docs/{AUDIT_REPORT,CAPACITY_REPORT,PERFORMANCE_FINDINGS}.md
git diff --stat/--name-only origin/main..main; git log --merges --oneline | wc -l
git grep -lE '<secret patterns>' $(git rev-list --all)              # file names only
gh repo view --json visibility,isPrivate,defaultBranchRef
cat / sed -n / grep -n on: settings.py, urls.py, models.py, choices.py, views, serializers, migrations, Dockerfiles,
  entrypoint.sh, compose files, deploy/*, ci.yml, clients/*, vite configs, index.html, i18n locales, docs/*.md
grep -rhoE '#[0-9a-fA-F]{6}' …  (hex counts);  git ls-files … | xargs cat | wc -l  (LOC)
cd backend && source venv/bin/activate
python manage.py check
python manage.py makemigrations --check --dry-run
DEBUG=False SECRET_KEY=<throwaway> ALLOWED_HOSTS=example.com python manage.py check --deploy
python manage.py test --parallel 1
cd frontend && npx vitest run;  cd dashboard && npx vitest run
du -sh loadtests/results; grep -rliE 'password|secret_key|token' loadtests/results   # names only
```
