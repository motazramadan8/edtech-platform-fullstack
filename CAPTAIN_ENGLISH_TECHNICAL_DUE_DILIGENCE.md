# Captain English LMS: Technical Due Diligence & SaaS Readiness Assessment

| | |
|---|---|
| **Subject** | `captain-english-fullstack` monorepo (branch `main`, HEAD `c3102cc`, 30 commits, 2026-04-20 → 2026-07-22) |
| **Assessment date** | 2026-11-20 |
| **Method** | Static source inspection of every backend module, the student frontend, the staff dashboard, Docker/Nginx/deploy config, and git history. Read-only tooling was also run: `manage.py check --deploy`, `makemigrations --check --dry-run`, `tsc --noEmit`, ESLint, and read-only `sqlite3` row counts. |
| **Not performed** | Runtime penetration testing, load testing, dependency CVE scanning (no network audit tool was run), and inspection of the live production server. |
| **Changes made** | None. No application code, configuration, database, or migration was modified. |

Evidence convention: `path:line` refers to the repository root. Each finding is labelled **[Verified]** (read in code or confirmed by tooling), **[Inferred]** (a reasonable architectural inference), or **[Runtime]** (needs runtime verification).

---

## 0. Executive Summary (for a technical founder)

**What this is.** This is a young, single-developer codebase (about 3 months of active work) made of three apps:
- a Django 6 + DRF REST API (about 4.1k lines of hand-written Python plus about 1.6k lines of seed scripts);
- a React 19 student/parent portal (about 16k lines of TypeScript, of which about 8.5k is marketing/landing animation);
- a React staff dashboard (about 5.9k lines).

It is deployed with Docker Compose on a single VPS behind host Nginx.

**Overall condition.** It works as a functional MVP for one Egyptian English-teaching business, and the core LMS shape is sensible: Course → Module tree → Lecture/Document/Assessment, plus Cart → Order → Enrollment licensing. It is **not** production-hardened, though. It has **zero automated tests**, **several serious security defects**, and **broken core assessment logic**. It contains no multi-tenant concepts at all.

**Most important findings:**

1. 🔴 **Parent accounts are auto-created with password = their phone number** (`backend/students/signals.py:19,32-33`), and login has no rate limiting. Anyone who knows a parent's phone number can log in and see the child's phone, school, activity, and full exam answers.
2. 🔴 **All uploaded files are publicly served by Nginx without authentication** (`deploy/nginx/api.conf:16-18`). This includes students' national IDs, birth certificates, and passports, and every paid video and PDF. The purchase/licensing check protects only the JSON API, not the files.
3. 🔴 **The assessment engine is internally inconsistent.** The model was migrated to `MCQ / MULTI_SELECT / SHORT_ANSWER`, but the grader and the student UI still only understand `CHOICES / MULTI_CHOICES / REWRITE`. As a result, questions authored in the staff dashboard **cannot be answered or scored** by students. The local DB contains both vocabularies.
4. 🔴 **Correct answers are sent to the browser** (`QuestionChoiceSerializer` exposes `is_correct`), so any exam can be read from the network tab.
5. 🟠 **Student approval is only enforced in `localStorage`.** Unapproved students have full API access. The PRD's claims that accounts are created "inactive" and that "logout blacklists tokens" are both false in code.
6. 🟠 **Secrets and data are committed to git:** `backend/.env` (with a SECRET_KEY that Django flags as weak), `backend/db.sqlite3` (29 users with password hashes), and sample identity documents under `media/student_docs/`.
7. 🟠 **The behavior-tracking SDK is never initialized** (`initTracker` has no callers). The parent dashboard's "lectures watched / watch time / sessions" and the staff behavior reports therefore have **no real data source** in production, only seed data.

**Strengths worth preserving:**
- a clean, conventional Django app layout and a sensible content model;
- a correct, transactional order → license flow (`payments/models.py:110-127`);
- a server-side course-access permission (`payments/access.py`);
- RTK Query with a single-flight token refresh in the student app;
- a TypeScript build that passes strict type-checking;
- a usable staff dashboard covering courses, exams, students, orders, and staff.

**Reusability verdict:** **Reusable after targeted refactoring** for deploying to another client as a **separate instance**. The mandatory pre-reuse work is the security and assessment fixes, which is about 6–9 engineer-weeks including branding. For white-label it **requires substantial improvements**. For true multi-tenant SaaS it **requires substantial architectural improvements**: tenancy, identity, storage, RBAC, and test infrastructure are all missing.

**Scores (0–10):**

| Area | Score |
|---|---|
| Architecture | 4 |
| Frontend | 5 |
| Backend | 4 |
| Database | 5 |
| Security | 2 |
| Maintainability | 4 |
| Testing | 0 |
| Performance | 4 |
| Production readiness | 3 |
| White-label readiness | 2 |
| SaaS readiness | 1 |

**Recommendation.** Do **not** rewrite. Fix the security and assessment defects first, then add a test harness around auth, access, and grading. Next, extract branding and locale rules into configuration and ship client #2 as a separate deployment. Only invest in true multi-tenancy once 3–5 paying clients prove demand. When you do, use the **schema-per-tenant** model, which suits this codebase best (see §12).

---

## 1. Executive Summary (detailed)

| Dimension | Assessment |
|---|---|
| **Overall technical condition** | Functional MVP with a sound core domain model, but critical security gaps, a broken assessment pipeline, and no tests. |
| **Architectural maturity** | Low–moderate. It is a conventional Django/DRF "fat view" style with no service layer, business rules split between views, serializers, signals, and model methods, and duplicate endpoint sets for the same resources. |
| **Maintainability** | Moderate at current size (small codebase, readable code, consistent naming). It degrades quickly because there are no tests, logic is duplicated, documentation (PRD/CLAUDE.md) has drifted from the code, and about 5.5k lines of vendored animation components exist. |
| **Production readiness** | Low. No CI, tests, logging configuration, error tracking, backups, rate limiting, HTTPS hardening settings, or private media. |
| **Reusability for another LMS client** | Feasible as a separate deployment once must-fix items are done. Branding is partly centralized (`SITE_CONFIG`) but mostly hardcoded. Egypt-specific rules (phone regex, nationality string, secondary grades) live in code. |
| **Multi-tenant SaaS readiness** | Essentially none: no tenant entity, globally unique phone-number identity, unscoped querysets everywhere, flat staff RBAC, local-disk public media, and no background workers. |
| **Major architectural risks** | (1) Security posture around identity, credentials, and media. (2) No test safety net for any refactor. (3) Identity model (`phone_number` globally unique as `USERNAME_FIELD`) blocks multi-tenancy. |
| **Key strengths** | Reasonable relational model; license-based access control centralized in one function; RTK Query data layer; strict TS passes; dockerized prod topology; Arabic/RTL-first UI. |

**Verdict: Reusable after targeted refactoring** for single-client separate deployments. **Requires substantial architectural improvements** for white-label at scale or SaaS.

Why this verdict and not the alternatives:
- **Not "ready with minimal changes":** the Critical findings in §7 would be unacceptable for any client handling minors' identity documents and paid content.
- **Not "major redesign":** the domain model, API shape, and UI pages are reasonable and small enough to fix incrementally.

---

## 2. Repository & System Inventory

### 2.1 Components

| Layer | Technology | Evidence |
|---|---|---|
| Backend API | Python 3.13 (Docker) / 3.14 (local venv), Django 6.0.4, DRF 3.17.1, SimpleJWT 5.5.1, django-filter, django-cors-headers, python-decouple, Pillow | `backend/requirements.txt`, `docker/backend/Dockerfile.prod:2` |
| Student/parent web app | React 19, TypeScript ~6.0, Vite 8, Tailwind v4, shadcn/ui (Radix), Redux Toolkit + RTK Query, React Router 7, motion, GSAP, Three.js, matter-js, cobe, Lenis | `frontend/package.json` |
| Staff dashboard | React 19, Vite, Tailwind v4, Radix, RTK Query, Recharts, date-fns | `dashboard/package.json` |
| Database | SQLite (local default) / PostgreSQL 17.2 (Docker) | `backend/project/settings.py:67-76`, `docker-compose*.yml` |
| Caching | **None** (no `CACHES` setting; no Redis) | [Verified] grep of `backend/project/` |
| Background workers / queues | **None** (no Celery/RQ/cron) | [Verified] |
| File/media storage | Local filesystem `backend/media/`, bind-mounted, served directly by host Nginx | `settings.py:93-94`, `docker-compose.prod.yml:30-31`, `deploy/nginx/api.conf:16-18` |
| Authentication | Phone number + password → JWT (access 1 day, refresh 30 days, rotation on, **no blacklist app**) | `settings.py:116-123`, `accounts/views.py` |
| Payments | **No gateway.** "Dummy" payment methods; staff manually approve orders | `payments/choices.py:11-16`, `payments/views.py:82-88` |
| Third-party integrations | YouTube/Vimeo embeds by URL parsing (frontend), Google Fonts | `frontend/src/pages/dashboard/LecturePage.tsx:14-45`, `frontend/index.html:9-11` |
| Email/SMS/notifications | **None** | [Verified] no `EMAIL_*` settings, no messaging code |
| AI components | **None implemented** (several images are AI-generated assets; no AI features) | [Verified] |
| Deployment | Docker Compose (4 containers: postgres, gunicorn, 2× static nginx) on one Contabo VPS; host Nginx + Certbot | `docker-compose.prod.yml`, `DEPLOY.md` |
| CI/CD | **None** (no `.github/`, no pipeline files) | [Verified] |
| Env config | `python-decouple` (`SECRET_KEY`, `DEBUG`, `ALLOWED_HOSTS`, `DB_*`); Vite `VITE_API_URL` baked at build time | `settings.py:7-9`, `docker-compose.prod.yml:49-50` |

### 2.2 Architecture diagram

```mermaid
flowchart LR
  subgraph Browser
    FE["Student/Parent SPA<br/>React 19 + RTK Query<br/>awaad-english.com"]
    DB_UI["Staff Dashboard SPA<br/>React 19 + RTK Query<br/>dashboard.awaad-english.com"]
  end

  subgraph VPS["Single VPS (Contabo)"]
    NGX["Host Nginx + Certbot<br/>TLS termination"]
    subgraph Docker["docker-compose.prod.yml"]
      FEC["frontend container<br/>nginx static :8080"]
      DBC["dashboard container<br/>nginx static :8081"]
      DJ["django container<br/>gunicorn 3 workers :8000"]
      PG[("PostgreSQL 17")]
    end
    MEDIA[("backend/media on host disk<br/>(public via Nginx /media/)")]
  end

  FE -- HTTPS --> NGX
  DB_UI -- HTTPS --> NGX
  NGX -->|"awaad-english.com"| FEC
  NGX -->|"dashboard.*"| DBC
  NGX -->|"api.* /api, /admin"| DJ
  NGX -->|"api.* /media/ (no auth)"| MEDIA
  DJ --> PG
  DJ -->|"writes uploads"| MEDIA
  FE -. "JWT Bearer" .-> DJ
  DB_UI -. "JWT Bearer" .-> DJ
  FE -. "iframe" .-> YT["YouTube / Vimeo"]
```

