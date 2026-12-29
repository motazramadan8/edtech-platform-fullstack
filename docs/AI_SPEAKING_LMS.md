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
- Question language (owner, 23 Dec): the teacher picks it per question (`SpeakingConfig.language`, default `en-US`; no migration was needed, the column already existed). It is validated against the service's `GET /v1/locales` (`speaking/locales.py`: cached 5 min, last good list kept 7 days, a small built-in set when the service is unreachable or lacks the endpoint, so a teacher is never blocked; a code not on the list is 400) and sent with every recording as the multipart field `locale`. Staff list the options at `GET /api/dashboard/speaking/locales/` -> `{default, results: [{code, native_name, label}]}`; the student payload carries `language` and `language_name` (shown as a chip; text direction is RTL for ar/he/fa/ur).
- The service sees only `student_ref = u<id>`, the audio, the reference text, the locale and the criteria: never a name, phone or email.

## Endpoints
Student (approved student, course licence, exam visible and not locked):
- `GET|POST /api/courses/<c>/assessments/<a>/speaking/<q>/recordings/` (POST multipart `audio`: **WAV only, 16 kHz mono PCM, <= 2 MiB** (the student app encodes it in the browser; no server transcoding), optional `take_id`, a random id per recording (`[A-Za-z0-9-]`, <= 64): the same id again is a resend and is never stored or charged twice, a new id is a new take. `attempt_no` does the same job only for an app that sends no `take_id`; `max_attempts` carries `latest_recording_id`): `201 {id, status, attempt_no, attempts_left}`;
  `403 {code: 'max_attempts' | 'minutes_used_up' | 'exam_closed'}`, `415 unsupported_audio`, `413 audio_too_large`, `400 bad_audio_format | recording_too_long` (duration is read from the WAV header). `attempt_no` counts inside the exam run, from 1, in requests and answers. Attempts, recordings and the exam answer are scoped per exam run: only recordings not yet tied to a submitted attempt and made since the open start can be chosen.
- `GET .../recordings/<id>/`: status, and when ready points per criterion + evaluation (asks the service while pending).
- Student question (`Question.speaking`): `{reference_text, language, max_recording_seconds, max_attempts, criteria_points, attempts_made,
  latest_recording_id, minutes_used_up, out_of_minutes_policy, resets_on}`. The service standing is read once per request and only
  when the student has any recording or was refused one for minutes (fail open: unreachable = `minutes_used_up: false`).
- Recording: `{id, status, attempt_no, recording_seconds, created_at, attempts_left?}` + when ready `points, total_points, max_points,
  evaluation, transcript, word_errors`; when failed `error`.
- `GET /api/students/me/speaking-usage/`: `{used_minutes, remaining_minutes, allowance_minutes, resets_on, recent_recordings:
  [{id, question_id, exam_title, created_at, status, recording_seconds}]}` (last 10, no audio); 404 when hidden.
- Exam submit: a SPEAKING answer is `{"<question id>": {"recording_id": <id>}}` (default: the latest recording). Pending =
  an essay awaiting review; when the result is ready the marks are written as `AnswerReview(reviewed_by=None)` and the
  attempt is finalized once nothing else needs a person. A review by a person always wins (never overwritten).

- Out of minutes at submit: a SPEAKING question without a recording follows `out_of_minutes_policy` when the student's own
  minutes or the academy's pool are at zero, or when the service refused a recording of that question for minutes in this
  exam run (`MinutesRefusal`, written by the server; the service also refuses while earlier recordings still hold minutes).
  Otherwise it was skipped: 0 marks.

Staff (`courses.view_course` to read, `courses.change_course` to write) under `/api/dashboard/speaking/`:
`settings/` (GET/PUT), `pool/`, `students/?search=&page=`, `students/<user_id>/limit/` (PUT `{minutes}`), `packs/`,
`extra-requests/` (GET/POST `{pack_id or minutes, note, key}`: a pack from `packs/`; the same `key` never makes a second request), `courses/<id>/estimate/` ("≈ X minutes per student"),
`audio/<token>/` (signed, 15 min, bound to the staff member the review payload was issued to, response capped at 4 MiB). Question bank: the bank question gains `speaking`
(config). Exam review (`/api/dashboard/exam-review/attempts/<id>/`): each SPEAKING record gains `speaking`
{status, audio_url, transcript, word_errors, points, max_points, evaluation, override_points}; the grade call accepts
`criteria_points` per SPEAKING answer.

