# Go-live checklist (before real students use a client's server)

Every item is checked by the owner on the client's live server and ticked in that client's deploy log.
Items come from owner decisions; add new ones here, never remove one without a decision.

## Accounts
- [ ] **Reset the password of every UAT account** (staff, test students, test parents created during user
      acceptance testing), or deactivate the account. Record who did it and when. *(Owner decision, 2026-12-06.)*
- [ ] No live account uses a password that ever appeared in this repository's history (old local database,
      old seed command defaults). Admin accounts that were ever used locally get a new password.
- [ ] No account with the old seed-command default phone number exists, or it has a new password and is needed.

## Secrets
- [ ] The live `SECRET_KEY` is a fresh random value: not a `django-insecure-` key and not any value from this
      repository's history. Check without printing it (a True/False check). Rotating it signs everyone out.
      *(Then merge the "refuse an insecure SECRET_KEY in production" change.)*

## Capacity (before the first busy day)
- [ ] **Size Gunicorn to the server** (`backend/.env.prod`; `docker/backend/entrypoint.sh` explains each knob). Unset,
      the entrypoint measures it at start: `2 × CPUs + 1` workers (9 on a 4-core, 8 GB server), capped by memory
      (300 MB a worker after 1.5 GB), by the database (below) and at 12, 1 thread, `GUNICORN_MAX_REQUESTS=1000` with
      `GUNICORN_MAX_REQUESTS_JITTER=100` (workers recycle one at a time, so slow memory growth never builds up). The
      backend's first log line says `gunicorn workers=N (measured|set)`. Set `GUNICORN_WORKERS` to pin a size (it is
      not capped then); a server that shares its CPUs with other heavy work should pin a lower one.
- [ ] **Database connections fit:** every Gunicorn thread keeps its own connection for `DB_CONN_MAX_AGE` (60 s),
      so `GUNICORN_WORKERS × GUNICORN_THREADS + CELERY_CONCURRENCY + 5` must stay under PostgreSQL's
      `max_connections` (100 by default) with room for a deploy's one-off containers and the backup. The measured size keeps
      to it by itself (`DB_MAX_CONNECTIONS`, default 100); on 4 cores: 9 × 1 + 2 + 5 = 16. `DB_CONN_HEALTH_CHECKS` stays on (default): a dropped connection costs one
      reconnect, not a 500.
- [ ] **Compression and caching work through the host nginx:** `curl -sI -H 'Accept-Encoding: gzip'
      https://<site>/assets/<a built .js file>` shows `content-encoding: gzip` and
      `cache-control: public, max-age=31536000, immutable`; `curl -sI https://<site>/` shows `cache-control: no-cache`.
      The API is deliberately not compressed (BREACH).
- [ ] After a change, watch one busy hour: no `WORKER TIMEOUT` in the backend log, memory steady
      (`docker stats`), p95 latency on the panel's server page.
- [ ] **Load test UAT first** with `scripts/loadtest/loadtest.py` (GET-only, a token or one login): the run-book,
      p95 targets and the per-endpoint query budgets are in docs/READINESS.md.

## Repository (public)
- [ ] GitHub → Settings → Actions → fork pull request workflows: **require approval for all external
      contributors**.

## Known, accepted for now (owner decisions, 2026-12-06)
- Parent accounts sign in with their phone number as the password (business requirement). Per-phone and
  per-IP throttling and security logging stay on. See docs/SECURITY_REMEDIATION_REPORT.md §2.
- The behaviour tracker (when `behavior_tracking` is on) records the first 100 characters of copied text.
