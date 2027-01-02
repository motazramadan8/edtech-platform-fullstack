# The business figures of the daily report

What `GET /internal/stats/` puts in `business` (`backend/observability/stats.py`, `business_stats`). Counts and sums only:
no name, phone, email or user id. The reporting agent sends the keys its vendored schema knows and drops the others, so a
new key reaches the panel only with the schema that has it (`backend/reporting_agent/VENDORED.md`: the panel first).

- **Day**: the server's local day (Africa/Cairo) so far, the same for every `*_day` key. The figures grow until midnight; the
  last report of a day holds the day's figures. A report sent late keeps the figures it was made with.
- **Student**: a student account that is not staff and not made by `seed_demo`. A suspended student still counts. A deleted
  account keeps its figures without the person (`docs/ACCOUNT_ERASURE.md`); only `students_total` leaves it out. (`orders`, `watch_hours_day`, `interactive_answers_day` and
  `daily_actions` count staff and parents too, but no account made by `seed_demo`.)
- **null**: not measured, could not be read, or held back beside the learning document (docs/LEARNING_DOCUMENT.md). Never 0 for that. One figure that cannot be read does not hide the others.

| Key | Meaning |
|---|---|
| `students_total`, `registrations_day` | student accounts; those made today |
| `active_1d`, `active_7d`, `active_30d` | distinct students who opened the platform or a lecture, or submitted an exam, today, or in the last 7 or 30 days |
| `paying_students` | distinct students with running access to a course that is on a paid order of theirs above zero (a reversed order does not count) |
| `enrollments_total`, `enrollments_day` | running enrolments of any kind (bought, free, granted by staff); those first made today (a renewal is not a new one) |
| `courses_published` | active courses, demo courses included |
| `courses` | the 20 courses with the most running enrolments. `title` is null until it is decided that it may leave the server |
| `lectures_watched_day` | distinct student + lecture that played today (the player's heartbeat; opening the page is not enough) |
| `lecture_completions_day` | lectures completed today |
| `exam_submissions_day`, `exam_attempts_day` | recorded exam submissions today: the same figure twice. A double send is one |
| `orders`, `orders_by` | `orders`: paid today, every account but the demo ones. `orders_by`: made today by students, by payment method and present status, the 60 biggest groups. The two do not add up. An unknown code is `other` |
| `speaking` | null while AI Speaking is off |
| `speaking.students_day`, `_30d`, `_month`, `_total` | distinct students with at least one recording the service took (`month` = this calendar month) |
| `speaking.attempts_day` | recordings the service took today |
| `speaking.minutes_day` | minutes of today's recordings: what the service charged once a recording is reviewed, its length before that. Compare it with the service's own figure |
| `speaking.refused_no_minutes_day` | refusals because minutes were used up, at most one per student, question and exam sitting |
| `speaking.refused_service_day` | null: an upload that failed because the service was down leaves no row yet |
| `speaking.score_avg_day` | average of the AI's scores of today's recordings, 0 to 100, weighted by each question's present points; a teacher's change is not in it |
