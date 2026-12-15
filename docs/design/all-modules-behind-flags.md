# Design: every platform module behind a signed feature

Status: **proposed**, with the owner's answers of 2026-12-06 folded in (§8). Design only; nothing here is built.
Branch `docs/all-modules-behind-flags` from `main` = `0e43c48`.

**Goal.** The business sells packages: a small teacher gets courses only, a big teacher gets everything. Each
sellable module becomes a feature in the signed flags file ([FEATURE_ENTITLEMENTS.md](../FEATURE_ENTITLEMENTS.md)),
the same mechanism that already gates `interactive_questions`, `lecture_chapters` and `lecture_studio`. A server runs
a module only while its own signed file names it; anything else (no file, a bad file, an expired file) leaves the
module OFF. Core code never names a client: who has what lives only in each server's signed file.

**Principle (owner, 2026-12-06): platform keys stay small and independent; packages live in the panel.** A key is
one module with its own data. Bundles ("small teacher", "big teacher") are a control-plane function: the panel
turns a package into a list of keys and signs that list. The platform never knows package names.

Words used below:
- **signed feature** (or *key*): an entry of `backend/core/features.py`, ON only through the signed file.
- **server flag**: an entry of `backend/core/flags.py`, unsigned, in `client-config.json`, read at startup.
- **module**: a group of endpoints, pages and data that is sold as one unit.

## 1. Inventory: what exists today

Everything below was read from `main` at `0e43c48`. Root URLs: `backend/project/urls.py`. Student app routes:
`frontend/src/router/index.tsx`; staff app routes: `dashboard/src/router/index.tsx`; staff menu:
`dashboard/src/components/layout/Sidebar.tsx` (each entry also checks a staff-permission *area* in
`dashboard/src/lib/access.ts`); student menu: `frontend/src/components/dashboard/DashboardHeader.tsx` and in-page
links.

**Modules that do not exist** (so nothing to gate): course completion certificates (the only "certificate" is the
birth-certificate upload at registration, `students/models.py`), notifications (only a placeholder comment in
`accounts/signals.py`), live sessions, and assignments (assessments are only `EXAM` and `QUIZ`,
`courses/choices.py`). When one is built, it is born behind its own key: the walkers of §4.3 refuse a new route, admin model or task
that has no key and is not listed as core.

