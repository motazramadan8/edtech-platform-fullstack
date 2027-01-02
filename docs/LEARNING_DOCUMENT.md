# The daily learning document (`edtech-learning/1`)

Once a night a server can send the control panel one signed document for each closed Cairo day: how much the students
learned, in counts only. **It is off on every server until it is switched on there.** The contract (fields, limits, the
rule for small counts, the signature) belongs to the control panel; its shared test vector is
`backend/core/test_vectors/learning_document/learning-v1.json`.

## Switch on, switch off

On one server, in `/etc/edtech/agent.env` (the place and the way of `EDTECH_REPORT_SCHEMA`):

```
EDTECH_LEARNING_SCHEMA=edtech-learning/1
```

then recreate the agent container (`docker compose -f docker-compose.prod.yml -f docker-compose.agent.yml up -d agent`, or
the next deploy). It also needs:

- the reporting agent itself (`REPORTING_AGENT=on`), with an `EDTECH_REPORT_URL` that ends in `/hooks/report/`. The
  document goes to the same host under `/hooks/learning/`, so moving the panel moves it too: there is no second URL;
- the server's report-signing key (the one of the sales events);
- on the panel: a daily report whose day totals are `null` accepted (below), the receiver switched on, and the client's own switch. Until then it answers 410 and nothing is kept.

Off: remove the line (or leave it empty) and recreate the agent. Then the sender's code is not loaded: no thread, no request,
no query, nothing written. Any other value is off too, with `event=learning_not_configured` once in the agent's log.

Within half an hour after 00:20 Cairo time the agent's log says `event=learning_delivered day=… revision=…`.

## What is sent

Counts, ids of courses, lectures, exams and questions, and the client's slug. Never a name, phone, e-mail, title, answer
or other text, a student's id, or an amount of money. "Student" is the one of the daily report: never staff, never an
account that `seed_demo` made.

| Part | What |
| --- | --- |
| `counts.hours` | different students active in each Cairo hour (events, watching beats, lecture openings, submissions) |
| `counts.devices` | sessions by phone, tablet, computer, unknown |
| `counts.exams` | of each exam with attempts that day: attempts, retakes, passed, failed, the sum of the scores. An exam goes when a teacher has marked all of it |
| `counts.questions` | of each question: marked answers, marks earned, marks possible |
| `rest` | on a month's last day: the exams and questions whose days were too small to send, added up over those days |
| `state` | only with the last day of a month, over that calendar month; `null` on every other day |
| `state.activity` | of the month: active, who paid, and both; with paid access at its end |
| `state.courses` | of each lecture: opened and completed until the end of the month, and how many of those who opened it had opened the first one |
| `state.cohorts` | of each month of joining (24 at most): joined, and active in each month since |
| `state.speaking` | the active students with and without AI Speaking recordings, by score and by number of recordings; `null` where it is off. Their exam scores are always `"hidden"` |

**The state is not sent yet: every document says `state: null`** (`SEND_STATE` in `backend/learning_report/services.py`). Its
blocks count the same students in several ways, and a search over every small population found withheld numbers that the blocks
give away together: 30 joined and 127 active less the 100 of the older month say that 3 never came. The daily figures do not have
that. Before it is switched on, one rule has to hold over all blocks at once and over the months after each other, and that
search has to find nothing. What is said of the state below is how it is built, not what goes out today.

### What was sent is never changed

**The rule:** each number is counted once and sent once. The server keeps what it sent (`LearningDay.content`) and sends the
same again until the panel has it. A later revision may only **add** exams that waited for a teacher when the day was first
counted; every row that was sent stays as it was. So all revisions of a day together say no more than one document, and the
rule for small counts holds for them as for one.

Why: two counts of the same day differ by what one student did. A sum of 240,000 and then 241,125 is the mark of one student,
and no limit on the size of a change repairs that, as the small groups inside the change would have to be withheld again.

What it means:

- An exam with an answer that waits for a mark is left out (`truncated` then has `exams`) until the last one is marked, for 30
  nights; on the last night it goes as it is, without marks.
- A mark that is changed after the day was sent does not reach the panel, nor does an event that an offline phone sends later.
- A month's `rest` is counted when every day of the month that can still be sent has been counted, and never again. A day
  whose count fails therefore holds back the last day of its month, for 30 nights at most.
- After a 409 (a restored database has counted the day another time) nothing more is sent of that day.

### One state a month

**The rule:** a state is counted once for each calendar month, over that month, and sent with its last day. No two states
share a day, and there is no second window beside the month. Two states that overlap would give the days between by
their difference: 25 students and 30 a night later are the 5 whom that day's document withholds.

- In the schema's names `active_30d` and `paid_30d` are therefore the **calendar month**, 28 to 31 days, and not the last 30 days.
  A page has to say so.
- `active_30d` is the total of the month's column in the months of joining. It is sent only when that whole column is, and when
  those the column does not show are 0 or 10 and more; otherwise it is `"hidden"`, and the other parts of it say no more than
  the column does.
- A month of joining and its earlier columns are said again as they were sent, and never counted again. Only the new month is.
- What runs on from month to month (opened, completed, reached, with paid access) is `"hidden"` while it, or what it leaves of
  its whole, has changed by 1 to 9 since a month that showed it. At 20, 23 and 30 the page sees 20, hidden, 30.
