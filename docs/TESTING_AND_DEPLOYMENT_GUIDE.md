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

## 3. Production configuration (one-time, then keep in sync)

Production = one VPS per client. Captain English: `/opt/captain-english`, domains `awaad-english.com`,
`www.`, `dashboard.`, `api.`. Host Nginx terminates TLS (Certbot) and proxies to containers bound to
`127.0.0.1` only (`django` 8000, `frontend` 8080, `dashboard` 8081).

### 3.1 Required env keys

Never commit these files and never paste their values into chat or tickets. Check **key names** only:
`cut -d= -f1 backend/.env.prod`.

`backend/.env.prod` (Django; the `django` and `worker` containers):

| Key | Production value | If missing |
|---|---|---|
| `SECRET_KEY` | long random value. **Escape every `$` as `$$`**, because Compose interpolates env files (an unescaped `$abc` is silently dropped). | container refuses to start |
| `DEBUG` | `False` | — (defaults to False) |
| `ALLOWED_HOSTS` | `api.awaad-english.com` (public API host only; do **not** add `127.0.0.1`, the healthcheck sends this host) | 400 on every request |
| `CORS_ALLOWED_ORIGINS` | `https://awaad-english.com,https://www.awaad-english.com,https://dashboard.awaad-english.com` | **both SPAs fail at login** (no CORS headers when `DEBUG=False`) |
| `CSRF_TRUSTED_ORIGINS` | `https://api.awaad-english.com,https://dashboard.awaad-english.com` | `/admin` login → 403 CSRF |
| `NUM_PROXIES` | `1` (host Nginx). Change it if a CDN/LB is added. | IP throttles key on the wrong address |
| `SECURE_HSTS_SECONDS` | `0` until HTTPS is verified on all subdomains, then raise gradually | `check --deploy` warning W004 only |
| ~~`FEATURE_*`~~ | **remove**: feature switches live in the runtime config file (`client-config.json`, `docs/FEATURE_FLAGS.md`). Django refuses to start while one is set. | startup error |
| `CLIENT_SLUG` / `CLIENT_*` | `captain-english` (see `.env.prod.example`) | defaults apply |
| `APP_VERSION` | optional: the deployed version (shown only in the detailed `/api/health/`; set by the deploy from Epic E on) | `unknown` |
| `HEALTH_TOKEN` | optional: ≥ 32 random chars; callers sending it as header `X-Health-Token` get the detailed `/api/health/` | details only from inside the container |
| `DB_CONNECT_TIMEOUT` | optional, seconds (default `5`): give up on an unreachable database | `5` |

`.env` (Compose variables, next to `docker-compose.prod.yml`):

| Key | Value | If missing |
|---|---|---|
| `DB_NAME`, `DB_USER`, `DB_PASSWORD` | existing values; **never change them on an existing volume** | DB login fails |
| `PUBLIC_API_URL` | `https://api.awaad-english.com` (baked into both SPAs at **build** time) | SPAs call an empty base URL |
| `CLIENT_SLUG` | `captain-english` | default `captain-english` |

Add a key without touching existing values (prints nothing secret):
```bash
add() { grep -q "^$2=" "$1" || printf '%s=%s\n' "$2" "$3" >> "$1"; }
add backend/.env.prod CORS_ALLOWED_ORIGINS https://awaad-english.com,https://www.awaad-english.com,https://dashboard.awaad-english.com
```

### 3.2 Nginx

* `deploy/nginx/rate-limit.conf` → `/etc/nginx/conf.d/lms-rate-limit.conf` (defines zone `lms_api_v2`; its `map` exempts
  `/api/health/` from the rate limit, so monitoring is never refused because the same IP is busy).