### 2.3 Repository map

| Path | Responsibility | Notes |
|---|---|---|
| `backend/project/` | Django settings, root URLs, pagination, WSGI/ASGI | Single settings module for all environments |
| `backend/accounts/` | Custom `User` (phone login), JWT login/me/logout, **parent dashboard view** | `parent_views.py` (220 lines) is analytics logic inside the accounts app |
| `backend/students/` | Three profile models (`GeneralSecondaryStudent`, `IGStudent`, `AdultLearner`), registration, approval, signals that create users | Signals plus serializers both create users |
| `backend/settings_app/` | Lookup tables (nationality, governorate, education system, contact slot, English level) | Public list endpoints |
| `backend/courses/` | Course/Module/Lecture/Document/Assessment/Question/Choice/AssessmentAttempt, student-facing read endpoints, grading | Grading in the view |
| `backend/payments/` | Cart, Order, OrderItem, Enrollment, access-control helper | Best-structured app |
| `backend/tracking/` | BehaviorSession/BehaviorEvent ingestion and admin read endpoints | Ingestion endpoint unused by frontend |
| `backend/dashboard_api/` | Staff CRUD for everything plus reports | Duplicates endpoints in other apps |
| `backend/core/` | `DynamicFormOptionsMixin`, `IsAdminUser`, weekday choices | `core/permissions.py` is unused |
| `backend/*/management/commands/` | Seeders (`seed_courses` 995 lines, `seed_comprehension` 606 lines, `seed_behavior`, `seed_admin`, `createtestdata`, `seed_choices`) | `seed_admin` hardcodes credentials |
| `backend/media/`, `backend/db.sqlite3`, `backend/.env` | **Runtime data and secrets committed to git** | See §7 |
| `frontend/src/components/landing/`, `components/reactbits/` | Marketing landing page and vendored animation components (~8.5k lines) | Heavily client-specific; much is dead code |
| `frontend/src/pages/dashboard/` | Student portal (courses, module, lecture, document, assessment, cart, checkout, orders) and parent dashboard | ~3.7k lines |
| `frontend/src/pages/auth/`, `components/auth/` | Login, multi-step registration, guards | |
| `frontend/src/services/` | RTK Query API slices | |
| `frontend/src/lib/tracker.ts` | Behavior tracking SDK | **Never initialized** |
| `dashboard/src/` | Staff SPA: overview, courses editor (1,588 lines), exams, students, orders, staff, settings, behavior, reports | |
| `docker/`, `docker-compose*.yml`, `deploy/nginx/` | Container builds and host Nginx vhosts | |
| `PRD.md`, `Captain_English_PRD.docx`, `DEPLOY.md`, `CLAUDE.md` | Docs | PRD and CLAUDE.md drift from code (§9) |
| `.claude/skills/`, `.vscode/` | AI-assistant skills, IDE cache | Tooling noise in repo |

---

## 3. Architecture Assessment

**Style.** This is a classic decoupled SPA + REST API. Django uses "fat views/serializers" with no service or domain layer. The two SPAs are independent builds that share no code.

| Aspect | Finding | Evidence |
|---|---|---|
| Separation of concerns | Business logic is spread across views (grading `courses/views.py:126-195`), serializers (user creation `students/serializers.py:78-91`), signals (user and parent creation `students/signals.py:24-36`), model methods (`Order.mark_paid`, `payments/models.py:110-127`), and an analytics view inside `accounts` (`accounts/parent_views.py`). | [Verified] |
| Duplicated responsibility | The same resource is exposed by two endpoint families with **different semantics**. Student approval exists in `students/views.py:42-49` (sets `is_approved` only) and `dashboard_api/views.py:192-201` (also sets `user.is_active=True`). Lookup CRUD exists in `settings_app/views.py` and in `dashboard_api/views.py:42-65`. Behavior read endpoints exist in `tracking/views.py:57-84` and `dashboard_api/views.py:214-243`. | [Verified] |
| Duplicated user creation | User accounts are `get_or_create`'d in the registration serializer and **again** in a `post_save` signal. The two paths differ in password behaviour (typed password vs. phone). | `students/serializers.py:83-89`, `students/signals.py:9-21,27` |
| Coupling | `dashboard_api` imports models from every app. `accounts.parent_views` depends on `courses`, `students`, `tracking`. `courses.serializers` lazily imports `payments` to avoid a circular import (`courses/serializers.py:17,24,31`), so `courses` ↔ `payments` is a two-way dependency. | [Verified] |
| Hidden coupling via strings | Parent analytics parses **frontend URL paths** with regex (`/courses/(\d+)/lectures/(\d+)`) out of tracking events (`accounts/parent_views.py:15-16,76-91`). Renaming a frontend route silently breaks backend analytics. Watch time per course uses substring matching `str(course.id) in page` (`:124`), so course 1 also matches `/courses/12`. | [Verified] |
| Domain boundaries | Student identity is split into three unrelated profile tables. Code branches on `student_type` (`accounts/serializers.py:26-39`) and on `hasattr(user, 'student_profile')` (`courses/views.py:32`). Dashboard, stats, and parent features only handle `GeneralSecondaryStudent` (`dashboard_api/views.py:170-210,306-307`). | [Verified] |
| API design | Mixed ViewSets, APIViews, and function views. No versioning (`/api/...`). Inconsistent action verbs (`PATCH .../approve` vs `POST .../approve`). Pagination disabled on most dashboard endpoints (`NoPagination`, `dashboard_api/views.py:32-34`). Error messages are hardcoded Arabic strings. | [Verified] |
| Error handling | No global exception handler. Unvalidated `int()` casts on request data cause HTTP 500 (`courses/views.py:137,146`). Logout swallows all exceptions (`accounts/views.py:33`). | [Verified] |
| Configuration | One `settings.py` for all environments. Insecure defaults: `SECRET_KEY` fallback `:7`, `DEBUG` defaults to True `:8`. No `LOGGING`, throttling, security headers, or `CSRF_TRUSTED_ORIGINS`/`SECURE_PROXY_SSL_HEADER`. | [Verified] |
| Extensibility | Adding a question type, student type, or payment method requires touching backend choices, grader, both SPAs' types, and UI branches with no central registry. That is exactly how the question-type drift (§5.3) happened. | [Verified] |

**Anti-patterns and change-amplification risks**

- **Signals with side effects on auth.** Saving a student silently creates PARENT users with predictable passwords. A developer editing the registration flow would not see this.
- **Choice-string drift across 4 codebases.** The question types are defined in `courses/choices.py`, the grader, the frontend `types/api.ts`, and the dashboard `types/index.ts`, and they already disagree.
- **Analytics derived from UI routes.** See the hidden coupling row above.
- **Documentation drift.** CLAUDE.md lists a `TEACHER` role and says accounts start with `is_active=False`. Neither is true (`accounts/choices.py:1-5`; `students/serializers.py:85`).

**Long-term suitability.** The architecture is suitable for continued single-client development *if* a thin service layer is introduced (registration, grading, access, analytics) and duplicate endpoints are removed. It is not a suitable base for SaaS without the structural changes in §12.

---

## 4. Frontend Engineering Assessment

### 4.1 Student/parent app (`frontend/`)

| Aspect | Assessment | Evidence |
|---|---|---|
| Component architecture | Pages are large and self-contained. `AssessmentPage.tsx` (931 lines) and `ParentDashboard.tsx` (842 lines) mix data fetching, scoring, timers, and presentation. Small auth step components are well decomposed. | [Verified] |
| State management | RTK Query for server state, a small `auth` slice, and `localStorage` for session flags (`refreshToken`, `pendingApproval`, `userType`, `theme`). | `features/auth/authSlice.ts`, `hooks/useLoginForm.ts:27-43` |
| API integration | Good: single `baseApi` with a de-duplicated refresh promise (`services/baseApi.ts:20-57`). Access token kept in memory, refresh token in `localStorage`. | [Verified] |
| Routing | Flat routes with guards. **All pages imported eagerly** (`router/index.tsx:1-19`); only two landing sections are lazy. | [Verified] |
| Authorization in UI | Guards read `localStorage` only (`components/auth/AuthGuard.tsx:4-8`, `ParentGuard.tsx:4-8`). Clearing `pendingApproval` bypasses the "pending" screen, and the backend does not enforce approval either (§7 H-2). | [Verified] |
| Forms/validation | Custom multi-step form hook (`hooks/useRegisterForm.ts`). No schema validation library. Backend is the real validator. | [Verified] |
| Design system | shadcn/ui primitives plus Tailwind v4 `@theme` tokens. Tokens carry **brand names** (`--color-atlantic`, `--color-astral`, `--color-gold`; "gold" is actually silver per comment) (`src/index.css:7-12`). About **130 hard-coded hex colours** in landing, page, and dashboard components. | [Verified] |
| Type safety | `tsc --noEmit` passes. ESLint reports 42 problems, 37 of them in vendored `reactbits` (25× `no-explicit-any`). | [Verified] tooling |
| Duplication | `const API_URL = …` and `mediaUrl()` are re-declared in 5+ files (`AssessmentPage.tsx:11-16`, `LecturePage.tsx`, `ModuleDetail.tsx`, `DocumentPage.tsx`, `lib/format.ts`). | [Verified] |
| Business logic in UI | Client-side scoring duplicates server scoring (`AssessmentPage.tsx:28-58`) and depends on `is_correct` being shipped to the browser. | [Verified] |
| Dead code | Never imported by live code: `CTASection`, `HeroCanvas`, `HyperspeedSection`, `SkillsSection`, `TargetSection`, `VocabSection`, `WhyUsSection`, three nautical icon components, and `lib/tracker.ts`. Transitively dead reactbits: `CircularText`, `Crosshair`, `FallingText`, `Hyperspeed`, `InfiniteMenu`, `ScrollStack`. About 3–4k lines. | [Verified] import-graph scan |
| Performance | Existing build artifacts show `index-*.js` ≈ **768 KB** and a `Ballpit` chunk ≈ **615 KB** (three.js, pulled by `NewYearModal` on the landing page). Login/Register pull `motion`. | `frontend/dist/assets` [Verified, build from 2026-07-22] |
| Accessibility | Not audited at runtime [Runtime]. Static signs: `<html lang="en">` on an Arabic RTL app (`index.html:2`); heavy WebGL/animation without reduced-motion handling visible in the landing components inspected. | [Inferred] |
| Error/loading states | Present in most portal pages via RTK Query flags. An `ErrorBoundary` wraps lazy landing sections only. | [Verified] |

