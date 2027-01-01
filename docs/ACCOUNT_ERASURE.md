# Deleting an account: the person is erased, the figures stay

Owner's decision: when staff or an admin delete a student account, everything personal is erased and the usage and learning
figures are kept, no longer linked to a person. It is a fix for every client, without a flag. Students cannot delete themselves.

Code: `backend/accounts/erasure.py` (`delete_account`), the decisions as data in `backend/accounts/erasure_map.py`.

## What happens

In one database transaction, all or nothing:

1. the account gets a random number (10 digits, nothing derived from the person);
2. rows about the person are deleted, personal fields of kept rows are emptied (table below);
3. the account row stays as an anonymous row: phone `erased-<number>`, name `حساب محذوف`, no usable password, inactive, no
   roles, all refresh tokens blacklisted, `erased_at` set;
4. an audit row is written (`accounts.AccountErasure`, and `event=account_erased` in the security log): who, when, the number.
   Never what was erased;
5. a parent account goes too when this was its last child here: it was made from the phone on the child's profile. A parent
   with another child stays, and so does a staff account.

Stored files (identity documents, payment proof, recordings) are deleted after the commit. Their names wait in the audit row
until they are gone; `python manage.py finish_erasures` tries again what the storage failed to delete, and so does every later
erasure. A second delete of the same account changes nothing. The same phone numbers can register again at once, as a new person.

### Why an anonymous row and not empty foreign keys

- Distinct-student counts ("students who opened the lecture") need one key per student. With empty links all deleted students
  become one, or none.
- Most of these links may not be empty, and uniqueness rules stand on them (one progress row per student, course and lecture,
  one enrollment per student and course, one study day per date). Empty links would need breaking migrations and would switch
  those rules off for the rows without an account.
- One row to clean instead of a changed link in over twenty tables. Nothing in the reports had to change to keep their figures.

The price: every list of people must leave erased rows out. They do so with `accounts.erasure.not_erased()`; lists made from the
student profiles need nothing, because the profile row is gone.

## The ways an account is deleted

| Way | What it did | Now |
|---|---|---|
| Django admin, account: one, or the bulk action | cascade: orders, exams, progress, behaviour and AI rows went too | `delete_account`; a bulk selection is one transaction |
| Django admin, student profile (each track): one, or bulk | deleted the profile only; the account with its phone number stayed | `delete_account` of the student. The profile of a staff account still goes alone |
| Staff app, Staff page (`DELETE /api/dashboard/staff/<id>/`) | cascade, which took the student rows of a student who had become staff | who may delete whom is unchanged. A staff account with no rows of its own is removed as before; one with rows is erased in place |
| `seed_demo` (`--remove`, `--reset`, its prune) and `purge_uat_demo` | delete the registered demo accounts with their rows | unchanged, on purpose |

The staff app has no button, and the API no endpoint, that deletes a student (`DashboardStudentViewSet`). No signal and no other
command deletes an account; nothing an account depends on cascades into it.

## The decision table

`kept`: the row stays and points at the anonymous row. `erased`: the row is deleted. `detached`: the row is not the account's own;
it stays and the link is emptied.