* The live `/etc/nginx/sites-available/api.awaad-english.com` is **managed by Certbot**: edit it in
  place, don't overwrite it with the template (that drops the TLS block). It must contain, with paths under
  `/opt/captain-english` (the templates say `/opt/lms`):
  * `client_max_body_size 2100M; proxy_read_timeout 300s; limit_req zone=lms_api_v2 burst=40 nodelay;`
  * `location /static/ { alias /opt/captain-english/backend/staticfiles/; }`
  * public media only: `location ~ ^/media/(courses/thumbnails|courses/modules|courses/lecture_thumbnails|branding)/ { root /opt/captain-english/backend; }`
  * `location /media/ { return 404; }`: student documents and paid files must **never** be served directly
  * `location /protected-media/ { internal; alias /opt/captain-english/backend/media/; add_header Access-Control-Allow-Origin
    $upstream_http_access_control_allow_origin always; add_header Vary Origin always; }` (X-Accel target; without the CORS
    header hls.js in the student app cannot load video segments, see the 2026-11-26 deploy log)
  * `location / { proxy_pass http://127.0.0.1:8000; … proxy_set_header X-Forwarded-Proto $scheme; }`
* Always run `nginx -t` before `systemctl reload nginx`.

### 3.3 Server prerequisites

* The backend image runs as uid 1000: `chown -R 1000:1000 backend/media backend/staticfiles`.
* Code transport: the server has **no GitHub credential**. Recommended: add a read-only **deploy key**
  (GitHub → repo → Settings → Deploy keys), then `git remote set-url origin git@github.com:<owner>/<repo>.git`.
  Never embed a personal access token in the remote URL. Until then, ship a bundle (§4 step 2b).
* SSH: no root login (`/etc/ssh/sshd_config.d/00-hardening.conf`: `PermitRootLogin no`, `PasswordAuthentication no`;
  the `00-` prefix matters because the first value wins over `50-cloud-init.conf`). Owner decision 2026-11-26: the
  `deploy` user may also log in with its password (`Match User deploy` / `PasswordAuthentication yes`, which must stay
  at the **end** of `/etc/ssh/sshd_config`); key login keeps working. Log in as `deploy` and use `sudo -i`, which asks
  for `deploy`'s password (automation therefore needs that password, or a scoped sudo rule). `ufw limit OpenSSH`
  (6+ connections in 30 s from one IP are blocked: batch commands over one connection). fail2ban `sshd` jail:
  `mode = aggressive`, 1 h ban after 5 failures in 10 min, longer for repeat offenders (`bantime.increment`).
  Passwords must not be shared. Before changing sshd, keep one session open and test a fresh login.
* Nightly backups: `/etc/cron.d/lms-backup` runs `deploy/backup.sh` at 03:00 server time (Europe/Berlin) →
  `/root/backups/nightly-<stamp>/{db.dump,media.tgz}`, dump verified with `pg_restore --list`, then keeps the newest
  7 `nightly-*` and 3 `predeploy-*` (other folders untouched). Log: `/var/log/lms-backup.log`.
* Off-site copy: `deploy/offsite-restic.sh` (restic, S3-compatible), enabled by adding `OFFSITE_CMD=…` to the cron
  file once `/etc/restic/restic.env` exists (see the script header and `deploy/restic.env.example`).

## 4. Deploy procedure (existing server)

Pre-flight on your machine: CI is green for the commit to deploy, and it is on `main`
(`git merge --ff-only` only; no history rewrites).

