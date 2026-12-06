# Design: every platform module behind a signed feature

Status: **proposed** (design only; nothing here is built). Branch `docs/all-modules-behind-flags` from `main` =
`0e43c48`.

**Goal.** The business sells packages: a small teacher gets courses only, a big teacher gets everything. Each
sellable module becomes a feature in the signed flags file ([FEATURE_ENTITLEMENTS.md](../FEATURE_ENTITLEMENTS.md)),
the same mechanism that already gates `interactive_questions`, `lecture_chapters` and `lecture_studio`. A server runs
a module only while its own signed file names it; anything else (no file, a bad file, an expired file) leaves the
module OFF. Core code never names a client: who has what lives only in each server's signed file.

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
`courses/choices.py`). When one is built, it is born behind its own key (§4.5).

| Module | Backend app / models | API endpoints | Celery / admin | Student app | Staff app |
|---|---|---|---|---|---|
| **Accounts and sign-in** | `accounts`: `User` | `/api/auth/` login, token/refresh, me, logout, profile, change-password (`accounts/urls.py`) | admin: `accounts/admin.py` | `/login`, `/account` | `/login` |
| **Students: registration and approval** | `students`: `GeneralSecondaryStudent`, `IGStudent`, `AdultLearner` | `/api/students/{general,ig,adult}/` (`students/urls.py`); `/api/dashboard/students/`, `pending-students/`, `student-profiles/<id>/`, `…/actions/` (`dashboard_api/urls.py`, `academic_views.py`) | admin: `students/admin.py` | `/register`, `/pending-approval` | `/students`, `/students/:userId/profile` |
| **Courses and content** (courses, modules, lectures and videos, documents, the library and placements, enrollments) | `courses`: `Course`, `CourseAudience`, `CourseModule`, `Lecture`, `Document`, `ContentPlacement`, `LectureProgress`; `payments`: `Enrollment` | `/api/courses/` (`courses/urls.py`: list, detail, modules, lectures, documents, HLS master/variant/key); `/api/dashboard/` courses, modules, lectures, documents, `library/{modules,lectures,documents}`, `placements`, `enrollments` (`dashboard_api/urls.py`, `library_views.py`); `/api/payments/enrollments/` | Celery: `courses/tasks.py` `extract_video_metadata`, `transcode_lecture_hls` (queued on lecture save; commands `transcode_lectures`, `backfill_media_metadata`). Admin: `courses/admin.py` | `/dashboard`, `/courses`, `/courses/:courseId`, `…/modules/:moduleId`, `…/lectures/:lectureId`, `…/documents/:documentId` | `/courses`, `/courses/:courseId`, `/courses/:courseId/legacy`, `/library` |
| **Exams and quizzes** (assessments, question bank, topics, attempts, grading) | `courses`: `Assessment` (`EXAM`/`QUIZ`), `Question`, `QuestionChoice`, `QuestionTopic`, `AssessmentQuestion`, `AssessmentAttempt`, `AnswerReview` | `/api/courses/` `question-types/`, `…/modules/<m>/assessments/`, `…/assessments/<id>/`, `…/submit/`; `/api/students/me/results/`, `me/results/<id>/`; `/api/dashboard/` `library/assessments`, `library/assessment-questions`, `library/questions`, `library/topics`, `assessments`, `questions`, `choices`, `exam-review/attempts`, `exam-review/students/`, `settings/question-topics` | admin: `courses/admin.py` | `/courses/:courseId/assessments/:assessmentId`, `/results` (exam part) | `/question-bank`, `/assessments/:assessmentId`, `/exams`, `/exams/review`, `/exams/review/:userId`, `/exams/manage` |
| **Interactive lectures** (already signed) | `interactive`: `LectureChapter`, `LectureCheckpoint`, `CheckpointAttempt` | `/api/courses/…/chapters/`, `…/checkpoints/`, `…/answer/` (`interactive/course_urls.py`); `/api/dashboard/studio/…`, `/api/dashboard/interactive/…`, `/api/interactive/me/results/` (`interactive/urls.py`) | — | lecture page chapters and questions, `/results` (interactive part) | `/studio/lectures/:lectureId` |
| **Online sales: cart, checkout, orders** | `payments`: `Cart`, `CartItem`, `Order`, `OrderItem` | `/api/payments/` cart, cart/items, cart/clear, checkout, orders, orders/<id>, orders/<id>/proof (`payments/urls.py`); `/api/dashboard/orders` | admin: `payments/admin.py` | `/cart`, `/checkout`, `/orders`; "Buy" buttons on course pages | `/orders` |
| **Parent portal** | `students`: `ParentStudentLink` | `/api/parent/dashboard/` (`accounts/parent_urls.py`, `accounts/parent_views.py`) | — | `/parent-dashboard`, parent tab on `/login` | — |
| **Behaviour tracking** | `tracking`: `BehaviorSession`, `BehaviorEvent` | `/api/tracking/` sessions, events, `track/` (`tracking/urls.py`); `/api/dashboard/behavior/{sessions,events}` | admin: `tracking/admin.py` | background tracker | `/behavior` |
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
| Accounts and sign-in, staff and roles | Nobody could sign in or manage who can; the owner must always be able to reach the dashboard, also to export data or act on a suspension |
| Students: registration, approval, student profile | Every package has students. (Which *tracks* are open stays a server flag) |
| **Courses and content**, including lectures and videos, documents, the library, placements, enrollments and their Celery tasks | It is the smallest package that is sold ("courses only"). Keeping it core also means an **expired or missing file never blanks a paying client's courses**: students keep their lessons whatever happens to the file |
| Settings lookups, overview and stats (sections inside them hide per module, §3.2) | Registration and every page need them |
| Private media, client-config, `/api/features/`, health, `/admin/` | Plumbing: the frontends read features from `/api/features/`, the deploy reads health |