| Module | Backend app / models | API endpoints | Celery / admin | Student app | Staff app |
|---|---|---|---|---|---|
| **Accounts and sign-in** | `accounts`: `User` | `/api/auth/` login, token/refresh, me, logout, profile, change-password (`accounts/urls.py`) | admin: `accounts/admin.py` | `/login`, `/account` | `/login` |
| **Students: registration and approval** | `students`: `GeneralSecondaryStudent`, `IGStudent`, `AdultLearner` | `/api/students/{general,ig,adult}/` (`students/urls.py`); `/api/dashboard/students/`, `pending-students/`, `student-profiles/<id>/`, `…/actions/` (`dashboard_api/urls.py`, `academic_views.py`) | admin: `students/admin.py` | `/register`, `/pending-approval` | `/students`, `/students/:userId/profile` |
| **Courses and content** (courses, modules, lectures and videos, documents, the library and placements, enrollments) | `courses`: `Course`, `CourseAudience`, `CourseModule`, `Lecture`, `Document`, `ContentPlacement`, `LectureProgress`; `payments`: `Enrollment` | `/api/courses/` (`courses/urls.py`: list, detail, modules, lectures, documents, HLS master/variant/key); `/api/dashboard/` courses, modules, lectures, documents, `library/{modules,lectures,documents}`, `placements`, `enrollments` (`dashboard_api/urls.py`, `library_views.py`); `/api/payments/enrollments/` | Celery: `courses/tasks.py` `extract_video_metadata`, `transcode_lecture_hls` (queued on lecture save; commands `transcode_lectures`, `backfill_media_metadata`). Admin: `courses/admin.py` | `/dashboard`, `/courses`, `/courses/:courseId`, `…/modules/:moduleId`, `…/lectures/:lectureId`, `…/documents/:documentId` | `/courses`, `/courses/:courseId`, `/courses/:courseId/legacy`, `/library` |
| **Exams and quizzes** (assessments, question bank, topics, attempts, grading; the question bank itself is core, §8.1) | `courses`: `Assessment` (`EXAM`/`QUIZ`), `Question`, `QuestionChoice`, `QuestionTopic`, `AssessmentQuestion`, `AssessmentAttempt`, `AnswerReview` | `/api/courses/` `question-types/`, `…/modules/<m>/assessments/`, `…/assessments/<id>/`, `…/start/`, `…/submit/`; `/api/students/me/results/`, `me/results/<id>/`; `/api/dashboard/` `library/assessments`, `library/assessment-questions`, `library/questions`, `library/topics`, `assessments`, `questions`, `choices`, `exam-review/attempts`, `exam-review/students/`, `settings/question-topics` | admin: `courses/admin.py` | `/courses/:courseId/assessments/:assessmentId`, `/results` (exam part) | `/question-bank`, `/assessments/:assessmentId`, `/exams`, `/exams/review`, `/exams/review/:userId`, `/exams/manage` |
| **Interactive lectures** (already signed) | `interactive`: `LectureChapter`, `LectureCheckpoint`, `CheckpointAttempt` | `/api/courses/…/chapters/`, `…/checkpoints/`, `…/answer/` (`interactive/course_urls.py`); `/api/dashboard/studio/…`, `/api/dashboard/interactive/…`, `/api/interactive/me/results/` (`interactive/urls.py`) | — | lecture page chapters and questions, `/results` (interactive part) | `/studio/lectures/:lectureId` |
| **Online sales: cart, checkout, orders** | `payments`: `Cart`, `CartItem`, `Order`, `OrderItem` | `/api/payments/` cart, cart/items, cart/clear, checkout, orders, orders/<id>, orders/<id>/proof (`payments/urls.py`); `/api/dashboard/orders` | admin: `payments/admin.py` | `/cart`, `/checkout`, `/orders`; "Buy" buttons on course pages | `/orders` |
| **Parent portal** | `students`: `ParentStudentLink` | `/api/parent/dashboard/` (`accounts/parent_urls.py`, `accounts/parent_views.py`) | — | `/parent-dashboard`, parent tab on `/login` | — |
| **Behaviour tracking** | `tracking`: `BehaviorSession`, `BehaviorEvent` | `/api/tracking/` sessions, events, `track/` (`tracking/urls.py`); `/api/dashboard/behavior/{sessions,events}`. **Not** `/api/tracking/protection/` (`ProtectionStatusView`): it belongs to content protection, which is core (§2.2) | admin: `tracking/admin.py` | background tracker | `/behavior` |
| **Student notes** (staff follow-up) | `students`: `StudentNote`; `settings_app`: `NoteCategory` | `/api/students/me/notes/`; `/api/dashboard/student-notes`, `settings/note-categories` | — | notes on `/dashboard` | notes in the student profile; settings tab |
| **Reports** | none (reads the others) | `/api/dashboard/reports/` overview, at-risk, courses, courses/<id>/lectures, exams, integrity, idle, exam-time, watch-time (`reports_views.py`, `views.py`) | — | — | `/reports` |
| **Overview and stats** | none | `/api/dashboard/stats/`, `overview/`; `/api/students/me/overview/` | — | `/dashboard` | `/` |
| **Staff and roles** | Django groups and permissions | `/api/dashboard/staff`, `roles`, `permissions/` (`staff.py`) | — | — | `/staff` |
| **Settings (lookup lists)** | `settings_app`: `Nationality`, `Governorate`, `EducationSystem`, `ContactTimeSlot`, `EnglishLevel` | `/api/settings/…`, `registration-choices/`; `/api/dashboard/settings/…` | admin: `settings_app/admin.py` | registration form choices | `/settings` |
| **Private media** | `media_access`: `MediaPermission` | `/api/media/f/<token>/` (signed links for private files: student documents, documents, question images) | — | — | — |
| **Platform plumbing** | `core`: `FeatureFileState` | `/api/client-config/`, `/api/features/`, `/api/health/`, `/admin/` | — | landing, legal pages, 404 | — |

**What is already switchable.** Signed features: `interactive_questions`, `lecture_chapters`, `lecture_studio`
(released); `ai_speaking`, `payment_gateway` (not built); `suspended_mode` (control switch, not built). Server
flags (`core/flags.py`, all ON by default): `content_protection`, `block_devtools`, `behavior_tracking`,
`parent_dashboard`, `cart`, `landing_new_year_promo`, `registration_track_{school,ig,adult}`.

**Known gap, found while taking the inventory** (not fixed here): the server flag `behavior_tracking` is documented
as "the staff behaviour API return[s] 404", but `/api/dashboard/behavior/{sessions,events}`
(`dashboard_api/views.py`, `BehaviorSessionViewSet`) carries no flag check; only `/api/tracking/…` does. The
walker test in §4.3 would have caught it; PR 7 (§7) fixes it.

## 2. Keys, dependencies and the core

### 2.1 Core: never OFF, no key