```bash
ssh deploy@<server>      # root login is disabled
sudo -i
cd /opt/captain-english
set -a; . ./.env; set +a

# 1. Backup (DB + media + config). Note the directory: it is the rollback point.
B=/root/backups/predeploy-$(date +%Y%m%d-%H%M%S); mkdir -p "$B"; chmod 700 /root/backups "$B"
docker compose -f docker-compose.prod.yml exec -T pgdb pg_dump -U "$DB_USER" -d "$DB_NAME" --format=custom --no-owner > "$B/db.dump"
docker compose -f docker-compose.prod.yml exec -T pgdb pg_restore --list < "$B/db.dump" > /dev/null && echo "dump OK"
tar czf "$B/media.tgz" backend/media
cp .env backend/.env.prod "$B/"; cp -a /etc/nginx/sites-available "$B/nginx-sites-available"; cp -a /etc/nginx/conf.d "$B/nginx-conf.d"
git rev-parse HEAD > "$B/previous_commit"; echo "$B" > /root/backups/LATEST

# 2a. Code (with a deploy key)
git fetch origin main && git merge --ff-only origin/main
# 2b. Code (no credential on the server): on your machine
#       git bundle create main.bundle <server-commit>..origin/main && scp main.bundle deploy@<server>:/tmp/
#     then on the server (as root):
#       git fetch /tmp/main.bundle refs/remotes/origin/main && git merge --ff-only FETCH_HEAD && rm /tmp/main.bundle
git status --short | grep -v '^??' || echo "no tracked changes"

# 3. Config: compare key NAMES with §3.1 and .env.prod.example; add new ones (see the add() helper).
docker compose -f docker-compose.prod.yml config --quiet   # warnings about unset variables = unescaped '$'

# 4. Build while the old containers keep serving, then switch (about 1 minute of downtime).
docker compose -f docker-compose.prod.yml build
chown -R 1000:1000 backend/media backend/staticfiles
docker compose -f docker-compose.prod.yml up -d            # web entrypoint runs migrate + collectstatic
docker compose -f docker-compose.prod.yml logs django | grep -E "Applying|static files|Listening"

# 5. Nginx (only if deploy/nginx/* changed): edit per §3.2, then
nginx -t && systemctl reload nginx
```

**Post-deploy checks.** Run them from your machine. All of them must pass.

```bash
c() { printf '%-40s %s\n' "$1" "$(curl -s -o /dev/null -w '%{http_code}' "${@:2}")"; }
c "frontend 200"        https://awaad-english.com/
c "dashboard 200"       https://dashboard.awaad-english.com/
c "api config 200"      https://api.awaad-english.com/api/client-config/
c "bad login 401"       -X POST -H 'Content-Type: application/json' -d '{"phone_number":"01000000999","password":"x"}' https://api.awaad-english.com/api/auth/login/
c "admin 200"           https://api.awaad-english.com/admin/login/
c "admin css 200"       https://api.awaad-english.com/static/admin/css/base.css
c "private media 404"   https://api.awaad-english.com/media/student_docs/national_ids/x.jpg
c "health 200"          https://api.awaad-english.com/api/health/                       # body must be exactly {"status":"ok"}
curl -s https://api.awaad-english.com/api/health/; echo
curl -s -D - -o /dev/null -X OPTIONS -H 'Origin: https://awaad-english.com' -H 'Access-Control-Request-Method: POST' \
  https://api.awaad-english.com/api/auth/login/ | grep -i access-control-allow-origin   # must echo the origin
```

On the server: `docker compose -f docker-compose.prod.yml ps` shows `django` **(healthy)**, `pgdb`/`redis`
healthy and `worker` up. Detailed health (database, Redis, pending migrations, version), from inside the container:
`docker compose -f docker-compose.prod.yml exec -T django python /app/healthcheck.py --show` (on 503 it prints the
failing details to stderr; the same text is in `docker inspect --format '{{json .State.Health}}' <container>`). `docker compose … logs django | grep -c DisallowedHost` stays at 0.
Then manually: staff login and dashboard, student login, open a lecture and a document, submit a quiz, parent login.

**One-off steps per release**: read the release notes. Example: the remediation release (approval
now enforced) needs `python manage.py backfill_approval` (dry run) and then `--apply --approved-by <staff phone>`
if real students were relying on unenforced access.

## 5. Rollback

Decide quickly: if a post-deploy check fails and the fix isn't obvious, roll back.