**Question-type incompatibility (UI side).** The student assessment UI renders answer controls only for `CHOICES`, `TRUE_FALSE`, `MULTI_CHOICES`, and `REWRITE` (`AssessmentPage.tsx:300,335,356,412`). The dashboard authors `MCQ`, `MULTI_SELECT`, `TRUE_FALSE`, and `SHORT_ANSWER` (`dashboard/src/pages/exams/ExamsPage.tsx:17-20`). Any MCQ, multi-select, or short-answer question created by staff therefore **renders with no input** for students. [Verified]

### 4.2 Staff dashboard (`dashboard/`)

- It is cleaner than the student app: one RTK Query service per area and typed models (`dashboard/src/types/index.ts`). `CourseEditorPage.tsx` is a 1,588-line monolith.
- Both access **and** refresh tokens live in `localStorage` (`dashboard/src/services/authSlice.ts:6-7,18-19`). The refresh path ignores the rotated refresh token (`services/baseApi.ts:30-34`).
- The superuser checkbox is only *hidden* for non-superusers (`pages/staff/StaffPage.tsx:56`). The backend accepts it from any staff member (§7 M-1).
- The UI language is mixed English and Arabic.

### 4.3 Branding and white-label inventory

| Category | Location | Centralized? |
|---|---|---|
| Brand name/legal name/contact | `frontend/src/constants/siteConfig.ts:4-10` (`SITE_CONFIG`), used by legal pages and footer | ✅ partially |
| Brand name hardcoded elsewhere | 28 occurrences across 15 student-app files (Navbar, Footer, CTA, WhyUs, Vocab, Target, NewYear*, AuthLogo, DashboardHeader/Sidebar, Checkout, Orders, `types/index.ts`) and 3 dashboard files plus `dashboard/index.html` | ❌ |
| HTML title/meta | `frontend/index.html:7-8` ("Captain English … للثانوية العامة") | ❌ |
| Logos/favicons/photos/videos | `frontend/public/{logo*.svg,favicon.svg,logos/*,photos/*,videos/*}` (Big Ben / Dover videos) | ❌ filenames hardcoded in components |
| Colours | Brand-named tokens in `src/index.css:7-12,48-99` plus ~130 inline hex literals | ⚠️ tokens exist, inconsistently used |
| Typography | Google Fonts Noto Sans/Naskh Arabic (`index.html:11`, `index.css:156,188`) | ⚠️ |
| Visual metaphor | Nautical "Captain" concept (helm, anchor, compass icons and copy) baked into landing components | ❌ client-specific |
| Seasonal promo | `NewYearModal`/`NewYearSection` | ❌ client-specific |
| Domain | `awaad-english.com` in `docker-compose.prod.yml:50,63`, `deploy/nginx/*.conf`, `DEPLOY.md` | ❌ |
| Business/locale assumptions | Egyptian phone regex `^01[0-9]{9}$` (`students/serializers.py:16-19`), Egyptian nationality detected by the Arabic string `'مصرية'` (`:13,62`), secondary grades 1–3 (`students/choices.py:3-7`), currency "جنيه" (`courses/models.py:13`), Arabic-only `verbose_name`s and API messages, `LANGUAGE_CODE='ar'`, `TIME_ZONE='Africa/Cairo'` | ❌ |

**Conclusion.** The authenticated portal (courses, lecture, assessment, cart, orders) can be rebranded through a token and config pass of moderate effort. The landing page is a bespoke marketing artifact and should be **replaced per client**, not parameterized. There is no runtime theming or config-loading mechanism today.

---

## 5. Backend Engineering Assessment

### 5.1 Module-by-module