| Core part | Why it can never be turned off |
|---|---|
| Accounts and sign-in, staff and roles | Nobody could sign in or manage who can; the owner must always be able to reach the dashboard, also to act on a suspension |
| Students: registration, approval, student profile | Every package has students. (Which *tracks* are open stays a server flag) |
| **Courses and content**, including lectures and videos, documents, the library, placements, enrollments and their Celery tasks | It is the smallest package that is sold ("courses only"). Keeping it core also means an **expired or missing file never blanks a paying client's courses**: students keep their lessons whatever happens to the file |
| **The question bank** (`Question`, `QuestionChoice`; owner decision §8.1) | Interactive lecture questions read it; they keep working with `exams` OFF |
| **Content protection and its own events** (owner decision §8.1) | Protects every lecture and exam; keeps working with `student_tracking` OFF |
| Settings lookups, overview and stats (sections inside them hide per module, §3.1) | Registration and every page need them |
| Private media, client-config, `/api/features/`, health, `/admin/` | Plumbing: the frontends read features from `/api/features/`, the deploy reads health |

Enrollment is access control, not sales: staff can always enroll a student by hand (`/api/dashboard/enrollments`)
even without the online-sales module, and `/api/payments/enrollments/` (a student's own enrollments) stays core
although it sits under `/api/payments/`. Likewise its admin, `Enrollment` in `payments/admin.py`, is core: gating is
decided **per route and per model**, never per app or URL prefix.

### 2.2 Proposed module keys

All are `released=True` from the PR that adds them (so `--all` includes them, §5), and carry two new catalog fields:
`requires` (keys it depends on) and `gated_since` (the first release whose code checks the key; empty until then).

| Key | Module | Requires | Absorbs today's |
|---|---|---|---|
| `exams` | Exams and quizzes: assessments, topics, attempts, grading, exam results (the question bank is core, §8.1) | — | — |
| `online_sales` | Cart, checkout, orders, payment proofs, the staff Orders page | — | server flag `cart` stays as a sub-switch (§2.3) |
| `parent_portal` | Parent sign-in and the parent dashboard | — | server flag `parent_dashboard` stays as a sub-switch |
| `student_tracking` | Behaviour sessions and events, the staff Behaviour page | — | server flag `behavior_tracking` stays as a sub-switch |
| `student_notes` | Staff notes on students, note categories, the student's notes card | — | — |
| `reports` | The staff Reports page and `/api/dashboard/reports/*` | — (no hard requirement: each report leaves out the parts of modules that are OFF, §3.1. Per report: overview, at-risk and courses read `exams` and `student_tracking` data; course-lectures reads `student_tracking`; exams and exam-time are wholly `exams`; integrity, idle and watch-time are wholly `student_tracking`) | — |
| `interactive_questions`, `lecture_chapters`, `lecture_studio` | unchanged | — | already signed |
| `payment_gateway` (not built) | unchanged | **`online_sales`** (new dependency) | — |
| `ai_speaking` (not built) | unchanged | **`exams`** (new dependency) | — |

Names avoid the server-flag names (`core/features.py` refuses a collision), hence `online_sales`, `parent_portal`
and `student_tracking`. `content_protection` stays a core server flag: it protects every teacher's videos and is
not sold. Decided (§8): exams and quizzes are **one key**; `reports` is **its own key**; `student_notes` and
`student_tracking` are **separate keys**. Selling them together is a package in the panel.

Dependencies are checked in three places, so a file can never switch on a module without its base:
1. `core/features.py` refuses a catalog whose `requires` names an unknown key or forms a cycle (import-time check,
   like today's `_check_catalog`).
2. `scripts/features_sign.py sign` refuses `--enable payment_gateway` without `online_sales` (`--all` is always
   complete).
3. The server computes *effective* features: a key whose requirement is not enabled is OFF and logged once;
   `features_status` lists it as "enabled but missing its requirement".

### 2.3 Signed features and server flags together

A module is ON only when **its signed key is ON and its server flag (if any) is ON**. A server flag can only turn
something further OFF; it can never grant a module the file does not name. Examples: `cart` OFF on a server with
`online_sales` ON means "buy one course at a time" as today; `cart` ON without `online_sales` means nothing.

## 3. Behaviour

### 3.1 When a key is OFF

| Where | Behaviour |
|---|---|
| Backend endpoints of the module | **404** for anonymous, student and superuser alike, raised by `gated()` (§4.1) **before the view runs**, so before DRF authentication: a bad or expired token also gets 404, not 401. (Today's `requires_feature` and `requires_flag` are DRF permissions, which run *after* authentication: a bad token gets 401 there. `gated()` closes that difference.) Not 403: a module that is not sold does not advertise that it exists |
| **Any endpoint that reads another module's data**, core or module | that module's fields and items are **left out** of the response, never a 404 of the whole endpoint (the endpoint's own key still decides whether it answers at all). Every such endpoint today, from the code: the student course tree (`/api/courses/<id>/` and modules: assessments need `exams`); the staff student profile (`student-profiles/<id>/`: exams, notes, tracking sections); stats and overview (`/api/dashboard/stats/`, `overview/`, `/api/students/me/overview/`); **the parent dashboard** (`/api/parent/dashboard/`, `accounts/parent_views.py`: exam results and attempts from `AssessmentAttempt` need `exams`, `teacher_notes` from `StudentNote` need `student_notes`, behaviour analytics from `BehaviorSession`/`BehaviorEvent` need `student_tracking`); and **every report** (`dashboard_api/reports_views.py`, `views.py`: overview, at-risk, courses and course-lectures read `AssessmentAttempt` and `BehaviorEvent`/`BehaviorSession`; exams and exam-time are wholly `exams` and answer 404 without it; integrity, idle and watch-time are wholly `student_tracking` and answer 404 without it). `/api/students/me/results/` and `me/notes/` are the modules' own endpoints and answer 404 |
| Django admin | classified **per model**, not per app: the module's models are hidden (`has_module_permission` false) and their admin URLs answer 404. Mixed admin pages follow the cross-module rule: the course and module placement inlines (`RootPlacementInline`, `ChildPlacementInline` in `courses/admin.py`) and the core `placements` API offer no assessments while `exams` is OFF. An assessment placed earlier stays placed (data kept), and students cannot see or open it |
| Celery tasks of the module | the task checks the key when it **runs**, not only when queued; OFF: it logs one line and returns without changing any row (no "failed" status). Today no task belongs to a gated module (both tasks are core); the rule applies to future ones |
| Student and staff apps | routes redirect (staff: to `/`; student: to the page-not-found screen) and menu entries, buttons and tiles are hidden. The apps fail closed, but a network error is not an answer: `/api/features/` is retried (3 tries, backing off), a later failed refetch keeps the last good list for the session, and a gated route reached while the list has **never** loaded shows a "could not load, retry" screen instead of redirecting. Nothing gated shows until a list has loaded |
| Data | **kept, never deleted, never changed because a key is OFF.** No migration, signal, task or command removes or edits a module's rows because its key is OFF. A key turning OFF only hides; staff permissions, enrollments and orders are untouched. This rule is about keys: a staff member deleting a **core** object still cascades exactly as today (e.g. deleting a course or a parent module deletes its `ContentPlacement` rows, assessment placements included), whether or not the module is ON |

Edge cases that keep data safe:
- **An exam in progress** when `exams` turns OFF: the submit answers 404 and the attempt row stays as it is. When
  `exams` comes back, the existing time-limit rules decide whether the attempt can still be submitted. Nothing is
  graded or deleted in between.
- **Pending orders** when `online_sales` turns OFF: orders and proof files stay; staff cannot review them until it
  is ON again; enrollments already granted keep working, because course access is core.
- **Private links** (`/api/media/f/<token>/`) issued while a module was ON expire on their own short timer; a new
  one cannot be issued for a gated document while OFF, because the endpoint that issues it answers 404.

### 3.2 When a key comes back ON

Within a few seconds of a valid file naming it (the existing cache), every endpoint answers again and the apps show
the module after their next `/api/features/` read (page load). Every row is exactly where it was: questions,
attempts, orders, notes, tracking history. No re-import, no migration. Tracking events are simply not collected
while OFF (there is nothing to replay).

## 4. Where the gating lives

### 4.1 Backend: one routing-level gate

Today each view lists `requires_feature(key)` in its permission classes. That works, but a new view can forget it.
The proposal moves the check to the **URL table**, so a route cannot be mounted ungated by accident:

```python
# backend/payments/urls.py (sketch): gated per route, because enrollments/ is core (§2.1)
path('cart/', gated('online_sales', CartView.as_view()), name='cart'),
path('enrollments/', EnrollmentListView.as_view(), name='enrollment-list'),   # core: listed in core/modules.py
# backend/tracking/urls.py: protection/ is core (content_protection), the rest is student_tracking
# backend/dashboard_api/urls.py, per router registration:
router.register(r'orders', gated_viewset('online_sales', DashboardOrderViewSet), basename='dash-order')
```

A whole `include()` may be gated only when the ownership table lists **every** route under it as that module's.
The URL walker (§4.3) checks this, so wrapping `/api/payments/` or `/api/tracking/` as a whole fails CI.

- `gated(key, ...)` (in `core/feature_entitlements.py`) wraps a view callback, or every callback of an
  `include()`: it calls `is_feature_enabled(key)` (effective features, §2.2) and raises `Http404` **before** the view
  runs, so before DRF authentication and permissions. It works for DRF and plain Django views alike.
- `requires_feature` stays for the few checks that are not a whole route (e.g. the studio's per-action keys).
- Every endpoint that reads another module's data, core or module, uses one helper, `module_fields(key, …)`, in
  serializers, querysets and report builders, so "leave the items out" is written once.
- One **ownership table**, `core/modules.py`: each module key → its URL names, admin models and models. For
  every endpoint it also lists **which other modules' models it reads** (e.g. the parent dashboard reads `exams`,
  `student_notes` and `student_tracking`). Core routes and core admin models are listed explicitly with a one-line
  reason. It is data, not logic: the gate reads `gated()`, the tests read the table.

### 4.2 Frontends: one helper per app

The existing `useFeature`, `FeatureRoute` and `FeatureGate` (`*/src/lib/features.ts`, `*/src/components/`) stay.
Additions:
- A route table `src/lib/modules.ts` (generated next to `features.gen.ts` by `scripts/flags.py gen`): route path →
  key or `core`. The staff `Sidebar` entries and student menu entries gain a `feature` field read by the same
  helper as routes.
- `<FeatureRoute>` around every gated route; the redirect target stays each app's rule (§3.1).

The frontends only hide. The backend is the authority: a hand-typed URL or API call still gets 404.

### 4.3 Tests that prove nothing is forgotten

1. **URL walker (backend).** Walk `get_resolver().url_patterns` recursively. Every pattern must be either core in
   the ownership table or under a `gated()` key; an unclassified route **fails CI**. For each gated route, with its
   key OFF, a request as anonymous, as a student and as a superuser must answer 404; with every key ON it must not
   be the gate's 404. Routers' generated routes (list, detail, actions) are included because the walker sees the
   final patterns.
2. **Admin walker.** Every model in `admin.site._registry` is classified; gated ones are hidden and 404 while OFF.
3. **Cross-module data test, derived from the ownership table.** For every endpoint and every module it reads
   (not a hand-written list: the table's "reads" column, so a new endpoint is covered when it is classified), with
   that module OFF and the endpoint's own key ON, the response holds none of the module's rows (fixtures with
   known exam attempts, notes and tracking events; the test searches the response for their ids and values). A
   second check keeps the column honest **at run time**, not by reading imports: while the URL walker calls each
   endpoint with every key ON, a database execute wrapper records which tables the request read, and each table
   maps to its module. A table of another module that the "reads" column does not list fails CI. This also catches
   reads through helpers in other files and imports inside functions (e.g. the parent dashboard reaches exam data
   through `students.family_views.results_overview`, the overview through `reports_views.at_risk_rows`), which a
   scan of top-level imports would miss.
4. **Celery test.** Every task registered in the Celery app is classified; a gated one with its key OFF changes no
   row.
5. **Frontend route walker** (Vitest, both apps). Walk the router config (`dashboard` uses an object config; the
   student app's JSX routes go through `createRoutesFromChildren`). Every path must be in `modules.ts`; for every
   gated path, rendering with the key OFF never shows the page. Every menu entry with a gated path carries the
   same key.
6. **"All ON is today" parity test** (§5.4).

## 5. Rollout without breaking Captain

Captain is the only existing deployment. It has every module today and has a signed file (version 1, the three
released keys, expiring 2027-12-05). The danger is a release that starts gating `exams` while Captain's file does not
name `exams`: Captain would lose exams on deploy. The rollout makes that impossible.

### 5.1 Order

1. **Keys first, no gating** (release *N*): the catalog gains the module keys (`released=True`, `gated_since`
   empty). Nothing reads them, so nothing changes for anyone. Release *N* also ships `manage.py features_gate`
   (in the image) and the new `deploy.sh` (in the tag).
2. **Install the new `deploy.sh` on every server.** `deploy.sh` is not in the images: a deploy of release *N* does
   not update it. On a server with edtech-ops, the owner re-runs `edtech-ops-setup.sh` from tag *N* (with the same `--pubkey`, `--app-dir` and
   `--backup-dir` as before: left out, `BACKUP_DIR` goes back to `/root/backups`), which installs
   it and updates the sudoers sha256 pin (a hand-copied `deploy.sh` would make `sudo -n` refuse every deploy). On
   Captain, which has no edtech-ops, it is installed by hand from the tag as for v1.1.0 (sha256 compared). Verified
   by `deploy.sh v<N> --dry-run` printing a `features_gate` line.
3. **Captain's new file**: the owner signs version 2 with `--all` (now including the module keys) and `--previous`,
   installs it as in the guide's §4.1, and `features_status` shows every key valid. No restart (the key is
   already loaded).
4. **Gating release** (*N+1*): each module PR sets `gated_since = N+1`. `deploy.sh` refuses it on a server whose
   file does not name a key newly gated since that server's current version whose module has data there (§5.2), and the image refuses by
   itself too (§5.2, second guard).

**No new server between *N* and *N+1*.** A server installed from a release before *N+1* runs every module without a
key (nothing is gated yet). New clients are installed from *N+1* or later only; *N* and *N+1* are released close
together.

### 5.2 The deploy features gate

**First guard: a `deploy.sh` step.** A new step, `features_gate`, after `migration_gate` and **before** `migrate`
and the switch, also run by `--dry-run`. It runs a new command **from the target image**, like `release_gate`:

```bash
compose_v "$TARGET" run --rm --no-deps -T django python manage.py features_gate --current "$CURRENT"
```

The target image's catalog knows which keys it gates and since when; the container sees the live file at
`/run/edtech/features/features.json` and `FEATURES_PUBLIC_KEY` from `backend/.env.prod`, exactly as the running app
will. It uses the server's own verifier, and it compares the file's version with the accepted one in
`FeatureFileState` **read-only**, as `features_status` does: the gate never writes the database (a dry-run keeps
nothing, and a refused deploy must leave no trace).

The gate refuses only when **this deploy would take a module away from this server**: for a key the target
**newly** gates (`gated_since` later than `--current`) **and whose module already has data on this server** (at least
one row in the module's own tables, as listed in `core/modules.py`, e.g. `Assessment` or `AssessmentAttempt` for
`exams`). A key that was ungated before this release was free for every server, so data means the server uses it.
For such a key it refuses (exit 3, and `deploy.sh` exits **15**: "features gate failed, nothing changed") if:

| Case | Message |
|---|---|
| the file is missing | `no flags file: this release newly gates <keys>, and this server has data for them` |
| the file is invalid (bad signature, another client, expired or in its grace period, a version lower than the one accepted, unreadable) | the same reason `features_status` prints |
| the file does not name a newly gated key | `the file does not enable <key>, gated from <version>: this server would lose it on deploy` |
| fewer than 10 days are left | `the file expires in <n> days (minimum 10 for a release that newly gates keys): sign a new version first` |

Otherwise it passes and prints the file's state (valid, warning, grace, invalid or missing). A newly gated key
whose module has **no data** on this server never blocks: the module simply starts off, and it has nothing to lose. A release that gates
nothing new, such as a hotfix, is never blocked by the file: the modules it gates are already off or on as the file
says, and the deploy does not change that. Keys gated in an earlier release are never required: a client who never
bought `exams` does not need it. A **first install** (no current version) has nothing to lose: it passes with or
without a file, and without one every module is off and core works (decided, §8).

**Second guard: the image refuses by itself.** The first guard exists only once the new `deploy.sh` is installed
(§5.1 step 2). So that a forgotten install cannot break a server, the backend image of a gating release also carries
a Django system check tagged `deploy`, which the existing `check_deploy` step already runs (`check --deploy
--fail-level ERROR`, exit 12, before the switch). It errors **only** for a key whose `gated_since` is this image's
own version **and** whose module already has data in this server's database (the same rule and the same tables as
the first guard), **and** the file does not cover it: missing, invalid (including in its grace period), not naming
that key, or under 10 days left. A new server, or a client that never used that module, has no rows and passes,
with or without a file (decision 6, §8). It cannot know the server's current version, so it covers the release that
introduces the gating (*N+1*), which is the one that matters for a server coming from *N*.

There is no override flag, on purpose. To take a module away from a server that has used it, at the very release
that starts gating it, the owner deploys with a file that still names the key and then installs a new, higher file
without it (a file is replaced without a restart, guide §4.1).

**Re-deploying a gating release can be blocked by the file.** The second guard runs on every deploy of an image,
including a deploy of *N+1* by hand later (for example back from *N+2*). If the file is then under 10 days, in its
grace period, invalid or missing a key whose module has data, `check_deploy` refuses with exit 12 before the switch:
the server **stays on its current release**, and nothing is lost or changed. Install a valid file, then deploy
again.

**Old images.** `deploy.sh` runs the `features_gate` step only if the target image carries the label
`io.edtech.features-gate=1` (set by the backend Dockerfile from release *N*). Older targets (e.g. a `deploy.sh
v1.1.0` rollback) skip it, so rollback stays possible.

**No downgrade below gating.** `deploy.sh` records `.deploy/features_floor` **only after a healthy deploy of a
gating release**, in the same place it records `current_version` (never before or during the switch, so a failed
or rolled-back deploy of a gating release records no floor). From then on, a `deploy.sh` run whose **requested
target** is below the floor is refused in preflight (exit 4), because an older release would show every module
without a signed key. The owner can override it only from the root shell with `--below-features-floor`.

The floor checks **only the requested target**. It never applies to a rollback that `deploy.sh` performs itself:
neither the automatic rollback after a failed switch, nor the recovery of an interrupted run (`.deploy/in_progress`
→ its recorded previous version). Those restore the release that was running before, and refusing them could leave
an unhealthy stack. On any server deployed from a gating release that previous release is itself at or above the
floor; on Captain, which had every module before, it is harmless either way.

**Argument contract.** `--below-features-floor` is **root-shell only**. The control plane's dispatcher
(`scripts/server/edtech-ops-dispatch`) keeps accepting only `deploy vX.Y.Z [--dry-run]` and never passes it, so the
panel cannot downgrade below the floor. PR 4 changes `deploy.sh`'s `usage()` and documents the flag in
`docs/DEPLOY_SCRIPT.md` and `docs/EDTECH_OPS.md`.

### 5.3 Day to day after the rollout

Decided (§8):
- **Files last 30 days** once the control plane signs them (Captain's interim file lasts 365 days).
- **Alerts at 10 days (warning) and 3 days (critical)**, as already decided; there is no 30-day alert. PR 1 changes
  `features_status`' warning threshold from 30 to these two (exit 2 for both, the line says which).
- **Grace of 7 days after expiry.** A file that was valid, accepted and is only past `expires_at` keeps its whole
  verdict for 7 more days: every key it names stays ON. During the grace the backend logs a CRITICAL line (once an
  hour), `features_status` exits with a new code, **4**, and prints `GRACE: expired <date>, every feature OFF on <date>`
  (1 keeps its meaning, "rejected, every feature OFF"), and staff see a banner
  in the dashboard (from a small staff-only, core endpoint `/api/dashboard/features-state/` returning the state and
  the days left, never the file or a key). After the 7 days every **module** is OFF; courses and everything core
  keep working (§2.1). The grace never applies to a file that is invalid for any other reason (signature, client,
  version, format).
- **Non-payment is not expiry.** It is handled by `suspended_mode` (§6), not by letting a file run out.

### 5.4 Proof that Captain stays identical with the `--all` file

1. **By construction.** Every gate is `is_feature_enabled(key)`, and every key is `released=True`, so the `--all`
   file makes every gate pass: every request takes the same code path as before the gate existed. Effective
   features (§2.2) remove nothing, because `--all` always includes every requirement.
2. **Parity test (backend).** The URL walker runs every route twice on the same fixtures: with gating disabled
   (a test-only switch, never a setting) and with an `--all` file signed by a test key. Status codes and response
   bodies must be equal for every route.
3. **Parity test (frontends).** With every key ON, the staff sidebar, the student menu and the route list equal
   the lists before the change (a stored snapshot reviewed in the PR).
4. **On the server.** `deploy.sh v<N+1> --dry-run` on Captain shows `features_gate ok` before the real deploy; the
   post-deploy checks are the usual ones plus every module page and endpoint answering as before.

## 6. Interaction with `suspended_mode`

`suspended_mode` (a control switch, never in `--all`) wins over every module key for **students and parents**:
while it is ON they see the suspension notice, whatever the file enables. Staff keep core access (sign-in, students,
staff, settings) so the business can act; there is no export feature today. Non-payment is handled here, not by
expiry (§5.3). Module keys still decide which staff pages exist. Data is kept
either way. Precedence, highest first: `suspended_mode` → module key and its requirements → server flag. Designing
the suspension itself (L10) is out of scope; this only fixes the order.

## 7. Work split (small PRs, in order)

| # | PR | Behaviour change |
|---|---|---|
| 1 | Catalog: module keys (`released=True`), `requires`, `gated_since`, dependency checks; signer refuses an incomplete `--enable`; `features_status` shows unmet requirements and warns at 10 and 3 days instead of 30; `features.gen.ts` regenerated | none |
| 2 | Effective features (requirements applied) in `enabled_features()` and `/api/features/`; the 7-day grace, its CRITICAL log, `features_status` `GRACE` (exit 4), and the staff `features-state` endpoint and banner | none for a valid file |
| 3 | Gate plumbing: `gated()`, `gated_viewset()`, `module_fields()`, per-model admin mixin, Celery task decorator, `core/modules.py` with its "reads" column; frontend `modules.ts`, menu `feature` field, `/api/features/` retry; walkers and the run-time reads check in **report mode** (findings listed, not failing) | none |
| 4 | `manage.py features_gate` (read-only), the deploy-tagged system check, image label, `deploy.sh` step and exit 15, features floor and root-only `--below-features-floor`, `usage()`, DEPLOY_SCRIPT.md and EDTECH_OPS.md; server-script tests | none on Captain (nothing newly gated yet) |
| — | **Release N**; deploy to Captain; install the new `deploy.sh` (§5.1 step 2, checked by the dry-run's `features_gate` line); owner signs and installs file version 2 with `--all` | — |
| 5 | Gate `exams` (backend routes, admin, course tree and profile fields, both apps) | yes: OFF without the key |
| 6 | Gate `online_sales` (with `cart` as sub-switch) | yes |
| 7 | Gate `student_tracking` (with `behavior_tracking`; fixes the §1 gap) | yes |
| 8 | Gate `parent_portal` (with `parent_dashboard`) | yes |
| 9 | Gate `student_notes` | yes |
| 10 | Gate `reports` (each report leaves out the modules that are OFF, §3.1) | yes |
| 11 | Walkers and the run-time reads check in **strict mode**: an unclassified route, admin model or task, or an unlisted cross-module read, fails CI; parity tests required | none |
| — | **Release N+1** (gating); `deploy.sh --dry-run` shows `features_gate ok` on Captain, then deploy | — |

PRs 5 to 10 each set `gated_since` for their own key only and can be reviewed one at a time. PR 7 also wires the
`behavior_tracking` server flag into `/api/dashboard/behavior/*` (the §1 gap).

## 8. Decisions (owner, 2026-12-06)

| # | Question | Decision |
|---|---|---|
| 1 | Courses: core or a key? | **Core**, always on (§2.1) |
| 2 | Exams and quizzes | **One key**, `exams` |
| 3 | Reports | **Its own key**, `reports`; each report already leaves out the data of modules that are off (§3.1) |
| 4 | When a file expires | **7-day grace** with a critical alert and a staff banner, then modules off (§5.3). Non-payment is handled by `suspended_mode`, not by expiry |
| 5 | Alerts and the deploy minimum | Alerts at **10 and 3 days**, as already decided; files last 30 days, so no 30-day alert. The **10-day deploy minimum applies only to releases that newly gate keys** (§5.2) |
| 6 | A new server without a file | **Yes**: core works and every module key is off (§5.2) |
| 7 | Notes and tracking | **Separate keys.** Packages that bundle keys are a control-plane function |

Principle: **platform keys stay small and independent; packages live in the panel** (top of this document).

No open questions remain for this design.

### 8.1 Cross-module reads (owner, 2026-12-06)

The report-only run of the gate plumbing (#66) found five routes that read another module's data without
declaring it. Decisions, each applied in the gating PR for that key (and tested there, with the key OFF):

| # | Read | Decision |
|---|---|---|
| 1 | Lecture checkpoints, studio checkpoints and interactive results read the question bank (`courses_question`, `exams`) | **The question bank is shared core.** Interactive questions keep working with `exams` OFF; only the exam screens and routes are gated by `exams`. |
| 2 | `protection-status` reads tracking events (`student_tracking`) | **Content protection and its own events are core.** They keep working with `student_tracking` OFF |
| 3 | The course tree reads the cart (`online_sales`) | With `online_sales` OFF the **course stays visible**; purchase and cart elements are hidden (no cart read) |
| 4 | Staff overview reads orders (`online_sales`) | With `online_sales` OFF the **order figures are hidden** (no order read) |
| 5 | Staff student profile reads parent links (`parent_portal`) | With `parent_portal` OFF the **parent section is hidden** (no parent-link read) |

## 9. Follow-ups

These are from the review of PR 1 (#49): items 1–4 are its notes 1–4, and item 5 is its note 6. They were
recorded, not fixed there; each one is a small PR of its own.

1. `features_status` exits 2 for both `WARNING` (under 10 days) and `CRITICAL` (under 3 days), so a monitor must
   read the text to tell them apart. Give `CRITICAL` its own exit code, or state in `docs/FEATURES_SIGNING.md`
   that both are 2 and the text decides.
2. `--critical-days` is not checked against `--warn-days`. With critical ≥ warn, every expiring file reads
   `CRITICAL`. Refuse that combination.
3. `features_dev` (`backend/core/management/commands/features_dev.py`, development only) does not check
   requirements, unlike `scripts/features_sign.py`. Make it refuse an incomplete list the same way.
4. The "nothing reads the module keys" test (`backend/core/tests_features_modules.py`) relies on
   `scripts/flags.py usages()`, which recognises only literal keys in the usual calls. A key passed through a
   variable or a computed string would slip past it. Gating PRs should read keys literally, or the scanner
   should be widened.
5. `--all` now signs every module key. Once gating lands, re-signing a client with `--all` gives
   it every module. `docs/FEATURES_SIGNING.md` should say so plainly, and the panel should prefer an explicit
   list.
