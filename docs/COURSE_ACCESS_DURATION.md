# Course access duration

Owner decision, 22 Dec 2026. A paid course can have a time limit. **Default: none (lifetime)** for every existing and new course, so nothing changes until a teacher sets one.

## Flag
`course_access_duration` (default **OFF**, backend/core/flags.py). Off: every enrollment is lifetime (an old end date is ignored), the staff API leaves the duration fields out and ignores them, `extend/` answers 404, the course builder shows no duration field or extend action. Turn it on per client in that server's client-config.

## Rules
- **Start**: the moment the enrollment exists (the team approves the order, or staff grants it). The limit is read from the course at that moment.
- **Teacher sets one of**: *N days* (`Course.access_days`) or a *fixed end date* for everyone, e.g. end of term (`Course.access_until`, ends 23:59:59 that day, server time zone). Never both (the staff API refuses). Free courses are never limited.
- **No grace period.** When it ends, content closes at once (every endpoint that uses `has_course_access`, assessment start, the course cards). The student's results, attempts and progress **stay**.
- **Extending**: staff can extend any student by hand: `POST /api/dashboard/enrollments/<id>/extend/` with `{"days": N}` (added to the later of now and the current end), `{"expires_at": ISO}` or `{"lifetime": true}`. Logged as `enrollment_extended` with the old and new end. In the course builder, Students tab: "Extend access".
- **Renewal**: the student buys the course again; the order is billed at the course price **at that time**; the same enrollment gets a fresh period under the course's current rule (`Enrollment.renew`). No new enrollment row.
- **Fixed end date already passed**: the course cannot be bought (`course_closed`) until the teacher sets a new date.
- **No refund logic and no automatic revoke on refund.** Refunds stay a manual staff matter.
- Student-facing 403 for an ended enrollment: `{"code": "access_expired", "expired_at": ...}`. Course cards carry `access_expires_at` and `access_expired`.

## Data
Expand-only migrations: `courses 0016` (two nullable columns on Course), `payments 0005` (one nullable column on Enrollment, indexed). Existing rows have NULL = lifetime, so a deploy changes no student's access. Rolling the code back leaves the columns unused.

## Not included
Reminders before expiry (email/SMS) and an automatic extend-on-renew-before-expiry rule; ask if wanted.

## A running exam when access ends
An exam the student already started keeps working past the end of their access: the submit is accepted (a timed
exam past its deadline gets the normal late handling and is marked late). The window is bounded: more than
`RUNNING_UNTIMED_HOURS` (3 h) after the deadline (or after the start of an untimed exam) with access already
ended, the submit is refused with 403 `access_expired`. Only an EXPIRED licence keeps a running attempt alive; a
revoked one (enrollment row deleted) never does.