| App | Quality | Key issues |
|---|---|---|
| `accounts` | Small, clear | Logout is a silent no-op (no `token_blacklist` app; verified `RefreshToken` has no `blacklist` attribute) (`views.py:23-34`). No password reset or change. `parent_views.py` loads all events in Python. |
| `students` | Functional but risky | Weak default passwords. Signals create parent accounts with password = phone. `get_or_create` can attach a new profile to an **existing user of another type** (`serializers.py:83-90,128-135,174-181`). Approval endpoints are inconsistent. |
| `courses` | Reasonable model, broken grading | Grader type strings don't match model choices (`views.py:153-164` vs `choices.py:6-11`). Answer key exposed (`serializers.py:35-38`). No server-side time-limit enforcement or attempt limits. N+1 in serializers. |
| `payments` | Best-designed app | `mark_paid` is `@transaction.atomic` and idempotent. `CheckoutView` is atomic, snapshots title and price into `OrderItem`, and excludes free and owned courses. Gaps: no `select_for_update` on cart (double-submit could create two orders) [Runtime], no refunds/revocation workflow, no gateway abstraction. |
| `tracking` | Ingestion has no consumer | Client-supplied `session_id` is trusted for `get_or_create` (`views.py:22-29`), so a user can append to and alter **another user's** session counters. `event_type` not validated against choices (`serializers.py:13`). Unbounded batch and metadata size. |
| `dashboard_api` | Broad coverage, flat RBAC | Any `is_staff` user can create superusers or edit any staff (`serializers.py:41-64`). `make_random_password()` was removed in Django 5.1, so creating staff without a password raises 500 (`serializers.py:53`, verified attribute absent). `avg_session_duration` stat actually averages **idle** seconds (`views.py:311`). Reports aggregate in Python (`:333-372`). |
| `settings_app` | Simple lookups | Duplicated by `dashboard_api`. |
| `core` | Thin | `core/permissions.py::IsAdminUser` is unused (DRF's is used). `field_choices` action exposes FK lookups publicly (`mixins/viewsets.py:55`). |

### 5.2 Cross-cutting

- **Permissions.** These are effectively three tiers: anonymous, authenticated, and `is_staff`. There is no teacher/instructor role, no object-level permissions beyond course licensing, and no use of Django model permissions in the API.
- **Validation.** Done by serializers on registration. Weak on assessment submission and tracking.
- **Transactions.** Used only in `payments`. Registration (user plus profile plus parents plus files) is **not atomic**: an exception after user creation leaves orphan users [Inferred from code: no `transaction.atomic` around `serializer.save()` in `students/views.py:31-40`].
- **Background processing.** None. Everything, including heavy parent analytics, runs synchronously in request.
- **File handling.** Uses `ImageField`/`FileField` with default storage. No size or type limits beyond Pillow decoding and Nginx's 20 MB limit (`deploy/nginx/api.conf:8`). `Document.file` accepts any type.
- **Logging.** No `LOGGING` config and no `logger` usage anywhere. [Verified]
- **API versioning.** None.

### 5.3 Assessment pipeline defect (detail)

| Component | Question types it understands |
|---|---|
| `courses/choices.py:6-11` (model, after migration `0003`) | `MCQ`, `MULTI_SELECT`, `TRUE_FALSE`, `SHORT_ANSWER` |
| `courses/views.py:153-164` (server grader) | `REWRITE`, `CHOICES`, `TRUE_FALSE`, `MULTI_CHOICES` |
| `courses/management/commands/seed_courses.py:77-97` | `CHOICES`, `TRUE_FALSE`, `REWRITE`, `MULTI_CHOICES` |
| `frontend/src/types/api.ts:72`, `AssessmentPage.tsx` | `CHOICES`, `TRUE_FALSE`, `MULTI_CHOICES`, `REWRITE` |
| `dashboard/src/types/index.ts:110`, `ExamsPage.tsx:17-20` | `MCQ`, `MULTI_SELECT`, `TRUE_FALSE`, `SHORT_ANSWER` |
| Local `db.sqlite3` contents | CHOICES 116, MULTI_CHOICES 27, REWRITE 49, TRUE_FALSE 63, **MCQ 3, MULTI_SELECT 2, SHORT_ANSWER 2** |

Consequences:
- Staff-authored MCQ and multi-select questions are **never scored**: `total_scoreable` excludes them, so a quiz of only MCQs returns `score_pct=0.0`.
- Those questions are **unanswerable** in the student UI.
- Seeded data uses values that are not valid model choices, which full-clean validation (e.g. admin edit) would reject.

`makemigrations --check` reports no pending changes, so this is a **code-level** drift, not a missing migration. [Verified]

---

## 6. Database & Data Architecture

### 6.1 Entity model

```mermaid
erDiagram
  User ||--o| GeneralSecondaryStudent : "student_profile"
  User ||--o| IGStudent : "ig_student_profile"
  User ||--o| AdultLearner : "adult_learner_profile"
  GeneralSecondaryStudent }o--|| Nationality : ""
  GeneralSecondaryStudent }o--|| Governorate : ""
  GeneralSecondaryStudent }o--|| EducationSystem : ""
  GeneralSecondaryStudent }o--|| ContactTimeSlot : ""
  AdultLearner }o--|| EnglishLevel : ""
  Course }o--o{ EducationSystem : "education_systems"
  Course }o--o| EnglishLevel : ""
  Course ||--o{ CourseModule : "modules"
  CourseModule ||--o{ CourseModule : "children (parent)"
  CourseModule ||--o{ Lecture : ""
  CourseModule ||--o{ Document : ""
  CourseModule ||--o{ Assessment : ""
  Assessment ||--o{ Question : ""
  Question ||--o{ QuestionChoice : ""
  User ||--o{ AssessmentAttempt : ""
  Assessment ||--o{ AssessmentAttempt : ""
  User ||--o| Cart : ""
  Cart ||--o{ CartItem : ""
  User ||--o{ Order : ""
  Order ||--o{ OrderItem : ""
  User ||--o{ Enrollment : ""
  Course ||--o{ Enrollment : ""
  User ||--o{ BehaviorSession : ""
  BehaviorSession ||--o{ BehaviorEvent : ""
```

Parent ↔ student has **no relation**. It is inferred at query time by matching `User.phone_number` against `father_phone`/`mother_phone` strings (`accounts/parent_views.py:30-32`).

### 6.2 Quality assessment

| Aspect | Finding |
|---|---|
| Normalization | Reasonable for content and commerce. Student identity is **denormalized into three near-duplicate profile tables**: name fields, docs, and approval fields are repeated in `students/models.py:8-140`. |
| Constraints | Good: `Enrollment unique(user, course)`, `CartItem unique(cart, course)`, `Order.reference unique`, `OneToOne` profiles. Missing: no `CheckConstraint`s (e.g. `price >= 0`, child module's `course` = parent's `course`); `question_type` choices not enforced at DB level; no FK between parent and child. |
| Indexing | Only `BehaviorEvent` declares indexes (`tracking/models.py:71-75`). Missing for frequent filters: `BehaviorSession(user, started_at)`, `AssessmentAttempt(user, submitted_at)`, `Order(status, created_at)`, `GeneralSecondaryStudent(father_phone)`, `(mother_phone)` (the parent lookup does an unindexed OR scan). |
| Migrations | Small, linear, generated (622 lines). `0003` changed choices without a data migration for existing rows, which is the root of §5.3. |
| Integrity risks | Registration non-atomic. Admin bulk approval uses `queryset.update` (`students/admin.py:13-15`), bypassing signals (acceptable). `OrderItem.course` is `SET_NULL` while `Enrollment.course` is `CASCADE`, so deleting a course silently deletes licenses that customers paid for. |
| Soft deletion | `is_active` flags on content and lookups (filtering only). No soft delete on users, orders, or attempts. |
| Auditability | Only `approved_by`/`approved_at` and `Order.paid_at`. No audit log of staff actions (license grants, price changes, staff creation). Django admin `LogEntry` covers admin-site edits only, not dashboard API edits. |
| Data ownership | Implicit via `user` FKs. No owner/author on content. No organization concept. |
| N+1 queries | See §10. |
| Data retention / PII | Stores minors' national IDs, birth certificates, and passports with no retention policy. Behavior events capture copied text (`tracker.ts:115-117`) and click text. |

### 6.3 Schema changes required for multiple independent LMS customers

These are tenancy boundaries derived from actual aggregates, not "tenant_id everywhere":

| Aggregate root | Tenant scoping | Children that inherit scope via FK |
|---|---|---|
| `User` (identity) | **Must become tenant-scoped.** `phone_number` is `unique=True` globally and is the `USERNAME_FIELD` (`accounts/models.py:8,17`), so the same person cannot exist in two schools. Requires a composite unique `(tenant, phone_number)` and a custom auth backend, or schema-per-tenant. | Profiles, Cart, Orders, Enrollments, Attempts, BehaviorSessions/Events |
| `Course` | Tenant FK | Modules → Lectures/Documents/Assessments → Questions → Choices |
| Lookup tables | `EducationSystem`, `EnglishLevel`, `ContactTimeSlot`: tenant-specific. `Nationality`, `Governorate`: could stay global reference data. | |
| `Order`, `Enrollment`, `BehaviorEvent` | Inherit via `user`, but **denormalize `tenant_id`** for indexing, reporting, and RLS on high-volume tables | |
| Media files | Path prefix per tenant plus private storage | |
| New entities | `Tenant` (domain, branding, locale, feature flags, payment config), `TenantMembership`/roles, `Plan`/`Subscription`, `AuditLog` | |

---

## 7. Security Assessment

Severity is based on static evidence. "Exploitability" assumes the production config matches the repository.

### Critical

**C-1. Parent accounts created with password equal to their phone number.** [Verified]
- *Evidence:*
  - `students/signals.py:9-21` creates users with `user.set_password(phone)`.
  - `:32-33` calls it for `father_phone` and `mother_phone` on every school-student registration, with `is_active=True`.
  - `parent_views.py:24-35,197-219` returns the child's full name, personal phone, school, governorate, activity, and **full exam answers**.
  - There is no throttling (`settings.py:100-114`).
- *Impact:* Account takeover of every parent account and disclosure of minors' personal and academic data. The local DB has 12 PARENT users created this way.
- *Exploitability:* Trivial. Any party who knows a parent's phone number (often on school forms or WhatsApp groups) can log in at `/api/auth/login/`.
- *Remediation:*
  - Never set a predictable password. Create parents as unusable-password accounts and onboard them via OTP/SMS or invite link.
  - Force-reset all existing PARENT passwords.
  - Model parent ↔ student as an explicit, verified relation.

**C-2. All uploaded media publicly served without authorization.** [Verified config; Runtime for URL discovery]
- *Evidence:* `deploy/nginx/api.conf:16-18` serves `/media/` by `alias` with no auth. Uploads include:
  - `student_docs/national_ids|birth_certificates|passports|residence|nationality` (`students/models.py:34-40`);
  - paid `courses/lectures/` videos and `courses/documents/` (`courses/models.py:75,92`).
- *Impact:* Exposure of minors' identity documents. Paid content is freely downloadable once a URL is known, so `HasCourseAccess` protects only metadata.
- *Exploitability:* Requires the URL. Filenames are the uploader's original names (e.g. `IMG_….jpg`), so they are partially guessable. URLs leak via browser history, shared links, and staff screenshots. No directory listing (Nginx default).
- *Remediation:*
  - Move identity docs to private storage, served only to staff via authenticated, short-lived signed URLs or `X-Accel-Redirect`.
  - Serve paid content via access-checked `X-Accel-Redirect` or signed CDN URLs.
  - Randomize stored filenames (UUID `upload_to`).

### High

**H-1. Assessment answer key exposed to students.** [Verified]
- *Evidence:* `courses/serializers.py:35-38` includes `is_correct`, nested into `AssessmentSerializer` served by `/api/courses/{c}/assessments/{id}/` (`courses/views.py:97-108`). The frontend reads it (`AssessmentPage.tsx:39,43`).
- *Impact:* Every exam and quiz can be read before answering. Assessment results are meaningless as evidence of learning.
- *Remediation:* Use a separate student serializer without `is_correct`. Return correctness only in the submission response, after submit.

**H-2. Student approval not enforced server-side.** [Verified]
- *Evidence:*
  - Registration creates users with `is_active=True` (`students/serializers.py:85,130,176`).
  - No backend code checks `is_approved` for access (grep shows it is read only in the `/me` serializer, dashboard filters, and the parent view).
  - The gate is `localStorage.pendingApproval` (`frontend/src/components/auth/AuthGuard.tsx:5-8`).
- *Impact:* Unapproved or unverified registrants access all free content and can place orders. The business control described in the PRD (§4.2 "account created as inactive") does not exist.
- *Remediation:* Add a DRF permission `IsApprovedStudent` on all student content and commerce endpoints, or keep `is_active=False` until approval.

**H-3. Weak and default student passwords.** [Verified]
- *Evidence:*
  - `students/serializers.py:22-31`: if the password is blank, password = phone number.
  - `min_length=4` (`:38,110,152`).
  - Django's `AUTH_PASSWORD_VALIDATORS` are **not** invoked (no `validate_password` call).
- *Impact:* Credential stuffing and guessing of student accounts, amplified by no rate limiting (M-3).
- *Remediation:* Require a password and call `validate_password`. Add OTP-based phone verification.

**H-4. Secrets, credentials and personal data committed to git.** [Verified]
- *Evidence:*
  - `backend/.env` is tracked. `manage.py check --deploy` flags its `SECRET_KEY` as weak or auto-generated (W009). The value is not reproduced here.
  - `backend/db.sqlite3` is tracked: 29 users, including 3 ADMIN, with password hashes, and 1,175 behavior events.
  - `backend/media/student_docs/...` is tracked.
  - `seed_admin` hardcodes an admin phone and password (`accounts/management/commands/seed_admin.py:11-12`).
  - `settings.py:7-8` falls back to an insecure key and `DEBUG=True` if env vars are missing.
  - `.dockerignore` does not exclude `backend/.env` or `backend/media`, so they are copied into images (`docker/backend/Dockerfile.prod:12`).
- *Impact:* Anyone with repo access (contractors, a future buyer, a leaked PAT) gets signing keys and user data. A key reused in production would allow JWT forgery [Runtime: depends on whether prod uses `.env.prod` with a distinct key, which DEPLOY.md instructs].
- *Remediation:*
  - Rotate keys.
  - `git rm --cached` these files and purge them from history (`git filter-repo`).
  - Fail fast when `SECRET_KEY` is missing and default `DEBUG=False`.
  - Delete `seed_admin` or gate it to DEBUG.

### Medium

**M-1. Staff privilege escalation; flat RBAC.** [Verified]
- *Evidence:* `dashboard_api/serializers.py:41-48` exposes writable `is_superuser`, `is_staff`, and `is_active`. `StaffUserViewSet` allows any `is_staff` to create, update, or delete (`dashboard_api/views.py:69-77`). The UI hides the toggle only for non-superusers (`dashboard/src/pages/staff/StaffPage.tsx:56`).
- *Impact:* Any staff member (e.g. a content editor) can make themselves superuser, gaining Django admin with full DB control.
- *Remediation:* Restrict staff management to superusers. Introduce roles (content editor, sales/approver, admin).

**M-2. Logout does not revoke tokens; long-lived tokens in `localStorage`.** [Verified]
- *Evidence:* `rest_framework_simplejwt.token_blacklist` is not in `INSTALLED_APPS` (`settings.py:11-32`). `RefreshToken.blacklist` does not exist at runtime, and the `AttributeError` is swallowed (`accounts/views.py:27-34`). Refresh lifetime is 30 days. The dashboard stores access and refresh in `localStorage` (`dashboard/src/services/authSlice.ts:6-7`). No CSP header is configured.
- *Impact:* Stolen tokens cannot be revoked. "Logout" is cosmetic. The PRD claim "Token blacklisting on the server" is false.
- *Remediation:* Install the blacklist app and set `BLACKLIST_AFTER_ROTATION`. Shorten access TTL (5–15 min). Consider httpOnly refresh cookies. Add a CSP.

**M-3. No rate limiting or abuse controls.** [Verified]
- *Evidence:* No `DEFAULT_THROTTLE_CLASSES` (`settings.py:100-114`) and no Nginx `limit_req`.
- *Impact:* Login brute force (made worse by C-1 and H-3). Anonymous registration spam with up to 5 × 20 MB image uploads per request fills the disk. Tracking endpoint floods.
- *Remediation:* DRF scoped throttles on login, registration, and tracking. Nginx `limit_req`. Upload size and type limits.

**M-4. Registration can attach profiles to existing accounts of other types.** [Verified]
- *Evidence:* `get_or_create(phone_number=…)` returns an existing user (e.g. an auto-created PARENT or an existing student) and attaches a new profile to it without setting a password (`students/serializers.py:83-90,128-135,174-181`).
- *Impact:* Account/profile confusion. A parent account can end up with a student profile. `UserSerializer.get_is_approved` returns inconsistent results. Data-integrity, not takeover.
- *Remediation:* Reject registration when the phone already exists. Wrap registration in `transaction.atomic`.

**M-5. Transport and cookie hardening absent.** [Verified via `check --deploy`]
- *Evidence:* No `SECURE_HSTS_SECONDS`, `SECURE_SSL_REDIRECT`, `SESSION_COOKIE_SECURE`, `CSRF_COOKIE_SECURE`, `SECURE_PROXY_SSL_HEADER`, or `CSRF_TRUSTED_ORIGINS`. Django admin behind a TLS-terminating proxy may fail CSRF origin checks or treat requests as HTTP [Runtime].
- *Remediation:* Add a production settings module with these values.

**M-6. Tracking endpoint trusts client session IDs.** [Verified]
- *Evidence:* `tracking/views.py:22-52` uses `get_or_create(session_id=<client value>)` and then mutates the session (`total_idle_seconds`, `page_views`, `ended_at`) even if it belongs to another user. No size limits.
- *Impact:* A user can corrupt other users' analytics. Storage abuse.
- *Remediation:* Scope by `(session_id, user)`. Validate `event_type` against choices. Cap batch and metadata size.

### Low

- **L-1.** Unvalidated `int()` on `duration_seconds` and choice IDs causes HTTP 500 (`courses/views.py:137,146`).
- **L-2.** `CORS_ALLOW_ALL_ORIGINS = True` (`settings.py:125`). Low impact with bearer tokens, but tighten it.
- **L-3.** Public `field_choices` actions enumerate lookup data (`core/mixins/viewsets.py:55`; `students/views.py:25-28`). The data is non-sensitive.
- **L-4.** `Document.file` accepts arbitrary types (staff-only upload). HTML or SVG served from the API origin would be a stored-XSS vector on that origin. Impact is limited because tokens live on other origins.
- **L-5.** Containers run as root. Migrations run on every container start (`docker/backend/Dockerfile.prod:18`).

### Informational

- **I-1.** No SQL injection risk found: ORM only, no raw SQL. No `dangerouslySetInnerHTML` or `eval` in app code (grep). YouTube and Vimeo embeds are built from regex-extracted IDs (`LecturePage.tsx:14-45`), which is safe.
- **I-2.** Password hashing uses Django defaults (PBKDF2). Acceptable.
- **I-3.** The tracking design (copied text, DevTools detection, right-click, click text on minors) has privacy and regulatory implications (e.g. Egypt's Personal Data Protection Law No. 151/2020). Get legal review before enabling it.
- **I-4.** `DEPLOY.md` publishes the VPS IP address and repository owner. This is low sensitivity but unnecessary.
- **I-5.** Dependency CVEs were **not** assessed (no `pip-audit`/`npm audit` run). The pinned backend versions are recent. Frontend uses caret ranges, and the frontend Docker build copies only `package.json` and not the lockfile (`docker/frontend/Dockerfile.prod:6-7`), so builds are **not reproducible**.

---

## 8. LMS Domain Assessment

| Feature | Status | Evidence / notes |
|---|---|---|
| Students (3 tracks) | **Partially implemented** | Registration for all 3 tracks. Dashboard manages only `GeneralSecondaryStudent` (`dashboard_api/views.py:170-210`). No profile edit or password reset for students. |
| Teachers/instructors | **Missing** | No role (`accounts/choices.py:1-5`). CLAUDE.md's "TEACHER" is stale. |
| Administrators | **Basic** | Single `is_staff` tier plus Django admin. Escalation issue M-1. |
| Parents | **Partially implemented** | Dashboard exists, but linkage is phone-string matching, credentials are insecure (C-1), and most metrics depend on unwired tracking. |
| Courses | **Fully implemented (basic)** | CRUD, thumbnail, price, education-system targeting, English level, ordering. |
| Lessons/lectures | **Fully implemented (basic)** | URL (YouTube/Vimeo) or uploaded MP4. No transcoding, DRM, or streaming. |
| Learning materials | **Fully implemented (basic)** | `Document` files. Public media exposure (C-2). |
| Module hierarchy | **Implemented** | Self-referencing tree. Serializer recursion adds N+1. Sub-module retrieve endpoint filters `parent=None`, so sub-modules 404 on the detail route (`courses/views.py:51-53`) [Verified code; Runtime UX impact]. |
| Enrollments/licensing | **Fully implemented** | `Enrollment` plus `has_course_access`. Admin and manual grant. |
| Classes/groups/cohorts | **Missing** | |
| Attendance | **Missing** (PRD mentions "attendance" for parents; no model) | |
| Assignments (submitted work) | **Missing** | |
| Exams and quizzes | **Partially implemented / defective** | Engine exists, but has the type drift (§5.3), answer-key leak (H-1), no server-side time limit, unlimited attempts, and no manual grading of free-text answers. |
| Question bank | **Basic** | Questions belong to one assessment. No reusable bank, tagging, or randomization. |
| Grades/gradebook | **Basic** | `AssessmentAttempt` stores the score. No gradebook or teacher review. |
| Progress tracking | **Placeholder** | Derived from tracking events, which are never emitted (tracker not initialized). No `LectureProgress` model. |
| Certificates | **Missing** | |
| Notifications (email/SMS/push) | **Missing** | |
| Messaging | **Missing** | |
| Scheduling/live classes | **Missing** | Only "preferred contact day/time" fields. |
| Payments | **Placeholder / manual** | Cart → Order → manual approval. "Dummy" methods. No gateway, refunds, or invoices. |
| Subscriptions | **Missing** | |
| Reports/analytics | **Partially implemented** | Stats, orders, and revenue are real. Behavior, idle, watch-time, and exam-time reports depend on tracking data that only `seed_behavior` produces. |
| Behavior tracking | **Implemented backend, not wired frontend** | `initTracker` has no callers. `sendBeacon` cannot send an `Authorization` header (`tracker.ts:156-159`), so session-end would always 401. |
| AI / speaking assessment | **Missing** | |
| Legal pages | **Implemented** | Terms and return policy driven partly by `SITE_CONFIG`. |

---

## 9. Code Quality & Maintainability

| Aspect | Finding |
|---|---|
| Naming/organization | Consistent Django conventions. Arabic `verbose_name`s throughout. Clear file layout. |
| Complexity hot-spots | `dashboard/src/pages/courses/CourseEditorPage.tsx` (1,588), `frontend/.../AssessmentPage.tsx` (931), `ParentDashboard.tsx` (842), `accounts/parent_views.py::_student_analytics` (~180 lines), vendored `reactbits` (Hyperspeed 1,315; InfiniteMenu 1,194; Ballpit 984). |
| Duplication | Three near-identical student models, serializers, viewsets, and admin classes. Duplicate endpoint families (§3). `mediaUrl`/`API_URL` re-declared. Client and server scoring. |
| Type safety | Frontend strict TS passes. Backend has no type hints or mypy. API types are hand-maintained in two SPAs with no OpenAPI generation, which is why types already drift. |
| Documentation | PRD and CLAUDE.md contradict code on inactive-on-register, token blacklisting, TEACHER role, and "unlimited depth" modules (UI handles 2–3 levels of prefetch). |
| **Testing** | **Zero tests.** Five `tests.py` files contain only the Django stub (3 lines each). No frontend test runner configured. No `conftest`/pytest. A Postman collection exists (`backend/captain_english_postman_collection.json`) but is not automated. |
| Critical untested paths | Registration and user creation, login, access control (`has_course_access`), grading, checkout and `mark_paid`, parent data scoping, staff permissions. |
| Dependency management | Backend pinned. `requirements.txt` includes transitive packages (`certifi`, `urllib3`…), mixing direct and transitive dependencies. Frontend uses caret ranges and the Docker build ignores the lockfile. |
| Repo hygiene | 102 `__pycache__` files, `.DS_Store`, `db.sqlite3`, `.env`, `media/`, `.vscode` cache, and `.claude/skills` are tracked. `.gitignore` at root contains only `/.env`. |
| Technical debt | Moderate in volume, high in risk (security and assessment correctness). |

---

## 10. Performance & Scalability

All items are **theoretical/static** findings. No load tests were run.

| Area | Issue | Evidence | Scale impact |
|---|---|---|---|
| Course list | ~6 queries per course (`has_access`, `is_enrolled`, `in_cart`, `modules.count`, `top_module_count`, `modules_preview`) | `courses/serializers.py:16-32,129-158` | ~120 queries per page of 20. Fine at 50 courses, poor under concurrency. |
| Module tree | `get_children` runs a fresh filtered query per node, defeating the prefetch in the view. `*.count` per node. | `courses/serializers.py:83-97` vs `courses/views.py:45-55` | O(nodes) queries per course page |
| Parent dashboard | Loads **all** sessions and events per child into Python. Per-module `.filter().count()` loop. | `accounts/parent_views.py:44-65,115-119` | Grows linearly with tracking volume. Will time out once tracking is enabled (scroll events fire on every scroll). |
| Reports | Python-side aggregation over all events | `dashboard_api/views.py:333-372` | Unbounded memory |
| Unpaginated admin lists | `NoPagination` on courses, questions, orders, enrollments | `dashboard_api/views.py:32-34` | Large payloads at thousands of orders |
| Tracking writes | Every scroll and click produces a row. Bulk insert per flush is fine, but there is no sampling or retention. | `frontend/src/lib/tracker.ts:97-109` | Table growth of millions of rows/month per few thousand students [Inferred] |
| Media | Local disk, no CDN, MP4 served by Nginx from VPS disk | `deploy/nginx/api.conf:16-18` | Bandwidth and disk are the first bottleneck for video at scale |
| App server | 3 sync gunicorn workers, single VPS, no cache | `docker/backend/Dockerfile.prod:18` | Roughly tens of concurrent requests. Heavy views block workers. |
| Frontend bundle | ~768 KB main JS, ~615 KB three.js chunk on landing, eager route imports | `frontend/dist/assets`, `router/index.tsx:1-19` | Slow first load on mobile in Egypt (target audience) |

**Growth assessment.** One client with a few hundred active students is fine on this setup. Thousands of students per client is feasible after query fixes, pagination, a cache, object storage + CDN for media, and moving analytics to pre-aggregated tables or async jobs. Multiple clients on shared infrastructure requires all of the above plus tenancy.

---

## 11. Client Reusability & White-Label Assessment

### A. Reusable without modification
- `payments` app (cart, order, enrollment, access helper), aside from adding a gateway abstraction.
- Content model (`Course`/`CourseModule`/`Lecture`/`Document`/`Assessment`/`Question`/`QuestionChoice`/`AssessmentAttempt`), after the grading fix.
- RTK Query base layer (`frontend/src/services/baseApi.ts`), shadcn `components/ui`.
- Docker/Compose topology (parameterize the domain).
- Staff dashboard pages for orders, enrollments, courses, and exams (after fixes).

### B. Configurable (needs a config pass)
- Brand name, legal name, and contact: already in `SITE_CONFIG`, extend to all 15+ files.
- Colours and typography: consolidate into the existing `@theme` tokens with neutral names (`--brand-primary`, …) and remove ~130 hex literals.
- Logos, favicons, and HTML meta: move to config- or env-driven assets.
- Domain/API URL: already `VITE_API_URL`. Remove hardcoded domains from compose and Nginx (template them).
- Lookup data (education systems, levels, governorates): already DB-driven via seeders and dashboard.
- Course targeting by education system and price: data-driven.

### C. Client-specific (tightly coupled to Captain English)
- Entire landing page (`components/landing/*`, `components/reactbits/*`, `public/videos`, `public/photos`): nautical brand concept, New Year promo, Egyptian secondary-school copy.
- Egyptian business rules: phone regex, `'مصرية'` nationality string, secondary grades 1–3, three student tracks with Egyptian document requirements, Cairo timezone, EGP currency label.
- Arabic-only backend messages and labels (no i18n via `gettext`).
- Seeded course content (`seed_courses.py`, `seed_comprehension.py`).

### D. Requires refactoring before reuse
- **Identity and registration:** remove phone-as-password, add OTP or verification, unify the three profile models (base `StudentProfile` plus a type-specific extension or JSON "extra fields" driven by config), and make an explicit parent link.
- **Assessment engine:** single source of truth for question types, server-only answer keys, and a manual-grading path.
- **RBAC:** roles beyond `is_staff`. Add instructor if the new client needs it.
- **Media storage:** private and signed.
- **Payments:** pluggable gateway interface (e.g. Paymob/Fawry for Egypt; Stripe elsewhere).
- **Notifications:** none exist. New clients will expect email/SMS/WhatsApp for approvals and purchases.

### Customization matrix

| Concern | Today | Needed for white-label |
|---|---|---|
| Branding/logo | Hardcoded + partial `SITE_CONFIG` | Build-time or runtime brand config |
| Themes/colours | Brand-named tokens + literals | Neutral tokens, config file |
| Typography | Fixed Arabic fonts | Configurable font stack |
| Content/copy | Hardcoded JSX | CMS-light (DB settings) or per-client landing repo |
| Email/notification templates | None | Templated, per-client |
| Business rules | Code constants | Settings/config (phone regex, required docs, grades) |
| Roles & permissions | `is_staff` only | Role table |
| Feature availability | None (parent dashboard, tracking, cart always on) | Feature flags |
| Domain/URL | Hardcoded in compose/Nginx | Templated deploy config |
| Payments | Dummy | Provider interface + per-client credentials |
| Integrations | YouTube/Vimeo parsing | Fine as-is |

### Practical white-label strategy
1. **Monorepo + per-client config package.** Keep one codebase. Add `clients/<slug>/` holding `brand.json` (name, colours, fonts, contact), assets, landing page component (or a generic landing template), and deploy env templates. Vite resolves `@client/*` at build time via an env var.
2. **Backend `ClientSettings` singleton** (DB row or settings module) for business rules: phone regex, required documents per track, currency, timezone, enabled student tracks, and feature flags.
3. **Generic default landing page.** Make Captain English's landing one client-specific override.
4. **Per-client deploy** via templated Compose/Nginx (or Ansible). Separate DB, media bucket, and secrets per client.

---

## 12. Multi-Tenant SaaS Readiness

### 12.1 Readiness checklist

| Requirement | Status | Evidence |
|---|---|---|
| Tenant identification (domain/subdomain/header) | ❌ None | No tenant model or middleware |
| Tenant isolation in queries | ❌ None | e.g. `DashboardCourseViewSet.queryset = Course.objects.all()` (`dashboard_api/views.py:84`); `GeneralSecondaryStudent.objects.count()` (`:306`) |
| Data ownership | ❌ User-level only | |
| Cross-tenant auth | ❌ Global unique `phone_number` login (`accounts/models.py:8,17`) | |
| Tenant-aware authorization | ❌ `is_staff` is global; staff of one school would administer all | |
| Tenant config/branding/domains | ❌ | §11 |
| Feature flags | ❌ | |
| Subscription/billing (platform-level) | ❌ | `payments` is student→school commerce, not school→platform billing |
| Usage limits/quotas | ❌ | |
| Tenant-specific integrations (payment keys, SMS) | ❌ | |
| Background jobs w/ tenant context | ❌ No job system | |
| File/media isolation | ❌ Single public `media/` tree | |
| Database isolation | ❌ | |
| Audit logging | ❌ | |
| Platform super-admin vs tenant admin | ❌ | |
| Cross-tenant leakage risk if naïvely added | **High.** Dozens of unscoped `objects.all()`/`filter()` calls, Django admin, lookup endpoints, signals, reports, and **zero tests** to catch leaks | |

### 12.2 Tenancy model comparison (for this codebase)

| Criterion | 1. Shared DB, shared schema (`tenant_id` + scoped managers, optionally Postgres RLS) | 2. Shared DB, schema-per-tenant (e.g. `django-tenants`) | 3. Database per tenant |
|---|---|---|---|
| Code changes needed | **Large.** Every queryset, admin, serializer validation, unique constraint (`phone_number`), and signal must become tenant-aware. | **Small–moderate.** Queries stay unchanged; middleware sets `search_path` by domain. Shared vs tenant apps must be split. | Moderate (DB router per request), similar to separate deployments |
| Leakage risk given no tests | Highest (one missed filter leaks data). RLS mitigates. | Low (isolation by schema) | Lowest |
| Identity (`phone_number` unique) | Must change to `(tenant, phone)` + custom auth backend | Naturally per-tenant (users table per schema) | Naturally per-tenant |
| Ops complexity | Lowest (one migration run) | Medium (migrations × N schemas; fine for tens–low hundreds of tenants) | Highest (N DBs, backups, connections) |
| Cross-tenant analytics/platform admin | Easiest | Moderate (public schema + per-schema queries) | Hardest |
| Scale ceiling (tenants) | Thousands+ | ~hundreds comfortably | Tens (cost/ops) |
| Fit for "educational businesses, each with thousands of students" | Good long-term | **Best near-term fit** | Only for premium/enterprise isolation |

**Recommendation.** If and when SaaS is pursued, use **schema-per-tenant (option 2)**. The codebase has no tenant scoping anywhere, a globally unique username field, signals and admin that would all need auditing, and no tests. Schema isolation removes most of the leakage surface for the least code change, and the expected tenant count (tens, not thousands of tiny schools) is well within its operating range. Reserve option 1 (with Postgres RLS) for a later consolidation if the business moves to many small self-serve tenants. Offer option 3 only as a premium isolation tier, which is essentially the separate-instance model.

### 12.3 Deployment models are not equivalent

| Model | What it means here | Effort from today* |
|---|---|---|
| **Multi-client via separate instances** | Same code, one full stack (DB, media, domain, secrets) per client; per-client branding at build time | **6–9 engineer-weeks** (Roadmap A) |
| **White-label LMS** | One codebase with formal brand/config/feature-flag system, templated deploys, generic landing, notifications, payment abstraction; still separate instances | **+8–12 weeks** on top of A (Roadmap B) |
| **True multi-tenant SaaS** | One platform serving many tenants: tenant resolution, isolation, tenant admin RBAC, platform billing, quotas, private object storage, async jobs, observability, isolation tests | **+5–8 months for 2–3 engineers** on top of B (Roadmap C) |

\*Assumptions in §15.

---

## 13. DevOps & Production Readiness

| Item | Status | Evidence |
|---|---|---|
| Docker | ✅ Dev + prod Dockerfiles and Compose. ⚠️ root user, migrate-on-start, frontend build ignores lockfile, `.env` and media baked into the backend image | `docker/*`, `.dockerignore` |
| CI/CD | ❌ None (manual `git pull && docker compose up --build`) | `DEPLOY.md` "Redeploying" |
| Environment separation | ⚠️ Single settings module; env-var driven; no staging | `settings.py` |
| Secrets management | ❌ Plain `.env` files on VPS; dev `.env` committed | §7 H-4 |
| DB backups | ❌ None documented or scripted | `DEPLOY.md` |
| Media backups | ❌ None (host directory only) | |
| Logging | ❌ No `LOGGING`; gunicorn stdout only | |
| Error tracking | ❌ None (no Sentry etc.) | |
| Monitoring/alerting | ❌ None | |
| Health checks | ⚠️ Postgres only; no Django or frontend health check | `docker-compose.prod.yml:14-18` |
| Static/media serving | ✅ Nginx serves static. ❌ media is public. | `deploy/nginx/api.conf` |
| TLS | ✅ Certbot (host). ❌ Django HTTPS settings absent. | `DEPLOY.md` §8 |
| Zero-downtime deploys | ❌ Acknowledged in DEPLOY.md | |
| Disaster recovery | ❌ Single VPS, no backups, no restore runbook | |
| Infrastructure as code | ⚠️ Compose + Nginx files only; manual server setup | |

**Missing production essentials:**
- automated DB and media backups with tested restore;
- error tracking;
- structured logging;
- CI running lint, type-check, and tests;
- a production settings module;
- private media;
- rate limiting;
- removal of secrets from git.

---

## 14. Technical Debt Register

Effort is in engineer-days (d) for one mid-to-senior engineer familiar with Django/React.

### Must fix before reuse

| Issue | Location | Severity | Impact | Recommended action | Effort |
|---|---|---|---|---|---|
| Parent password = phone; auto-created parent users | `students/signals.py:9-33` | Critical | Account takeover, minors' data exposure | Unusable passwords + OTP/invite onboarding; reset existing; explicit parent link model | 4–6 d |
| Public media incl. ID docs and paid content | `deploy/nginx/api.conf:16-18`, `students/models.py:34-40` | Critical | PII leak, content piracy | Private storage + `X-Accel-Redirect`/signed URLs; UUID filenames; migrate existing files | 4–6 d |
| Question-type drift; MCQ/multi-select unscored and unanswerable | `courses/views.py:153-164`, `courses/choices.py`, `AssessmentPage.tsx`, `ExamsPage.tsx`, seeders | Critical (functional) | Core LMS feature broken | Pick one vocabulary, data migration for existing rows, single shared enum, tests | 2–3 d |
| Answer key exposed | `courses/serializers.py:35-38` | High | Assessment integrity | Student serializer without `is_correct`; return correctness post-submit | 1–2 d |
| Approval not enforced server-side | `courses/views.py`, `payments/views.py`, `AuthGuard.tsx` | High | Business control bypass | `IsApprovedStudent` permission or `is_active=False` until approval | 1–2 d |
| Weak/default student passwords | `students/serializers.py:22-38` | High | Account guessing | Required password + `validate_password` | 0.5 d |
| Secrets/DB/PII in git; insecure defaults | `backend/.env`, `db.sqlite3`, `media/`, `settings.py:7-8`, `seed_admin.py` | High | Key compromise, data leak | Rotate, untrack, purge history, fail-fast settings | 1–2 d |
| No rate limiting | `settings.py:100-114` | Medium | Brute force, upload DoS | DRF throttles + Nginx `limit_req` + upload limits | 1 d |
| Staff can grant superuser | `dashboard_api/serializers.py:41-48` | Medium | Privilege escalation | Superuser-only staff mgmt; roles | 1–2 d |
| Logout doesn't revoke; 30-day refresh | `settings.py:11-32,116-123`, `accounts/views.py:23-34` | Medium | Unrevocable sessions | Blacklist app; shorter TTLs | 0.5–1 d |
| Prod HTTPS/proxy settings absent | `settings.py` | Medium | Cookie/CSRF/TLS gaps | Production settings module | 0.5 d |
| No tests on critical flows | all `tests.py` | High (risk multiplier) | Every fix above can regress | Pytest + factories; tests for auth, access, grading, checkout, parent scoping | 6–10 d |
| No backups | infra | High | Data loss | Nightly `pg_dump` + media sync off-box + restore drill | 1–2 d |

### Should fix soon

| Issue | Location | Severity | Impact | Recommended action | Effort |
|---|---|---|---|---|---|
| Tracker never initialized; analytics fed only by seeds | `frontend/src/lib/tracker.ts:196`; `parent_views.py` | Medium | Parent/staff analytics are empty or misleading | Decide: wire it (with privacy review, auth-capable beacon) or replace with explicit `LectureProgress` model | 3–5 d |
| Non-atomic registration; cross-type profile attach | `students/serializers.py`, `students/views.py:31-40` | Medium | Orphan users, confused accounts | `transaction.atomic`; reject existing phone; single creation path (drop signal) | 1–2 d |
| Duplicate endpoint families with divergent semantics | `students/views.py` vs `dashboard_api/views.py`; `settings_app` vs `dashboard_api`; `tracking` vs `dashboard_api` | Medium | Inconsistent behaviour | Remove legacy endpoints | 1–2 d |
| Dashboard ignores IG/Adult students | `dashboard_api/views.py:170-210,306` | Medium | Two tracks unmanageable outside Django admin | Unified student profile or polymorphic list | 3–5 d |
| N+1 in course list and module tree | `courses/serializers.py` | Medium | Latency under load | Annotations, `Prefetch` with filtered querysets, prefetched user enrollment/cart sets | 1–2 d |
| Parent analytics in Python | `accounts/parent_views.py` | Medium | Timeouts at volume | DB aggregation / pre-aggregated tables | 2–3 d |
| Enrollment `CASCADE` on course delete | `payments/models.py:22-25` | Medium | Paid licenses vanish | `PROTECT` + soft-delete courses | 0.5 d |
| Staff creation crash without password | `dashboard_api/serializers.py:53` | Low | 500 error | Use `secrets.token_urlsafe` | 0.1 d |
| Mislabelled stats metric | `dashboard_api/views.py:311` | Low | Wrong KPI | Compute from `ended_at - started_at` | 0.25 d |
| Tracking session spoofing/unbounded input | `tracking/views.py:22-52` | Medium | Data corruption, storage abuse | Scope by user, validate, cap | 0.5–1 d |
| No logging/error tracking | `settings.py` | Medium | Blind operations | `LOGGING` + Sentry | 1 d |
| No CI | repo | Medium | Regressions ship | GitHub Actions: lint, tsc, pytest, build | 1–2 d |
| Frontend Docker build ignores lockfile | `docker/frontend/Dockerfile.prod:6-7` | Low | Non-reproducible builds | Copy lockfile, `npm ci` | 0.1 d |

### Can defer

| Issue | Location | Severity | Recommended action | Effort |
|---|---|---|---|---|
| Dead landing sections & reactbits (~3–4k lines) | `frontend/src/components/landing/*`, `reactbits/*` | Low | Delete | 0.5 d |
| Large monolithic pages | `CourseEditorPage.tsx`, `AssessmentPage.tsx`, `ParentDashboard.tsx` | Low | Split into components/hooks | 3–5 d |
| Hand-maintained API types in 2 SPAs | `frontend/src/types/api.ts`, `dashboard/src/types/index.ts` | Low | Generate from OpenAPI (drf-spectacular) | 2–3 d |
| Bundle size / eager routes | `router/index.tsx`, landing | Low | Route-level `lazy()`, drop three.js from landing modal | 1–2 d |
| Repo hygiene (`__pycache__`, `.DS_Store`, `.vscode`) | repo | Low | Proper `.gitignore` | 0.25 d |
| Docs drift | `PRD.md`, `CLAUDE.md` | Low | Update | 0.5 d |

### Optional improvements
- API versioning (`/api/v1/`).
- Pagination on dashboard lists.
- Indexes listed in §6.2.
- `lang="ar"` on the student app.
- Reduced-motion support.
- Backend type hints and mypy.

---

## 15. Recommended Implementation Roadmaps

**Assumptions for all estimates:**
- One senior full-stack engineer = 1 FTE. Days are focused engineering days.
- Estimates include writing tests for touched code, and exclude design, copywriting, client meetings, and content migration.
- The new client's needs are similar: Arabic/RTL, Egyptian market, same 3 student tracks. Different markets, languages, or tracks add 1–3 weeks.
- Ranges reflect uncertainty. No runtime profiling was done.

### Roadmap A: Reuse for another client (separate deployment)

| Phase | Work | Modules | Effort |
|---|---|---|---|
| A1. Security baseline | C-1, C-2, H-1…H-4, M-1…M-5 from §14 | `students`, `accounts`, `courses`, `dashboard_api`, `project/settings`, Nginx | 12–18 d |
| A2. Correctness | Question-type unification + data migration; approval enforcement; atomic registration; Enrollment PROTECT | `courses`, `students`, both SPAs | 4–6 d |
| A3. Safety net | pytest + factory_boy; tests for auth, access, grading, checkout, parent scoping, staff perms; CI (lint, tsc, tests, build) | backend, `.github/` | 7–10 d |
| A4. Rebrand | Extend `SITE_CONFIG`; neutral tokens; replace logos/meta; new landing page (or simplified generic one); template domains in compose/Nginx | `frontend`, `dashboard`, `deploy/` | 5–12 d (landing dominates) |
| A5. Ops minimum | Separate `.env.prod`/secrets, backups + restore test, Sentry, logging, health check | infra | 3–5 d |
| **Total** | | | **31–51 d ≈ 6–10 weeks** (1 engineer) |

- *Dependencies:* A1 and A2 before client data is loaded. A3 in parallel with A1/A2.
- *Risks:* hidden coupling in the parent analytics and tracking; production DB already contains mixed question types.
- *Acceptance criteria:*
  - all §7 Critical and High items are closed and covered by tests;
  - a staff-authored MCQ, multi-select, and short-answer quiz is answerable and correctly scored;
  - an unapproved student receives 403 on content;
  - media URLs return 403 without authorization;
  - no secrets in git history;
  - CI is green;
  - a backup restore has been rehearsed.

### Roadmap B: White-label LMS (multiple clients, separate deployments)

| Phase | Work | Effort |
|---|---|---|
| B1. Brand/config system | `clients/<slug>/brand.json` + assets + Vite alias; neutral design tokens; remove hex literals; generic landing template | 8–12 d |
| B2. Business-rule configuration | `ClientSettings` (phone validation, required documents, grades/tracks, currency, timezone); feature flags (parent dashboard, cart, tracking, student tracks) | 6–10 d |
| B3. Student identity consolidation | Base `StudentProfile` + per-track extension; dashboard manages all tracks; explicit `ParentLink` | 8–12 d |
| B4. i18n | Backend `gettext` for API messages/labels; frontend string extraction (i18next); `lang`/`dir` per locale | 8–12 d |
| B5. Notifications | Email/SMS/WhatsApp provider abstraction, templated per client (approval, order, password reset/OTP) | 6–10 d |
| B6. Payments | Gateway interface + one real provider (e.g. Paymob/Fawry), webhooks, idempotency, refunds | 8–12 d |
| B7. RBAC | Roles: admin, content editor, sales/approver, instructor (optional) | 4–6 d |
| B8. Deploy templating | Ansible/Terraform or scripted Compose per client; object storage (S3-compatible) + CDN for media | 5–8 d |
| **Total (after A)** | | **53–82 d ≈ 11–16 weeks** (1 engineer) or ~6–9 weeks for 2 engineers |

- *Risks:* scope creep from client-specific requests; i18n touches every file.
- *Acceptance criteria:*
  - a new client is stood up from config only (no code edits) in at most 1 day;
  - two clients run simultaneously on separate stacks with distinct branding and rules;
  - automated tests run per-client config.

### Roadmap C: Multi-tenant SaaS

| Phase | Work | Effort (2–3 engineers) |
|---|---|---|
| C0. Prereqs | Roadmaps A + B (config system becomes tenant config) | — |
| C1. Tenancy foundation | `django-tenants`: public vs tenant apps split, domain → schema middleware, tenant provisioning, per-tenant migrations | 3–5 weeks |
| C2. Identity & RBAC | Per-tenant users; platform super-admin in public schema; tenant admin roles; SSO-ready auth; audit log | 3–4 weeks |
| C3. Storage & media | Tenant-prefixed private object storage, signed URLs, quotas | 1–2 weeks |
| C4. Async & analytics | Celery/Redis with tenant context; move analytics/report aggregation to jobs; event retention | 2–3 weeks |
| C5. Platform billing | Plans, subscriptions, usage metering (students, storage), dunning | 3–4 weeks |
| C6. Tenant self-service | Onboarding, custom domain + automated TLS, branding editor | 2–4 weeks |
| C7. Hardening | Tenant isolation test suite, load tests, observability per tenant, backup/restore per tenant, security review/pentest | 3–4 weeks |
| **Total** | | **~5–8 months for 2–3 engineers** after A+B |

- *Risks:* schema-count operational limits; migrations across many schemas; cross-tenant reporting; regulatory requirements for minors' data per tenant.
- *Acceptance criteria:*
  - automated isolation tests prove no cross-tenant reads or writes via API, admin, media, or jobs;
  - a tenant is provisioned in minutes;
  - per-tenant billing and quotas are enforced;
  - per-tenant restore is possible.

---

## 16. Testing Strategy

**Highest-risk flows to test first, in order:**
1. registration → user creation → parent linking;
2. login, refresh, and logout revocation;
3. `has_course_access` / `HasCourseAccess` for free, paid, enrolled, staff, and unapproved users;
4. assessment fetch (no answer key) and submit/grade for every question type;
5. checkout → order → `mark_paid` → enrollment, including idempotency and double-submit;
6. parent dashboard scoping;
7. staff permission boundaries (non-superuser cannot escalate);
8. media access authorization.

| Layer | Recommendation |
|---|---|
| Unit | pytest + pytest-django. Pure functions for grading, access, and password policy. Extract grading from the view into a service first. |
| Integration/API | DRF `APIClient` + factory_boy. Every endpoint gets a permission-matrix test (anonymous, student unapproved, student approved, enrolled, parent, staff, superuser). |
| Authorization/IDOR | Parametrized tests asserting 403/404 for cross-user order, cart, attempt, and parent-child access. |
| Tenant isolation (Roadmap C) | Fixture creating two tenants with identical data. Assert zero cross-visibility across API, admin, media URLs, and Celery tasks. Run on every PR. |
| Frontend unit/component | Vitest + Testing Library for `AssessmentPage` question rendering per type, guards, and `baseApi` refresh logic. |
| E2E | Playwright: register → approve (dashboard) → purchase → approve order → watch lecture → take quiz → parent views result. Run RTL viewport plus mobile. |
| Contract | Generate OpenAPI (drf-spectacular). Generate TS types for both SPAs. Fail CI on drift. This would have prevented §5.3. |
| Regression | Every bug in §14 gets a test before its fix. |
| Performance | Locust/k6 on course list, module tree, parent dashboard, and tracking ingest at 1k/5k concurrent students. Use django-silk or the query-count assertions in `django-test-plus` to cap queries per endpoint. |
| Security | Bandit + pip-audit + npm audit in CI. OWASP ZAP baseline against staging. A manual pentest before onboarding a second client. |

---

## 17. Final Engineering Verdict

1. **Can this codebase realistically be reused for another LMS client?**
   Yes, as a separate deployment, after the mandatory security and assessment fixes. Without those fixes it should not be given to another client.

2. **How much of the existing code is likely reusable?**
   This is an estimate based on line counts and component classification, not a measured figure:
   - backend: ~60–70% reusable as-is or with modification (payments, courses, settings, and most of dashboard_api; students and accounts need rework);
   - authenticated student portal and staff dashboard: ~65–75%;
   - landing page and vendored animations: ~0–15% (client-specific marketing).

   Overall, roughly **45–60% of hand-written code** carries over, and the reusable portion is the higher-value part (domain and admin).

3. **What is the minimum work required before reuse?**
   Roadmap A phases A1–A3 and A5 (security baseline, correctness fixes, tests and CI, backups/secrets), plus a rebrand. That is about 6–10 engineer-weeks.

4. **Is the current architecture suitable for white-label deployments?**
   Not yet. It is suitable for one-off forks. White-label needs the config, feature-flag, i18n, notification, and payment-abstraction work in Roadmap B.

5. **Can it realistically evolve into a multi-tenant SaaS?**
   Yes, but only through a deliberate program (Roadmap C). The domain model is compatible with schema-per-tenant. The identity, storage, RBAC, and ops layers must be rebuilt.

6. **What are the three biggest technical risks?**
   - (a) Identity and credential handling: phone-as-password parents, weak student passwords, no rate limit, unrevocable tokens.
   - (b) Public media containing minors' ID documents and paid content.
   - (c) Zero automated tests, which combined with duplicated, drifting logic makes every refactor (especially tenancy) high-risk.

7. **What should be preserved?**
   The content model, the `payments` app and access helper, the RTK Query data layer, the shadcn/Tailwind foundation, the staff dashboard's coverage, the Docker topology, and the RTL/Arabic-first UX.

8. **What should be refactored?**
   Registration and identity (single creation path, unified student profile, explicit parent link), the assessment engine (single type registry, server-only answer keys), RBAC, settings per environment, media storage, analytics (DB aggregation or a progress model), duplicate endpoints, and the theming tokens.

9. **What should be rewritten, if anything?**
   - The parent-linking and credential mechanism: replace it, don't patch it.
   - The landing page per client: replace it with a generic template plus per-client overrides.
   - Parent and behavior analytics: rebuild on an explicit progress model, or on properly wired tracking after a privacy review.

   Nothing else warrants a rewrite.

10. **What is the most economically rational technical strategy?**
    **Fix → test → configure → deploy separately → only then consider tenancy.**
    - Invest the ~6–10 weeks of Roadmap A now. This also protects the existing Captain English deployment, which carries the same Critical issues today.
    - Ship client #2 as an isolated instance.
    - Fold the brand and rule configuration learned from client #2 into Roadmap B.
    - Commit to Roadmap C (schema-per-tenant) only once there are enough clients (≈3–5+) that per-instance operating cost exceeds the 5–8 month SaaS investment.

**Clear recommendation.** Do not rewrite, and do not start SaaS work now. Remediate the Critical and High security findings and the assessment defect immediately; they affect the **current production deployment**, not just future reuse. Then add tests, then reuse via separate deployments.

---

## Scoring Framework

| Category | Score | Justification & evidence | Main limitations | What would raise it |
|---|---|---|---|---|
| **Architecture** | 4 | Clean app split, sensible SPA+API separation (§3). But no service layer, duplicate endpoint families with divergent behaviour, signal side-effects, cross-app circular imports, analytics coupled to frontend routes. | Logic scattered; extension requires edits in 4 codebases | Service layer, single endpoint per resource, OpenAPI-generated types |
| **Frontend quality** | 5 | Strict TS passes; good RTK Query base; consistent shadcn UI (§4). Large monolithic pages, ~3–4k lines dead code, brand-coupled tokens + 130 hex literals, localStorage-only guards, 768 KB main bundle. | Assessment UI incompatible with authored types | Split pages, delete dead code, theming tokens, lazy routes, tests |
| **Backend quality** | 4 | Readable DRF code; payments app well done (§5). Grading broken, answer key exposed, non-atomic registration, removed-API crash, no logging. | Correctness of core LMS feature | Fix §5.3, services + tests, logging |
| **Database design** | 5 | Reasonable normalized content/commerce schema with useful unique constraints (§6). Triplicated student profiles, implicit parent link, few indexes, CASCADE on paid licenses, choice drift without data migration. | Identity model blocks tenancy | Unified profile, explicit relations, indexes, check constraints |
| **Security** | 2 | Two Critical (parent creds, public PII media) and four High findings (§7), no rate limiting, no token revocation, secrets in git. ORM usage avoids SQLi; no XSS sinks found. | Real exposure of minors' data today | Close C/H items, throttling, private media, prod settings, security tests |
| **Code maintainability** | 4 | Small, consistently named codebase (§9). Zero tests, docs drift, duplicated logic, hand-synced types. | Refactors are unguarded | Tests + CI + contract types |
| **Testing** | 0 | No tests of any kind; stub `tests.py` only; no frontend runner (§9). | — | Any meaningful suite; target critical flows in §16 |
| **Performance** | 4 | Adequate for current scale. N+1 serializers, Python-side analytics over unbounded event sets, unpaginated admin lists, local-disk video, large bundles (§10). Not measured. | Will degrade with tracking enabled and thousands of students | Query optimization, caching, CDN/object storage, async analytics, load tests |
| **Production readiness** | 3 | Dockerized prod with TLS via Certbot (§13). No CI, backups, monitoring, error tracking, logging, health checks, HTTPS settings; migrate-on-start; secrets in git. | Single point of failure, no recovery | §13 essentials |
| **White-label readiness** | 2 | `SITE_CONFIG` is a start; `VITE_API_URL` configurable (§11). Most branding, locale rules, domain, and landing hardcoded; no feature flags, i18n, notifications, or payment abstraction. | Each client = code fork today | Roadmap B |
| **SaaS readiness** | 1 | No tenant concept, global identity, flat RBAC, public shared media, no jobs or billing (§12). The 1 point reflects a content model that maps cleanly onto schema-per-tenant. | Fundamental capabilities absent | Roadmap C |

---

## Appendix A: Inspection Coverage & Gaps

**Fully inspected:**
- all backend apps: models, views, serializers, URLs, signals, admin, permissions, mixins, settings, migrations 0003, `payments` admin;
- Docker, Compose, Nginx, `.dockerignore`, DEPLOY.md, PRD.md (first 120 lines);
- frontend router, guards, services, auth slice, login hook, tracker, LandingPage, `index.html`, `index.css` tokens, `siteConfig`;
- AssessmentPage scoring/rendering branches, LecturePage video handling;
- dashboard base API, auth slice, auth guard, staff page permission UI, exam types.

**Partially inspected (structure and grep-level only):**
- `CourseEditorPage.tsx`, `ParentDashboard.tsx` rendering, the landing section components, registration step components;
- seeder content (`seed_courses.py`, `seed_comprehension.py`, `seed_behavior.py`, `createtestdata.py`, `seed_choices.py`);
- `courses/admin.py`, the Postman collection, the PRD remainder, and `Captain_English_PRD.docx`.

**Not performed:**
- runtime/dynamic testing;
- dependency CVE audit;
- accessibility audit;
- load testing;
- production server inspection (whether production uses a distinct `SECRET_KEY`, actual Nginx TLS config after Certbot, and actual media contents).

**Read-only tooling results:**

| Tool | Result |
|---|---|
| `makemigrations --check --dry-run` | No changes detected |
| `check --deploy` (DEBUG=False) | 5 warnings (W004, W008, W009, W012, W016) |
| `tsc --noEmit` (frontend) | Pass |
| ESLint (frontend) | 42 problems (37 in vendored reactbits) |
| ESLint (dashboard) | 11 problems |
| `sqlite3` counts on committed DB | 3 ADMIN / 12 PARENT / 14 STUDENT users; 1,175 behavior events; question-type distribution as in §5.3 |
| Django 6 runtime check | `BaseUserManager.make_random_password` absent; `RefreshToken.blacklist` absent |
