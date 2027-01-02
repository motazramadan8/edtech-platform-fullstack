# Content Library Architecture

## 1. Concepts

| Concept | Model | Notes |
|---|---|---|
| Course (purchasable package) | `Course` | title, description, thumbnail, price, `is_active`, audiences, created_by/at |
| Audience | `CourseAudience(course, education_system, academic_grade)` | exact valid combinations; `academic_grade=''` = all grades of that system |
| Module (library folder) | `CourseModule` (table name kept) | reusable; **its children are shared** |
| Lecture / Document / Assessment | `Lecture`, `Document`, `Assessment` | reusable library entities |
| Question bank | `Question`, `QuestionChoice`, `QuestionTopic` | independent of assessments; topic, difficulty, default marks, expected time |
| Assessment ↔ question | `AssessmentQuestion(assessment, question, order, marks)` | marks are per assessment |
| Structure | `ContentPlacement` | places one entity in one container (course root **or** module) |
| Attempt | `AssessmentAttempt` | immutable snapshot; never re-graded |

```mermaid
erDiagram
  Course ||--o{ CourseAudience : targets
  Course ||--o{ ContentPlacement : "root items"
  CourseModule ||--o{ ContentPlacement : "children (shared)"
  ContentPlacement }o--|| CourseModule : "target: module"
  ContentPlacement }o--|| Lecture : "target"
  ContentPlacement }o--|| Document : "target"
  ContentPlacement }o--|| Assessment : "target"
  Assessment ||--o{ AssessmentQuestion : ""
  Question ||--o{ AssessmentQuestion : ""
  Question ||--o{ QuestionChoice : ""
  Assessment ||--o{ AssessmentAttempt : "PROTECT"
```

## 2. Semantics (decided)

**Always-latest shared content** (product policy): editing a library entity changes it everywhere,
immediately, for every course and every student, regardless of purchase date. No versioning or snapshots.

**Module contents are shared** (user decision 2026-11-20): adding/removing/reordering items *inside a module*
changes that module in every course that places it. The UI labels modules "shared module" and warns before
structural edits inside them. To vary a module for one package, **duplicate** it.

| Operation | Effect |
|---|---|
| Edit entity (title, video, file, questions, marks…) | Everywhere (shared) |
| Add existing (`POST /dashboard/placements/`) | New reference; nothing copied |
| Duplicate (`POST /dashboard/library/<kind>/<id>/duplicate/`) | Independent deep copy (see below) |
| Reorder / move / remove a placement | Only that container (a course root, or a module — which is shared) |
| Remove placement | Never deletes the entity |
| Delete entity | Refused (409 + list of courses) while any placement references it; assessments with attempts are refused (PROTECT) |
| Deactivate entity (`is_active=False`) | Hidden from students everywhere; an inactive module hides its whole subtree |
| Delete course | Deletes only the course and its root placements; refused if it has enrollments |

**Duplicate is never hybrid:** duplicating a module copies the module, every sub-module and every
lecture/document/assessment inside it. Copies reuse the same stored file blobs (files are immutable;
replacing a file on the copy uploads a new blob). The single deliberate exception: duplicated assessments
reference the **same question-bank questions** (with copied marks/order), because questions are bank entries
by design. Duplicate the questions in the bank if fully independent questions are needed.

**Attempts are history:** `AssessmentAttempt.answers` stores each question's text, choices, correct ids,
marks and result at submission. Later edits never alter recorded scores. New attempts use the latest content.

## 3. Tree representation — why an adjacency list

| Option | Verdict |
|---|---|
| **Adjacency list (`ContentPlacement`)** | **Chosen.** Shared modules make the structure a DAG (a module can sit in many containers); trees are small; one query per depth level via BFS (`courses/tree.py`); no dependency. |
| django-mptt / treebeard (nested set, materialized path) | Rejected: model single-parent trees only; would force copying shared modules, contradicting the policy; extra dependency. |
| Recursive CTE | Possible later optimization on PostgreSQL; unnecessary at current size. |

Integrity (server-side, transactional, `courses/tree.py`):
* DB CHECK: exactly one container, exactly one target, module not its own parent.
* DB UNIQUE (conditional): an entity at most once per container.
* Cycle prevention: placing/moving a module checks it is not an ancestor of the target container.
* Concurrent edits on a container are serialized with `select_for_update` (PostgreSQL).
* Reorder requires the full sibling set (prevents lost updates from stale UIs).

## 4. Student access rules

