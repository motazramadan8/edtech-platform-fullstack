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
