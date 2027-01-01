# Feature Inventory

Discovery snapshot of `main@57055a5` (2026-11-26). Part of [`PLATFORM_DISCOVERY.md`](PLATFORM_DISCOVERY.md) §2.

Labels: **V** = VERIFIED (route/view/screen read in code), **I** = INFERRED, **U** = UNKNOWN.
Classification: **CORE** = every client needs it · **FLAG** = candidate for a per-client feature flag ·
**CORE+CFG** = core, but its content or rules are per-client configuration.

Roles: **Anon** (visitor) · **Stu** (student, approved) · **Pend** (student, not yet approved) · **Par** (parent) ·
**Staff** (dashboard user with a role: Administrator, Content Manager, Teacher, Student Affairs, Sales, from
`backend/accounts/roles.py:4-8`) · **SU** (superuser). Staff screens are gated by `RequireArea` (`dashboard/src/router/index.tsx:38-55`) and
by Django model permissions on the API.

API prefixes come from `backend/project/urls.py`. Student SPA routes come from `frontend/src/router/index.tsx`.
Dashboard routes come from `dashboard/src/router/index.tsx`.

## 1. Accounts, registration, approval

| Feature | Roles | Endpoints | Screens | Class | Label | Notes |
|---|---|---|---|---|---|---|
| Phone + password login (any phone format) | Stu, Par, Staff, SU | `POST /api/auth/login/` (`accounts/urls.py:7`) | `/login` (`frontend`), `/login` (dashboard) | CORE+CFG | V | Phone normalization is Egypt-specific (`core/phone.py:21-51`). |
| Failed-login lockout with live countdown | all | same + `accounts/throttling.py:19-92` | login pages | CORE | V | Counts failures only (audit A2 fixed). |
| Token refresh, rotation, logout revocation | all | `/api/auth/token/refresh/`, `/api/auth/logout/` | — | CORE | V | Student app logout now revokes (`frontend/src/components/dashboard/DashboardHeader.tsx:29`). |
| Me / profile / change password | all | `/api/auth/me/`, `/profile/`, `/change-password/` | `/account` | CORE | V | |
| Registration: school track (الثانوية العامة) | Anon | `POST /api/students/general/register/` (`students/views.py:36-41,49-53`) | `/register` | CORE+CFG / FLAG | V | Egypt-specific fields: national ID card, birth certificate, governorate, education system, father/mother phones. |
| Registration: IG / international track | Anon | `POST /api/students/ig/register/` | `/register` | FLAG | V | |
| Registration: adult learner track | Anon | `POST /api/students/adult/register/` | `/register` | FLAG | V | |
| Registration form options | Anon | `GET /api/students/<track>/field_choices/`, `GET /api/settings/registration-choices/` | `/register` | CORE | V | |
| Track selection per client | — | `FEATURE_STUDENT_TRACKS` exposed at `/api/client-config/` | — | FLAG | V | **Not enforced**: register endpoints accept all 3 tracks and the UI shows all 3. |
| Identity document upload + type/size validation | Anon | part of register | `/register` | CORE+CFG | V | `media_access/validators.py`; required docs depend on nationality (`students/serializers.py:17-26`). |
| Pending-approval gate | Pend | `IsApprovedStudentOrStaff` on content/commerce | `/pending-approval` | CORE | V | |
| Approve / reject / suspend / unsuspend students | Staff (Student Affairs, Admin) | `/api/dashboard/students/<id>/{approve,reject,suspend,unsuspend}/` (`dashboard_api/views.py:382-401`), `/api/dashboard/pending-students/`, `/api/students/<track>/<id>/approve/` | dashboard `/students`, `StudentActions` | CORE | V | Django admin approve action now uses `approve_student()` (`students/admin.py:16-22`; audit A5 fixed). |
| Delete an account: the person is erased, the figures stay | SU, or staff given `accounts.delete_user` | Django admin (account or student profile, one or bulk); `DELETE /api/dashboard/staff/<id>/` for staff | `/admin/`, dashboard `/staff` | CORE | V | `accounts/erasure.py`, `docs/ACCOUNT_ERASURE.md`. The staff app has no delete for students. |
| Auto-created parent accounts (password = phone) | system | `students/services.py:12-31` | — | FLAG | V | Business requirement; residual risk documented. Candidate flag: `PARENT_LOGIN_POLICY`. |
| Staff management (create staff, assign roles, force logout, duplicate role) | SU | `/api/dashboard/staff/`, `/roles/`, `/permissions/` (`dashboard_api/staff.py:305-358`) | dashboard `/staff` | CORE | V | Superuser-only. |
| Staff without a role are refused at login | Staff | login | — | CORE | V | |
| Django admin | SU | `/admin/` | — | CORE | V | Publicly reachable on the API host (no IP allow-list in `deploy/nginx/api.conf:38-44`). |