```bash
cd /opt/captain-english; B=$(cat /root/backups/LATEST)
docker compose -f docker-compose.prod.yml stop django worker
git checkout "$(cat $B/previous_commit)"                     # detached HEAD on the previous release
cp "$B/.env" .env; cp "$B/.env.prod" backend/.env.prod
set -a; . ./.env; set +a
# Database: restore the pre-deploy dump (migrations may have changed the schema).
docker compose -f docker-compose.prod.yml exec -T pgdb pg_restore -U "$DB_USER" -d "$DB_NAME" --clean --if-exists --no-owner < "$B/db.dump"
#   (a plain SQL dump, e.g. db.sql.gz, is restored with: dropdb/createdb, then `gunzip -c db.sql.gz | psql`)
cp -a "$B/nginx-sites-available/." /etc/nginx/sites-available/
rm -f /etc/nginx/conf.d/lms-rate-limit.conf; cp -a "$B/nginx-conf.d/." /etc/nginx/conf.d/
nginx -t && systemctl reload nginx
docker compose -f docker-compose.prod.yml up -d --build    # the previous release's compose file
```

* If the previous release's compose file used fixed `container_name`s or different services, run
  `docker compose -f docker-compose.prod.yml down` (no `-v`, which keeps the DB volume) before `up`, so two
  Postgres containers never share one volume.
* Media is never deleted by a deploy. Restore `media.tgz` only if files were damaged (`deploy/restore.sh`).
* Afterwards: `git checkout main` again before the next deploy.

### Health endpoint: `GET /api/health/`

`core/health.py`. Checks the database (`SELECT 1`), Redis (`PING`) and that no migration is pending. Read-only, no
auth, no DRF throttles, no tracking; each check is bounded (DB connect `DB_CONNECT_TIMEOUT`, statements 2 s, Redis
1 s), so even a dead dependency answers within ~6 s. About 8 ms when everything is up.

* Public: `{"status": "ok"}` (200) or `{"status": "error"}` (503). Nothing else, not even which check failed.
* Detailed (`status`, `version`, `checks` with each result and timing, pending migration names) only for:
  * a request from **inside the container** (`REMOTE_ADDR` loopback and no `X-Forwarded-For`/`X-Real-IP`): the Docker
    healthcheck and `docker compose exec django …`;
  * a request with header `X-Health-Token: <HEALTH_TOKEN>` (constant-time compare; a wrong token gets the public
    answer and logs `health_token_rejected`). Send it over HTTPS only.
  * **Not** "the Docker network": the host Nginx reaches gunicorn through the published port, so every public request
    arrives from the Docker gateway (`172.x`). Trusting Docker addresses would show details to everyone.
* The container healthcheck (`backend/healthcheck.py`) calls it, so `django` turns **unhealthy** when the database or
  Redis is down or a migration is pending (it used to check only that Django answered). Nothing waits on `django`
  being healthy, so this only changes what `docker compose ps` reports.
* Monitoring: poll the public URL; alert on anything but 200.

### Deploy log