Enrollment is access control, not sales: staff can always enroll a student by hand (`/api/dashboard/enrollments`)
even without the online-sales module, and `/api/payments/enrollments/` (a student's own enrollments) stays core
although it sits under `/api/payments/`.

### 2.2 Proposed module keys

All are `released=True` from the PR that adds them (so `--all` includes them, §5), and carry two new catalog fields:
`requires` (keys it depends on) and `gated_since` (the first release whose code checks the key; empty until then).

| Key | Module | Requires | Absorbs today's |
|---|---|---|---|
| `exams` | Exams and quizzes: assessments, question bank, topics, attempts, grading, exam results | — | — |
| `online_sales` | Cart, checkout, orders, payment proofs, the staff Orders page | — | server flag `cart` stays as a sub-switch (§2.3) |
| `parent_portal` | Parent sign-in and the parent dashboard | — | server flag `parent_dashboard` stays as a sub-switch |
| `student_tracking` | Behaviour sessions and events, the staff Behaviour page | — | server flag `behavior_tracking` stays as a sub-switch |
| `student_notes` | Staff notes on students, note categories, the student's notes card | — | — |
| `reports` | The staff Reports page and `/api/dashboard/reports/*` | — (each report leaves out the parts of modules that are OFF, §3.1: exam figures need `exams`, watch, idle, integrity and activity figures need `student_tracking`) | — |
| `interactive_questions`, `lecture_chapters`, `lecture_studio` | unchanged | — | already signed |
| `payment_gateway` (not built) | unchanged | **`online_sales`** (new dependency) | — |
| `ai_speaking` (not built) | unchanged | **`exams`** (new dependency) | — |

Names avoid the server-flag names (`core/features.py` refuses a collision), hence `online_sales`, `parent_portal`
and `student_tracking`. `content_protection` stays a core server flag: it protects every teacher's videos and is
not sold. Exams and quizzes share one key because they share every model and endpoint; splitting them is an open
question (§8).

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
| Backend endpoints of the module | **404**, raised before authentication and before any other permission (the existing `requires_feature` convention): anonymous, student and superuser alike. Not 403: a module that is not sold does not advertise that it exists |
| **Any endpoint that reads another module's data**, core or module | that module's fields and items are **left out** of the response, never a 404 of the whole endpoint (the endpoint's own key still decides whether it answers at all). Every such endpoint today, from the code: the student course tree (`/api/courses/<id>/` and modules: assessments need `exams`); the staff student profile (`student-profiles/<id>/`: exams, notes, tracking sections); stats and overview (`/api/dashboard/stats/`, `overview/`, `/api/students/me/overview/`); **the parent dashboard** (`/api/parent/dashboard/`, `accounts/parent_views.py`: exam results and attempts from `AssessmentAttempt` need `exams`, `teacher_notes` from `StudentNote` need `student_notes`, behaviour analytics from `BehaviorSession`/`BehaviorEvent` need `student_tracking`); and **every report** (`dashboard_api/reports_views.py`, `views.py`: overview, at-risk, courses and course-lectures read `AssessmentAttempt` and `BehaviorEvent`/`BehaviorSession`; exams and exam-time are wholly `exams` and answer 404 without it; integrity, idle and watch-time are wholly `student_tracking` and answer 404 without it). `/api/students/me/results/` and `me/notes/` are the modules' own endpoints and answer 404 |
| Django admin | the module's models are hidden (`has_module_permission` false) and their admin URLs answer 404 |
| Celery tasks of the module | the task checks the key when it **runs**, not only when queued; OFF: it logs one line and returns without changing any row (no "failed" status). Today no task belongs to a gated module (both tasks are core); the rule applies to future ones |
| Student and staff apps | routes redirect (staff: to `/`; student: to the page-not-found screen) and menu entries, buttons and tiles are hidden. The apps fail closed: nothing gated shows while `/api/features/` is loading or failed |
| Data | **kept, never deleted, never changed.** No migration, signal, task or command removes or edits a module's rows because its key is OFF. A key turning OFF only hides; staff permissions, enrollments and orders are untouched |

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
# backend/project/urls.py (sketch)
path('api/payments/', gated('online_sales', include('payments.urls'))),
# inside a mixed app, per route or router registration:
router.register(r'orders', gated_viewset('online_sales', DashboardOrderViewSet), basename='dash-order')
```

- `gated(key, ...)` (in `core/feature_entitlements.py`) wraps every view callback under it: it calls
  `is_feature_enabled(key)` (effective features, §2.2) and raises `Http404` **before** the view runs, so before DRF
  authentication and permissions. It works for DRF and plain Django views alike.
- `requires_feature` stays for the few checks that are not a whole route (e.g. the studio's per-action keys).
- Every endpoint that reads another module's data, core or module, uses one helper, `module_fields(key, …)`, in
  serializers, querysets and report builders, so "leave the items out" is written once.
- One **ownership table**, `core/modules.py`: each module key → its URL names, admin models and models. For
  every endpoint it also lists **which other modules' models it reads** (e.g. the parent dashboard reads `exams`,
  `student_notes` and `student_tracking`). Core routes are listed explicitly with a one-line reason. It is data, not logic: the gate reads `gated()`, the tests read the
  table.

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
   second check keeps the column honest: a static scan of each view module's imports of another module's models
   (e.g. `from courses.models import AssessmentAttempt` in `accounts/parent_views.py`) must match the table.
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
   empty). Nothing reads them, so nothing changes for anyone. Release *N* also ships the deploy features gate
   (§5.2).
2. **Captain's new file**: the owner signs version 2 with `--all` (now including the module keys) and `--previous`,
   installs it as in the guide's §4.1, and `features_status` shows every key valid. No restart (the key is
   already loaded).
3. **Gating release** (*N+1*): each module PR sets `gated_since = N+1`. `deploy.sh` refuses it on a server whose
   file does not name every key newly gated since that server's current version (§5.2).

### 5.2 The deploy features gate

A new step in `scripts/server/deploy.sh`, `features_gate`, after `migration_gate` and **before** `migrate` and the
switch, also run by `--dry-run`. It runs a new command **from the target image**, like `release_gate`:

```bash
compose_v "$TARGET" run --rm --no-deps -T django python manage.py features_gate --current "$CURRENT" --min-days 10
```

The target image's catalog knows which keys it gates and since when; the container sees the live file at
`/run/edtech/features/features.json` and `FEATURES_PUBLIC_KEY` from `backend/.env.prod`, exactly as the running app
will. It reuses the server's own verifier and the `FeatureFileState` version rule. It refuses (exit 3, and
`deploy.sh` exits **15**: "features gate failed, nothing changed") when the target gates at least one module and:

| Case | Message |
|---|---|
| the file is missing | `no flags file: this release gates <keys>` |
| the file is invalid (bad signature, another client, expired, a version lower than the one accepted, unreadable) | the same reason `features_status` prints |
| the file does not name a key the target **newly** gates (`gated_since` later than `--current`) | `the file does not enable <key>, gated from <version>: this server would lose it on deploy` |
| fewer than 10 days are left | `the file expires in <n> days (minimum 10): sign a new version first` |

Keys gated in an earlier release are not required: a client who never bought `exams` does not need it. A first
install (no current version) only needs a valid file; with `--no-features-file`, an explicit owner choice, it
installs with every module OFF.

Two safety rules that come with it:
- **Old images.** `deploy.sh` runs the step only if the target image carries the label `io.edtech.features-gate=1`
  (set by the backend Dockerfile from release *N*). Older targets (e.g. a manual `deploy.sh v1.1.0` rollback) skip
  it, so rollback stays possible.
- **No downgrade below gating.** The first time a gating release is deployed, `deploy.sh` records
  `.deploy/features_floor`. A later *manual* deploy of a version below the floor is refused (exit 4) unless the owner
  passes `--below-features-floor`, because an older release would show every module without a signed key. The
  automatic rollback after a failed switch goes to the previous version, which on any server deployed from a
  gating release is itself at or above the floor; on Captain, which had every module before, it is harmless either
  way.

### 5.3 Day to day after the rollout

`features_status` (exit 2 under 30 days) stays the warning, and the deploy refuses under 10 days. When a file
expires anyway, every **module** turns OFF; courses and everything core keep working (§2.1). How strict that should
be is an open question (§8).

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
staff, settings, exports) so the business can act. Module keys still decide which staff pages exist. Data is kept
either way. Precedence, highest first: `suspended_mode` → module key and its requirements → server flag. Designing
the suspension itself (L10) is out of scope; this only fixes the order.

## 7. Work split (small PRs, in order)

| # | PR | Behaviour change |
|---|---|---|
| 1 | Catalog: module keys (`released=True`), `requires`, `gated_since`, dependency checks; signer refuses an incomplete `--enable`; `features_status` shows unmet requirements; `features.gen.ts` regenerated | none |
| 2 | Effective features (requirements applied) in `enabled_features()` and `/api/features/` | none (no requirement exists among released keys yet) |
| 3 | Gate plumbing: `gated()`, `gated_viewset()`, `module_fields()`, admin mixin, Celery task decorator, `core/modules.py`; frontend `modules.ts` and menu `feature` field; walkers in **report mode** (unclassified routes listed, not failing) | none |
| 4 | `manage.py features_gate`, image label, `deploy.sh` step and exit 15, `--no-features-file`, features floor; server-script tests | none on Captain (the gate passes) |
| — | **Release N**; deploy to Captain; owner signs and installs file version 2 with `--all` | — |
| 5 | Gate `exams` (backend routes, admin, course tree and profile fields, both apps) | yes: OFF without the key |
| 6 | Gate `online_sales` (with `cart` as sub-switch) | yes |
| 7 | Gate `student_tracking` (with `behavior_tracking`; fixes the §1 gap) | yes |
| 8 | Gate `parent_portal` (with `parent_dashboard`) | yes |
| 9 | Gate `student_notes` | yes |
| 10 | Gate `reports` (each report also checks its source module) | yes |
| 11 | Walkers in **strict mode**: an unclassified route, admin model or task fails CI; parity tests required | none |
| — | **Release N+1** (gating); `deploy.sh --dry-run` shows `features_gate ok` on Captain, then deploy | — |

PRs 5 to 10 each set `gated_since` for their own key only and can be reviewed one at a time.

## 8. Open questions for Moataz

1. Should **courses** stay always-on (the smallest package), as proposed, or also be a key?
2. **Exams and quizzes**: one product (`exams`), or sold separately?
3. Should **reports** be its own package, or come with each module (exam reports with exams, and so on)?
4. **When a file expires**: turn every module OFF straight away (proposed), or keep them ON for a grace period (for
   example 14 days) while the dashboard shows a warning?
5. Is **10 days** the right minimum for a deploy, and do you want an alert (for example from the nightly backup
   job) when fewer than 30 days are left?
6. For a **brand-new server**, may the first install run without a file (every module OFF until you send one)?
7. **Student notes** and **behaviour tracking**: separate products, or one "student follow-up" package?