| Relation | Decision | Why, and what goes |
|---|---|---|
| `students.GeneralSecondaryStudent.user` | erased | name, age, phones, parents' phones, e-mail, school, identity documents (files too). Nothing counts from it |
| `students.IGStudent.user` | erased | the same |
| `students.AdultLearner.user` | erased | the same |
| `students.ParentStudentLink.parent` | erased | says who is whose parent |
| `students.ParentStudentLink.student` | erased | the same, seen from the child |
| `students.StudentNote.student` | erased | free text of staff about the person |
| `notifications.Notification.user` | erased | messages to the person; no figure is made of them |
| `courses.AssessmentAttempt.user` | kept | score, marks, duration, chosen answers and verdicts stay; typed answers and the teacher's comment go (`text_erased` says that an answer was written) |
| `courses.AnswerReview.attempt` | kept | the marks stay, the teacher's comment goes |
| `courses.AssessmentStart.user` | kept | times only |
| `courses.AssessmentStart.attempt` | kept | times only |
| `courses.ContentLockOverride.user` | kept | the reason (free text) goes |
| `courses.LectureOpening.user` | kept | usage: one opening each |
| `courses.LectureProgress.user` | kept | usage: seconds, parts seen, completion |
| `courses.StudyDay.user` | kept | usage: seconds per day |
| `courses.StudyGoal.user` | kept | a number of minutes |
| `courses.WatchBeat.user` | kept | usage: positions and parts played |
| `interactive.CheckpointAttempt.user` | kept | choice and verdict stay, the typed answer goes |
| `vstream.VStreamPlaybackGrant.user` | kept | usage: which video, when |
| `payments.Order.user` | kept | reference, amount, method, status and dates stay; the payment proof (file), the sender's reference, the student's note and the rejection text go |
| `payments.OrderItem.order` | kept | course, title and price |
| `payments.SaleEvent.order` | kept | never held a person; not changed at all |
| `payments.Enrollment.user` | kept | course, source and dates |
| `payments.Enrollment.order` | kept | the same |
| `payments.Cart.user` | kept | courses only |
| `payments.CartItem.cart` | kept | courses only |
| `tracking.BehaviorSession.user` | kept | times, pages and idle seconds stay; IP address and browser go |
| `tracking.BehaviorEvent.user` | kept | kind, time, page, ids and numbers stay; copied or clicked text, referrer, browser and the query string go |
| `tracking.BehaviorEvent.session` | kept | the same |
| `speaking.SpeakingAttempt.user` | kept | AI ledger: seconds, job id, scores and points stay; transcript, evaluation, the words and the local audio file go. A recording still waiting is closed (`account_erased`) and never sent |
| `speaking.SpeakingAttempt.exam_attempt` | kept | the same |
| `speaking.MinutesRefusal.user` | kept | AI ledger: the service's code |
| `admin.LogEntry.user` | kept | what the account itself did in Django admin |
| `token_blacklist.OutstandingToken.user` | detached | blacklisted first, so no session goes on |
| `accounts.User.suspended_by` | detached | made, marked or approved by the account: the row is not theirs, the name there becomes empty |
| `courses.AnswerReview.reviewed_by` | detached | made, marked or approved by the account: the row is not theirs, the name there becomes empty |
| `courses.Assessment.created_by` | detached | made, marked or approved by the account: the row is not theirs, the name there becomes empty |
| `courses.AssessmentAttempt.reviewed_by` | detached | made, marked or approved by the account: the row is not theirs, the name there becomes empty |
| `courses.ContentLockOverride.created_by` | detached | made, marked or approved by the account: the row is not theirs, the name there becomes empty |
| `courses.ContentLockOverride.revoked_by` | detached | made, marked or approved by the account: the row is not theirs, the name there becomes empty |
| `courses.ContentLockRule.created_by` | detached | made, marked or approved by the account: the row is not theirs, the name there becomes empty |
| `courses.ContentPlacement.created_by` | detached | made, marked or approved by the account: the row is not theirs, the name there becomes empty |
| `courses.Course.created_by` | detached | made, marked or approved by the account: the row is not theirs, the name there becomes empty |
| `courses.CourseModule.created_by` | detached | made, marked or approved by the account: the row is not theirs, the name there becomes empty |
| `courses.Document.created_by` | detached | made, marked or approved by the account: the row is not theirs, the name there becomes empty |
| `courses.Lecture.created_by` | detached | made, marked or approved by the account: the row is not theirs, the name there becomes empty |
| `courses.Question.created_by` | detached | made, marked or approved by the account: the row is not theirs, the name there becomes empty |
| `courses.ResultsDetailChange.actor` | detached | made, marked or approved by the account: the row is not theirs, the name there becomes empty |
| `interactive.LectureChapter.created_by` | detached | made, marked or approved by the account: the row is not theirs, the name there becomes empty |
| `interactive.LectureCheckpoint.created_by` | detached | made, marked or approved by the account: the row is not theirs, the name there becomes empty |
| `payments.Order.reviewed_by` | detached | made, marked or approved by the account: the row is not theirs, the name there becomes empty |
| `speaking.PronunciationGuide.updated_by` | detached | made, marked or approved by the account: the row is not theirs, the name there becomes empty |
| `students.AdultLearner.approved_by` | detached | made, marked or approved by the account: the row is not theirs, the name there becomes empty |
| `students.GeneralSecondaryStudent.approved_by` | detached | made, marked or approved by the account: the row is not theirs, the name there becomes empty |
| `students.IGStudent.approved_by` | detached | made, marked or approved by the account: the row is not theirs, the name there becomes empty |
| `students.StudentNote.author` | detached | made, marked or approved by the account: the row is not theirs, the name there becomes empty |
| `vstream.VStreamVideo.created_by` | detached | made, marked or approved by the account: the row is not theirs, the name there becomes empty |

`accounts/tests_erasure_map.py` fails when a model with a relation to an account (or to one of its rows) is not in this table,
when a kept model has a text or file field nobody decided on, and when this table and the code differ.

### Adding a model

1. Add one line to `DECISIONS` in `backend/accounts/erasure_map.py`: `'<app>.<Model>.<field>': Decision(KEPT)`, `ERASED` or
   `DETACHED`. For a kept model list its text fields: `clear` (emptied), `plain` (hold no person), or a `rewrite` function.
2. Add the same line to the table above.
3. For a kept or erased model add a row to `ErasureFixture.fill` in `backend/accounts/tests_erasure.py`; its tests then search the
   whole database for what should be gone.

Usage, sales, behaviour and AI ledger rows are never `erased`.

## Logs and copies

- **Django admin's log** (`admin.LogEntry`): rows are kept (who did what, when, on which id). Their text about the erased account
  (name, phone, the beginning of a note) is replaced by `erased-<number>`, also in the row the deletion itself writes.
- **Security log** (the server's log stream): holds ids, IP addresses and the last three digits of a phone, never a name.
  Written lines cannot be changed; they end with the server's log rotation.
- **Order list**: the order stays, shown as `حساب محذوف` with the number. An order that was still waiting keeps its status; staff
  can only cancel it. An approval is refused (`account_erased`), because nobody can use the course and it would count as a sale.
- **Backups** taken before the deletion still hold the person until they are rotated out. After restoring one, delete again.
- **The speaking service** keeps its own copy of each recording. `backend/speaking/client.py` has **no delete call** (the service
  offers none), so this copy is not erased from here. It was always sent under an opaque id (`u<id>`), never a name. The LMS
  stops playing it, and keeps `remote_id` and `attempt_key` so that the service can be asked to delete it once it can.
- **The video service** has its own log of viewers: an opaque id, and the watermark text (name and phone) inside playback tokens
  that were issued. Nothing in this repository can erase it there.

## Figures

Every report keeps its numbers. Only counts of the accounts there are now go down by one: `total_students` and
`pending_students` in the staff app, `students_total` in the daily report. Work nobody can do any more (exams waiting for a mark,
"online now", students at risk) no longer lists the account.