A student can open lecture *L* through course *C* only if all hold:
1. account approved (`IsApprovedStudentOrStaff`);
2. *C* visible by audience (or `is_for_all_systems`) and active;
3. license: free course or `Enrollment` (`HasCourseAccess`);
4. *L* reachable from *C*'s root through **active** modules and is itself active.

URLs are unchanged (`/api/courses/<c>/lectures/<id>/` …). New: `/api/courses/<c>/tree/` (ordered nested tree;
content URLs only with access), `/api/courses/question-types/`.

`lecture_count` / `module_count` are derived from the tree (`tree.reachable_many`, shared BFS across a page
of courses) — never stored, so they cannot drift.

## 5. Assessment marks & grading

* Marks live on `AssessmentQuestion.marks` (> 0, DB CHECK); `Question.default_marks` is only the default
  when adding to an assessment.
* `Question.image_alt` (≤ 200) describes the question's picture for students who cannot see it. Staff APIs read and
  write it, student payloads that carry `image` carry it too, and removing the picture clears it. A new
  picture sent without one clears it too.
* Total = Σ marks; gradable = Σ marks of auto-graded questions.
* Single grader: `courses/grading.py` (frontend no longer grades).
  * MCQ / TRUE_FALSE: exactly the correct choice; multiple selections ⇒ wrong.
  * MULTI_SELECT: selected set == correct set; **no partial credit** (not in business rules).
  * SHORT_ANSWER: recorded for teacher review; excluded from the automatic score.
  * Foreign choice ids are ignored; malformed payloads → 400.
* Answer keys are never sent before submission; after submission correct ids are returned only if
  `reveal_answers == AFTER_SUBMIT`.
  `results_detail` (IMMEDIATE by default, AFTER_DATE, ON_RELEASE) decides when students and parents see more than the
  grade; the server leaves the details out until then, staff always see them, and every change of the setting is kept
  in `ResultsDetailChange` (rules: `courses/results_detail.py`). The staff see ONE setting: these three choices, and
  `NO_ANSWERS`, which is the older `reveal_answers = NEVER` (everything but the correct answers, at once).

Question types — single source of truth `courses/question_types.py`
(`MCQ, MULTI_SELECT, TRUE_FALSE, SHORT_ANSWER`); legacy `CHOICES/MULTI_CHOICES/REWRITE` are normalized
on input and converted by migration 0007.

## 6. Staff API (summary)

| Endpoint | Purpose |
|---|---|
| `GET/POST/PATCH/DELETE /api/dashboard/library/{modules,lectures,documents,assessments}/` | library CRUD (`?search=&is_active=&mine=`); create accepts `place_in_course` / `place_in_module` |
| `GET …/<id>/references/`, `POST …/<id>/duplicate/` | where used; independent copy |
| `GET …/<id>/usages/` | one row per placement: course or unit (with the courses it shows in), hidden flags, `can_remove`; "used in N" in the v2 library and builder |
| `GET /api/dashboard/library/modules/<id>/tree/` | module contents |
| `GET/POST /api/dashboard/library/assessments/<id>/questions/`, `POST …/reorder-questions/` | assessment questions |
| `PATCH/DELETE /api/dashboard/library/assessment-questions/<id>/` | marks / order / remove link |
| `/api/dashboard/library/questions/`, `/library/topics/` | question bank (`?question_type=&difficulty=&topic=&search=&exclude_assessment=`) |
| `POST/PATCH/DELETE /api/dashboard/placements/`, `POST /placements/reorder/` | structure ops (a DELETE writes `event=placement_removed` to the `security` log) |
| `GET /api/dashboard/courses/<id>/tree/`, course CRUD with `audiences` | course builder |

Legacy module-centric endpoints (`/dashboard/modules|lectures|documents|assessments|questions|choices/`) remain
for compatibility and write through to placements/links.

## 7. Dashboard UX

* **Courses → Course builder** (`/courses/:id`): audience editor, publish toggle, folder tree, *Add to course*
  / *Add inside module* (create new or add existing), ↑/↓ reorder, *Move to…*, activate/deactivate,
  *Replace with independent copy*, remove. Assessments link to the assessment editor.
* **Content library** (`/library`), **Question bank** (`/question-bank`), **Assessment editor**
  (`/assessments/:id`: add from bank, per-question marks, reorder, total).
* Previous editor kept at `/courses/:id/legacy` during transition.
* Drag-and-drop intentionally deferred until the API proved reliable.
