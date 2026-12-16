# Testing & Deployment Guide

## 1. Running tests

```bash
# Backend (SQLite, local media in a temp dir — no S3 needed)
(cd backend && source venv/bin/activate && python manage.py test)

# Backend on PostgreSQL in Docker (same as CI)
docker network create ce-ci-net
docker run -d --rm --name ce-remediation-pg --network ce-ci-net \
  -e POSTGRES_DB=ci -e POSTGRES_USER=ci -e POSTGRES_PASSWORD=ci postgres:17.2
docker build -f docker/backend/Dockerfile.prod -t ce-backend-ci .
docker run --rm --network ce-ci-net -e DEBUG=False -e SECRET_KEY=ci-only-NOT-a-secret-0123456789-abcdefghijklmnopqrstuvwxyz-ABCDEFGHIJ \
  -e DB_ENGINE=django.db.backends.postgresql -e DB_NAME=ci -e DB_USER=ci -e DB_PASSWORD=ci \
  -e DB_HOST=ce-remediation-pg -e DB_PORT=5432 ce-backend-ci python manage.py test

# Frontends
(cd frontend && npm test && npx tsc -p tsconfig.app.json --noEmit && npm run build)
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
| Production refuses to start without `SECRET_KEY`, or with a weak one (`django-insecure-` prefix, < 50 characters or < 5 distinct characters); `DEBUG` defaults to False | ops | set env (see `.env.prod.example`) |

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
| `SECRET_KEY` | long random value (at least 50 characters, at least 5 distinct, not `django-insecure-…`, or the container refuses to start). **Escape every `$` as `$$`**, because Compose interpolates env files (an unescaped `$abc` is silently dropped). | container refuses to start |
| `DEBUG` | `False` | — (defaults to False) |
| `ALLOWED_HOSTS` | `api.awaad-english.com` (public API host only; do **not** add `127.0.0.1`, the healthcheck sends this host) | public API host rejected |
| `CORS_ALLOWED_ORIGINS` | `https://awaad-english.com,https://www.awaad-english.com,https://dashboard.awaad-english.com` | **both SPAs fail at login** (no CORS headers when `DEBUG=False`) |
| `CSRF_TRUSTED_ORIGINS` | `https://api.awaad-english.com,https://dashboard.awaad-english.com` | `/admin` login → 403 CSRF |
| `NUM_PROXIES` | `1` (host Nginx). Change it if a CDN/LB is added. | defaults to 1 with debug off |
| `SECURE_HSTS_SECONDS` | `0` until HTTPS is verified, then `3600`, then `31536000` a week later; never preload (`docs/SERVER_CONTRACT.md` §5.3) | `check --deploy` warning W004 only while it is `0` |
| ~~`FEATURE_*`~~ | **remove**: feature switches live in the runtime config file (`client-config.json`, `docs/FEATURE_FLAGS.md`). Django refuses to start while one is set. | registry defaults unless overridden in the runtime file |
| `CLIENT_SLUG` / other `CLIENT_*` | Omit backend slug or match Compose’s `DEPLOY_CLIENT_SLUG`. Runtime JSON settings override brand env values. | Compose supplies slug; other keys use `settings.py` (`CLIENT`) defaults |
| `APP_VERSION` | optional, not needed with release images: they bake the version into `/app/RELEASE_VERSION`, which wins (docs/RELEASES.md) | baked release version, else `unknown` |
| `HEALTH_TOKEN` | optional: ≥ 32 random chars; callers sending it as header `X-Health-Token` get the detailed `/api/health/` | details only from inside the container |
| `DB_CONNECT_TIMEOUT` | optional, seconds (default `5`): give up on an unreachable database | `5` |

`.env` (Compose variables, next to `docker-compose.prod.yml`):