## 2. Student learning experience

| Feature | Roles | Endpoints | Screens | Class | Label | Notes |
|---|---|---|---|---|---|---|
| Student home / overview | Stu | `/api/students/me/overview/` | `/dashboard` | CORE | V | |
| Course catalogue (audience-filtered by education system + grade) | Stu | `GET /api/courses/` | `/courses` | CORE | V | `CourseAudience` (`courses/models.py:96-117`). |
| Course detail + content tree | Stu | `/api/courses/<id>/`, `/api/courses/<id>/tree/` | `/courses/:courseId`, `/modules/:moduleId` | CORE | V | Tree performance finding #3/#4 open. |
| Lecture page: uploaded video as encrypted multi-quality HLS | Stu | `/api/courses/<c>/lectures/<id>/`, `/api/courses/hls/<token>/{master.m3u8,<h>.m3u8,key}` (`courses/urls.py:16-18`) | `/courses/:c/lectures/:id` | CORE | V | ffmpeg in Celery (`courses/tasks.py:54-91`). |
| External video (YouTube / Vimeo / other URL) | Stu | lecture detail | lecture page (`frontend/src/components/video/engines.ts:119,146,194`) | CORE | V | |
| Moving identity watermark (name · phone · date) | Stu | — | `frontend/src/components/video/Watermark.tsx` | FLAG | V | |
| Quality menu, protected player | Stu | — | `ProtectedPlayer.tsx` | CORE | V | |
| Content protection (blur on unfocus, ad-block / download-manager detection, HLS refuses non-player requests) | Stu | `/api/tracking/protection/` | `ContentProtectionGuard.tsx` | FLAG | V | Two switches: backend `FEATURE_CONTENT_PROTECTION`, frontend `BRAND.features.contentProtection`. |
| DevTools deterrent | Stu, Par | — | `DevtoolsGuard.tsx` | FLAG | V | `BRAND.features.blockDevtools`. |
| Server-side lecture progress / completion | Stu | recorded on lecture open (`LectureProgress`, `courses/models.py:482-499`) | course pages | CORE | V | |
| Document delivery (PDF viewer, signed URL) | Stu | `/api/courses/<c>/documents/<id>/`, `/api/media/f/<token>/` | `/courses/:c/documents/:id` | CORE | V | Nginx `X-Accel-Redirect` locally; S3 pre-signed when `MEDIA_BACKEND=s3`. |
| Quizzes / exams: take and submit, server-side grading, answer key hidden | Stu | `/api/courses/<c>/assessments/<id>/`, `…/start/`, `…/submit/` | `/courses/:c/assessments/:id` | CORE | V | Submit is not idempotent (perf #5). Time limit enforced on the server from the start record; late submissions accepted and marked late. A timed exam's questions are sent only with its start; one handed in with no start on record is refused when it holds no usable answer, and from the second time on; otherwise it is graded, marked late with the reason, and logged, and the student and parent see its grade but not its questions. |
| Results, teacher feedback, notes visible to family | Stu | `/api/students/me/results/`, `/me/results/<id>/`, `/me/notes/` | `/results` | CORE | V | |
| Arabic / English UI with RTL/LTR | all | — | `frontend/src/i18n/*` (933 keys per locale) | CORE+CFG | V | Backend messages are Arabic only (I). Default language per client is not configurable in the SPA (I). |
| Light/dark theme | all | — | `frontend/index.html` inline script | CORE | V | |
| Legal pages (terms, privacy, return policy) | Anon | — | `/terms`, `/privacy`, `/return-policy` | CORE+CFG | V | Generic Markdown texts in `frontend/src/legal/templates/`, values from `brand.ts` (`legal.*`); a client may ship its own in `clients/<slug>/legal/`. Sign-up requires accepting terms + privacy (`User.accepted_terms_at`). Texts await owner/legal review (docs/WHITE_LABEL_CONFIGURATION.md, "Legal pages"). |

## 3. Commerce

| Feature | Roles | Endpoints | Screens | Class | Label | Notes |
|---|---|---|---|---|---|---|
| Free courses (price 0 → auto access) | Stu | checkout / enrollments | course pages | CORE | V | |
| Cart | Stu | `/api/payments/cart/…` (`payments/urls.py:8-11`) | `/cart` | FLAG | V | `BRAND.features.cart` exists but is **not read**. |
| Checkout → order (dummy payment methods) | Stu | `POST /api/payments/checkout/` | `/checkout` | CORE+CFG | V | `PAYMENT_METHOD_CHOICES` are `DUMMY_CARD`, `DUMMY_WALLET`, `INSTAPAY` (`payments/choices.py:12-16`). No gateway. |
| Manual payment instructions (InstaPay, wallet, free text) | Stu | order detail serializer (`payments/serializers.py:71`) | `/orders` | CORE+CFG | V | Env `PAYMENT_*`. |
| Payment proof upload | Stu | `POST /api/payments/orders/<id>/proof/` | `/orders` | CORE | V | |
| Order review: approve / reject proof / cancel, summary | Staff (Sales, Admin) | `/api/dashboard/orders/…` (`dashboard_api/views.py:507-547`) | dashboard `/orders`, `ProofPanel` | CORE | V | |
| Enrollments (purchase / free / admin grant) | Stu, Staff | `/api/payments/enrollments/`, `/api/dashboard/enrollments/` | — | CORE | V | |
| Online payment gateway (Paymob, Fawry, Stripe…) | — | none | none | FLAG (future) | V (absent) | |
| Currency | all | `CLIENT_CURRENCY` exposed only | i18n `common.egp`, dashboard hard-codes `EGP` | CORE+CFG | V | See coupling inventory. |

## 4. Parent

| Feature | Roles | Endpoints | Screens | Class | Label | Notes |
|---|---|---|---|---|---|---|
| Parent dashboard (linked children, activity, results, notes) | Par | `GET /api/parent/dashboard/` (`accounts/parent_urls.py:5`) | `/parent-dashboard` (`ParentGuard`) | FLAG | V | Backend flag `FEATURE_PARENT_DASHBOARD` (`accounts/parent_views.py:35`). The frontend route is always registered. |
| Explicit parent ↔ student links | system/Staff | `ParentStudentLink` (`students/models.py:145-170`) | — | CORE (if parents on) | V | |

## 5. Staff dashboard: content

| Feature | Roles | Endpoints | Screens | Class | Label |
|---|---|---|---|---|---|
| Courses list, create, price, audience | Content Mgr, Admin | `/api/dashboard/courses/` | `/courses` | CORE | V |
| Course builder (tree, placements, reorder, move) | Content Mgr, Teacher, Admin | `/api/dashboard/courses/<id>/tree/`, `/placements/`, `/placements/reorder/` | `/courses/:courseId` | CORE | V |
| Legacy course editor | same | `/api/dashboard/{modules,lectures,documents,assessments,questions,choices}/` | `/courses/:courseId/legacy` | **dead-ish** (kept for compatibility) | V |
| Content library (modules, lectures, documents, assessments; references; duplicate) | Content Mgr, Teacher | `/api/dashboard/library/*` (`dashboard_api/library_views.py:87-327`) | `/library` | CORE | V |
| Lecture upload → metadata + HLS transcode (Celery) | Content Mgr | library lectures | library / builder | CORE | V |
| External video URLs | Content Mgr | same | same | CORE | V |
| Question bank (types registry, topics, difficulty) | Content Mgr, Teacher | `/api/dashboard/library/questions/`, `/library/topics/`, `/api/courses/question-types/` | `/question-bank` | CORE | V |
| Assessment editor (marks, reveal policy, reorder) | Content Mgr, Teacher | `/api/dashboard/library/assessments/<id>/{questions,add_question,reorder-questions}/` | `/assessments/:id` | CORE | V |

## 6. Staff dashboard: students, academics, reports

| Feature | Roles | Endpoints | Screens | Class | Label |
|---|---|---|---|---|---|
| Overview / stats | Staff | `/api/dashboard/overview/`, `/stats/` | `/` | CORE | V |
| Student list (server-side pagination, search) | Student Affairs, Admin | `/api/dashboard/students/` | `/students` | CORE | V |
| Full student profile (documents need `media_access.view_student_documents`) | Student Affairs, Teacher | `/api/dashboard/student-profiles/<id>/`, `/actions/` | `/students/:userId/profile` | CORE | V |
| WhatsApp deep link to student | Staff | — | `StudentActions.tsx:14` (`wa.me`) | CORE+CFG | V |
| Student notes (categories, visible-to-family) | Teacher, Student Affairs | `/api/dashboard/student-notes/` | profile page | CORE | V |
| Exam review and manual grading | Teacher | `/api/dashboard/exam-review/students/`, `/exam-review/attempts/<id>/grade/` (`academic_views.py:224-228`) | `/exams/review`, `/exams/review/:userId` | CORE | V |
| Exam management | Teacher, Content Mgr | assessments | `/exams/manage` | CORE | V |
| Reports: overview, at-risk, courses, per-lecture, exams, integrity, idle, exam time, watch time | Admin, Teacher | `/api/dashboard/reports/*` (`dashboard_api/urls.py:71-79`) | `/reports` (5 tabs) | CORE (integrity/idle/watch-time depend on tracking → FLAG) | V |
| Behaviour sessions/events viewer | Admin | `/api/dashboard/behavior/{sessions,events}/`, `/api/tracking/{sessions,events}/` | `/behavior` | FLAG | V |
| Lookups: nationalities, governorates, education systems, contact slots, English levels, note categories, question topics | Admin | `/api/dashboard/settings/*` | `/settings` | CORE+CFG | V |
| Dashboard i18n Arabic/English with RTL | Staff | — | `dashboard/src/i18n` | CORE | V |

## 7. Platform / cross-cutting

| Feature | Endpoints / location | Class | Label | Notes |
|---|---|---|---|---|
| Behaviour tracking SDK (page views, idle, video, copy text, devtools, tab blur…) | `POST /api/tracking/track/`; SDK `frontend/src/lib/tracker.ts`, started by `TrackerBridge.tsx` | FLAG | V | Collects data on minors; privacy review pending (security report §3). The SDK now **does** start for every logged-in student. |
| Private media + signed URLs | `/api/media/f/<token>/` | CORE | V | |
| Client config endpoint | `/api/client-config/` | CORE | V | unused by SPAs |
| Notifications (email / SMS / WhatsApp / push) | none | FLAG (future) | V (absent) | No `send_mail` and no SMS SDK anywhere in `backend/`. |
| Demo data seeding | `manage.py seed_demo` (idempotent) and `manage.py seed_coverage` (`core/management/commands/`, map `core/seed_coverage_map.py`), `DemoRecord` model | CORE (tooling) | V | docs/LOCAL_DEMO_DATA.md |
| Other seeds | `seed_choices`, `seed_courses`, `seed_comprehension`, `seed_behavior`, `createtestdata`, `seed_admin`, `setup_roles` | tooling | V | `createtestdata` creates phone-password users: dev only. `createtestdata`, `seed_behavior`, `seed_demo` and `seed_coverage` refuse to run with DEBUG=False or when `DEPLOY_CLIENT_SLUG` is set; no flag overrides it (`core/dev_seed.py`). |
| Data/ops commands | `transcode_lectures`, `backfill_media_metadata`, `sync_legacy_structure`, `backfill_approval`, `migrate_media_to_s3` | tooling | V | |

## 8. Flag candidates (summary)

| Proposed flag | Exists today? | Backend | Student SPA | Dashboard |
|---|---|---|---|---|
| `parent_dashboard` | partly | enforced | ignored | n/a |
| `behavior_tracking` | partly | enforced (ingest) | ignored (SDK always starts) | Behaviour page always shown |
| `content_protection` | yes (two separate switches) | enforced | `BRAND.features.contentProtection` | n/a |
| `block_devtools` | frontend only | — | yes | — |
| `student_tracks` (SCHOOL/IG/ADULT) | exposed only | not enforced | not read | not read |
| `cart` | declared only | — | not read | — |
| `landing_new_year_promo` | declared only | — | not read | — |
| `video_watermark` | no | — | always on | — |
| `hls_transcoding` vs external-only video | no | always | — | — |
| `payment_proof_upload` / manual payments | no | always | always | always |
| `identity_documents_required` | no (rule by nationality) | hard-coded | hard-coded | — |
| `parent_login_policy` (phone-as-password vs OTP vs set-password) | no | hard-coded | — | — |
| `english_ui` (allow language switch) | no | — | always | always |
