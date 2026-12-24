# Local demo data: `seed_demo` and `seed_coverage`

LOCAL DEMOS ONLY (the student app, the staff dashboard and their API on a developer machine). Production is never
seeded: these commands (and `seed_behavior`, `createtestdata`) refuse with `DEBUG=False`, and refuse on a deployed
stack (`DEPLOY_CLIENT_SLUG` is set, as `docker-compose.prod.yml` always does) even with DEBUG on. No flag overrides
either check (`core/dev_seed.py`).

## The rule

Every page and tab of a local demo shows realistic made-up data: no empty table, chart, list or tab. **Each
feature ships with its seed in the same PR**: the rows in `seed_demo`, and a Probe in
`backend/core/seed_coverage_map.py` for each new page, tab or list endpoint.

## What is seeded (`manage.py seed_demo`)

- **Staff:** an Owner (superuser, the staff page), one user per role (Administrator, Content Manager, two
  Teachers, Student Affairs, Sales) and a deactivated teacher.
- **Students:** 46 on three tracks, Arabic-first names, in every state: approved, pending (each track), rejected
  and suspended. School students get their parent accounts. One "main" student fills every student page; their
  father fills the parent portal.
- **Content:** 5 courses (paid with audience rules, paid, free, two short paid courses) with nested units, lectures
  (external video placeholders), PDFs, a topic-tagged question bank, quizzes and exams (pass mark and close date
  on the final exam), chapters and in-video questions.
- **Activity, relative to now (60 days by default):** orders in every status with payment proofs (to review,
  rejected, accepted), enrollments (purchase, free, admin grant), carts, sessions and events (including rule
  violations), lecture progress and study days, attempts graded by teachers or waiting, in-video answers, staff
  notes (shared and internal), notifications (read and unread), a weekly goal, a student whose password staff
  reset, and students online now.
- **AI speaking** (`docs/AI_SPEAKING_LMS.md`): a free course "Speaking Lab" with an exam holding a SPEAKING question
  (reference text, criteria points 4 / 3 / 3, three attempts) and two plain questions; five students enrolled, with
  recordings that are ready (results in the reviewer's own 0-100 shape, normalised by `normalize_result`: transcript,
  Arabic evaluation, word errors), pending and failed, three of them submitted with the exam (one waits for grading);
  two more SPEAKING questions in the same exam (en-GB and fr-FR; the first is en-US) so every question language shows, and the speaking settings (20 minutes, usage page on, policy "teacher decides"). The rows exist always; the pages need
  the signed feature `ai_speaking` (with `exams`: `features_dev sign --enable exams,ai_speaking ...` as for the other
  features) and, for the minutes, packs and extra-minute requests that the reviewer service owns, the server env
  `SPEAKING_DEMO=1`. That switch is off by default, needs `DEBUG=True` and is ignored on a deployed stack
  (`DEPLOY_CLIENT_SLUG`); it makes `speaking.client.get_client()` return `DemoReviewerClient` (canned standings worked
  out from the demo recordings, packs, three extra-minute requests, a generated tone as the audio) and talks to
  nothing. `seed_coverage` turns it on for its own run. With the feature OFF and the switch unset nothing speaking is
  reachable (the SPEAKING question is invisible, as in production).
- **Not seeded:** HLS renditions and uploaded videos (the lectures use the external player, so no page is empty);
  the paused mode stays off (the coverage check asserts it).

Made-up data only: phones in `0100000xxxx`, e-mails on `example.com`, IPs in the documentation ranges
(192.0.2.0/24, 198.51.100.0/24, 203.0.113.0/24). `0100000xxxx` is still a valid Egyptian number, so the seed never
relies on it being fake: it refuses to run (and changes nothing) when any phone of its layout, a staff, student or
parent phone, belongs to an account it did not create.

**Passwords are never printed.** Every demo login shares one password: from `DEMO_PASSWORD`, else from
`--password-file` / `DEMO_PASSWORD_FILE` (created with a random password, mode 600, if missing). With neither,
demo logins have no usable password.

## Re-run on every demo refresh

`seed_demo` is idempotent. Users and content are found again by natural key (tracked in `core.DemoRecord`). The
demo users' activity is deleted and rebuilt relative to the current hour, so charts always show the last weeks and
nothing is duplicated. A re-run also puts back statuses changed during a demo. Only DemoRecord-tracked rows are
touched. Real data never is.

```bash
DEMO_PASSWORD_FILE=<demo data dir>/seed_demo_password python manage.py seed_demo
python manage.py seed_coverage
```

`seed_demo --reset` rebuilds everything with new ids. `seed_demo --remove` deletes only the demo data. A demo
course that a real user is enrolled in, has progress or an exam start on, or holds in a cart is kept, with its
content, and a warning names it. Its registry entries stay, so a later `--remove` tries again.

## The coverage check (`manage.py seed_coverage`)

For each page and tab listed in `backend/core/seed_coverage_map.py`, and each role that opens it (every staff
role, the main student, their parent), it GETs the endpoint as that demo user. It prints one line per page/tab →
endpoint → count, flags an empty answer or an error, and exits non-zero on any empty. Probes of a module that is
OFF on this server are skipped.

- `core.tests_seed_demo` runs `seed_demo`, then `seed_coverage`, and asserts zero empties. It also checks that a
  second run changes nothing.
- Speaking probes are skipped while `ai_speaking` is OFF (as any module); `core.tests_seed_demo` enables it for its run.
  Only the signed audio route and one recording's detail stay EXEMPT (a token link; a detail).
- `core.tests_seed_coverage` fails when a GET list or aggregate route has neither a Probe nor an `EXEMPT` reason.
  It finds routes by URL name, so a GET route with no name escapes it: name every route.
