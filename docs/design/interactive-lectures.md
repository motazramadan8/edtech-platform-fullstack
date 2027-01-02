# Design: interactive in-video questions, lecture chapters, lecture studio

Status: **approved** with all 14 defaults in §7 and **built** in step 2 (see "As built" at the end).
The approved design below is kept as written; differences are listed in "As built".
Branch: `feat/interactive-lectures` from `origin/main` = `9a65aa7` (PR #40 merged, CI run 47383889954 green),
with the PR #40 review notes cherry-picked (`ee6ff7c`).

Three catalog features, all OFF by default, switched on per client by the signed flags file
([FEATURE_ENTITLEMENTS.md](../FEATURE_ENTITLEMENTS.md)):

| Key | New? | Gates |
|---|---|---|
| `lecture_studio` | **new catalog key** | the studio page and its upload / status endpoints |
| `lecture_chapters` | exists | chapter endpoints, chapter editor, chapters in the student player |
| `interactive_questions` | exists | checkpoint endpoints, question editor, checkpoint overlay, the results category |

Each endpoint is gated by the flag of the data it serves (a chapter endpoint needs `lecture_chapters` even when
called from the studio). Every new endpoint answers **404** while its flag is off (`requires_feature` first in
`permission_classes`). The UI is hidden with `FeatureRoute` / `FeatureGate`.

---

## 0. Prerequisite: PR #40 review fixes (first commit of step 2)

**(a) Durable version write.** `core.feature_entitlements._accept_version` currently runs in a savepoint, so an
outer transaction that rolls back also rolls back the accepted version while the worker keeps the new verdict
cached. Change: write it in `transaction.atomic(durable=True)`. When the caller is already inside an outer
`atomic()` (durable raises `RuntimeError`), write it on a **separate database connection**
(`connections.create_connection('default')`, committed and closed immediately). Django's `TestCase` transactions
do not count as outer blocks for `durable=True`, so ordinary tests keep their isolation.
Test (`TransactionTestCase`): inside `with atomic(): accept v8; raise`, then outside the block the stored
version is still 8 and a v7 file is rejected.

**(b) Every parser error fails closed once.** In `core.feature_file.verify`, catch `ValueError`,
`RecursionError`, `OverflowError` and `TypeError` from both `json.loads` calls (huge integers, deep nesting) as
`bad_json` / `bad_payload`; reject `version` above 2^63−1 (`bad_payload`, so it never reaches the database). In
`enabled_features`, an unexpected exception stores an all-OFF verdict for that file identity (not `retry`), so
the same file is not re-parsed and a traceback is not logged on every call.
Tests: a 5,000-digit number, 100,000 nested arrays, version 2^63 → OFF, logged **once** over 5 calls, and
`verify` is not called again until the file changes.

Mutation proofs for both (SHA-256 restore check), as in PR #40.

---

## 1. Data model

A new Django app **`interactive`** (`backend/interactive/`) holds everything, so `courses` models are not
changed. Its first migration (`interactive/0001_initial.py`) has only `CreateModel` operations (constraints
declared inside them): class **safe** under docs/MIGRATION_POLICY.md. No existing table is altered.

### `LectureChapter`
| Field | Type | Notes |
|---|---|---|
| `lecture` | FK `courses.Lecture`, `CASCADE`, `related_name='chapters'` | chapters hold no student data |
| `title` | `CharField(120)` | required, stripped, non-empty |
| `start_seconds` | `PositiveIntegerField` | |
| `created_by`, `created_at`, `updated_at` | as `LibraryEntityMixin` | audit |

Constraints: `UniqueConstraint(lecture, start_seconds)`. Ordering by `start_seconds`; a chapter ends where the
next one starts (or at the video's end), so chapters cannot overlap by construction.
Validation (whole set, saved atomically by a replace-all endpoint): starts strictly increasing; first chapter at
0 s; every start < `duration_seconds`; at most 100 chapters; each chapter at least 5 s long. (YouTube-like; see
open question Q4.)

### `LectureCheckpoint`
| Field | Type | Notes |
|---|---|---|
| `lecture` | FK `courses.Lecture`, `PROTECT`, `related_name='checkpoints'` | PROTECT: see attempts |
| `at_seconds` | `PositiveIntegerField` | < `duration_seconds` |
| `question` | FK `courses.Question`, `PROTECT` | any existing type; the bank cannot delete a question in use |
| `on_wrong` | `CharField(8)`: `continue` / `retry` | per checkpoint |
| `feedback_correct` | `TextField(blank)` | shown only after a correct answer |
| `feedback_wrong` | `TextField(blank)` | shown only after a wrong answer; must not give the answer away (editor hint) |
| `is_active` | `BooleanField(default=True)` | "delete" of a checkpoint with attempts = deactivate |
| `created_by`, `created_at`, `updated_at` | | audit |

Constraints: `UniqueConstraint(lecture, at_seconds, condition=Q(is_active=True))`; `CheckConstraint(on_wrong in
('continue','retry'))`. A `SHORT_ANSWER` question (not auto-graded) is allowed only with `on_wrong='continue'`
(validation; see Q1).

### `CheckpointAttempt` (every answer, server side)
| Field | Type | Notes |
|---|---|---|
| `user` | FK user, `CASCADE` | the student |
| `checkpoint` | FK `LectureCheckpoint`, `PROTECT` | |
| `course` | FK `courses.Course`, `SET_NULL`, null | the course the student watched it in (a lecture can sit in several) |
| `attempt_number` | `PositiveIntegerField` | 1, 2, … per (user, checkpoint) |
| `selected_choice_ids` | `JSONField(list)` | as submitted, deduplicated, filtered to the question's choices |
| `text_answer` | `TextField(blank)` | `SHORT_ANSWER`, max 5,000 chars (same as exams) |
| `is_correct` | `BooleanField(null=True)` | `null` = waiting for teacher review (`SHORT_ANSWER`) |
| `question_snapshot` | `JSONField` | text, type, choices with `is_correct` at answer time (results stay correct if the bank changes) |
| `created_at` | `DateTimeField(auto_now_add)` | |

Constraints: `UniqueConstraint(user, checkpoint, attempt_number)`. Index on `(user, created_at)`.
"Completed" is derived, never stored: `continue` → any attempt exists; `retry` → a correct attempt exists.
**No data loss:** attempts PROTECT their checkpoint, and checkpoints PROTECT their lecture. A checkpoint with
attempts is deactivated, never deleted. A lecture whose checkpoints have attempts cannot be hard-deleted (the
library already refuses to delete placed lectures; see Q12).

Grading reuses `courses.grading` rules (MCQ / TRUE_FALSE: exactly the single correct choice; MULTI_SELECT: exact
set, honouring `max_selections`; SHORT_ANSWER: `null`). The grading logic is extracted into one pure helper
(`grade_one(question, selected, text)`) and called by both. `submit_attempt` keeps its output unchanged, which the
existing grading tests prove.

**Existing grade totals stay unchanged.** Checkpoint attempts live in their own table; nothing writes
`AssessmentAttempt`, and `results_overview`, reports, insights and exam review do not read the new table. A test
creates checkpoint attempts and asserts that `/api/students/me/results/`, the parent results and every report
return byte-identical JSON.

---

## 2. API

Common rules for every student endpoint: `requires_feature(<flag>)` **first** (404 when off), then
`IsApprovedStudentOrStaff`, `HasCourseAccess` (license for `course_pk`), course visibility, and
`tree.course_contains(course_pk, 'lecture', lecture_pk)`. A checkpoint id must belong to that lecture and be active
(else 404). The same guards protect `/api/courses/<c>/lectures/<l>/` today.

### Student

| Method & path | Flag | Purpose |
|---|---|---|
| `GET /api/courses/<c>/lectures/<l>/chapters/` | `lecture_chapters` | `[{"id", "title", "start_seconds"}]` ordered |
| `GET /api/courses/<c>/lectures/<l>/checkpoints/` | `interactive_questions` | checkpoint payload below |
| `POST /api/courses/<c>/lectures/<l>/checkpoints/<id>/answer/` | `interactive_questions` | grade one answer; throttle `checkpoint_answer` (30/min per user, env `THROTTLE_CHECKPOINT_ANSWER`) |
| `GET /api/interactive/me/results/?page=N` | `interactive_questions` | the student's "Interactive questions" category |

**Student checkpoint payload** (built by an explicit allow-list serializer, never a `ModelSerializer` over
`Question` / `QuestionChoice`):

```json
[
  {
    "id": 41,
    "at_seconds": 200,
    "on_wrong": "retry",
    "completed": false,
    "attempts": 1,
    "question": {
      "id": 812,
      "question_type": "MCQ",
      "text": "Which tense is used in …?",
      "image": "https://…/signed-short-lived-url",
      "image_alt": "A boy catching a bus",   // the picture's description, staff-written; "" when there is none
      "max_selections": 1,
      "choices": [ {"id": 3301, "text": "Present perfect", "order": 0},
                   {"id": 3302, "text": "Past simple",     "order": 1} ]
    }
  }
]
```

Why it carries no answer:
- Choices are serialized from `{id, text, order}` only. `QuestionChoice.is_correct` is never read by this
  serializer. This is the existing `StudentQuestionChoiceSerializer`, already used for exams.
- `feedback_correct` and `feedback_wrong` are not in it. Feedback is only returned by the answer endpoint, after
  grading, and only the text that matches the verdict.
- No snapshot, score, correct id or count of correct choices. `max_selections` is the question's configured
  limit, as exams send today, not the number of correct choices.
- Tests (failing first): a recursive key scan of the payload rejects `is_correct`, `correct*`, `feedback*`,
  `explanation`, `answer*` and `snapshot`. A value scan of the whole response checks it contains neither the
  correct choice ids in any field other than `choices[].id` nor the feedback texts. Both are run for every question
  type. A mutation that adds `is_correct` to the choice serializer must make them fail.

**Answer request / response**

```json
POST …/checkpoints/41/answer/        {"selected_choice_ids": [3302], "text_answer": ""}

200 {"verdict": "wrong",   "attempt_number": 1, "completed": false, "feedback": "<feedback_wrong>"}            // retry, wrong
200 {"verdict": "correct", "attempt_number": 2, "completed": true,  "feedback": "<feedback_correct>"}          // correct
200 {"verdict": "wrong",   "attempt_number": 1, "completed": true,  "feedback": "<feedback_wrong>",
     "correct_choice_ids": [3301]}                                                                             // continue, wrong (Q2)
200 {"verdict": "pending_review", "attempt_number": 1, "completed": true, "feedback": ""}                       // SHORT_ANSWER
409 {"detail": "already completed"}                       // completed checkpoints accept no further attempts
404                                                       // flag off, not enrolled in a visible course, other lecture, inactive
429                                                       // throttled
```

Under `retry`, the correct answer is **never** returned, not even after a correct answer: the student found it.
Under `continue`, the correct choice ids are returned only **after** the student's submission (Q2).

### Staff: studio, chapters, checkpoints (dashboard API)

Permissions reuse what decides "may edit this lecture" today (`ContentOwnershipPermission` on `Lecture`):
- reads need `courses.view_lecture`;
- writes need `courses.change_lecture` and `can_manage_object(user, lecture)` (the owner, `manage_all_content`,
  or a superuser).

No new role and no new permission.

| Method & path | Flag | Purpose |
|---|---|---|
| `GET /api/dashboard/studio/lectures/<id>/` | `lecture_studio` | lecture + processing status + preview URL + `can_edit` |
| `POST /api/dashboard/studio/lectures/` | `lecture_studio` | create a draft lecture (title, description); returns id |
| `POST /api/dashboard/studio/lectures/<id>/upload/` | `lecture_studio` | start an upload: returns an **upload ticket** (§5) |
| `GET /api/dashboard/studio/lectures/<id>/status/` | `lecture_studio` | `{"metadata_status","hls_status","duration_seconds","renditions"}`, polled |
| `GET`/`PUT /api/dashboard/studio/lectures/<id>/chapters/` | `lecture_chapters` | read / replace all chapters (validated as a set, one transaction) |
| `GET`/`POST /api/dashboard/studio/lectures/<id>/checkpoints/` | `interactive_questions` | list (staff payload **with** answers and feedback) / create |
| `PATCH`/`DELETE /api/dashboard/studio/lectures/<id>/checkpoints/<cp>/` | `interactive_questions` | edit / delete (deactivate when attempts exist) |
| `GET /api/dashboard/interactive/students/<user_id>/results/` | `interactive_questions` | teacher view per student; needs `courses.view_assessmentattempt` (who may see exam results today) |
| `GET /api/dashboard/interactive/lectures/<id>/results/` | `interactive_questions` | per-checkpoint success rate and attempts, same permission |

Question picking reuses the existing question-bank endpoint (`/api/dashboard/questions/`); no new endpoint.

---

## 3. Player state machine (student)

One pure TypeScript module (`lib/interactive/machine.ts`, no React, fully unit-tested) owns the rules. It drives
`ProtectedPlayer` through two optional props, `markers` and `guard`. With those props absent the player behaves
exactly as today.

```
           ┌──────────── seek (guarded) ───────────┐
           ▼                                       │
 LOADING ─► READY ─► PLAYING ◄──── resume ──── VERDICT_OK
                      │   ▲                         ▲
            user pause│   │play                     │ correct, or `continue`
                      ▼   │                         │
                   PAUSED ┘                         │
                      │                             │
  PLAYING: current ≥ gate.at − 0.25 s               │
                      ▼                             │
                 AT_CHECKPOINT ── submit ──► SUBMITTING ─► VERDICT_WRONG ── `retry`: answer again ─► AT_CHECKPOINT
                 (engine paused, overlay,         │
                  play disabled, no skip)         └─ network error ─► AT_CHECKPOINT (keeps the answer, "try again")
```

Definitions:
- **gate** = the earliest active checkpoint that is not `completed`. `completed` comes from the server (§1), so a
  checkpoint finished in an earlier viewing is not a gate on rewatch.
- **At a gate** the engine is paused and the question overlay covers the video. Play, keyboard play and
  click-to-play are ignored. There is no skip or close button, including in fullscreen (the overlay is inside the
  fullscreen container).
- **Verdict.** `correct`, or `continue` with any verdict, marks the checkpoint completed locally (and on the
  server), shows the feedback, and a "Continue" button resumes. `retry` with `wrong` shows the feedback and the
  same question again (attempt n+1). `pending_review` acts like `continue`.

Seeking rules (`guard(target)`), applied to the progress bar, ±5/±10 s keys and buttons, and chapter clicks:
- target ≤ current: always allowed (backwards).
- target ≤ gate.at: allowed.
- target > gate.at: clamped to `gate.at`, a short notice ("Answer the question at 03:20 first"), then the
  checkpoint triggers.
- **Drift guard** on every `timeupdate`: if `current > gate.at + 0.5 s` (a jump that bypassed the controls, a
  long frame, a browser extension), the player seeks back to `gate.at` and opens the checkpoint. `ended` before
  the last gate is treated the same way.
- With no gate (all completed, or no checkpoints): free seeking, as today.

All three engines (encrypted HLS/MP4, YouTube, Vimeo) already route every seek through `engine.seek()`, and the
YouTube/Vimeo iframes sit under the player's click overlay. So one guard covers them all.

**Limit, stated plainly:** seeking is enforced in the browser. A student who edits the page's JavaScript can move
the playhead. The server-side guarantees are different and hold regardless:
- no answer is sent before submission;
- every attempt is stored;
- `retry` is completed only by a correct answer;
- results show exactly what was answered.

(Q7 asks whether stronger enforcement is wanted.)

Chapters in the player:
- tick marks on the progress bar at each `start_seconds`;
- the current chapter title is shown next to the time;
- a chapter list (button "Chapters") opens a panel: clicking a chapter calls `guard(start)`.

Checkpoint markers are drawn on the same bar: a diamond, filled when completed.

---

## 4. Screens

### Dashboard (staff): its own design system, `dashboard/src/index.css` tokens

Reused: `Panel`, `Field`, `Modal`, `ErrorBox`, `Empty` (`components/lib/ui.tsx`), `Dropzone` (with its
`progress` prop), `ConfirmDialog`, `badge`/`button`/`input`/`select` (`components/ui`), the `ce-input` /
`badge-*` classes, lucide icons, i18n keys in the existing locale files (Arabic + English, RTL-safe).

**Entry.**
- The Library page gets one "Open in studio" action per lecture (`FeatureGate feature="lecture_studio"`) and a
  "New lecture in studio" button.
- The existing lecture form and upload stay exactly as they are: with the flag off nothing on that page changes.
- New route `/studio/lectures/:id` (`FeatureRoute` + `RequireArea area="library"`), loaded lazily, so the
  dashboard's main bundle does not grow.

**Studio page** (two columns on desktop, stacked on mobile):
1. **Header**: title (editable), processing badge (`Uploading 42 %` → `Processing` → `Ready` / `Failed`),
   "Preview as student" toggle.
2. **Upload panel** (`Panel` + `Dropzone`): file picker, then a real percentage from `xhr.upload.onprogress`
   (the same mechanism as `lib/upload.ts` today). Once it reaches 100 %, the status endpoint is polled every 3 s
   while `metadata_status`/`hls_status` is `PENDING`/`PROCESSING`. Polling stops on `READY`/`FAILED`. On
   `FAILED`: an `ErrorBox` with "Try again" (re-upload).
3. **Preview player**: a small HLS player (hls.js, loaded with the studio chunk only) using a staff preview URL.
   Shows the current time to the second.
4. **Timeline** under the player: a horizontal bar for the full duration with
   - coloured bands for chapters, titles on hover;
   - diamonds for checkpoints;
   - the playhead.

   Clicking the bar seeks the preview; dragging a marker moves it (snapped to whole seconds, validated on save).
5. **Chapter editor** (`FeatureGate lecture_chapters`): a table of rows (`m:ss` input, title, delete), "Add at
   current time", "Save chapters" (one PUT; server errors shown per row).
6. **Question editor** (`FeatureGate interactive_questions`): a list of checkpoints (time, question excerpt,
   policy badge `Continue` / `Retry until correct`). "Add question at current time" opens a `Modal` with:
   - a time input (`m:ss`, or "use current time");
   - a question picker (search the bank, filter by type/topic: the Question Bank list in compact form);
   - a policy radio;
   - "feedback when correct" and "feedback when wrong" (the latter with the hint "do not give the answer away").

   Saving calls POST/PATCH.
7. **Preview as student**: switches the preview player into student mode with the same state machine and
   overlay as the student app. Nothing is recorded (no attempts are posted: answers are checked locally against
   the staff payload, since staff already see the answers).

### Student app: brand tokens, no hard-coded colours (CI colour check), RTL

**Lecture page** (unchanged layout):
- `ProtectedPlayer` gets markers, chapter ticks and the checkpoint overlay, only when the features are on and the
  lecture has chapters or checkpoints.
- Below the player, a "Chapters" list (`FeatureGate lecture_chapters`) uses the page's existing card style.

**Checkpoint overlay** (inside the player, so it also works in fullscreen):
- question text and image;
- choices as large tappable options (radio for single, checkboxes for multi with the max shown), or a textarea for
  short answer;
- a "Submit" button with a busy state.

After the verdict:
- correct: green ✓ + feedback + "Continue";
- wrong under `retry`: feedback + "Try again" (choices cleared);
- wrong under `continue`: feedback + the correct choice marked (Q2) + "Continue";
- short answer: "Answer saved; your teacher will review it" + "Continue".

The overlay is keyboard accessible and focus-trapped, with `aria-live` on the verdict, and works on 360 px phones.

**Results page**: a separate "Interactive questions" section (`FeatureGate interactive_questions`) under the
existing results. It shows per lecture:
- checkpoints answered and how many were correct the first time;
- attempts per checkpoint;
- pending reviews.

It never changes the existing totals, cards or trend.

**Teacher view**: on the student profile page (dashboard), a new tab "Interactive questions" (`FeatureGate`)
lists the same data with every attempt (answer, verdict, attempt number, time). The lecture studio also shows
per-checkpoint success rates.

---

## 5. Upload and processing today, and the storage interface

**Today.**
- The Library and Course Builder pages send the file as one multipart `POST`/`PATCH` to
  `/api/dashboard/library/lectures/` with XHR (`dashboard/src/lib/upload.ts`). That gives a real upload
  percentage.
- Django validates the file (`validate_video_upload`, `UPLOAD_MAX_VIDEO_MB`, default 2 GB) and stores it with
  `Lecture.video_file` on the **default (private) storage**: local disk or S3, chosen by `MEDIA_BACKEND`.
- After commit, `courses.tasks.schedule_video_metadata` queues two Celery tasks:
  - `extract_video_metadata` (ffprobe: duration, size, resolution; `metadata_status` PENDING → READY/FAILED);
  - `transcode_lecture_hls` (ffmpeg: AES-128 HLS ladder up to the source height; `hls_status` PENDING →
    PROCESSING → READY/FAILED). It uploads the output with `courses.hls.upload_dir` and deletes old versions with
    `delete_dir`, both on `default_storage`.
- The Library page shows only a "metadata is being extracted" line and does not poll. The student player uses HLS
  once `hls_status=READY`, otherwise the progressive file.

**Storage interface** (new, `media_access/video_storage.py`): the one place the studio and the video pipeline
touch storage, so R2 can replace it in the next task without touching callers.

```python
class VideoStorage(Protocol):
    def begin_upload(self, lecture, *, filename, size, content_type) -> UploadTicket: ...
        # today: {"mode": "proxy", "method": "POST", "url": "/api/dashboard/studio/lectures/<id>/upload/file/",
        #         "field": "video_file"}
        # R2 (next task): {"mode": "direct", "parts": [...presigned PUT URLs], "complete_url": ...}
    def complete_upload(self, lecture, ticket_result) -> None: ...   # proxy: no-op; R2: finalize multipart, set video_file
    def open_source(self, name) -> BinaryIO: ...                      # transcoder input
    def save_tree(self, local_dir, prefix) -> None: ...               # HLS output (today: hls.upload_dir)
    def delete_tree(self, prefix) -> None: ...                        # old HLS versions (today: hls.delete_dir)
    def signed_url(self, name, *, request, ttl) -> str: ...           # segments (today: media_access.signing)
```

- **Implementation now:** `DjangoVideoStorage(default_storage)`, which wraps exactly the existing functions.
  The studio uses only this interface; the upload goes through a new studio endpoint that saves via the same
  `FileField` and calls the same `schedule_video_metadata`.
- **Existing callers** (Library form, Celery tasks, `hls_views`) are **not** rewired in this task, so their
  behaviour cannot change. The R2 task moves them to the interface. A test asserts the interface's default
  implementation produces the same storage names as the current code.
- **The frontend** studio understands both ticket modes from day one, so R2 needs no studio change.

**Staff preview playback.** The studio needs a playback URL for a lecture that may not be placed in any course.
HLS tokens today carry a course id, and the key endpoint re-checks course access. Add a **preview token** (`c=0`)
accepted only when the requesting user passes `is_content_staff` and has `courses.view_lecture`. Existing tokens
take the existing code path unchanged (see Q8).

---

## 6. Test plan

**Step 0:** durable write survives an outer rollback (`TransactionTestCase`); every parser error is OFF, logged
once, not re-parsed; mutation proof for each.

**Backend** (new files only; no existing test file changes):
1. *Flags:*
   - every new endpoint returns 404 with its flag off, for anonymous users, students and staff;
   - 200 with it on;
   - the route snapshot (the PR #40 tool) of main vs branch shows only additions.
2. *Answer leak (failing first):* the payload key and value scans above, for MCQ / MULTI_SELECT / TRUE_FALSE /
   SHORT_ANSWER, on the list endpoint and on the lecture endpoint (which must not gain checkpoint data).
   - A `retry` wrong answer returns no correct ids.
   - Feedback for the other verdict is never returned.
   - Mutation: add `is_correct` to the choice payload, then the tests fail and restore with the SHA-256 check.
3. *Permissions (failing first):* answers come only from approved students with a course license and a visible
   course whose tree contains the lecture. The checkpoint must belong to the lecture in the URL. The following
   are all refused:
   - not enrolled (paid course);
   - another course's lecture;
   - an inactive checkpoint;
   - a parent;
   - an unapproved student;
   - staff posting an answer (Q10);
   - the throttle (429).

   Studio writes are refused when the user:
   - lacks `change_lecture`;
   - is not the owner and lacks `manage_all_content`;
   - is a student.

   Teacher results need `view_assessmentattempt`. Mutation: drop `can_manage_object`, then the tests fail and
   restore.
4. *Grading:* every type, `max_selections`, duplicate and foreign choice ids, attempt numbering under concurrency
   (unique constraint plus a retry loop), 409 after completion, snapshot stored.
5. *Chapters:* ordering, first at 0, ≥ 5 s, within duration, duplicates, replace-all atomicity.
6. *Checkpoints:*
   - time within duration;
   - one active checkpoint per second;
   - SHORT_ANSWER only with `continue`;
   - deactivate instead of delete when attempts exist;
   - the question bank cannot delete a used question.
7. *Totals unchanged:* existing results, parent results and reports return identical JSON with checkpoint
   attempts present.
8. *Storage interface:* the default implementation matches today's names and paths; the ticket is `proxy`.

**Frontend** (Vitest):
- `machine.ts` (failing first for the seek rule):
  - forward seek past a gate is clamped;
  - backward seek is free;
  - a seek to a target before the gate is allowed;
  - completed checkpoints never gate;
  - the drift guard;
  - `retry` loops until correct;
  - `continue` resumes;
  - a network error keeps the overlay;
  - `ended` before a gate is caught.

  Mutation: remove the clamp, then the tests fail and restore.
- Overlay:
  - no skip or close control exists;
  - play is ignored while at a checkpoint.
- Hiding:
  - with the flags off, the lecture page, results page, library page and profile page render exactly as on main;
  - with the flags on, the new UI appears.
- Studio:
  - `m:ss` parsing;
  - timeline placement;
  - upload percentage from a mocked XHR;
  - status polling stops on READY/FAILED;
  - preview mode posts nothing.

**Identical with flags off**: full existing backend and frontend suites unchanged and green; route snapshot diff =
additions only; Playwright screenshots of the student lecture page, results page and dashboard library page on main
vs branch with flags off, compared pixel by pixel. The only network difference is one cached `GET /api/features/`
(see Q10).

**Checks before the one push:**
- backend tests (SQLite and, if Docker works, PostgreSQL);
- frontend and dashboard lint, typecheck, tests and build;
- client isolation and the template-neutral build;
- colour check, `flags.py check`, `check-migrations.py`, `check-workflows.py`;
- a client-name grep and gitleaks on the diff.

**Screenshots:** studio (upload in progress, processing, timeline with chapters and markers, question modal) and
student player (chapters list, overlay, wrong under `retry`, correct), taken from a local run with a signed dev
flags file (`features_dev`).

---

## 7. Open questions (defaults in **bold** are what I will build unless you decide otherwise)

1. **Short-answer questions** at a checkpoint cannot be graded instantly. **Allowed with `continue` only: saved as
   "waiting for teacher review", playback resumes.** Alternative: not allowed at checkpoints.
2. **Under `continue`, show the correct choice after a wrong answer?** **Yes, after submission only.** Under
   `retry`: never.
3. **"Enrolled"** means the same as exams today: **`has_course_access` (an enrollment, or the course is free)**.
   Alternative: require an `Enrollment` row even for free courses.
4. **Chapter rules:** **first chapter at 0:00, each ≥ 5 s, max 100.** YouTube also requires at least three
   chapters; I propose not to.
5. **External (YouTube / Vimeo) lectures** have no server-side duration. **The studio records the duration the
   player reports (stored once, used for validation).** Alternative: chapters and checkpoints for uploaded videos
   only in v1.
6. **A completed checkpoint on rewatch:** **not shown again (marker shown as done).** Alternative: shown as
   optional practice, not recorded.
7. **Seek enforcement is client-side** (§3). **Accept for v1.** A stronger option is a server-side watch
   heartbeat, or refusing HLS segments past an unanswered gate. That would be a separate, larger change.
8. **Staff preview token** in `hls_views` (`c=0`, staff only) touches an existing file; the existing token path
   is unchanged. **Proceed.**
9. **Sharing the player logic between the two apps:** **`machine.ts` lives in the student app and is copied to
   the dashboard by `scripts/flags.py gen`, with CI failing if the copies differ** (the same pattern as
   `features.gen.ts`). Alternative: a `@shared` Vite alias, which changes build config in both apps.
10. **The only change with the flags off:** the lecture, results and library pages make one cached
    `GET /api/features/` (returns `[]`); nothing visible changes. Staff answering checkpoints in the student app:
    **refused (staff preview in the studio instead).** OK?
11. **Rate limit:** **30 answers/min per user.** No cap on retries under `retry` (the student must reach the
    correct answer).
12. **Deleting a lecture whose checkpoints have answers:** **refused** (attempts are kept). An admin can deactivate
    the lecture instead.
13. **Teacher results permission:** **reuse `courses.view_assessmentattempt`** (whoever sees exam results today).
14. **New dependency:** `hls.js` in the dashboard (studio chunk only, same version as the student app). **OK.**

## As built (step 2)

Where the code is:

| Area | Files |
|---|---|
| Models, migration (class "safe": three `CreateModel`) | `backend/interactive/models.py`, `migrations/0001_initial.py` |
| Rules: completion, allow-listed student payloads, grading, attempts, chapter / checkpoint validation | `backend/interactive/services.py` (grading reuses `courses.grading.grade_one`) |
| Student endpoints (`/api/courses/<c>/lectures/<l>/chapters|checkpoints/…`) | `backend/interactive/student_views.py`, `course_urls.py` |
| Studio endpoints (`/api/dashboard/studio/…`), teacher results (`/api/dashboard/interactive/…`), own results (`/api/interactive/me/results/`) | `backend/interactive/studio_views.py`, `results_views.py`, `results.py`, `permissions.py`, `urls.py` |
| Storage interface (today's storage wrapped; R2 is the next implementation) | `backend/media_access/video_storage.py` |
| Staff preview token (course id 0) | `backend/courses/hls_views.py` (`PREVIEW_COURSE_ID`, `_preview_allowed`) |
| Seek / question rules (pure) | `frontend/src/lib/interactive/machine.ts`, copied to the dashboard by `scripts/flags.py gen` (CI `check` fails on drift) |
| Student player | `frontend/src/components/video/ProtectedPlayer.tsx` (optional `interactive` prop), `components/interactive/*` |
| Studio | `dashboard/src/pages/studio/*` (lazy chunk; hls.js only there), `services/studioApi.ts`, profile tab `pages/students/InteractiveResultsTab.tsx` |

Rate limit: answers are throttled per student across all checkpoints at **30/min**
(`THROTTLE_CHECKPOINT_ANSWER`, scope `checkpoint_answer`, `interactive/throttling.py`); no cap on retries.

Differences from the design text:
- The studio's external-video duration (Q5) is recorded from the YouTube IFrame API. A Vimeo embed in the studio
  has no time reporting, so a Vimeo lecture without a known duration cannot get chapters or questions yet (NOTE).
- The student page switches from the plain player to the interactive one when `/api/features/` answers with a
  flag on; that answer arrives before the student can usually press play, and the drift guard sends playback
  back to an open question if it was already past one.
- An edited question time keeps its attempts; swapping the question of an answered checkpoint is refused
  (remove it and add a new one), so stored attempts always describe the question that was asked.
- Deleting (Q12): a checkpoint is deleted with its lecture while nobody answered it; once a student answered, the
  attempts protect it and the Library refuses the delete with 409. A bank question used by a checkpoint cannot be
  deleted (409, like a question used by an assessment); it can be deactivated.

## Review notes (PR #41) and how they were resolved

The independent review of PR #41 (head `f8c2a64`, merged as `cd9994e`) found no blocker and nine notes. Each note
is quoted as the reviewer wrote it, followed by its resolution (branch `fix/interactive-hardening`). The rule
tests are in `backend/interactive/tests_hardening.py`, and the default-client proof is in `tests_client_configs.py`.

1. **NOTE (closest to data loss)**: backend/dashboard_api/views.py:262-273 (`_LegacyLeafViewSet.destroy`, used by
   `DashboardLectureViewSet`). The method runs `obj.placements.all().delete()` and then `obj.delete()` with no
   surrounding `transaction.atomic`, and `ATOMIC_REQUESTS` is not set. Before this PR nothing but placements
   protected a Lecture; now a lecture with an answered checkpoint raises `ProtectedError` through checkpoint
   CASCADE and attempt PROTECT. Scenario: `interactive_questions` is on and a student has answered a question in
   lecture L. Staff delete L from the legacy course editor (`/courses/:id/legacy`). The placement is deleted and
   committed, then the API answers 409 "cannot delete". L silently disappears from the course while staff are
   told nothing happened. No student answers are lost, and L can be placed again from the library. Assessments
   with attempts already behave this way on main. Fix: wrap lines 267-270 in `transaction.atomic()`.
   **Resolved:** removing the placements and deleting the entity now happen in one transaction. A refused delete
   (409) or any failure part-way keeps the placements. This applies to lectures, documents and assessments.
   Tests: answered lecture (409, placement kept), a forced database error part-way (500, nothing deleted).
2. **NOTE**: backend/dashboard_api/views.py:321-330 (legacy `DashboardQuestionViewSet.destroy`). Deleting a
   question that is used as a checkpoint raises `ProtectedError` inside the atomic block, so the API returns 500.
   The bank view (library_views.py:267-270) was changed to answer 409; this path was not. Scenario: in the legacy
   assessment editor, staff delete a question that also sits in a lecture video. They get a 500, and everything
   is rolled back, so nothing is lost.
   **Resolved:** it now answers 409 with the same message as the bank, and its links and the question are kept.
3. **NOTE (an answer can be seen in another context)**: interactive/services.py:190-207 (`validate_checkpoint`)
   and studio_views.py:196-207. Any active bank question can be attached, including one linked to an assessment.
   Scenario A: under `continue`, a wrong checkpoint answer returns `correct_choice_ids` for a question that is also
   in an exam the student has not taken yet. Scenario B: the student checkpoint list shows the text and choices
   of an upcoming exam question. The student did submit the checkpoint, so this is not rule (2), but the same
   answer is then known for the exam. Consider refusing questions that have `assessment_links`, or documenting it.
   **Resolved:** the server refuses, on create and on update, a question that belongs to an exam or quiz (an
   assessment link, or the legacy direct `assessment` field). The 400 response carries
   `code: question_in_assessment`. In the other direction, adding a question that sits in a lecture video to an
   assessment is refused too.
4. **NOTE**: studio_views.py:249-261 (checkpoint PATCH). `on_wrong` can be changed after students have answered.
   Changing continue→retry reopens checkpoints for students who answered wrong and were already shown the
   correct ids, and it changes their "completed" status after the fact. Separately, a bank edit can turn a
   question used under `retry` into SHORT_ANSWER, which `validate_checkpoint` only blocks when the checkpoint is
   written. The verdict is then always `pending_review`, which `completed_ids` never counts as completed under
   `retry`, so the student is asked again on every viewing.
   **Resolved:** once any attempt exists, changing `on_wrong` is refused with 400 `code: answered_locked`. The
   studio disables the choice and explains why. Under `retry`, a `pending_review` attempt now completes the
   question (§3: "pending_review acts like continue"), so the student is never asked forever.
5. **NOTE (UX)**: frontend/src/components/interactive/CheckpointOverlay.tsx:41-45. Only a 409 releases the overlay.
   A 403 or 404 shows a generic error and the student cannot get past the question. Scenario: content staff
   viewing a lecture in the student app hit the first question and get 403 "students only", leaving them stuck.
   Scenario: staff deactivate a checkpoint while a student is watching, so the answer returns 404 and the student
   is stuck until they reload.
   **Resolved:** a 403 or 404 means this viewer cannot answer this question. The box says so ("This question isn't
   available to you right now") and offers Continue. Continue releases the question for this viewing only:
   nothing is recorded as answered, the list is reloaded so a removed question disappears, and no answer is shown.
   A 429, network error or server error keeps the question so the student can try again. A 409 moves on at once,
   as before.
6. **NOTE (future R2)**: dashboard/src/pages/studio/UploadPanel.tsx:12-14. The staff JWT is sent as
   `Authorization` to whatever `ticket.url` the server returns. Today that is a same-origin proxy URL, so it is
   fine. A future "direct" (R2 presigned) ticket would hand the staff bearer token to a third party unless this is
   changed.
   **Resolved:** `dashboard/src/pages/studio/uploadTarget.ts` enforces an origin allowlist that holds only the API's
   own origin:
   - The token is sent only for a `proxy` ticket whose URL resolves to that exact origin (scheme, host and port).
   - A proxy ticket for any other origin is refused before anything is sent.
   - Any other ticket mode (R2 presigned) never carries the token.

   The server now returns the proxy ticket as a path on the API.
7. **NOTE**: interactive/studio_views.py:119-140 (video replacement). Replacing the video keeps the existing
   chapters and checkpoints without checking them against the new duration. Scenario: replace with a shorter
   video, and checkpoints beyond the new end never fire, while the chapter rules (first at 0, inside the video)
   are no longer met.
   **Resolved:** a question at or after the end of the current video is never skipped. Students (and the studio's
   student preview) are asked it one second before the end (`services.effective_at`). The studio flags it:
   `past_end` on the question, `out_of_range` counts on the lecture, and a warning badge. While the new duration
   is still unknown, nothing changes. Nothing is deleted or rewritten automatically: staff move the questions and
   chapters, and saving chapters still enforces the rules.
8. **NOTE**: interactive/studio_views.py:167-169, 215-217, 240-242, 272-274. The chapter and checkpoint studio views
   gate only on `lecture_chapters` / `interactive_questions`, not on `lecture_studio`. With `lecture_studio` off but
   the other flags on, these staff endpoints still answer. Staff permissions are enforced, so this is not a
   security issue. It is not what the module docstring says ("Every view: its feature flag FIRST"). The
   `StudioLectureResultsView` docstring also gives the wrong path: it is mounted at
   `/api/dashboard/interactive/lectures/<pk>/results/`, and no frontend calls it.
   **Resolved:** every studio view requires `lecture_studio` first, plus its own feature (404 while either is off).
   That includes `StudioLectureResultsView`, whose docstring now has the right path. The studio route is hidden
   while the flag is off (`StudioRoute`, tested).
9. **NOTE**: interactive/studio_views.py:196-207. Attaching a checkpoint checks `change_lecture` but not
   `courses.view_question`, and the staff payload then returns that question's `is_correct` choices. None of the
   built-in roles in accounts/roles.py has lecture rights without question rights, so this is no escalation today.
   A custom group could get bank answers this way.
   **Resolved:** attaching or swapping a question needs `courses.view_question`; without it the server answers 403
   and creates or changes nothing. The bank has no per-question visibility rule, so this is the model permission
   that guards every bank question.

## Follow-ups

Open notes from the reviews of PR #42 and PR #43 and from the local demo, recorded here and **not fixed**. Line
numbers are as on `main` at `1f03295` (after PR #43). None is a blocker: no privilege escalation, auth bypass,
leak or data loss with the built-in roles.

### PR #42 review notes

1. **Exam rule ignores removed checkpoints.** `backend/dashboard_api/library_views.py:187` refuses to add a question
   to an exam only when it has an *active* checkpoint. A checkpoint with attempts is only deactivated when staff
   delete it, so a `continue` question whose answer students were already shown can then go into an exam they have
   not taken. *Fix:* drop the `is_active` filter, or also refuse when the question has any attempts.
2. **Results count completion differently from the player.** `backend/interactive/results.py:34` and `:53` count
   `continue` or `is_correct is True`, not `services.completes()`. A `retry` short answer that is
   `pending_review` is complete for the player (and the server answers 409 to more tries) but shows as not
   completed in `/api/interactive/me/results/` and both staff views. *Fix:* use `services.completes(on_wrong,
   is_correct)` in both places, with a test.
3. **Empty short answer completes a `retry` question.** `backend/interactive/services.py:29-33` (`completes`) with
   `:116` (`parse_answer` accepts `text_answer: ""`). A `retry` question edited into a short answer is completed
   by POSTing an empty text straight to the API (the UI blocks it). *Fix:* refuse an empty (whitespace-only)
   `text_answer` for questions that do not use choices (400).
4. **Every studio save needs `view_question`.** `backend/interactive/studio_views.py:235-238` checks
   `view_question` whenever `question` is in the body, and `dashboard/src/pages/studio/QuestionEditor.tsx:41`
   always sends it. A custom role with lecture rights but no `view_question` gets 403 on any edit (time,
   feedback). *Fix:* check only when the id differs from the checkpoint's current question (server), and/or send
   `question` only when it changed.
5. **Placed questions' answers readable without `view_question`.** `studio_views.py:252-259` (GET checkpoints) and
   the PATCH response (`:301`) return `is_correct` for every placed question. No built-in role has lecture rights
   without question rights. *Fix:* omit `is_correct` (and the feedback) from the staff payload unless the user
   has `view_question`, and grey out the answer view in the editor.
6. **An answered `retry` checkpoint whose question became a short answer cannot be edited.**
   `QuestionEditor.tsx:41` forces `on_wrong: "continue"` for a short answer, which `studio_views.py:288-298`
   refuses (`answered_locked`); `retry` fails `validate_checkpoint`. Staff can only delete it, so a question past
   the end cannot be moved. *Fix:* allow keeping the stored `on_wrong` when the question is unchanged (skip the
   short-answer rule for an existing answered checkpoint), or let the editor send no `on_wrong` when unchanged.
7. **Uploads break with an empty or relative `VITE_API_URL`.** `dashboard/src/pages/studio/uploadTarget.ts:11`
   (`new URL(apiBase)`) throws; `UploadPanel.tsx:9` shows a generic "upload failed". Production images always set
   an origin; a same-origin or dev build does not. *Fix:* resolve `apiBase` against `window.location.origin`.
9. **Doc wording.** The "Review notes (PR #41)" note 8 resolution above says the studio route is hidden while the
   flag is off as if that were new; the router already wrapped it in `FeatureRoute`. PR #42 only moved it into
   `StudioRoute` and added a test. *Fix:* reword that sentence.

(PR #42 note 8, the stale write on checkpoint edits, was fixed in PR #42.)

### Re-verify notes for the stale-write fix (PR #42)

1. **The row lock has no test that would fail without it.** SQLite ignores `select_for_update`, so the local
   suite cannot see the race. *Fix:* a PostgreSQL-only test (CI runs PostgreSQL) with two connections, or a test
   that asserts the queryset is built with `select_for_update`.
2. **Answers to one checkpoint are serialized** on its row lock (`backend/interactive/services.py:147`). Fine at
   today's load (a short transaction); worth measuring for a live class of hundreds answering the same question.
   *Fix if needed:* lock the student's attempts only, and re-read the checkpoint without a lock.
3. **An answer can be graded against a swapped question.** `services.py:135-136` loads `checkpoint.question` and
   grades it before the lock at `:147`; a staff swap committed in between (allowed while there are no attempts)
   stores an attempt graded against the old question under the new one. *Fix:* after the lock, if
   `checkpoint.question_id != question.pk`, answer **409** (the student reloads the question).

### PR #43 review notes

1. **Unsaved library edits are lost through "Open in studio".** `dashboard/src/pages/library/LibraryPage.tsx:197-202`
   navigates away from the edit dialog without asking. *Fix:* disable the link while the form is dirty, or confirm.
2. **New question with a new topic needs `add_questiontopic`.** `dashboard/src/pages/studio/QuestionEditor.tsx:124`
   opens the bank editor, whose new-topic path (`dashboard/src/pages/questions/QuestionBankPage.tsx:98`, `:125`)
   needs `courses.add_questiontopic`; a role without it gets a 403 after filling the form. *Fix:* hide the
   new-topic field without that permission.
3. **Redundant check.** `dashboard/src/pages/studio/access.ts:15` `canArea("library")` is implied by
   `courses.view_lecture`. *Fix:* keep one rule, the one the route uses, and say so in the comment.
4. **Test gaps.** `dashboard/src/pages/courses/CourseBuilderPage.studio.test.tsx:65-72` does not isolate
   `view_lecture` from the library area, and there is no test for the loading state (permissions not loaded yet).
   *Fix:* one case per permission, plus a loading case that shows no link.
5. **Weak flag-off test.** `dashboard/src/pages/studio/QuestionEditor.test.tsx:39-46` would pass if the button were
   hidden for another reason. *Fix:* render with the permission and flag on, then flip only the flag.
6. **Library row and "New in studio" use only the flag.** `LibraryPage.tsx:114` and `:99` use `FeatureGate`, not
   `useCanOpenStudio`. *Fix:* use `useCanOpenStudio()` (and `add_lecture` for "New").
7. **Studio link on lectures the user cannot edit.** `dashboard/src/pages/courses/CourseBuilderPage.tsx:275` shows
   the link for every lecture; the studio then opens read-only. *Fix:* acceptable (read-only studio), or show it
   only with `change_lecture`; decide and test.
8. **Hard-coded English title.** `QuestionBankPage.tsx:112` (`"Edit question"` / `"New question"`). *Fix:* use
   `t()` keys in both locales.

### Demo UI notes

1. **Arabic server errors in the English dashboard.** E.g. the exam refusal (`backend/dashboard_api/library_views.py:187-190`)
   and the course-structure permission error (`library_views.py:43-44`); the dashboard shows `detail` as is.
   *Fix:* return a stable `code` with each refusal and translate it in the dashboard (fall back to `detail`).
2. **Exam-linked questions are offered in the studio picker.** `dashboard/src/pages/studio/QuestionEditor.tsx:30`
   lists every active bank question; picking one used in an exam is then refused by the server. *Fix:* a
   server filter (e.g. `?usable_in_video=true`) or a badge plus disabled row.
6. **Past-end banner and timeline edge.** The banner (`dashboard/src/pages/studio/LectureStudioPage.tsx:139-143`)
   wraps "Preview as student"; a checkpoint marker at the end (`dashboard/src/pages/studio/Timeline.tsx:51`,
   `translateX(-50%)` inside `overflow: hidden` at `:29`) is cut in half. *Fix:* let the badge wrap on its own
   line; clamp the marker inside the track.
7. **Upload percentage shown three times.** `dashboard/src/pages/studio/UploadPanel.tsx:65` (drop zone label),
   `:72` (text under the bar) and `:76` (button). *Fix:* keep the bar plus one percentage.
8. **The watermark covers the question box.** The moving watermark (`frontend/src/components/video/Watermark.tsx:53`,
   `z-30`, rendered by `ProtectedPlayer.tsx:208`) draws over the checkpoint overlay
   (`frontend/src/components/interactive/InteractiveLecturePlayer.tsx:105`). *Fix:* keep the watermark visible
   but behind the overlay card, or move it away while a question is open (it stays a deterrent while playing).
9. **"Course completion 100%" after a partial watch: investigate.** `backend/dashboard_api/academic_views.py:426`
   computes `lectures_watched / lectures_total`, and a lecture counts as watched once it is *opened* (server-side
   open record; see `frontend/src/components/TrackerBridge.tsx:11`). So opening the only lecture shows 100%.
   *To check:* whether "watched" should need a watch threshold (e.g. 90% of the duration) or the label should say
   "opened"; decide before changing either.

### PR #44 review notes (signed flags file delivery)

Notes 1, 2, 3 and 10 of that review (ways the signing key could be overwritten or read from a repository) were
fixed in PR #44. Open:

4. **Log-hygiene test proves less than it claims.** `backend/core/tests_features_delivery.py`,
   `LogHygieneTests.test_rejected_files_never_echo_their_content`: only the `wrong_client` case would have failed
   before PR #44; the old `bad_json` / `bad_encoding` messages never contained the marker. *Fix:* add a case
   whose old `str(exc)` really echoed input (e.g. a mocked parser error whose message contains the marker).
5. **`features_status` crashes on a huge `expires_at`.** `backend/core/management/commands/features_status.py:30`
   and `:103-105`: `datetime.fromtimestamp` on a signed value near 2^63 raises, so the command ends in a
   traceback instead of a verdict (still non-zero; nothing is switched on). *Fix:* catch
   `OverflowError`/`ValueError`/`OSError` and print the raw integer.
6. **Whitespace-only public key worded differently.** `features_status.py:57`, `:77` say "not set";
   `backend/core/feature_entitlements.py:170` logs "invalid". Both mean OFF. *Fix:* use the same test in both.
7. **Production compose run locally on Docker Desktop.** `docker-compose.prod.yml:72`, `:109`: the default
   `/etc/edtech/features` may not be shareable on macOS/Windows, so the stack would not start there (Linux servers
   are unaffected). *Fix:* document `FEATURES_DIR=./features` for local runs of the production compose.
8. **Database restore lowers the rollback guard; the flags file is not in the pre-deploy backup.** Deploy guide
   §4.1 and `scripts/server/deploy.sh:219-221`. Both fail closed or keep the current file. *Fix (optional):*
   `features_status` warns when the file's version is above the stored one, or backups record the version.
9. **Live checks miss two bad-file shapes.** `scripts/server/tests/run.sh:248-262` covers no file, a garbage file
   and a removed file, not an unreadable file (mode 600 vs container uid 1000) or a directory named
   `features.json`. Unit tests cover both. *Fix:* add one live check for each.

### Decision recorded

Role permissions are already customizable in **Staff & permissions**. A teacher who should place lectures in
courses gets the course-placement rights by editing their role there (as done for the demo teacher). No code
change.