| Key | Value | If missing |
|---|---|---|
| `DB_NAME`, `DB_USER`, `DB_PASSWORD` | existing values; **never change them on an existing volume** | Compose stops before startup |
| `PUBLIC_API_URL` | expected origin for the deploy-time image label check; both SPAs bake in `clients/<slug>/build.json`’s `apiOrigin` | origin check skipped |
| `CLIENT_SLUG`, `REGISTRY_HOST` | client folder name and registry namespace for the release images | Compose stops before startup (`PLATFORM_VERSION` is supplied by `deploy.sh` per run) |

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
* Stage both files before reloading. Copy the new rate-limit file as supplied. For the API site, copy the
  installed Certbot site to a staging file outside nginx's include paths, apply the API template changes there,
  review the diff against the installed site, then copy the staged file back to the original site path.
  For C1/C2/Epic D the executable API-site change is the zone name in the existing `limit_req` directive.
  Preserve the live TLS blocks, hostnames, media aliases and proxy headers. Use the [host nginx reload check](#host-nginx-reload-check).

### 3.3 Server prerequisites

* The backend image runs as uid 1000: `chown -R 1000:1000 backend/media backend/staticfiles`.
* Release transport on Captain uses the owner’s machine and locally loaded images (§4). Earlier git bundle instructions are in the [historical deploy procedure](#historical-deploy-procedure).
* SSH: no root login (`/etc/ssh/sshd_config.d/00-hardening.conf`: `PermitRootLogin no`, `PasswordAuthentication no`;
  the `00-` prefix matters because the first value wins over `50-cloud-init.conf`). Owner decision 2026-11-26: the
  `deploy` user may also log in with its password (`Match User deploy` / `PasswordAuthentication yes`, which must stay
  at the **end** of `/etc/ssh/sshd_config`); key login keeps working. Log in as `deploy` and use `sudo -i`, which asks
  for `deploy`'s password (automation therefore needs that password, or a scoped sudo rule). `ufw limit OpenSSH`
  (6+ connections in 30 s from one IP are blocked: batch commands over one connection). fail2ban `sshd` jail:
  `mode = aggressive`, 1 h ban after 5 failures in 10 min, longer for repeat offenders (`bantime.increment`).
  Passwords must not be shared. Before changing sshd, keep one session open and test a fresh login.
* New servers use `/opt/edtech/<slug>/backups` for setup’s `--backup-dir` and the cron `BACKUP_DIR` (SERVER_CONTRACT §9). Captain keeps `/root/backups`. On Captain, `/etc/cron.d/lms-backup` runs `deploy/backup.sh` at 03:00 server time (Europe/Berlin) →
  `/root/backups/nightly-<stamp>/{db.dump,media.tgz}`, dump verified with `pg_restore --list`, with script defaults to keep the newest
  7 `nightly-*` and 3 `predeploy-*` (other folders untouched). Log: `/var/log/lms-backup.log`.
* Off-site copy: `deploy/offsite-restic.sh` (restic, S3-compatible), enabled by adding `OFFSITE_CMD=…` to the cron
  file once `/etc/restic/restic.env` exists (see the script header and `deploy/restic.env.example`).

## 4. Deploy procedure: Captain English (as run on 2026-12-02)

**This is the Captain English procedure as run on 2026-12-02**, with Captain's paths, slug, hosts and commits. New servers follow [docs/SERVER_CONTRACT.md](SERVER_CONTRACT.md) (layout, files, deploy contract and rollback rules) and take their own values from it.

Use the published tag and its `release.json`. Captain first ran this procedure on 2026-12-02 for `v1.0.0` (`48ea963`). Older discovery documents and deploy-log rows cite the build-based §§4–5. Those references, including “§4 step 2b” for git bundles, refer to the [historical deploy procedure](#historical-deploy-procedure) and [historical rollback](#historical-rollback).

**Read-only pre-checks.** On the owner's machine match the release version, commit and Captain image refs to the tag. On Captain use Bash in the owner's root tmux shell (server contract §2.2), then `cd /opt/captain-english`. Check the OS, Docker engine and Compose versions, `df -h /`, `free -h`, git HEAD/status if a checkout exists, and the state files in `.deploy/` if present. Allow space for both backups, the transfer and the images. Record per-table row counts, the number of files in `backend/media`, running container names and image IDs, and the `StartedAt` of pgdb and redis. Use `docker ps` to identify the running containers and `docker inspect -f '{{.Name}} {{.Image}} {{.State.StartedAt}}' <container>` for each. Set `PGDB` to the running pgdb container name.

List env key **names only** with `sed -nE 's/^([A-Za-z_][A-Za-z0-9_]*)=.*/\1/p' .env` and repeat for `backend/.env.prod`. Captain's Compose keys are `CLIENT_SLUG DB_NAME DB_PASSWORD DB_USER PUBLIC_API_URL REGISTRY_HOST`. Confirm `PLATFORM_VERSION` is absent. Compare applied migration names in the live DB and the running app's `showmigrations --plan` with the target `release.json` field `migration_inventory`. Account for each pending target migration before switching. Captain had 64 applied, the same 64 in the release, zero pending.

**Manual pre-switch backup.** Before replacing any files or tags, run in the app directory. Stop on failure and keep the completed backup path for §5.

```bash
(
  set -eu -o pipefail
  umask 077
  B=/root/backups/imagedeploy-$(date +%Y%m%d-%H%M%S)
  mkdir -m 700 "$B"
  docker exec "$PGDB" sh -ec 'pg_dump -Fc -U "$POSTGRES_USER" "$POSTGRES_DB"' > "$B/db.dump"
  docker exec -i "$PGDB" pg_restore --list < "$B/db.dump" > "$B/db.list"
  tar -C backend -czf "$B/media.tgz" media
  tar -tzf "$B/media.tgz" > "$B/media.list"
  cp .env backend/.env.prod client-config.json docker-compose.prod.yml deploy/backup.sh "$B/"
  tar -C /etc -czf "$B/nginx.tgz" nginx
  if test -f .deploy/current_version; then cp .deploy/current_version "$B/previous_version"; fi
  if test -d .git; then git rev-parse HEAD > "$B/previous_commit"; fi
  for service in pgdb redis django worker frontend dashboard; do
    id=$(docker ps -q --filter label=com.docker.compose.project=captain-english --filter "label=com.docker.compose.service=$service")
    docker inspect -f '{{.Name}} {{.Image}} {{.State.StartedAt}}' "$id"
  done > "$B/running-images"
  chmod 600 "$B"/* "$B"/.env "$B"/.env.prod
  sha256sum "$B/db.dump"
  echo "backup: $B"
)
```

The block runs in a subshell: a failure ends only the subshell, and its `umask` and variables do not change your shell. Set `B=<the printed backup path>` in your shell before the steps below that use it, and keep that path for §5. Check the dump inventory and media listing against the baseline. For the **first** switch, tag the four running application image IDs from that inventory as `captain-english-<service>:rollback-<old-commit>` and verify each tag resolves to its recorded ID. Keep their original `:latest` tags too.

Stage only the dump with `install -o deploy -g deploy -m 600 "$B/db.dump" "/home/deploy/${B##*/}.dump"`. On the owner's Mac use a private directory, `umask 077`, then `scp deploy@<server>:<staged-dump-path> .` and `shasum -a 256 <dump-file>`. Match the full hash to the server's `sha256sum`. Delete only the staged dump in deploy's home after verification. Keep the original backup under /root; env files stay there.

**Install the tag's files.** On the owner's machine extract each of `scripts/server/deploy.sh`, `docker-compose.prod.yml` and `deploy/backup.sh` with `git show "$V:$path" > "$stage/${path##*/}"` (`V` is the release tag, `stage` a private staging directory). Check each extraction succeeded, hash the staged files and transfer them to deploy's home. As root compare full SHA-256 hashes and use `install -o root -g root -m MODE SOURCE DEST`:

| File | Destination on Captain | Mode / timing |
|---|---|---|
| deploy.sh | /usr/local/lib/edtech/deploy.sh | 755 before dry-run (create its parent root:root 755) |
| docker-compose.prod.yml | /opt/captain-english/docker-compose.prod.yml | 644 before dry-run |
| backup.sh | /opt/captain-english/deploy/backup.sh | 755 **after acceptance**, if changed |

Verify each installed file against its tag hash. Create or verify `/etc/edtech` (root:root 700) and site-specific `deploy.conf` (root:root 600) with `APP_DIR=/opt/captain-english`, `BACKUP_DIR=/root/backups`, `HEALTH_TIMEOUT=300`. On the first switch add `REGISTRY_HOST=ghcr.io/motazramadan8` to Compose's .env; the client slug is `captain-english` in both env files. Keep nginx and the existing backup cron in place.

**Supply the images.** When the control plane registry exists, use its scoped pull token on deploy.sh stdin as described in [Image access](IMAGE_ACCESS.md). Captain used the following fallback. On the owner's Mac, set `V` to the target tag, `OWNER=motazramadan8` and `SERVER` to the SSH host. Use the published release.json in the current directory. The block runs in a subshell, so a failure (and its `trap`) ends only the subshell, not your terminal.

```bash
(
  set -eu -o pipefail
  gh auth token | docker login ghcr.io -u "$OWNER" --password-stdin
  trap 'docker logout ghcr.io >/dev/null' EXIT
  for app in backend frontend dashboard; do
    ref=$(jq -er --arg app "$app" '(.images.backend, .images.clients["captain-english"][]) | select(.app == $app) | .ref' release.json)
    docker pull --platform linux/amd64 "$ref"
    docker tag "$ref" "${ref%@*}:$V"
  done
  docker logout ghcr.io
  trap - EXIT
  R=ghcr.io/$OWNER
  docker save -o "captain-$V.tar" "$R/edtech-backend:$V" "$R/edtech-frontend-captain-english:$V" "$R/edtech-dashboard-captain-english:$V"
  shasum -a 256 "captain-$V.tar"
  scp "captain-$V.tar" "deploy@$SERVER:"
)
```

As root, compare `sha256sum "/home/deploy/captain-$V.tar"` with the Mac's hash **before** `docker load -i "/home/deploy/captain-$V.tar"`. For each loaded release tag inspect `docker image inspect -f '{{.Id}} {{json .Config.Labels}}' <tag>`. Compare IDs with the corresponding release.json digests, OCI labels `org.opencontainers.image.version` and `org.opencontainers.image.revision` with the tag and commit, and both web images' `io.edtech.client` and `io.edtech.api-origin` with Captain's slug and `https://api.awaad-english.com`. Stop on mismatch. Remove the image tar only after the deploy is verified (post-deploy checks passed); keep the staged backup.sh until its post-check installation. No registry credential goes to Captain.

**Dry-run and switch.** Use the owner’s root shell. Set `V` in the server shell. With local images, run the following separately, reading each JSON step and the final result. Proceed only after dry-run exits 0. Start external probes for all three hosts before the real switch, and record the switch time for logs and downtime.

```bash
/usr/local/lib/edtech/deploy.sh "$V" --dry-run < /dev/null; echo "dry-run exit $?"
```

After reviewing the plan, run:

```bash
rc=0
/usr/local/lib/edtech/deploy.sh "$V" < /dev/null || rc=$?
printf 'deploy exit %s\n' "$rc"
```

Read the process exit code as well as the JSON result; see the [step and exit-code tables](DEPLOY_SCRIPT.md). On 2026-12-02 dry-run created nothing, the real run returned 0 (`deployed`), and the API and sites were unavailable for about 18 s and 5 s respectively.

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

**Acceptance on Captain.** Hand-run Compose commands from the app directory with the recorded version. Plain `docker compose … exec` fails with “required variable PLATFORM_VERSION is missing a value”. Direct `docker exec <container> …` also works.

```bash
PLATFORM_VERSION=$(cat .deploy/current_version) docker compose -f docker-compose.prod.yml ps
PLATFORM_VERSION=$(cat .deploy/current_version) docker compose -f docker-compose.prod.yml exec -T django python /app/healthcheck.py --show
```

- Confirm six healthy containers, the application image IDs, worker ready, detailed health OK at the target version with zero pending, and public health returning only status. Compare pgdb/redis StartedAt to the pre-checks.
- Run `manage.py features_status` (§4.1): today it must say `no flags file: every feature is OFF` and exit 0.
- Check client-config against the configured flags (Captain: nine true, no `features` key). Empty registration POSTs for general, ig and adult must each return 400; anonymous payments cart must return 401.
- Request a signed HLS segment with player headers. Expect 200 video/mp2t, the allowed Origin echoed and Vary: Origin; an unknown Origin gets no grant and a tampered token returns 404.
- Inspect django, worker, frontend and dashboard logs since the switch for ERROR, Traceback and DisallowedHost. Render both sites in a browser: no page errors or failed responses, each referenced asset 200. Repeat per-table row and media counts and investigate differences. Account for concurrent student activity. The first switch had identical counts (46 tables, 1070 rows, 113 files) without test writes.
- After these checks install the tag's backup.sh if changed, verify its hash, run it once and check exit 0, dump inventory, media and retention. The 03:00 cron is unchanged. Remove the remaining staged files. This run also prunes old backups per the retention rule: on Captain it deleted `predeploy-20261127-101541` (and `nightly-20261126-194341`) and kept seven nightly and three predeploy backups. Folders named `imagedeploy-*` are never pruned. Record the release, backup paths, checks and measured downtime in a **new** deploy-log row.

### 4.1 Signed features file (Captain)

What the server needs for signed features ([FEATURE_ENTITLEMENTS.md](FEATURE_ENTITLEMENTS.md)). Captain has a signed
file since 2026-12-05 (version 1, see the deploy log); a server without one has every signed feature OFF and every page
behaves as before. Nothing below is required for a deploy.

**Where it lives.** The file sits in its own host folder, `/etc/edtech/features/features.json`. The production
compose file mounts that *folder* read-only into `django` and `worker` at `/run/edtech/features` and sets
`FEATURES_FILE_PATH=/run/edtech/features/features.json` (`FEATURES_DIR` in Compose's `.env` overrides the host
folder; leave it unset). The whole `/etc/edtech` folder is never mounted, because it also holds `deploy.conf`.

| Path | Owner / mode | Why |
|---|---|---|
| `/etc/edtech/features/` | root:root 755 | Created empty by Compose if missing, so a server without it still starts |
| `/etc/edtech/features/features.json` | root:root 644 | Not a secret: it is signed, not encrypted. The containers (uid 1000) must read it |

A folder is mounted, not the file: with a single-file mount a missing file makes Docker create a *folder* named
`features.json` (or refuse to start), and an atomic replace of the file is not seen until a restart.

**Public key.** `FEATURES_PUBLIC_KEY` in `backend/.env.prod` (it is public, not a secret). Empty means every signed
feature is OFF. Setting it, or changing it, needs `django` and `worker` recreated to read the env file (a deploy
does that). Without a file a key changes nothing.

**What the server does with a file.** It never stops the stack. No file, a file that is tampered with, signed with
another key, expired, for another client, or older than one already accepted: `/api/features/` returns `[]` and
the backend logs one line with the reason (never the file's contents or any key). A valid file is picked up within
a few seconds of being replaced, without a restart.

**Install or replace the file** (as root, in the approved root shell). Sign it on your own computer
([FEATURES_SIGNING.md](FEATURES_SIGNING.md)), copy it to deploy's home, compare its SHA-256 with your computer's,
then:

```bash
install -d -o root -g root -m 755 /etc/edtech/features
install -o root -g root -m 644 /home/deploy/features.json /etc/edtech/features/.features.json.new
mv /etc/edtech/features/.features.json.new /etc/edtech/features/features.json   # atomic: readers never see half a file
rm /home/deploy/features.json
```

**Check it.** From the app directory:

```bash
PLATFORM_VERSION=$(cat .deploy/current_version) docker compose -f docker-compose.prod.yml exec -T django python manage.py features_status
```

It prints whether the file is present, whether the signature is valid, the client, the version, the enabled keys
and the days until expiry. Exit codes: `0` valid (or no file), `1` the file is rejected (all OFF), `2` valid but
expires in under 10 days (`WARNING`) or under 3 days (`CRITICAL`): re-sign and replace it, `3` no file with `--require-file`,
`4` `GRACE`: the accepted file has expired and its features stay ON only until the date shown (7 days after expiry),
then every feature is OFF: install a new version now. Run it after every replace
and as part of the post-deploy acceptance. It records nothing.

**Versions only go up.** The server remembers the highest version it accepted (`core.FeatureFileState`) and refuses
a lower one: `features_status` shows `INVALID (rollback …)` and every feature is OFF. To change what is enabled,
or to renew the expiry, always sign a **new, higher** version. Restoring a database backup lowers the remembered
version, so after a restore keep using the newest file.

**Remove it.** `rm /etc/edtech/features/features.json`: within a few seconds every signed feature is OFF.

**Release classification.** This is not a manual server step: the folder is created by Compose and the key is
optional, so a release containing this change deploys like any other (RELEASES.md).

## 5. Rollback

On a later deploy, a failed switch or verification triggers automatic rollback. Exit 20 means the previous image version is healthy. Exit 21 means there was no previous version or rollback failed: inspect containers, logs and health before intervening. The first Captain switch succeeded, but had no previous image release. Its manual recovery point is the **imagedeploy** backup below, separate from the script's predeploy backup in LATEST.

In the owner's root shell, verify the commit and anchor IDs against the manual backup. For the first switch only, restore the old Compose file, `backup.sh` and env and bring up the saved local images. Paste the block into the interactive root shell as is: it has no `set -e`, so a failing command does not close the tmux session; read each command's output before going on. Everything after the two assignments runs in a subshell that first checks that `B` is an existing folder with `.env` and `STAMP` is `YYYYMMDD-HHMMSS`; if not, it prints `STOP` and runs nothing else (the `exit 1` ends only the subshell). Fill in the two placeholders first (`B` = the manual imagedeploy backup of this deploy, on Captain's first switch `imagedeploy-20261202-071818`; `STAMP` = the time of the failure; both `YYYYMMDD-HHMMSS`):

```bash
B='/root/backups/imagedeploy-<YYYYMMDD-HHMMSS>'
STAMP='<YYYYMMDD-HHMMSS>'
(
  if ! test -d "$B" || ! test -f "$B/.env" || ! printf '%s\n' "$STAMP" | grep -Eq '^[0-9]{8}-[0-9]{6}$'; then
    echo "STOP: fill in B (an existing imagedeploy folder with .env) and STAMP (YYYYMMDD-HHMMSS); nothing was changed." >&2
    exit 1
  fi
  cd /opt/captain-english
  git checkout 3e415c8 -- docker-compose.prod.yml deploy/backup.sh
  cp -a "$B/.env" .env
  if test -d .deploy; then mv .deploy ".deploy.failed-$STAMP"; fi
  for s in django worker frontend dashboard; do docker image inspect captain-english-$s:latest >/dev/null 2>&1 || docker tag captain-english-$s:rollback-3e415c8 captain-english-$s:latest; done
  docker compose -f docker-compose.prod.yml up -d --no-build
  docker compose -f docker-compose.prod.yml exec -T django python /app/healthcheck.py --show
)
```

`deploy/backup.sh` from the tag is only installed after a healthy deploy (§4), so on a failed deploy it was never replaced and the checkout changes nothing; it is kept so the block is correct in every case.

Captain-only commands: on another server `B`, the old commit and the anchor tags come from that server's own pre-deploy record. A server that had no pre-image stack has no first-deploy rollback: there, stop, keep the data volumes untouched (no `docker compose down -v`, no volume removal) and ask the owner; no database restore without the owner's approval.

Then verify the old services and the public checks (six containers healthy on the `:rollback-3e415c8` image IDs, the §4 curl block). `backend/.env.prod` and `client-config.json` are not changed by an image deploy; if they ever were, restore them from the same folder. If `deploy.sh` stopped **before** the switch (exit 4/10/11/12/13/14), the running stack never changed: revert only the files (the `git checkout`, `cp -a` and `mv` lines), without `up`. Proposed (owner decision open for the anchors): keep the checkout and anchors through the next successful image release with a healthy previous image rollback point.

**Database recovery.** An image rollback preserves the live DB. Restoring a dump loses registrations, payments and progress written afterwards. Only the owner decides on a specific verified dump and restore using `deploy/restore.sh <backup>/db.dump [<backup>/media.tgz]` (root shell inside tmux; for a predeploy dump roll the images back first, `deploy.sh <previous> --allow-downgrade`, because django runs `migrate` when it starts; it refuses while a deploy or a backup runs, reads PLATFORM_VERSION from `.deploy/current_version` like `backup.sh`, checks the dump before anything, asks for the database name, keeps a verified safety dump of the current database in `$BACKUP_DIR/prerestore-<stamp>/`, then restores into an emptied database, so a pre-release dump also restores after a newer release migrated; on a failure django and worker stay stopped: restore the safety dump the same way); the deploy script never restores the DB automatically. Older references to build-based §5 refer to the [archived rollback](#historical-rollback).

### Health endpoint: `GET /api/health/`

`core/health.py`. Checks the database (`SELECT 1`), Redis (`PING`) and that no migration is pending. Read-only, no
auth, no DRF throttles, no tracking; each check is bounded (DB connect `DB_CONNECT_TIMEOUT`, statements 2 s, Redis
1 s), so even a dead dependency answers within ~6 s. About 8 ms when everything is up.

* Public: `{"status": "ok"}` (200) or `{"status": "error"}` (503). Nothing else, not even which check failed.
* Detailed (`status`, `version`, `checks` with each result and timing, pending migration names, and `features`:
  `{valid, version, expires_at, suspended, trusted_fingerprint, trust_source}`, docs/SERVER_CONTRACT.md §10) only for:
  * a request from **inside the container** (`REMOTE_ADDR` loopback and no `X-Forwarded-For`/`X-Real-IP`): the Docker
    healthcheck and `docker compose exec django …`;
  * a request with header `X-Health-Token: <HEALTH_TOKEN>` (constant-time compare; a wrong token gets the public
    answer and logs `health_token_rejected`). Send it over HTTPS only.
  * **Not** "the Docker network": the host Nginx reaches gunicorn through the published port, so every public request
    arrives from the Docker gateway (`172.x`). Trusting Docker addresses would show details to everyone.
* The container healthcheck (`backend/healthcheck.py`) calls it, so `django` turns **unhealthy** when the database or
  Redis is down or a migration is pending (it used to check only that Django answered). Image-based deploys wait for all containers to be healthy
  and check detailed Django health before accepting the version (`scripts/server/deploy.sh`).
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
| 2026-11-27 | `3e415c8` (from `77b30ee`; PR #16, Epic D) — first attempt rolled back | `/root/backups/predeploy-20261127-172859` | First attempt of the release below. Backup, bundle (sha256 OK), ff-merge, build, pre-switch gate, switch (16:36:05 UTC), detailed health, nginx install and the 64/64 health burst all passed, but `/favicon.svg` on `awaad-english.com` and `dashboard.awaad-english.com` answered **403** (host nginx access log, 16:37:36 UTC). Cause: the shell ran with `umask 077`, so files written by the merge (the 14 files changed in `77b30ee..3e415c8`) were mode 600 and were copied into the web images unreadable by nginx. Rolled back per §5 (code `77b30ee`, env and client config, both nginx files, `up -d --build`; web images rebuilt under `umask 022`); DB not restored. §4 now uses `umask 022`. |
| 2026-11-27 | `3e415c8` (from `77b30ee`; PR #16, Epic D) | `/root/backups/predeploy-20261127-183423` (custom-format `db.dump`, `pg_restore --list` 463 lines; `media.tgz` 113 files; `.env`, `.env.prod`, compose file, `client-config.json`, `/etc/nginx`, `previous_commit`) | `/api/health/` (database, Redis, pending migrations), Docker healthcheck on it, nginx zone `lms_api_v2` with the health exemption. No migrations, no tracked media change, no new env key (`HEALTH_TOKEN` optional, left unset; `APP_VERSION` unset → `unknown`). Shell at `umask 022`, backup in a 700 directory. (1) **Code:** server `main` already held `3e415c8` from the first attempt (tree `9ac13f0`, identical to GitHub); `git checkout main`; all tracked files/dirs normalised to 644/755 (755 for git mode 100755), 0 tracked files non-world-readable, `git status` clean, media 113. (2) **Gate** on the new image: `check --deploy` rc 0 (W004 only); 64 applied, 0 pending; candidate detailed health 200 `database ok, redis ok, migrations ok (0 pending), version unknown`. New web images: 0 unreadable files, `favicon.svg` 644. (3) **Switch** `up -d` at 17:38:02 UTC, 0.5 s external probe: API 502 ≈14 s (17:38:05–17:38:18), student site and dashboard 502 ≈3 s (17:38:06–17:38:09); `pgdb`/`redis` not recreated. `django`, `pgdb`, `redis` healthy (the only services with a healthcheck; `django`'s runs `/app/healthcheck.py` → `/api/health/`), `worker` ready. Live detailed health (`healthcheck.py --show`): all ok, 0 pending, version `unknown`. (4) **Assets before nginx:** both sites' index, favicon and every referenced JS/CSS 200. (5) **Host nginx:** staged Certbot site (one line: `zone=lms_api` → `lms_api_v2`), repo `rate-limit.conf` installed, `nginx -t` OK, 6 new worker PIDs, 0 log lines appended; burst 64/64 200; public body only `{"status": "ok"}`. (6) **Checks, all passed:** runbook curls (frontend/dashboard/config/admin/admin css/health 200, bad login 401, private media 404, CORS preflight echoes the origin, unknown origin none); 9 flags all `true`, no `features` key; `field_choices` 200 and empty-body `register` 400 for `general`/`ig`/`adult`; cart 401 anonymous; HLS lecture 5: 10/10 signed segments 200 with allowed Origin and `Vary`, unknown origin no grant; logs since the switch: ERROR 0, Traceback 0, DisallowedHost 0 (django/worker/frontend/dashboard); media 113 → 113; managed rows 759 → 759. Rollback point: `previous_commit` `77b30ee`, then §5 (both nginx files are in the backup). |
| 2026-12-02 | **`v1.0.0`** (tag on `48ea963`; from `3e415c8`) — **first image-based deploy** (`deploy.sh`, release images) | `/root/backups/imagedeploy-20261202-071818` (manual, pre-switch: `db.dump` `pg_restore --list` 448 entries, sha256 `11a38c7b…`, also copied off the server to the owner's Mac; `media.tgz` 113 files; `.env`, `.env.prod`, `client-config.json`, old compose file, old `backup.sh`, `/etc/nginx`, `previous_commit`, anchor image IDs) and `/root/backups/predeploy-20261202-072218` (by `deploy.sh`: 463 entries, 113 files) | Root via the owner's tmux pane (contract §2.2), driven by Claude; no sudo by Claude, no secrets printed (key names only), `edtech-ops` **not** installed, nginx untouched. (1) **Pre-checks:** Compose 5.3.0, 176 GB free, 11 GiB RAM, no swap; `3e415c8` clean; 0 pending migrations (DB 64 applied = release inventory 64). (2) **Installed from the tag** (sha256 = tag): `/usr/local/lib/edtech/deploy.sh` (root 755, `9e03f104…`), `/etc/edtech/deploy.conf` (root 600: `APP_DIR=/opt/captain-english`, `BACKUP_DIR=/root/backups`, `HEALTH_TIMEOUT=300`), `docker-compose.prod.yml` (`88a7506c…`); `.env` + `REGISTRY_HOST=ghcr.io/motazramadan8`. Rollback anchors tagged `captain-english-{django,worker,frontend,dashboard}:rollback-3e415c8` (IDs `8c9b5cfb1187`, `8bdec0fb8530`, `4e0cfc70d108`, `8efdf00c831c`, = the running images). (3) **Images without registry credentials on the server:** pulled by digest on the owner's Mac (linux/amd64; login via stdin, logged out), `docker save` (tar sha256 `f255552d…`, equal on the server), `docker load`; IDs on the server = `release.json` digests (backend `1f17827156c6…`, frontend `ce664fa48dfa…`, dashboard `d874dba4cc05…`); labels `io.edtech.client=captain-english`, `io.edtech.api-origin=https://api.awaad-english.com`, version `v1.0.0`, revision `48ea963…`. (4) **`deploy.sh v1.0.0`** (dry-run first, exit 0, nothing created; then the real run, stdin `/dev/null`): **exit 0 `deployed`** 06:22:18–06:23:17 UTC; images local (no login); `check_deploy` W004 only; gate: 0 pending; migrate: no migrations; pgdb/redis **not recreated** (started 2026-11-26); `prune` removed 0 tags. **Downtime** (external probe ≈1.4 s resolution): API ≈18 s (06:22:56–06:23:13, 502/timeouts), student site and dashboard ≈5 s (06:22:59–06:23:04); 305 samples after, all 200. (5) **Checks, all passed:** all 6 containers healthy on the v1.0.0 images; detailed health `ok`, version `v1.0.0`, 0 pending; public health body `{"status": "ok"}`; runbook curls (frontend/dashboard/config/admin/admin css/health 200, bad login 401, private media 404, CORS preflight echoes the origin); 9 flags all `true`, no `features` key; empty `register` 400 for `general`/`ig`/`adult`; anonymous cart 401; HLS lecture 5 (only READY one): signed segment 200 `video/mp2t` with `Access-Control-Allow-Origin: https://awaad-english.com` + `Vary: Origin`, unknown origin no grant, tampered token 404; logs since the switch (django/worker/frontend/dashboard): ERROR 0, Traceback 0, DisallowedHost 0, worker ready; both apps render in headless Chrome (0 page errors, 0 failed responses), every referenced asset 200; row counts 46 tables / 1070 rows and media 113 identical before and after; no test write. (6) **After the checks:** `deploy/backup.sh` from the tag installed (`66735fde…`) and run once: exit 0, `nightly-20261202-072854` (dump 448 entries, 113 files; read `PLATFORM_VERSION` from `.deploy/current_version`; pruned `nightly-20261126-194341`, `predeploy-20261127-101541` per retention). `chmod 600 backend/.env.prod` (was 644; revert: `chmod 644`): `config --quiet` ok, no container restarted, django healthy. (7) **State:** `.deploy/current_version` = `v1.0.0`, no previous version; working tree `M docker-compose.prod.yml`, `M deploy/backup.sh`, `?? .deploy/` (HEAD stays `3e415c8`). Transfer files deleted. **Rollback point:** no previous image version (exit 21 path): `git checkout 3e415c8 -- docker-compose.prod.yml`, `.env` from `imagedeploy-20261202-071818`, move `.deploy/` aside (the new `backup.sh` then takes its unchanged build-based path), `docker compose -f docker-compose.prod.yml up -d --no-build` (anchors `:rollback-3e415c8`). |
| 2026-12-05 | **`v1.1.0`** (tag on `b34984d`; from `v1.0.0`) — first image release **with a previous image version** (automatic rollback target `v1.0.0`) | `/root/backups/predeploy-20261205-160715` (by `deploy.sh`: `db.dump` `pg_restore --list` 463 entries, `media.tgz` 113 files, 175 MB; **not** copied off the server: owner decision, UAT data) and `/root/backups/v1.1.0-prep-20261205-152300` (old `deploy.sh` `9e03f104…` and compose `88a7506c…`) | Root via the owner's tmux pane (contract §2.2), driven by Claude one command at a time with the owner's approval per stage; no sudo by Claude, no secrets printed (key names only), no password handled (the owner ran both `scp` copies), `edtech-ops` not installed, nginx untouched. (1) **Pre-checks:** Docker 29.6.1, Compose 5.3.0, 174 GB free, 11 GiB RAM; `.deploy` current `v1.0.0`, no previous, no `in_progress`; installed `deploy.sh` `9e03f104…`, compose `88a7506c…`, `backup.sh` `66735fde…` (unchanged in v1.1.0); no `PLATFORM_VERSION` and no `FEATURE*` key in either env file; DB 64 applied = release inventory (66) minus the 2 new ones; six containers healthy on the v1.0.0 images; 46 tables / 1092 rows, media 113; `/etc/edtech/features` absent. (2) **Installed from the tag** (sha256 = tag, old copies in the prep folder): `/usr/local/lib/edtech/deploy.sh` (root 755, `c7b49e36…`; #37 interrupted-switch recovery, #39 dry-run migration gate), then `deploy.sh v1.0.0 --dry-run` exit 0 (planned `unchanged`: "a healthy stack is left as is"); `docker-compose.prod.yml` (root 644, `3ffd6784…`: read-only `/etc/edtech/features` → `/run/edtech/features` in django and worker, `FEATURES_FILE_PATH`), `config --quiet` ok; running containers untouched. `FEATURES_PUBLIC_KEY` not added (stays unset). (3) **Images without registry credentials on the server:** pulled by digest on the owner's Mac (login via stdin, logged out), `docker save` to the owner's external SSD (tar 304 MB, sha256 `94b1ec32…`, equal on the server), `docker load`; IDs = `release.json` digests (backend `e0597afeb36e…`, frontend `17beba58fc99…`, dashboard `5c891921a649…`), linux/amd64, version `v1.1.0`, revision `b34984d…`, `io.edtech.client=captain-english`, `io.edtech.api-origin=https://api.awaad-english.com`. `deploy.sh v1.1.0 --dry-run`: exit 0, gate passed, 2 pending, both `safe`, images local. (4) **`deploy.sh v1.1.0`** (stdin `/dev/null`): **exit 0 `deployed`** 15:07:13–15:09:14 UTC; every step ok; `check_deploy` W004 only; gate passed; **migrate:** `core.0002_featurefilestate`, `interactive.0001_initial` (`CreateModel` only) while v1.0.0 served; pgdb/redis **not recreated**; verify ok (detailed health `ok`, `v1.1.0`, 0 pending); `prune` kept v1.1.0 and v1.0.0, removed 0 tags. **Downtime** (external probe ≈1 s): API ≈19 s (15:08:35–15:08:53, 502), student site and dashboard ≈7 s (15:08:38–15:08:44); 105 samples after, all 200. (5) **Checks, all passed:** six containers healthy on the v1.1.0 images; public health body `{"status": "ok"}`; runbook curls (frontend/dashboard/config/admin/admin css/health 200, bad login 401, private media 404, CORS preflight echoes the origin, unknown origin none); 9 flags all `true`, no `features` key; empty `register` 400 for `general`/`ig`/`adult`; anonymous cart 401; **`/api/features/` `[]`**; **`manage.py features_status` exit 0** ("no flags file: every feature is OFF", public key not set); `/etc/edtech/features` created by Compose, root:root 755, empty; logs since the switch (django/worker/frontend/dashboard): ERROR 0, Traceback 0, DisallowedHost 0, worker ready, one INFO "flags file … is missing"; both apps render in headless Chrome (0 page errors, 0 failed responses); 46 → 50 tables, 1092 → 1114 rows = exactly the migrations (`django_migrations` +2, `django_content_type` +4, `auth_permission` +16, the 4 new tables empty), every other table identical, media 113. (6) **After the checks:** `deploy/backup.sh` run once as cron does: exit 0, `nightly-20261205-180128` (dump 505 entries incl. the new tables, 113 files; `PLATFORM_VERSION` from `.deploy/current_version` = v1.1.0); retention pruned `nightly-20261130-030002`, `predeploy-20261127-172859`. Staged files (`/home/deploy`), the image tar and the working files deleted on both sides. **Noted, not changed:** the student bundle (2.2 MB) is served uncompressed (host nginx `gzip on` without `gzip_types`; same in v1.0.0), and downloads from the owner's network were slow (1–51 s; 0.1 s on the server itself). (7) **State:** `.deploy/current_version` = `v1.1.0`, `previous_version` = `v1.0.0`. **Rollback point:** `deploy.sh` rolls back to v1.0.0 automatically on a failed switch (exit 20); by hand, `deploy.sh v1.0.0 --dry-run` then `deploy.sh v1.0.0` (v1.0.0 images kept locally; that path is not exercised by the throwaway-server suite, so dry-run first and stop if it refuses). The v1.0.0 backend passed `check --deploy` (W004 only) with this compose file's environment and the read-only features mount, checked on the owner's Mac before the release. The new tables stay (v1.0.0 ignores them); never a DB restore without the owner. |
| 2026-12-05 | **Signed features ON** for `captain-english` (no release: still `v1.1.0`, previous `v1.0.0`) | `/root/backups/features-v1-20261205-192042/env.prod` (root 700/600: `backend/.env.prod` before the key line). No DB backup: no migration, no data change | Root via the owner's tmux pane, one command at a time with the owner's approval per stage; no sudo by Claude, env files read by key **name** only, no password handled. **Key and file (owner's Mac, by the owner):** `features_sign.py keygen` (private key outside any checkout, mode 600, saved in the owner's password manager; **never read, copied or hashed by Claude**), then `sign --client captain-english --version 1 --all --expires-days 365`. The documented `backend/venv` does not exist in this checkout; both ran via `uv run --no-project --python 3.13 --with cryptography==51.0.1`. **Checked on the Mac with the public key only** (`core.feature_file.verify`): signature valid, client `captain-english`, version 1, issued 2026-12-05 18:18:34 UTC, expires 2027-12-05 18:18:34 UTC, enabled `interactive_questions`, `lecture_chapters`, `lecture_studio` (the released set; no `suspended_mode`, no control switch); refused for another client (`wrong_client`) and with one payload character changed (`bad_signature`). File 370 bytes, sha256 `494ae30e452cc805fc965c981879727f8165aeeec35c935ee73679dbaab33e8c`, copied by the owner (`scp` to `/home/deploy`), same hash on the server. **Server, no restart:** `FEATURES_PUBLIC_KEY` appended to `backend/.env.prod` (name absent before; only that name added; still root 600); file installed per §4.1 (`install` root:root 644 to `.features.json.new`, atomic `mv`); `config --quiet` ok; django read it through the mount; still all OFF (key not loaded yet). **Apply the key** (no documented command for an env-only change; a re-run of `deploy.sh` leaves a healthy stack as is): `PLATFORM_VERSION=$(cat .deploy/current_version) docker compose -f docker-compose.prod.yml up -d --no-deps --force-recreate django worker`: both healthy 21 s after the start; pgdb, redis, frontend, dashboard not touched. **Downtime** (external probe ≈1 s): API 502 18:28:52–18:29:04 UTC (≈13–15 s); student site and dashboard none (3 isolated 4 s client timeouts outside that window, the slow network path noted for v1.1.0). **Checks:** `features_status` exit 0, signature valid, version 1, 3 enabled, expires in 364 days, `VALID: 3 feature(s) ON`; `/api/features/` = `["interactive_questions","lecture_chapters","lecture_studio"]`; `core.FeatureFileState` one row (`captain-english`, version 1, 18:29:58 UTC); logs since the recreate: ERROR 0, Traceback 0, DisallowedHost 0, "flags file version 1 accepted", no rejection; both apps render (headless, no login, 0 errors); studio and interactive entry points checked by the owner in the dashboard. Rows: 50 tables, 1114 → 1119 = `core_featurefilestate` +1 and 2 sign-ins since the deploy (`token_blacklist_outstandingtoken` +2, `token_blacklist_blacklistedtoken` +2); no other table has a row created since the deploy. Staged file and working files deleted. **Rollback:** `rm /etc/edtech/features/features.json` turns every signed feature OFF within seconds, no restart; to also drop the key, restore the env backup and recreate django and worker as above. Next file: version 2 or higher with `--previous` (the server refuses a lower one); renew before 2027-11-05 (`features_status` exit 2 from 30 days before expiry). |

## 6. Operations

* Logs: `PLATFORM_VERSION=$(cat .deploy/current_version) docker compose -f docker-compose.prod.yml logs -f django worker` — `security` logger lines (`event=login_failed …`).
* Error tracking: set `SENTRY_DSN` in `backend/.env.prod` (`sentry-sdk` ships in the image; empty = off). No personal data is sent.
  The web apps: `clients/<slug>/build.json` `errorReportingDsn` plus the nginx `$csp_errors` value (docs/ERROR_MONITORING.md).
* Health: the `django` container runs `backend/healthcheck.py` (GET `/api/health/` with `Host` = first
  `ALLOWED_HOSTS` entry and `X-Forwarded-Proto: https`; see "Health endpoint" in §5). Add external uptime monitoring of
  the three domains, with `https://api.<domain>/api/health/` (expects 200) for the API.
* Redis is required in production for shared throttles and the Celery broker.

## History: build-based procedure (Captain until 2026-12-01)

Kept as the operating record. Do not use this procedure on image-based servers.

### Historical deploy procedure

> **Epic E (2026-12-01): image-based deploys.** `docker-compose.prod.yml` now runs release images
> (`${REGISTRY_HOST}/edtech-*:${PLATFORM_VERSION}`) and no longer builds on the server. Releases and their images:
> docs/RELEASES.md. The deploy itself is `scripts/server/deploy.sh vX.Y.Z` (backup, images, gate, migrate,
> switch, health, automatic rollback): docs/DEPLOY_SCRIPT.md. How the server gets images: docs/IMAGE_ACCESS.md.
> The Captain examples in historical §§4–5 use its existing paths. The build-on-server procedure applies only to a server still on a commit before Epic E. The first
> image-based deploy of a server is a one-time, owner-approved migration to that model.

Pre-flight on your machine: CI is green for the commit to deploy, and it is on `main`
(`git merge --ff-only` only; no history rewrites).

```bash
# Owner opens the approved root shell in tmux. Run each step there and stop on any failure.
# Use Bash for the examples. Never print env values.
# umask 022, NOT 077: files written by `git merge`/`checkout` and `docker build` must stay world-readable, or the
# frontend/dashboard nginx answers 403 (2026-11-27 rollback). The backup stays private through its 700 directory.
umask 022
cd /opt/captain-english
set -a; . ./.env; set +a

# 1. Backup (DB + media + config). Note the directory: it is the rollback point.
B=/root/backups/predeploy-$(date +%Y%m%d-%H%M%S); mkdir -p "$B"; chmod 700 /root/backups "$B"
docker compose -f docker-compose.prod.yml exec -T pgdb pg_dump -U "$DB_USER" -d "$DB_NAME" --format=custom --no-owner > "$B/db.dump"
docker compose -f docker-compose.prod.yml exec -T pgdb pg_restore --list < "$B/db.dump" > /dev/null && echo "dump OK"
tar czf "$B/media.tgz" backend/media
cp -a .env backend/.env.prod docker-compose.prod.yml "$B/"
if [ -e client-config.json ]; then cp -a client-config.json "$B/"; else touch "$B/client-config.absent"; fi
cp -a /etc/nginx "$B/nginx"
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
# Pre-switch gate. Run against the new image and existing DB while old services are still serving.
# A direct python command bypasses the "web" entrypoint's automatic migrate.
(
  set -eu
  docker compose -f docker-compose.prod.yml run --rm --no-deps -T django python manage.py check --deploy --fail-level ERROR
  docker compose -f docker-compose.prod.yml run --rm --no-deps -T django python manage.py showmigrations > "$B/showmigrations.txt"
  if grep -F '[ ]' "$B/showmigrations.txt"; then
    echo 'STOP: pending migrations. Report the list to the owner before switching.' >&2
    exit 1
  else
    rc=$?
    [ "$rc" -eq 1 ] || exit "$rc"
  fi
)
```

**Stop if the gate exits nonzero.** Continue only after the deployment checks succeed and the migration list
has no unchecked entries.

```bash
docker compose -f docker-compose.prod.yml up -d
docker compose -f docker-compose.prod.yml logs django | grep -E "Applying|static files|Listening"
```

<a id="host-nginx-reload-check"></a>

**Host nginx reload check.** After staging and installing both files per §3.2, run the following in Bash.
The master can reject a configuration asynchronously after the syntax check and reload command both succeed.
A fresh worker PID proves the master accepted the reload. Inspect the log entries appended since the reload
alongside the last 20 lines. If the log rotates during the check, inspect both files before proceeding.

```bash
(
  set -euo pipefail
  log=/var/log/nginx/error.log
  master=$(systemctl show nginx -p MainPID --value)
  workers() { ps -o pid=,args= --ppid "$master" | awk '/nginx: worker process/ {print $1}' | sort; }
  workers > "$B/nginx-workers.before"
  nginx -t
  inode=$(stat -c %i "$log")
  offset=$(stat -c %s "$log")
  systemctl reload nginx
  for _ in {1..10}; do
    workers > "$B/nginx-workers.after"
    [ -n "$(comm -13 "$B/nginx-workers.before" "$B/nginx-workers.after")" ] && break
    sleep 1
  done
  tail -n 20 /var/log/nginx/error.log
  [ "$(stat -c %i "$log")" = "$inode" ] && [ "$(stat -c %s "$log")" -ge "$offset" ] || exit 1
  tail -c "+$((offset + 1))" "$log" > "$B/nginx-reload.log"
  if grep -E '\[(emerg|alert|crit|error)\]' "$B/nginx-reload.log"; then exit 1; fi
  [ -n "$(comm -13 "$B/nginx-workers.before" "$B/nginx-workers.after")" ]
)
```

Stop on any failure. Verify the new behaviour through host nginx once Django reports healthy. Run one bounded
burst from the same host, using the site's real TLS name. All 64 responses must be HTTP 200. A 429, 503,
timeout or missing response fails the check. Nginx's default rate-limit rejection is 503.

```bash
(
  set -eu
  seq 64 | xargs -P 16 -I@ curl -sS --max-time 10 --resolve api.awaad-english.com:443:127.0.0.1 \
    -o /dev/null -w '%{http_code}\n' https://api.awaad-english.com/api/health/ > "$B/health-burst.txt"
  sort "$B/health-burst.txt" | uniq -c
  [ "$(grep -cx 200 "$B/health-burst.txt")" -eq 64 ]
)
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

### Historical rollback

Release images use the rollback in `scripts/server/deploy.sh` after a failed switch. For Captain’s pre-Epic E procedure, if a post-deploy check fails and the fix is unclear, roll back as follows.

```bash
cd /opt/captain-english; B=$(cat /root/backups/LATEST)
# Confirm this is the backup for the failed release before proceeding.
(
  set -eu
  git checkout --detach "$(cat "$B/previous_commit")"
  cp -a "$B/.env" .env
  cp -a "$B/.env.prod" backend/.env.prod
  if [ -f "$B/client-config.json" ]; then
    cp -a "$B/client-config.json" client-config.json
  elif [ -f "$B/client-config.absent" ]; then
    rm -f client-config.json
  else
    echo 'STOP: previous client config state is unknown.' >&2
    exit 1
  fi
  docker compose -f docker-compose.prod.yml config --quiet
  docker compose -f docker-compose.prod.yml up -d --build
)
```

**Host nginx rollback.** If either nginx file was installed, restore the pair from the same predeploy backup
before the next reload. On Captain both files pre-exist. Verify both backups before copying.

```bash
(
  set -eu
  site=sites-available/api.awaad-english.com
  limit=conf.d/lms-rate-limit.conf
  test -f "$B/nginx/$site" && test -f "$B/nginx/$limit" || exit 1
  cp -a "$B/nginx/$site" "/etc/nginx/$site"
  cp -a "$B/nginx/$limit" "/etc/nginx/$limit"
)
```

Repeat the historical nginx reload check, including the worker and error-log checks. Verify the previous release's
behaviour through the public API: for Captain at `77b30ee`, verify `/api/client-config/` returns HTTP 200
with the previous flags, check the student and dashboard sites and protected media, and confirm container health.
The Epic D health endpoint is available only on releases that contain it.

**Database recovery is a separate last resort.** Code rollback preserves the current database. Restoring the
predeploy dump erases all database changes since the backup, including registrations, payments and student
progress. Stop, report the impact and obtain explicit owner approval for that specific restore before using
the database recovery procedure (`deploy/restore.sh`, §5 "Database recovery" above).

* If the previous release's compose file used fixed `container_name`s or different services, run
  `docker compose -f docker-compose.prod.yml down` (no `-v`, which keeps the DB volume) before `up`, so two
  Postgres containers never share one volume.
* Media is never deleted by a deploy. Restore `media.tgz` only if files were damaged (`deploy/restore.sh`).
* Afterwards: `git checkout main` again before the next deploy.

### Deploy plan (completed 2026-11-27) — Captain English, C1 + C2 + Epic D

1. **Approval and revision.** After the owner approves the merge, pin the green merge commit on
   `main`. Obtain separate approval for the production window. Use the owner's tmux root shell.
   Record the actual server HEAD (last documented: `77b30ee`), working tree, service health,
   client flags, media count and managed-model row counts. Stop on unexplained differences.
2. **Backup and transport.** Complete historical §4 step 1, including the verified DB dump, media archive,
   both env files, client config, compose file and all of `/etc/nginx`. Check archive readability.
   Review the base-to-target diff for migration and tracked media changes. Preserve any affected
   bind-mounted files with checksums. Transfer the base-to-target Git bundle, compare SHA-256 at both
   ends, then fast-forward to the pinned target and verify HEAD.
3. **Build and switch.** Keep Captain's existing flags and settings. Run Compose config validation,
   build with the existing Captain client selection and run both historical §4 one-off Django pre-switch checks.
   Stop and report any pending migration or failed check. Record downtime during `up -d`; wait for
   healthy Django, Postgres and Redis and a ready worker.
4. **Host nginx.** Copy `deploy/nginx/rate-limit.conf` to `/etc/nginx/conf.d/lms-rate-limit.conf`.
   Apply `deploy/nginx/api.conf` to a staged copy of the live Certbot site as in §3.2 and install the
   reviewed copy at `/etc/nginx/sites-available/api.awaad-english.com`. Run the full historical §4 reload check
   and health burst. Require fresh workers, a clean reload log, 64 HTTP 200 responses and public JSON
   containing only `{"status":"ok"}`. Check detailed health from inside Django.
5. **Acceptance.** Run the historical §4 external checks. Verify both apps load Captain assets, the nine flags
   retain their values, all three registration tracks answer, anonymous cart returns 401, and authorized
   HLS segments return 200 with the correct CORS origin. Check logs and compare media and row counts,
   accounting for concurrent student activity. Any temporary test write requires owner approval and cleanup.
6. **Recovery and close.** On failure stop and report. Use historical §5 to restore the previous code and config,
   rebuild, restore the two backed-up nginx files, validate the reload and probe the previous release.
   Preserve the DB. Record revisions, backup path, downtime and outcomes in the deploy log, exit the
   privileged shell and have the owner close the tmux session.
