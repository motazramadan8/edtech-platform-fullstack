# AI Speaking Reviewer: the LMS side

A teacher adds a **Speaking** question (the student reads a sentence aloud, the AI Speaking Reviewer scores it). The
LMS only calls the reviewer's customer API; it never holds the audio or a provider key. Everything is behind the
signed feature **`ai_speaking`** (needs `exams`, OFF by default, `docs/FEATURE_ENTITLEMENTS.md`). With it OFF nothing
changes: no `SPEAKING` type in `/api/courses/question-types/`, the bank hides any such question, exams skip it, every
speaking route answers 404. Code: `backend/speaking/`; module row in `core/modules.py` (`ai_speaking`, gated per view).

## Environment
| Variable | Meaning |
|---|---|
| `AISR_URL` | base URL of the reviewer service |
| `AISR_API_KEY` | the client's tenant key (sent as `X-Api-Key`), never committed |
| `AISR_TIMEOUT` | seconds per call (default 20) |

Not configured (either empty): student/staff speaking calls answer `503 {code: 'not_configured'}`; nothing crashes.

## Model (`speaking`, migrations are create-only)
- `SpeakingConfig` (1:1 `courses.Question`, type `SPEAKING`): `reference_text` (<=2000), `language` (en-US), `max_recording_seconds`
  (5..30), `max_attempts` (2), `criteria_points` {accuracy, fluency, completeness}; the question's default marks = their sum.
- `SpeakingAttempt`: user, course, assessment, `question_id`, `attempt_no`, `remote_id`, `attempt_key`
  (`u<user>-a<assessment>-q<question>-n<no>`, unique, the service's idempotency key), `status` (pending/ready/failed),
  `result` (scores, points per criterion, transcript, evaluation, word errors), `recording_seconds`, `exam_attempt`, `override_points`.
- `SpeakingSettings` (one row): `default_student_minutes` (20), `show_usage_page`, `out_of_minutes_policy`
  (`remove_from_total` default, `zero`, `teacher_decides`).
- The service sees only `student_ref = u<id>`, the audio, the reference text, the language and the criteria: never a name, phone or email.

## Endpoints
Student (approved student, course licence, exam visible and not locked):
- `GET|POST /api/courses/<c>/assessments/<a>/speaking/<q>/recordings/` (POST multipart `audio`, optional `attempt_no`
  to retry the same request safely, `duration_seconds`): `201 {id, status, attempt_no, attempts_left}`;
  `403 {code: 'max_attempts' | 'minutes_used_up' | 'exam_closed'}`, `415`, `413`, `503`.
- `GET .../recordings/<id>/`: status, and when ready points per criterion + evaluation (asks the service while pending).
- Student question (`Question.speaking`): `{reference_text, language, max_recording_seconds, max_attempts, criteria_points, attempts_made,
  latest_recording_id, minutes_used_up, out_of_minutes_policy, resets_on}`. The service standing is read once per request and only
  when the student has any recording (fail open: unreachable = `minutes_used_up: false`).
- Recording: `{id, status, attempt_no, recording_seconds, created_at, attempts_left?}` + when ready `points, total_points, max_points,
  evaluation, transcript, word_errors`; when failed `error`.
- `GET /api/students/me/speaking-usage/`: `{used_minutes, remaining_minutes, allowance_minutes, resets_on, recent_recordings:
  [{id, question_id, exam_title, created_at, status, recording_seconds}]}` (last 10, no audio); 404 when hidden.
- Exam submit: a SPEAKING answer is `{"<question id>": {"recording_id": <id>}}` (default: the latest recording). Pending =
  an essay awaiting review; when the result is ready the marks are written as `AnswerReview(reviewed_by=None)` and the
  attempt is finalized once nothing else needs a person. A review by a person always wins (never overwritten).

Staff (`courses.view_course` to read, `courses.change_course` to write) under `/api/dashboard/speaking/`:
`settings/` (GET/PUT), `pool/`, `students/?search=&page=`, `students/<user_id>/limit/` (PUT `{minutes}`), `packs/`,
`extra-requests/` (GET/POST `{minutes}`, packs 1000 / 5000), `courses/<id>/estimate/` ("≈ X minutes per student"),
`audio/<token>/` (signed, 15 min, issued only inside the review payload). Question bank: the bank question gains `speaking`
(config). Exam review (`/api/dashboard/exam-review/attempts/<id>/`): each SPEAKING record gains `speaking`
{status, audio_url, transcript, word_errors, points, max_points, evaluation, override_points}; the grade call accepts
`criteria_points` per SPEAKING answer.

## Refreshing results
Lazily on every read, and `python manage.py sync_speaking` (cron, every 1 to 2 minutes) refreshes pending recordings and
drops rows the service never accepted (crash between creating and sending).

## Tests and gaps
`speaking/tests.py` runs against `FakeReviewerClient` (no network). Needs the reviewer service: `GET /v1/assessments/{id}/audio`
(audio for review; answers `audio_unavailable` until it exists), `GET /v1/packs` (prices; packs shown without prices
until then), the result field names (read tolerantly from `scores`/`criteria`, 0..1 or 0..100), and a tenant default
student allowance the LMS can set (today only per-student `PUT /v1/students/<ref>/limit`).