Staff-only review fields (never sent to students): `reference_text`, `max_attempts` (from the question's config),
`duration_seconds` (the shown recording's `recording_seconds`, the service's billed seconds once its result is in),
`attempts` (`[{attempt_no, recording_id, status, score, max_score, used}]` for 1..max_attempts: this student's recordings of
the question in this exam run, `score` = the teacher's override total else the AI total else null, unused slots `used: false`),
`minutes_used_seconds` (sum of `recording_seconds` over every recording the student made for this exam in this run, chosen or
not), `minutes_ran_out` (the answer has no recording because the minutes were used up at submit; such an answer also gets
`reference_text`, `max_attempts`, `attempts`), and `word_errors[].explanation` when the service sends one (`explanation`, or
`evaluation` renamed). Out-of-minutes decision: under the `teacher_decides` policy the grade call takes
`speaking_decision: "zero" | "remove_from_total"` on that answer (400 for any other value or any other state; a decision is
never ignored). `zero` gives 0; `remove_from_total` takes the question out of `total_marks` like the automatic policy (marks
`0.00`, `original_marks` kept). It is saved in the snapshot as `speaking.decision` (staff and the student's result), is idempotent,
and the other value switches it; the decision and the review are saved in one transaction.

## Outages never lose a recording
The audio is kept in private storage (`speaking/audio/<attempt_key>.wav`, never publicly served) until the service has accepted it
and its result is in. If the service is down or times out (connect 3 s, read 8 s), the attempt stays `pending` with an empty
`remote_id` (the student sees "under review"), the exam submit waits for it like an essay (never auto-zero), and `sync_speaking`
re-sends it with the SAME attempt key. A failed result's audio is removed after 7 days.

A text without a single letter or digit is refused by the service (422 "reference_text has no words"). The question bank
refuses to save one, shows an older one as "needs fixing", and `python manage.py speaking_check_texts` lists them (read
only). The student who meets one is told that the question is wrong, and no attempt is used up.

## Quotas
The service owns quotas. The staff students list makes ONE bulk call (`GET /v1/students/quota?refs=u1,u2`, assumed) and falls
back to the last known values; the default allowance is pushed with `set_default_allowance` (isolated, assumed
`PUT /v1/default-student-limit`; `allowance_synced` tells the UI whether it reached the service, the LMS value is only a display
copy). Exam submit asks the service at most once. nginx: the API location allows large bodies already
(`client_max_body_size 2100M`, deploy/nginx/api.conf); the 2 MiB cap is enforced by Django before the body is read.

## Refreshing results
The service sends the result fields (`scores` 0..100, `word_errors`, `evaluation`, `transcript`, `billed_seconds`) at the TOP LEVEL
of `GET /v1/assessments/{id}`; its `openapi.json` is right, its `API.md` (`result`) is not. Both are read. An answer that says `done`
without a number for every criterion is never stored as zero (NaN and infinite numbers are not scores): it is logged as an error once, the recording stays `pending`
and is asked about again after 2, 4, 8 ... minutes, at most every hour.

**Recordings stored as 0 before that fix:** `python manage.py speaking_heal_zero_results` lists the ready recordings whose
criteria are all 0 with no text at all, asks the service for each result again and shows what would change. It writes nothing
without `--apply`. The old result, mark and grade stay in `result.superseded`; a mark or a grade that a person set is never
changed (such an exam is listed, to be checked by hand); students are not notified again. Nothing is deleted.

Lazily on every read, and `python manage.py sync_speaking` (cron, every 1 to 2 minutes) refreshes pending recordings and
drops rows the service never accepted (crash between creating and sending).

## Local demo (SPEAKING_DEMO)
`seed_demo` seeds the speaking rows (course "Speaking Lab", a SPEAKING question, recordings ready / pending / failed, the
settings); see docs/LOCAL_DEMO_DATA.md. A local demo has no reviewer service, so with `SPEAKING_DEMO=1` (setting
`SPEAKING_DEMO`, env, default off; also needs `DEBUG` and no `DEPLOY_CLIENT_SLUG`) `get_client()` returns
`DemoReviewerClient`: canned standings and pool, packs, extra-minute requests, new recordings scored at once and a generated
WAV tone for the audio proxy. It is a `FakeReviewerClient` subclass and calls nothing. The signed feature `ai_speaking`
still gates every endpoint first: with it OFF nothing changes, demo switch or not.

## Extra-minute packs
`GET /v1/packs` answers `{version, currency, packs: [{id, minutes, price_minor}]}`; the LMS shows exactly those (USD prices). While
Khatwa has set none for the academy it offers 1000 and 5000 minutes without a price. A request sends the `pack_id`, so the service
stores the price with it, and an `Idempotency-Key`, so a double click makes one request.

## Tests and gaps
`speaking/tests.py` runs against `FakeReviewerClient` (no network). Needs the reviewer service: `GET /v1/assessments/{id}/audio`
(audio for review; answers `audio_unavailable` until it exists), the result field names (read tolerantly from `scores`/`criteria`, 0..1 or 0..100), and a tenant default
student allowance the LMS can set (today only per-student `PUT /v1/students/<ref>/limit`).
