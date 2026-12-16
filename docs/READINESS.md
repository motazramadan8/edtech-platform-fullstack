# Readiness: request cost and load (scope item 7)

This page covers three things:

- what each hot page costs in SQL queries, and the guard that stops that cost growing;
- what a local load run showed;
- how to run the same load test against a UAT server that you own.

Files:

| What | Where |
|---|---|
| Query budgets and the N+1 guard | `backend/core/tests_query_budget.py` |
| Load script (standard library only) | `scripts/loadtest/loadtest.py` |
| Load script tests | `scripts/tests/test_loadtest.py` |

## 1. Query budgets per endpoint

`core/tests_query_budget.py` builds the local demo academy with `seed_demo`, the same code the demo uses. It builds it twice:

- **N:** the default layout. That is 46 students, 5 courses and 14 days of activity. The test adds 4 more courses, each with a unit, 3 lectures and a quiz. Half of them are in the student's licences and half are in the student's cart. It also adds 3 more units in the open course's tree.
- **3N:** three times the students and three times the days. Each student's results, notifications, sessions and progress grow with them. The test adds three times the extra courses and units, and gives the parent two more children.

The test calls each endpoint once at each size, as the role that opens it, with the cache cleared:

- the main demo student;
- the demo Administrator, a staff role rather than the superuser, so the permission checks run;
- the main student's father.

`timezone.now` is frozen at the seed's "now" during the calls, so weekday, "this week" and "today" branches cannot change a count with the date the suite runs.

It counts the SQL queries of each call and makes two checks:

1. **Budget:** the count at N is at most the committed `BUDGETS` entry. The budget is the count measured on SQLite plus 2, because CI runs PostgreSQL and some branches depend on the data. A PR that adds a query to a hot page either removes it again or raises the budget, with the reason given here.
2. **N+1 guard:** the count at 3N is at most the count at N plus 2. The only exception is a known cost per row, listed in `PER_ROW`, which is the parent dashboard per child.

| Endpoint | URL name | Queries at N | Queries at 3N | Budget |
|---|---|---|---|---|
| student dashboard | `my-overview` (`?v=2`) | 48 | 48 | 50 |
| student course list | `course-list` | 13 | 13 | 15 |
| student course tree | `course-tree` | 11 | 11 | 13 |
| student results | `my-results` | 6 | 6 | 8 |
| student notifications | `notification-list` | 2 | 2 | 4 |
| student cart | `cart` | 3 | 3 | 5 |
| student orders | `order-list` | 6 | 6 | 8 |
| student profile | `auth-profile` | 4 | 4 | 6 |
| student features-state | `features` | 0 | 0 | 2 |
| student status | `service-status` | 0 | 0 | 2 |
| staff overview | `dashboard-overview` | 77 | 77 | 79 |
| staff dashboard stats | `dashboard-stats` | 13 | 13 | 15 |
| staff students list | `dash-student-list` | 2 | 2 | 4 |
| staff orders list | `dash-order-list` | 18 | 17 | 20 |
| staff exams review queue | `dashboard-exam-review-students` | 3 | 3 | 5 |
| staff courses list | `dash-course-list` | 6 | 6 | 8 |
| staff reports overview | `report-overview` | 25 | 25 | 27 |
| staff reports at risk | `report-at-risk` | 17 | 17 | 19 |
| staff reports courses | `report-courses` | 13 | 13 | 15 |
| staff reports exams | `report-exams` | 7 | 7 | 9 |
| staff reports integrity | `report-integrity` | 4 | 4 | 6 |
| parent dashboard | `parent-dashboard` | 19 | 54 | 21 (+18 per extra child) |

To print this table again, run:

```bash
BUDGET_REPORT=1 python manage.py test core.tests_query_budget --parallel 1
```

To print the SQL of one endpoint, set `BUDGET_DUMP='student cart'`. The test takes about 2 minutes, because it runs two full seeds.

### N+1 findings

**Fixed in this PR.** Each fix keeps the response the same and has a test in `BatchedAccessTests`.

| Endpoint | Was | Now | Fix |
|---|---|---|---|
| student cart | 3 queries per item (course, level, legacy module count), plus the items read again for `total` | 3 queries in all | `payments/views.py` `with_items()` loads the items, courses, levels and modules up front. It is used by every view that returns the cart. |
| staff courses list | 2 queries per course: a tree walk for `module_count` and `lecture_count` | 6 queries in all | `DashboardCourseViewSet.get_serializer` (`dashboard_api/views.py`) fills the serializer's reach cache with one `tree.reachable_many` call for the whole list. |
| student dashboard | about 3.5 queries per licensed course: `has_course_access` per course in `home_extras` and `next_lesson`, and one "to do" exams query per course | the same count at N and 3N | `payments/access.py` gains `accessible_course_ids()`, the same rules as `has_course_access` in at most two queries. The "to do" assessments of every course are now read in one query (`students/family_views.py` `todo_items`). |