- The state goes with the first revision of its day, or never. It is counted on the night the month ends or, when that
  fails, on one of the next 3; until then the last day waits. After that the month has none.

After missed nights the counts of up to 31 days are sent.

What the platform does not know is said so, never guessed: no hours and no devices without student tracking; a Mac without
the device word is `unknown` (an iPad calls itself one); `null` for the hour that the clock jumps over.

## Small counts

A number about fewer than 10 different students is never sent: it says `"<10"`, or `"hidden"` where that word would help
to work it out. Zero is sent. Parts of a known whole are withheld at least two at a time, with the next smallest until they
make 10 or more; up to a whole of 18 all of them are `"hidden"`. `backend/learning_report/withhold.py` is the one place of
this rule, and its tests go through every possible case of a size: no document may leave one answer only.

Stricter than the panel asks, as its rule alone could be solved in rare cases:

- the next smallest part would tell its size by being the next smallest: then all parts are hidden;
- **the marks of an exam are sent all or not at all**: the sum of the scores and what each question earned. They are one sum in
  two ways, and the pass mark ties them to passed and failed. They go only when of the exam and of each of its questions the
  students who earned something and those who lost something are 0 or 10 and more, and nothing of passed and failed is
  withheld. A small client will therefore often see passed and failed, and no average;
- `small_side` is always `null`: the name would tell too much beside passed and failed;
- a question is left out when it is not in every attempt of the exam that day (`truncated` then has `questions`);
- a month's rest takes an exam and its questions over the same days, and leaves it out when it would tell its days (9 first
  attempts on each, or 1 attempt on each);
- the exam attempts and scores in `state.speaking` are never given: every attempt at an exam with a spoken question is by a
  student with a recording, so the days of that exam taken from the number would leave a withheld day.

### What can still be worked out

- **Beside the daily report.** While this document is on, the report says `null` for `exam_attempts_day`,
  `exam_submissions_day` and `registrations_day`, whatever their size: the day's total less the other exams would be the
  attempts of a withheld one. **The panel has to accept that `null` first.** What the report still says exactly:
  `students_total` every night, so its change over a day is about the registrations; the day's AI Speaking figures. Its `active_30d` is exact every night, and on the
  30th of a month of 30 days it is that month's total, which this document may withhold.
- **An hour beside the month.** The students of `counts.hours` are some of the month's active ones: 25 in one hour and 30 in the
  month say that 5 were active in the month but not in that hour. Nothing else is said of them.
- After a database is restored from a backup that is older than the last state, the next state is held against the one before
  it, as the server no longer has the last one.
- That an exam still waited for a mark when its day was first sent, and the night on which its last answer was marked.

Every document is checked again in the agent with a copy of the panel's own rules before it is signed. One that breaks them
is not sent.

## How it runs

The agent (`backend/reporting_agent/learning.py`) asks the backend over the internal network, `POST /internal/learning/`
with the internal stats secret, for one day at a time with a pause between two days. The backend
(`backend/learning_report/`) reads in one read-only transaction a day, without locks and with 20 seconds at most for a
statement, and keeps one row a day (`LearningDay`): what is sent, its revision, and whether the panel
has it. It deletes nothing. Repeating a night is harmless.

## Codes in the log

The log has codes, days and revisions only, never the document, the key or the token. `docker logs` of the agent:

| Event | Meaning | What happens |
| --- | --- | --- |
| `learning_delivered` | the panel has it (204) | nothing more, unless an exam is added |
| `learning_conflict` | 409: the panel has other numbers of that day (a restored database) | nothing more is sent of that day |
| `learning_night_over why=off` | 410 or 404: off on the panel | the next night |
| `learning_night_over why=given_up` | 7 waits in one night | the next night goes on |
| `learning_not_delivered why=too_many`, `busy`, `blocked`, `http_5xx`, `unreachable` | the panel is busy or away | 1, 5, 15, 30, then 60 minutes |
| `learning_not_delivered why=wrong_source`, `not_business_source`, `http_401` | the token or the server's address is not accepted | every hour |
| `learning_not_delivered why=key_pending`, `unknown_key` | the key waits for approval in the panel | every hour, with the public key |
| `learning_key_refused code=key_…`, `test_key` | the key is refused: a person acts in the panel | every hour |
| `learning_refused code=day_too_old` or `too_many_revisions` | the panel takes this day no more | never again |
| `learning_refused code=…` | another 422, 413, or the agent's own check: that content is not accepted | not repeated until an exam is added; report it |
| `learning_clock code=future_time`, `day_not_closed` | the server's clock is wrong | the next night |
| `learning_set_up code=…` | 400, 411, 415, `wrong_server`, `wrong_client`, `bad_signature`, `bad_envelope`, `bad_encoding` | the next night; fix the set-up |
| `learning_not_delivered why=backend_unreadable` | the backend did not answer; its log has `learning_count_failed` with the error's class | as for a busy panel; the other days go first |

In the backend's log `learning_state_failed` means that the state of a month could not be counted: its last day waits, 3 nights
at most.