| Date | Commit | Backup | Notes |
|---|---|---|---|
| 2026-11-20 | `51329e9` (from `c3102cc`) | `/root/backups/predeploy-20261120-140757` (plain SQL `db.sql.gz`) | First remediation deploy. Added CORS/CSRF/NUM_PROXIES/tracking/PUBLIC_API_URL keys, hardened api Nginx (private media 404), new stack with Redis + worker. Old token removed from the git remote; code shipped as a bundle. Known issue: healthcheck DisallowedHost (fixed in `10d00b7`, needs redeploy). |
| 2026-11-25 | `57055a5` | `/root/backups/predeploy-20261125-175250` | Recorded afterwards from the server (git HEAD, backup dir, container ages). The 10 academics/protection/payments commits and their 10 migrations (all applied). Deployed from the old repo. |
| 2026-11-26 | `7f52ca2` (from `57055a5`) | `/root/backups/predeploy-20261126-153216` (custom-format `db.dump`, verified with `pg_restore --list`) | First deploy from `edtech-platform-fullstack`: `origin` repointed (no token), code shipped as a bundle. No backend/migration/compose/nginx changes, so only `frontend` and `dashboard` were recreated (`up -d --no-deps frontend dashboard`, 3 s); `django`/`worker`/`pgdb`/`redis` untouched. All post-deploy checks passed; live CSS bundle byte-identical to the pixel-verified Captain English build. Open items found: (1) `SECRET_KEY` in `backend/.env.prod` has unescaped `$` (Compose drops two fragments; effective key 39 chars). Left as is: escaping it changes the effective key and logs everyone out; rotate in a planned window. (2) ~600 `DisallowedHost`/day from internet scanners hitting the bare IP (not the healthcheck); add an nginx catch-all `default_server` that returns 444. (3) sshd briefly reset new connections after many quick logins; batch commands per connection. |
| 2026-11-26 | `7f52ca2` (no code change) | `/root/backups/nginx-20261126-155446`, `/root/backups/secretkey-20261126-155522` | Ops follow-ups to the deploy above. (1) Nginx catch-all `/etc/nginx/sites-available/00-default-deny` (enabled): `default_server` on 80 returns 444, on 443 `ssl_reject_handshake on`, so bare-IP/unknown-Host requests no longer reach Django (DisallowedHost: 0 after the change). (2) `SECRET_KEY` rotated to a 64-char `token_urlsafe` value (no `$`); `django` and `worker` recreated (API back in ~15 s). Effect: all users logged out once; short-lived media/HLS links re-issued on reload. No stored data depends on the key (HLS keys are random per video). Rollback: restore the two backups, `nginx -t && systemctl reload nginx`, recreate `django worker`. |
| 2026-11-26 | `f420211` (from `7f52ca2`; app code unchanged, PRs #6 #7) | `/root/backups/hardening-20261126-193509` (`/etc/ssh`, `sudoers.d`, root crontab, `.env`, `.env.prod`, compose file), `/root/backups/nightly-20261126-194341` | Server hardening. (1) User `deploy` (your key only, passwordless sudo, uid 1000); after a fresh `deploy` login + sudo worked, `00-hardening.conf` set `PermitRootLogin no` + `PasswordAuthentication no` (`sshd -t`, reload); verified: root with key → denied, password not offered. (2) fail2ban 1.0.2, `sshd` jail (nftables). (3) `backend/.env.prod`: `PAYMENT_INSTAPAY`/`PAYMENT_WALLET`/`PAYMENT_INSTRUCTIONS` added **empty** with a `TODO(owner)` comment (empty = hidden from students); (4) `FEATURE_BEHAVIOR_TRACKING=True` (owner decision); `/api/client-config/` shows `behavior_tracking: true`. (5) Container log caps (json-file 10 MB × 5) applied by recreating all six services (API down ~30 s, 18:49:08–18:49:37 UTC; no migrations; celery queue was empty). (6) `/etc/cron.d/lms-backup` at 03:00 + logrotate; first run verified (`pg_restore --list` 448 entries; trial restore into a scratch DB: users 90/90, migrations 64/64; media 113/113 files); then deleted `predeploy-20261120-140757` and `predeploy-20261122-114656`. restic 0.16.4 installed, not configured. All post-deploy checks passed. Not verified: a live session producing tracking events (no demo account on production) and the checkout payment box (values empty, no pending orders). |
| 2026-11-26 | `f420211` (no code change) | `/root/backups/nginx-cors-20261126-202840`, `/root/backups/sshkeys-20261126-200331`, `/root/backups/sshpw-20261126-202350` | (1) **Uploaded (HLS) lectures did not play** in hls.js browsers: `/protected-media/` (X-Accel target) dropped Django's `Access-Control-Allow-Origin`, so every segment failed CORS. Added `add_header Access-Control-Allow-Origin $upstream_http_access_control_allow_origin always; add_header Vary Origin always;` (`nginx -t`, reload). Verified with a temporary test student: playback 0:00 → 59.6 s (ended), 11/11 segments 200, in-page fetch `type: cors`; allowed origins echoed, unknown origin gets no header. (2) Tracking verified with a temporary test student (`session_start`, `page_view`, `video_play`, `video_complete`, …); both test students and all their rows deleted (counts identical before/after). (3) Load-test SSH key removed from root. (4) Owner decision: password SSH login for `deploy` only (`Match User deploy` at the end of `sshd_config`), `ufw limit OpenSSH`, fail2ban `sshd` jail `mode = aggressive` + `bantime.increment`; `deploy`'s sudo requires its password. |
| 2026-11-27 | `77b30ee` (from `f420211`; PRs #9–#12) | `/root/backups/predeploy-20261127-101541` (custom-format `db.dump`, `pg_restore --list` 463 lines; `media.tgz` 113 files; `.env`, `.env.prod`, compose file, nginx, `previous_commit`; `untracked-files/` + `untracked-media.sha256`) | Runtime feature flags (Epic B), Django 6.0.10 / DRF 3.18.3 / Pillow 13.0.0 / certifi 2026.11.20 and the image-format restriction (Epic A must-fix), protected-media CORS in `deploy/nginx/api.conf` (already live since 2026-11-26, nginx not touched), and `backend/.env` / `backend/media/` / `.DS_Store` no longer tracked. Code shipped as a bundle (`f420211..origin/main`, sha256 checked), `git merge --ff-only`. (1) **Media protection:** PR #12 removes 22 formerly tracked files under `backend/media/` from git (PR text says 24; the real number is 22), and the merge deleted them from the working tree as expected (113 → 91). They had been copied aside with `cp -a --parents` and sha256 sums first, and were restored after the merge: 113 files, 22/22 checksums OK; `git status` clean, `backend/media/` shown as ignored, 0 media files tracked. `backend/.env` (unused by prod) was deleted by the merge; a copy is in the backup. (2) **Config:** `/opt/captain-english/client-config.json` (root:root, 644) with only `flags`, all 9 `true`, no `settings` (payment values not final, so `.env.prod` stays the source). `FEATURE_BEHAVIOR_TRACKING` removed from `backend/.env.prod` (the only `FEATURE_*` key). `config --quiet` OK; the file is mounted into `django` and `worker`. (3) **Pre-checks** in a one-off container of the new image: `check --deploy` rc 0, one pre-existing warning (W004, `SECURE_HSTS_SECONDS` unset); `showmigrations` 64 applied, 0 pending. (4) **Switch** `up -d` at 09:21:10 UTC, measured with a 0.5 s external probe: API 502 for ≈23 s (09:21:11–09:21:35), student site and dashboard 502 for ≈10 s (09:21:16–09:21:26). All six services up, `django` healthy, worker ready. (5) **Checks, all passed:** runbook curls (frontend/dashboard/config/admin/admin css 200, bad login 401, private media 404, CORS preflight echoes the origin); `/api/client-config/` → 9 flags all `true`, no `features` key; `field_choices` 200 and empty-body `register` 400 for `general`/`ig`/`adult`; `/api/payments/cart/` 401 anonymous; HLS lecture 5 via nginx with player headers: master/variant/key 200, segments 10/10 200 with `Access-Control-Allow-Origin: https://awaad-english.com` and `Vary: Origin`, unknown origin gets no header; image upload: temporary inactive course, PNG thumbnail upload 200 and served 200 `image/png`, course deleted 204, file removed, row counts of all managed models 759 → 759 and media files 113 → 113 (no table changed); `DisallowedHost` 0, no ERROR/Traceback in `django`/`worker` logs; live student and dashboard bundles contain the flag registry. Rollback point: `previous_commit` `f420211`, `.env.prod` in the backup, then remove `client-config.json` and `up -d --build`. |

## 6. Operations

* Logs: `docker compose logs -f django worker` — `security` logger lines (`event=login_failed …`).
* Error tracking: set `SENTRY_DSN` and add `sentry-sdk` to `requirements-prod.txt`.
* Health: the `django` container runs `backend/healthcheck.py` (GET `/api/health/` with `Host` = first
  `ALLOWED_HOSTS` entry and `X-Forwarded-Proto: https`; see "Health endpoint" in §5). Add external uptime monitoring of
  the three domains, with `https://api.<domain>/api/health/` (expects 200) for the API.
* Redis is required in production for shared throttles and the Celery broker.