**Listed, not fixed.** These are bounded or larger changes.

- **The parent dashboard costs about 18 queries per child** (`accounts/parent_views.py:39` calls `_student_analytics` once per child). `learning_analytics`, `results_overview` and the notes run once per child. A parent has 1 to 3 children, so this is bounded. Batching it means rewriting `learning_analytics` for several users at once. `PER_ROW` guards it at 18 per child.
- **`next_lesson` can walk every course** (`students/family_views.py:216-220`). It loads each licensed course's tree (`tree.load_tree`, about 7 queries) until it finds a lecture the student has not finished. For a student who has finished everything, that means every course. The demo student stops at the first course, so the test does not see it. Fixing it means loading all the trees in one pass with a shared `load_tree` over several courses, which is not a small change.
- **`tree.reachable_many` re-reads the four "inactive" id lists on every call** (`courses/tree.py:80-82`). The student dashboard calls it twice (`accounts/parent_views.py:131` and `students/family_views.py:140`), and the parent dashboard calls it once per child. That is 4 repeated queries per call. Caching the lists for the length of one request would save them.
- **The staff overview runs 77 queries** (`dashboard_api/overview_views.py:152`). The count is constant, made up of many separate aggregates (KPIs, trend, feed, completion). It does not grow with the data, but it is the most expensive single request. A short per-role cache (30 to 60 s) is the obvious next step if it shows up in p95.

## 2. Local load run (relative hot spots only)

**Caveat: this is not production.** The run used Django `runserver`, which is one process with threads and the GIL, on SQLite, on a laptop, with the client on the same machine. SQLite serialises writes, and runserver serialises Python, so throughput does not grow with concurrency there. The numbers show **which endpoints are expensive relative to each other**. They do not show the capacity of a server.

Setup:

- a copy of the local demo database, 46 demo students;
- this branch, `DEBUG=False`, `runserver 127.0.0.1:8020 --noreload`;
- the demo student 01000005101 logged in once;
- the `student` mix, run for 30 s at each concurrency;
- 0 errors and 0 throttled answers in every run.

| Concurrency | Requests | Throughput | p50 | p95 | p99 | max |
|---|---|---|---|---|---|---|
| 1 | 2511 | 83.7 req/s | 7.0 ms | 40.6 ms | 50.3 ms | 183 ms |
| 5 | 2220 | 73.8 req/s | 33.3 ms | 243 ms | 365 ms | 746 ms |
| 20 | 2118 | 69.5 req/s | 110 ms | 1097 ms | 1561 ms | 2672 ms |

Per endpoint at concurrency 1, which shows the cost of one request with no queueing:

| Endpoint | p50 | p95 |
|---|---|---|
| `/api/students/me/overview/?v=2` | 38.0 ms | 50.3 ms |
| `/api/courses/` | 11.3 ms | 15.9 ms |
| `/api/students/me/results/?page=1` | 9.1 ms | 12.9 ms |
| `/api/courses/<id>/tree/` | 7.5 ms | 10.6 ms |
| `/api/payments/orders/` | 6.7 ms | 9.9 ms |
| `/api/payments/cart/` | 4.8 ms | 6.9 ms |
| `/api/auth/profile/` | 3.5 ms | 5.7 ms |
| `/api/notifications/` | 2.9 ms | 4.9 ms |
| `/api/features/`, `/api/status/` | 1.2 ms | 3.2 ms |

The hot spot is the **student home (`me/overview`)**. It costs about 5 times the next endpoint and dominates the tail at higher concurrency: p50 965 ms at concurrency 20. After it comes the course list. This matches the query budgets: 48 and 13 queries.

## 3. Run-book: load test a UAT server you own

Never point the script at a server you do not own or operate. It refuses any host other than localhost unless you pass `--i-own-this-server`.

### Before you start

- **Server shape.** The current defaults come from `docker/backend/entrypoint.sh` and `docker-compose.prod.yml`:
  - Gunicorn sizes itself at start unless `backend/.env.prod` sets `GUNICORN_WORKERS`: 2 × CPUs + 1 workers (capped by memory and `DB_MAX_CONNECTIONS`), 1 thread, a 120 s timeout, recycled after 1000 (+0..100) requests (docker/backend/entrypoint.sh).
  - `docs/GO_LIVE_CHECKLIST.md` ("Capacity") recommends `GUNICORN_WORKERS=5`, `GUNICORN_THREADS=4`, `GUNICORN_MAX_REQUESTS=1000` and `GUNICORN_MAX_REQUESTS_JITTER=100` for a 4-core, 8 GB server.
  - Test with the values you will run in production.
  - The database is PostgreSQL 17.2 (`pgdb`), with `DB_CONN_MAX_AGE=60` and health checks on. Redis is the cache, so the throttles are shared across workers.
