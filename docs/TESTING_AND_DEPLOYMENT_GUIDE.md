# Testing & Deployment Guide

## 1. Running tests

```bash
# Backend (SQLite, local media in a temp dir — no S3 needed)
cd backend && source venv/bin/activate && python manage.py test

# Backend on PostgreSQL in Docker (same as CI)
docker network create ce-ci-net
docker run -d --rm --name ce-remediation-pg --network ce-ci-net \
  -e POSTGRES_DB=ci -e POSTGRES_USER=ci -e POSTGRES_PASSWORD=ci postgres:17.2
docker build -f docker/backend/Dockerfile.prod -t ce-backend-ci .
docker run --rm --network ce-ci-net -e DEBUG=False -e SECRET_KEY=ci-only-ci-only-ci-only-ci-only-ci-only-ci-only \
  -e DB_ENGINE=django.db.backends.postgresql -e DB_NAME=ci -e DB_USER=ci -e DB_PASSWORD=ci \
  -e DB_HOST=ce-remediation-pg -e DB_PORT=5432 ce-backend-ci python manage.py test

# Frontends
cd frontend  && npm test && npx tsc -p tsconfig.app.json --noEmit && npm run build
cd dashboard && npm test && npx tsc -p tsconfig.app.json --noEmit && npm run build
VITE_CLIENT=_template npx vite build --outDir /tmp/template-build --emptyOutDir   # white-label smoke test
```

### What is covered

| Area | Tests |
|---|---|
| Auth / parent login (phone formats, phone-as-password requirement), enumeration, throttling, logout revocation, rotation, JWT claims, security log masking | `accounts/tests.py` |
| RBAC: no-role staff denied, role scopes, superuser escalation blocked, students blocked from dashboard | `accounts/tests.py::StaffRBACTests` |
| Registration: normalization, parent links, strong password, phone hijack, invalid documents (atomic), approval enforcement, document visibility | `students/tests.py` |
| Question types, answer-key protection, marks, every type graded, partial/no-partial, malformed input, reveal policy, history immutability | `courses/tests.py::GradingTests` |
| Tree integrity: cycles, duplicates, reorder, move across containers/courses, course deletion keeps library, inactive subtree | `TreeIntegrityTests` |
| Reuse vs duplicate, shared module additions, protected deletion, ownership | `ReuseVsDuplicateTests` |
| Video source validation, audience combinations, derived lecture counts, nested access, cross-course 404 | `VideoSourceTests`, `AudienceVisibilityTests`, `ContentAccessTests` |
| Private media: signed URL, expiry, forgery/traversal, dev route, X-Accel | `PrivateMediaTests` |
| Legacy → library conversion (idempotent) | `LegacyDataMigrationTests` |
| End-to-end API journey (staff builds course → student takes quiz → parent sees result), legacy dashboard compatibility, reports | `dashboard_api/tests.py` |
| Frontend: server-review application, no keys before submit, answered-state per type, password rule; tree helpers; UI states | `frontend/src/lib/assessment.test.ts`, `dashboard/src/lib/tree.test.ts`, `dashboard/src/components/lib/ui.test.tsx` |

Not automated (gaps): browser E2E (Playwright) of the journey, visual/RTL regression, load tests,
course-builder component interaction tests. The E2E journey is covered at API level only.

## 2. Breaking changes

| Change | Who is affected | Action |
|---|---|---|
| Unapproved students now get **403** on courses/cart/orders | unapproved students (UI already showed "pending") | approve pending students in the dashboard before deploy |
| Students must register with a strong password (no blank ⇒ phone) | new registrations | none (UI updated) |
| Access token lifetime 1 day → 30 min (silent refresh) | none visible; refresh rotation now enforced | dashboard updated to store rotated tokens |
| Staff without a role are denied | none at deploy (existing staff → Administrator); **new** staff must get a role | assign roles in *Staff Users* |
| Staff management (create/modify staff) superuser-only | non-superuser admins | use a superuser |
| `CourseViewSet` writes removed from `/api/courses/` (use `/api/dashboard/courses/`) | nothing in the repo used them | — |
| Private media under `/media/…` → 404 | any bookmarked direct file links | use the app (signed URLs) |
| `JWT` no longer contains `phone_number` | none in repo | — |
| Production refuses to start without `SECRET_KEY`; `DEBUG` defaults to False | ops | set env (see `.env.prod.example`) |

## 3. Manual configuration required

1. `backend/.env.prod`: `SECRET_KEY` (new, strong), `ALLOWED_HOSTS`, `CORS_ALLOWED_ORIGINS`,
   `CSRF_TRUSTED_ORIGINS`, `MEDIA_BACKEND=local` (current decision), `CLIENT_*` (defaults = Captain English).
2. `.env`: `DB_*`, `PUBLIC_API_URL` (e.g. `https://api.awaad-english.com`), `CLIENT_SLUG=captain-english`.
3. Nginx: install `deploy/nginx/rate-limit.conf` into `/etc/nginx/conf.d/`; update `api.conf` /
   `frontend.conf` / `dashboard.conf` server names and paths (templates use `example.com` and `/opt/lms`;
   the current server uses `/opt/captain-english` — adjust the `root`/`alias` paths). Keep Certbot's TLS blocks.
4. Media directory ownership: the backend container runs as uid 1000 →
   `chown -R 1000:1000 backend/media backend/staticfiles`.
5. Backups: cron `deploy/backup.sh`, set `OFFSITE_CMD` (copy off the server).
6. Roles: verify in *Staff Users* that every staff member has the intended role.
7. AWS: **none now** (local storage). For later S3/CloudFront see `MEDIA_STORAGE_ARCHITECTURE.md` §5.

## 4. Deployment steps (existing server)

```bash
cd /opt/captain-english
deploy/backup.sh                                   # 1. backup DB + media
git fetch && git checkout <release>                # 2. code (see SECURITY report §4 before untracking media)
cp .env.prod.example .env.new  # merge new keys into .env / backend/.env.prod by hand
sudo cp deploy/nginx/rate-limit.conf /etc/nginx/conf.d/lms-rate-limit.conf
# edit /etc/nginx/sites-available/api.* to add the media rules from deploy/nginx/api.conf
sudo nginx -t && sudo systemctl reload nginx       # 3. nginx
sudo chown -R 1000:1000 backend/media backend/staticfiles
docker compose -f docker-compose.prod.yml up -d --build   # 4. migrate runs in the web entrypoint
docker compose -f docker-compose.prod.yml exec django python manage.py backfill_media_metadata
```

Post-deploy checks: staff login + dashboard course builder; student login, course, lecture video, document
download; a quiz submission shows marks; parent login; `curl -I https://api…/media/student_docs/…` → 404.

## 5. Rollback

1. `docker compose … exec django python manage.py migrate accounts 0002 && … migrate courses 0005 && … migrate payments 0001 && … migrate students 0001` (see `DATABASE_MIGRATION_PLAN.md` §5).
2. Check out the previous release, `up -d --build`, restore the previous Nginx files.
3. If data is inconsistent: `deploy/restore.sh <pre-deploy dump> [media archive]`.

## 6. Operations

* Logs: `docker compose logs -f django worker` — `security` logger lines (`event=login_failed …`).
* Error tracking: set `SENTRY_DSN` and add `sentry-sdk` to `requirements-prod.txt`.
* Health: Django container healthcheck hits `/api/client-config/`; add external uptime monitoring of the three domains.
* Redis is required in production for shared throttles and the Celery broker.
