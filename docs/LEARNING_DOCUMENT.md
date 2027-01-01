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
- on the panel: its receiver switched on, and the client's own switch. Until then it answers 410 and nothing is kept.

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
| `counts.exams` | of each exam with attempts that day: attempts, retakes, waiting for a mark, passed, failed, the sum of the scores |
| `counts.questions` | of each question: marked answers, marks earned, marks possible |
| `rest` | on a month's last day: the exams and questions whose days were too small to send, added up over those days |
| `state.activity` | the last 30 days: active, with paid access, who paid, and both |
| `state.courses` | of each lecture: opened, completed, and how many of those who opened it had opened the first one |
| `state.cohorts` | of each month of joining (24 at most): joined, and active in each month since |
| `state.speaking` | students with and without AI Speaking recordings, and their exam scores; `null` where it is off |

The counts of a day are counted again on each of the next 30 nights, and sent again (one revision higher) only when they
changed: a late mark, an offline phone. The state is counted once, on the night the day closes. So after missed nights the
counts of up to 31 days are sent, and the state of those days is `null`.

What the platform does not know is said so, never guessed: no hours and no devices without student tracking; a Mac without
the device word is `unknown` (an iPad calls itself one); `null` for the hour that the clock jumps over.

## Small counts

A number about fewer than 10 different students is never sent: it says `"<10"`, or `"hidden"` where that word would help
to work it out. Zero is sent. Parts of a known whole are withheld at least two at a time, with the next smallest until they
make 10 or more; up to a whole of 18 all of them are `"hidden"`. `backend/learning_report/withhold.py` is the one place of
this rule, and its tests go through every possible case of a size: no document may leave one answer only.

Stricter than the panel asks, as its rule alone could be solved in rare cases:

- the next smallest part would tell its size by being the next smallest: then all parts are hidden;
- the sum of an exam's scores is withheld when it does not fit every number that the words leave open;
- a question is left out when it would tell that 1 to 9 attempts wait for its mark (`truncated` then has `questions`);
- a month's rest is left out when it would tell its days (9 students on each, or 1 attempt on each).

Every document is checked again in the agent with a copy of the panel's own rules before it is signed. One that breaks them
is not sent.

## How it runs

The agent (`backend/reporting_agent/learning.py`) asks the backend over the internal network, `POST /internal/learning/`
with the internal stats secret, for one day at a time with a pause between two days. The backend
(`backend/learning_report/`) reads in one read-only transaction a day, without locks and with 20 seconds at most for a
statement, and keeps one row a day (`LearningDay`): the revision, whether the panel has it, and the day's state until it
has. It deletes nothing. Repeating a night is harmless.

## Codes in the log

The log has codes, days and revisions only, never the document, the key or the token. `docker logs` of the agent:

| Event | Meaning | What happens |
| --- | --- | --- |
| `learning_delivered` | the panel has it (204) | nothing more until it changes |
| `learning_conflict` | 409: the panel has another document under that number (a restored database) | sent again at once above its highest number, without the state |
| `learning_night_over why=off` | 410 or 404: off on the panel | the next night |
| `learning_night_over why=given_up` | 7 waits in one night | the next night goes on |
| `learning_not_delivered why=too_many`, `busy`, `blocked`, `http_5xx`, `unreachable` | the panel is busy or away | 1, 5, 15, 30, then 60 minutes |
| `learning_not_delivered why=wrong_source`, `not_business_source`, `http_401` | the token or the server's address is not accepted | every hour |
| `learning_not_delivered why=key_pending`, `unknown_key` | the key waits for approval in the panel | every hour, with the public key |
| `learning_key_refused code=key_…`, `test_key` | the key is refused: a person acts in the panel | every hour |
| `learning_refused code=day_too_old` or `too_many_revisions` | the panel takes this day no more | never again |
| `learning_refused code=…` | another 422, 413, or the agent's own check: that content is not accepted | not repeated until the day's counts change; report it |
| `learning_clock code=future_time`, `day_not_closed` | the server's clock is wrong | the next night |
| `learning_set_up code=…` | 400, 411, 415, `wrong_server`, `wrong_client`, `bad_signature`, `bad_envelope`, `bad_encoding` | the next night; fix the set-up |
| `learning_not_delivered why=backend_unreadable` | the backend did not answer; its log has `learning_count_failed` with the error's class | as for a busy panel; the other days go first |

In the backend's log `learning_state_failed` means that the state could not be counted: the counts go without it.