- **Database connections.** Each Gunicorn thread keeps its own connection, so the total is `WORKERS × THREADS + CELERY_CONCURRENCY + 5`. That is 27 with the values above, and it must stay well under PostgreSQL's `max_connections`, which defaults to 100. While the test runs, watch:

  ```bash
  docker compose exec pgdb psql -U "$DB_USER" -d "$DB_NAME" -c "select count(*) from pg_stat_activity"
  ```

- **Use a token or one login, and GETs only.** The script logs in once with `--phone` and a `--password-file` or `$LOADTEST_PASSWORD`, then sends only GETs.
  - The login throttle allows 20 per minute per IP (`THROTTLE_LOGIN_IP`), and failed logins are limited per phone. Registration allows 10 per hour.
  - Never load test login or registration: those throttles trip at once, and failed logins lock the phone.
  - An access token lives 30 minutes, so keep each run shorter than that.
  - Use a demo or test account on UAT, never a real student's account.
- **nginx limits each IP to 20 requests a second, with a burst of 40** (`deploy/nginx/rate-limit.conf`). Above that, nginx answers 503, which the script counts as an error. Choose one of two ways in:
  - **(a) Through nginx**, which is realistic and includes TLS. Keep the total rate under about 20 req/s from one machine. For example, use concurrency 1 to 3, because each request takes tens of milliseconds.
  - **(b) Straight to Gunicorn through an SSH tunnel**, which measures the capacity of Django plus PostgreSQL. Open the tunnel with `ssh -L 8000:127.0.0.1:8000 <uat-host>`, then use `--base-url http://127.0.0.1:8000`.
    - Add `--host-header <api domain>`, because `ALLOWED_HOSTS` checks it.
    - Add `--header X-Forwarded-Proto:https`, or `SECURE_SSL_REDIRECT` answers every request with a 301, which counts as an error.
    - The host is local, so you do not need `--i-own-this-server`.

### Run it

```bash
# (b) through the tunnel; the password is read from a file (mode 600) and never printed
python3 scripts/loadtest/loadtest.py --base-url http://127.0.0.1:8000 --host-header api.<uat-domain> \
    --header X-Forwarded-Proto:https --mix student --phone <a UAT demo student> \
    --password-file ~/.uat-student-password --concurrency 5 --duration 60 --json student-c5.json

# (a) through nginx, gently
python3 scripts/loadtest/loadtest.py --base-url https://api.<uat-domain> --i-own-this-server \
    --mix staff --phone <a UAT staff account> --password-file ~/.uat-staff-password \
    --concurrency 2 --duration 60 --json staff-c2.json
```

The mixes are `student`, `staff` and `parent`, the same endpoints as the budget test. You can add endpoints with `--endpoint /api/...@WEIGHT`. A run at concurrency 1, 5, 20 and 50 shows where latency starts to climb.

### What to expect

These targets are for the recommended Gunicorn shape on PostgreSQL. Read them against the run at the concurrency you expect at peak, which is roughly concurrent active users divided by 10, because users think between clicks.

| What | Target |
|---|---|
| Light reads (`/api/status/`, `/api/features/`, profile, notifications, cart) | p95 under 100 ms |
| Lists (courses, orders, results, course tree, staff lists) | p95 under 300 ms |
| Heavy pages (student home `me/overview`, staff `dashboard/overview`, reports) | p95 under 800 ms; p99 under 1.5 s |
| Errors | 0 (any 5xx, 301 or 503 is a setup or capacity problem); 429 only if you hit a throttle |

### What to watch during the run

- The backend log should show no `WORKER TIMEOUT`.
- `docker stats` should show memory staying steady and CPU not pinned at 100%.
- PostgreSQL connections should stay below `max_connections`. Use the `pg_stat_activity` query above.
- If the panel's server page is installed, check its p95 latency.
- If p95 climbs while CPU is idle, the workers are the bottleneck, so add threads. If the database CPU is high, look at the heavy pages above.

## 4. Owner decision for L7: Sentry traces, 0 and then 0.1

`SENTRY_TRACES_SAMPLE_RATE` sets the share of requests that Sentry traces for performance. Errors are always sent at 100%. Since PR 178 the default is `0`, which means no tracing (`backend/project/settings.py`, `docs/CONFIG_REFERENCE.md`).

The decision is:

1. **Keep the default, `0`, while the load test runs.** Thousands of synthetic requests would use up the trace quota and drown the real traces.
2. After the load test, **set `SENTRY_TRACES_SAMPLE_RATE=0.1` explicitly in `backend/.env.prod`** for real traffic and restart the backend, so that the slow endpoints found above can be followed in production. Nothing turns it on by default.

The rate must be between 0 and 1. Django refuses to start outside that range.
