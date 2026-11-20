# Database Migration Plan

All migrations are **additive and non-destructive**: no table or column is dropped, legacy columns stay
populated (nullable) for rollback, and every data migration is idempotent.

## 1. Migrations

| Migration | Type | Content |
|---|---|---|
| `accounts.0002_alter_user_options` | schema | `manage_staff` permission |
| `students.0002_parentstudentlink` | schema | explicit parent ↔ student link |
| `students.0003_backfill_parent_links` | data | links from `father_phone`/`mother_phone` to existing PARENT users (same rule the parent dashboard used) |
| `courses.0006_content_library_schema` | schema | `ContentPlacement`, `AssessmentQuestion`, `CourseAudience`, `QuestionTopic`; new nullable/defaulted fields; legacy FKs → nullable `SET_NULL`; `AssessmentAttempt.assessment` → `PROTECT`; constraints & indexes |
| `courses.0007_content_library_data` | data | question types → canonical; M2M education systems → audiences; legacy tree → placements; `Question.assessment` → `AssessmentQuestion(marks=1)`; lecture video source |
| `payments.0002_alter_enrollment_course` | schema | `Enrollment.course` → `PROTECT` |
| `media_access.0001_initial` | schema | permission holder (`view_student_documents`), no table |
| `token_blacklist.*` (third-party) | schema | JWT blacklist tables |
| `accounts.0003_legacy_staff_roles` | data | every existing non-superuser staff → `Administrator` group (no access lost) |

Roles' permissions are (re)applied after every `migrate` by `accounts.roles.apply_roles` (post_migrate) and
on demand by `python manage.py setup_roles`.

## 2. Legacy → new mapping

| Legacy | New |
|---|---|
| `CourseModule(course=C, parent=None)` | `ContentPlacement(course=C, module=M)` |
| `CourseModule(parent=P)` | `ContentPlacement(parent_module=P, module=M)` |
| `Lecture/Document/Assessment(module=M)` | `ContentPlacement(parent_module=M, <kind>=X)` |
| sibling order | inside a module: sub-modules, lectures, documents, assessments; each by `(order, title)`; spaced by 10 |
| `Question(assessment=A, order=o)` | `AssessmentQuestion(A, Q, order=o, marks=1)` — 1 mark = previous 1-point-per-question scoring |
| `CHOICES / MULTI_CHOICES / REWRITE` | `MCQ / MULTI_SELECT / SHORT_ANSWER` |
| `Course.education_systems` (M2M) | `CourseAudience(system, grade='')` |
| `Lecture.video_file` / `video_url` | `video_source = UPLOAD / EXTERNAL / NONE` (+ provider, id); file wins if both set |
| `AssessmentAttempt` rows | unchanged (`grading_version=1`, marks fields NULL) |

IDs of courses, modules, lectures, documents, assessments and questions are preserved, so student URLs,
attempts, enrollments, orders and media references keep working.

## 3. Verification performed (local dev DB copy — not production)

On a copy of `backend/db.sqlite3` (original untouched):
* forward: 340 placements created = expected 340 (26 root modules + 68 sub-modules + leaves); 262
  assessment-question links = 262 questions; question types 0 legacy values left; 9 audiences; 12 parent links;
* rollback `migrate courses 0005`: question types restored to legacy names, 132 lectures and 8 attempts intact;
* re-apply: succeeded (idempotent).
Automated: `courses.tests.LegacyDataMigrationTests` runs the same conversion twice on representative data.

## 4. Production procedure

1. Announce a short maintenance window (migrations are fast at current size: thousands of rows).
2. **Backup:** `deploy/backup.sh` (DB dump + media archive); confirm `pg_restore --list` succeeds.
3. Rehearse on a staging copy restored from that dump: `python manage.py migrate`, then
   `python manage.py test` against staging is NOT needed — instead spot-check: a course tree, an assessment
   (marks shown), a parent dashboard, the staff dashboard.
4. Deploy (`docker compose -f docker-compose.prod.yml up -d --build`); the web entrypoint runs `migrate`.
5. Post-checks: `SELECT count(*) FROM courses_contentplacement;` > 0; question types canonical; staff can log in
   to the dashboard and see courses; students see their courses.

Large-table notes: the biggest table is `tracking_behaviorevent` — untouched. `courses_*` tables are small;
the data migration runs row-by-row (fine at this scale; batch it if content grows past ~100k rows).

## 5. Rollback

* **Code + schema:** `python manage.py migrate accounts 0002 && python manage.py migrate courses 0005 && python manage.py migrate payments 0001 && python manage.py migrate students 0001`, then deploy the previous image.
  Legacy columns were never modified (only read), so the old code works on the rolled-back schema.
* **Data created after the upgrade** is not representable in the old schema: new placements of content
  created through the library, new audience combinations with specific grades, marks ≠ 1, and attempts with
  `grading_version=2` (their rows remain; the old UI ignores the extra fields). Prefer roll-*forward* fixes
  once staff have used the new editor.
* **Last resort:** `deploy/restore.sh` with the pre-deploy dump (loses everything after the backup).
