# Server contract: what a client server must look like

This is the spec the control plane relies on when it bootstraps, deploys to and monitors a client server (one
VPS per teacher, one stack per client). It **references** the Epic E documents instead of repeating them:

| Topic | Source of truth (not redefined here) |
| --- | --- |
| deploy steps, inputs, exit codes, state files | [DEPLOY_SCRIPT.md](DEPLOY_SCRIPT.md) |
| the `edtech-ops` automation user, dispatcher, sudoers, sshd drop-in | [EDTECH_OPS.md](EDTECH_OPS.md) |
| expand/contract, migration gate, rollback without DB restore | [MIGRATION_POLICY.md](MIGRATION_POLICY.md) |
| how images reach a server | [IMAGE_ACCESS.md](IMAGE_ACCESS.md) |
| image names, labels, `release.json`, versions | [RELEASES.md](RELEASES.md) |
| hand procedures (backup, nginx reload check, rollback, deploy log) | the runbook, [TESTING_AND_DEPLOYMENT_GUIDE.md](TESTING_AND_DEPLOYMENT_GUIDE.md) |
| runtime flags and `client-config.json` | [FEATURE_FLAGS.md](FEATURE_FLAGS.md) |
| what a teacher must buy | [VPS_SPEC.md](VPS_SPEC.md) |
| read-only inspection of a new server | [SERVER_INSPECTION_CHECKLIST.md](SERVER_INSPECTION_CHECKLIST.md) |

Written 2026-12-01 against `main` `3cad9ec`. Docs only: nothing on any server was changed or read for this file.
Captain English facts come from the runbook's deploy log (latest entry 2026-11-27) and the handbook; anything not
re-checked on the server is marked **unverified**.

Words: **MUST** = the control plane or `deploy.sh` breaks or a security rule is violated without it. **SHOULD** =
recommended; the control plane warns. `<slug>` = the client folder name under `clients/`, `<domain>` = the
client's apex domain.

**Open conflicts with the Epic E documents and the repo are listed in §12.** Where this contract and an Epic E
document disagree, the Epic E document describes what the code does today, and §12 says what has to change.

---

## 1. Server baseline

| Item | Contract | Why / checked by |
| --- | --- | --- |
| OS | **Ubuntu 24.04 LTS, x86_64** (MUST). | the throwaway-server tests run on 24.04 (`scripts/server/tests/Dockerfile.server`); images are `linux/amd64` only (RELEASES.md), so ARM VPSes cannot run them |
| Docker Engine | MUST be running and enabled at boot (`systemctl is-enabled docker`). Source: Ubuntu's `docker.io` package (what the test suite uses) or Docker's own apt repository. | `deploy.sh` preflight: `docker info` |
| Docker Compose | **Compose v2 plugin, version ≥ 2.17.0** (MUST): `deploy.sh` runs `up -d --wait --wait-timeout` (step `dependencies`), and `--wait-timeout` first shipped in Compose 2.17.0. Tested: Ubuntu 24.04's `docker-compose-v2` package. The standalone `docker-compose` v1 is not supported. | `docker compose version`. `deploy.sh` preflight refuses an older Compose with exit 4 before anything changes (§12, C6 closed) |
| Required packages | `docker.io` (or `docker-ce`), `docker-compose-v2` (or `docker-compose-plugin`), `nginx`, `certbot`, `python3-certbot-nginx`, `ufw`, `fail2ban`, `unattended-upgrades`, `restic`, `openssh-server`, `sudo`, `util-linux` (`flock`), `rsyslog` (or another syslog for `logger`), `curl`, `ca-certificates`, `tar`, `gzip`, `coreutils` | `edtech-ops-setup.sh` refuses to run without `sshd sudo visudo ssh-keygen flock docker logger` |
| Not required | `git`. With release images, the server needs no repository checkout (§4). No language runtimes (Python/Node) on the host. | — |
| Swap | SHOULD be a 2–4 GB swap file (`/swapfile`, in `/etc/fstab`), `vm.swappiness=10`. | a 4-way gunicorn + Celery + Postgres stack with no swap gets OOM-killed under a spike instead of slowing down |
| Unattended upgrades | MUST be on for security updates (`/etc/apt/apt.conf.d/20auto-upgrades`: `Update-Package-Lists "1"`, `Unattended-Upgrade "1"`). `Automatic-Reboot "false"`. Docker packages (`docker.io`, `docker-ce`, `containerd*`, `docker-compose*`) SHOULD be in `Unattended-Upgrade::Package-Blacklist`: an upgrade restarts the daemon and with it every container, so it belongs in a planned window. | reboots and daemon restarts are planned operations, recorded in the deploy log |
| Time | NTP MUST be synchronised (`timedatectl`: `System clock synchronized: yes`, `systemd-timesyncd` or `chrony`). JWT and signed media URLs expire by the clock. | `timedatectl show -p NTPSynchronized` |
| Time zone | **`Africa/Cairo` on new servers** (owner decision 2026-12-01). The students and Django (`TIME_ZONE`) are in Cairo, so the 03:00 nightly backup runs at 03:00 for the students. `deploy.sh` and its logs use UTC whatever the time zone. | Captain keeps `Europe/Berlin` (same decision; §11 row 13) |
| Docker logs | capped by the compose file (`json-file`, 10 MB × 5 per service). `/etc/docker/daemon.json` is optional. | `docker-compose.prod.yml` `x-logging` |
| Disk layout | One root filesystem is fine (`/`, ext4). `/var/lib/docker` (images, Postgres volume) and `/opt/edtech` (media, backups) MUST be on the same local SSD/NVMe disk or on disks the provider snapshots together. No separate `/opt` mount is required. Space: §1.1. | — |
| Minimum VPS | 4 vCPU, 8 GB RAM, 80 GB SSD, public IPv4. Details for the teacher: [VPS_SPEC.md](VPS_SPEC.md). 4 vCPU / 9 gunicorn workers ≈ 100 concurrent users: **measured on Captain, date unknown** (capacity test; cited in `docs/SERVER_INSPECTION_CHECKLIST.md:66` and `docs/PLATFORM_DISCOVERY.md:439`; the report itself, `docs/CAPACITY_REPORT.md` on branch `loadtest/capacity`, is not available in this clone) |

### 1.1 Disk budget

Local backups hold **full copies** of the media folder: up to 7 nightly + 3 pre-deploy (`deploy/backup.sh`
retention). Budget at least:

```
disk ≥ 20 GB (OS, Docker, 2 releases of images, Postgres)
     + media × 11            (live media + 10 local backup copies)
     + 30 % free
```

Self-hosted video (HLS under `backend/media`) grows the media folder quickly. When `media × 11` does not fit,
lower `KEEP_NIGHTLY` in the cron file or move media to S3 (`MEDIA_BACKEND=s3`) before the disk fills. The control
plane cannot see disk usage (§10), so this is checked at bootstrap and in the monthly drill (§9.4).

## 2. Users and access

| Who | Contract |
| --- | --- |
| **root** | `PermitRootLogin no` and `PasswordAuthentication no` in `/etc/ssh/sshd_config.d/00-hardening.conf` (the `00-` prefix wins over `50-cloud-init.conf`; first value wins in sshd). Nobody logs in as root over SSH. |
| **`deploy`** (humans) | Key login. Its sudo **requires its password** (no `NOPASSWD` rule for `deploy`). Password SSH login is allowed **for `deploy` only**, exactly as on Captain today: a `Match User deploy` / `PasswordAuthentication yes` block at the **end** of `/etc/ssh/sshd_config`. That password lives only in the owner's password manager; it is never shared, written down in the repo, or given to the control plane or Claude. Not in the `docker` group (docker = root). |
| **`edtech-ops`** (the control plane) | Exactly as [EDTECH_OPS.md](EDTECH_OPS.md): forced command, can only run `deploy vX.Y.Z [--dry-run]`, pinned sudoers rule to `/usr/local/lib/edtech/deploy.sh`. **Created only by `scripts/server/edtech-ops-setup.sh`, run by the control plane's bootstrap, never by hand.** Its `authorized_keys` is root-owned and rewritten by the setup script. |
| other users | None with a login shell, a key or sudo. The inspection (SERVER_INSPECTION_CHECKLIST.md B6) lists them; extra ones are removed by the owner before bootstrap. |

### 2.1 Bootstrap: how the control plane's key gets onto a server

**End state the bootstrap MUST reach**, however it is done (checked before the server is marked ready):

- `edtech-ops` exists exactly as [EDTECH_OPS.md](EDTECH_OPS.md), installed by `scripts/server/edtech-ops-setup.sh`
  with `--app-dir /opt/edtech/<slug> --backup-dir /opt/edtech/<slug>/backups`, and its `authorized_keys` holds
  one key: the control plane's **per-server** public key (one key per client server, so one leak reaches one
  server), `from=` pinned to the control plane's egress IP when it has a fixed one.
- From the control plane, `ssh edtech-ops@<server> deploy v0.0.0 --dry-run` reaches `deploy.sh` (any exit code
  but 126; before the first install its preflight exits 4), and `ssh edtech-ops@<server> id` exits 126.
- root cannot log in over SSH, and password SSH login is off for everyone except `deploy` (§2 table).
- `deploy` exists with the owner's key; its password (needed for sudo) is known only to the owner.
- The control plane holds **no** password for the server and no root credential: any root password it was
  given during bootstrap has been rotated and is no longer valid, and it appears in no log, no database row and
  no backup of the control plane.
- §1 baseline and §3 network are in place (the bootstrap verifies, it does not assume).

**Today (manual).** The control plane's automated bootstrap does not exist yet. The owner:

1. does SERVER_INSPECTION_CHECKLIST.md **Part A** by hand (rotate the root password, create `deploy` with the
   owner's key, harden sshd, ufw);
2. opens a **root shell in tmux** (§2.2), copies the release's `scripts/server/` folder to the server and runs
   `edtech-ops-setup.sh --pubkey <control-plane>.pub --app-dir /opt/edtech/<slug> --backup-dir /opt/edtech/<slug>/backups [--from <cp-ip>]`;
3. runs the two `ssh edtech-ops@…` checks above from the control plane side.

**Planned (automated): not built yet.** Per the control plane design, the owner enters the provider's root
password once in the control plane's UI; the bootstrap uses it for a single session to do the steps above, never
logs or stores it, and the password is rotated afterwards. On a fresh VPS this means root password login is
still on when the bootstrap starts, so turning it off (`00-hardening.conf`) is one of the bootstrap's own last
steps, after a fresh `deploy` key login and `edtech-ops` check succeeded. This differs from the manual way, where
root SSH is off before anyone else gets access (§12, C10).

Rotating the control plane's key = running the setup script again with the new `--pubkey` (it replaces the
single line). Revoking: the setup script cannot write an empty key list; the owner deletes
`/var/lib/edtech-ops/.ssh/authorized_keys` in a root shell.

### 2.2 How a human gets root (the tmux method)

Root is never reached by SSH. The owner:

```bash
ssh deploy@<server>              # key (or deploy's password)
tmux new -s root-<date>          # or attach: tmux attach -t root-<date>
sudo -i                          # asks deploy's password; the owner types it
```

The owner may hand that tmux pane to an assistant for a stated task (read-only inspection or an approved
change); the assistant never sees or types the password. When the task ends: `exit` the root shell and the owner
closes the session (`tmux kill-session -t root-<date>`). Every privileged change made this way is recorded in the
runbook's deploy log.

## 3. Network

| Item | Contract |
| --- | --- |
| ufw | default deny incoming, allow outgoing. Rules: `ufw limit OpenSSH` (22/tcp, LIMIT: 6+ connections in 30 s from one IP are dropped), `ufw allow 'Nginx Full'` (80/tcp, 443/tcp). Nothing else. Docker services bind `127.0.0.1` only (`8000`, `8080`, `8081` in the compose file), so they are not reachable from outside even though Docker bypasses ufw for published ports. |
| fail2ban | `sshd` jail enabled, `mode = aggressive`, `maxretry = 5`, `findtime = 10m`, `bantime = 1h`, `bantime.increment = true` (repeat offenders get longer bans), nftables banaction (Ubuntu 24.04 default). The control plane's IP SHOULD be in `ignoreip` so a burst of control-plane connections never bans it. |
| SSH batching | Because of LIMIT + fail2ban, the control plane MUST use one SSH connection per deploy (`deploy.sh` needs only one) and MUST NOT poll over SSH (§10). |
| nginx catch-all | `/etc/nginx/sites-available/00-default-deny`, enabled, content in §8.2: `default_server` on 80 returns **444**; on 443 `ssl_reject_handshake on`. Requests to the bare IP or an unknown `Host` never reach Django. |
| certbot | `certbot --nginx -d <domain> -d www.<domain> -d dashboard.<domain> -d api.<domain>` (one certificate, four names). Renewal: the `certbot.timer` systemd timer (MUST be enabled). DNS: A records for `@`, `dashboard`, `api`, CNAME `www` → `@`; any CAA record must allow Let's Encrypt. |

## 4. Directory layout and ownership

Target layout for a new server. Owner `root:root` unless stated.

```
/opt/edtech/                                  root 0755
└── <slug>/                                   root 0755   APP_DIR (in /etc/edtech/deploy.conf)
    ├── docker-compose.prod.yml               root 0644   from the release tag (§4.1)
    ├── .env                                  root 0600   compose variables (§5.2)
    ├── client-config.json                    root 0644   flags + non-secret settings (FEATURE_FLAGS.md); 644 because
    │                                                     the backend containers (uid 1000) read it through a ro mount
    ├── backend/                              root 0755
    │   ├── .env.prod                         root 0600   Django settings and secrets (§5.1)
    │   ├── media/                            1000:1000   uploads (container uid 1000); bind-mounted; served by host nginx
    │   └── staticfiles/                      1000:1000   collectstatic output (written by the web entrypoint)
    ├── deploy/                               root 0755   backup.sh, offsite-restic.sh, restore.sh (0755), from the release tag
    ├── backups/                              root 0700   BACKUP_DIR: nightly-*/, predeploy-*/, LATEST (files 0600)
    └── .deploy/                              root 0700   deploy.sh state (DEPLOY_SCRIPT.md "Files on the server")

/usr/local/lib/edtech/                        root 0755
├── deploy.sh                                 root 0755   sudoers pins its sha256
└── edtech-ops-dispatch                       root 0755
/etc/edtech/deploy.conf                       root 0600   APP_DIR=/opt/edtech/<slug>, BACKUP_DIR=/opt/edtech/<slug>/backups, HEALTH_TIMEOUT=300
/etc/sudoers.d/60-edtech-ops                  root 0440
/etc/ssh/sshd_config.d/00-hardening.conf      root 0644
/etc/ssh/sshd_config.d/60-edtech-ops.conf     root 0644
/var/lib/edtech-ops/.ssh/authorized_keys      root 0644
/etc/cron.d/edtech-backup                     root 0644   §9
/etc/restic/restic.env, /etc/restic/password  root 0600   §9.3
/etc/nginx/...                                root 0644   §8
```

Rules:

- The basename of `APP_DIR` MUST equal `<slug>`. `deploy.sh` runs compose with `--project-directory "$APP_DIR"`,
  so the compose project name, and with it the database volume name `<slug>_postgres_data`, comes from that
  basename. Two different basenames on one volume mean a new, empty database.
- `.env` and `backend/.env.prod` are `0600 root:root`. `docker compose` reads both as root; no container reads
  the files themselves (`env_file` is resolved by the CLI).
- `media/` and `staticfiles/` are owned by uid 1000, the uid the backend image runs as. On a new server uid 1000
  is often the `deploy` user, which then owns the uploads too; that is accepted (deploy is a trusted human).
- **Media lives at `backend/media`, not `<slug>/media`.** The compose file, the nginx templates, `deploy.sh` and
  `deploy/backup.sh` all use `backend/media`; see §12, C2.
- `PLATFORM_VERSION` is **not** stored in any file in `APP_DIR` except `.deploy/current_version` (written by
  `deploy.sh`). By hand: `PLATFORM_VERSION=$(cat .deploy/current_version) docker compose -f docker-compose.prod.yml ps`.

### 4.1 Files that come from a release

`deploy.sh` deploys **images**; it does not install or update `docker-compose.prod.yml`, `deploy/*.sh` or
`deploy.sh` itself. Those files are taken from the git tag of the release being deployed and installed by the
bootstrap (first install) or by a human in the root shell (a release whose notes say the compose file or
server scripts changed; RELEASES.md: such a change is a **major** version). Install with `install -m 0644`
(compose) / `0755` (scripts) from a checkout or `git archive` of the tag on the operator's machine, compared by
sha256 at both ends. Re-running `edtech-ops-setup.sh` is the only way to update `deploy.sh` (it re-pins the
sha256 in sudoers). See §12, C5.

## 5. Required environment keys

Never real values in the repo, chat, tickets or the control plane's logs. Compare **key names** only:
`cut -d= -f1 backend/.env.prod`. Escape every `$` in a value as `$$` (compose interpolates env files).

### 5.1 `backend/.env.prod` (Django: `django` and `worker` containers)

| Key | Purpose | Example format | Secret | Required |
| --- | --- | --- | --- | --- |
| `SECRET_KEY` | Django signing key (sessions, signed media URLs) | 64 chars, `secrets.token_urlsafe(48)`, no `$` | **yes** | MUST (Django refuses to start) |
| `DEBUG` | must be off | `False` | no | MUST |
| `ALLOWED_HOSTS` | public API host only (the healthcheck sends it) | `api.example.com` | no | MUST |
| `CORS_ALLOWED_ORIGINS` | SPA origins | `https://example.com,https://www.example.com,https://dashboard.example.com` | no | MUST |
| `CSRF_TRUSTED_ORIGINS` | `/admin` and dashboard forms | `https://api.example.com,https://dashboard.example.com` | no | MUST |
| `NUM_PROXIES` | proxies in front of Django (host nginx) | `1` | no | MUST |
| `SECURE_HSTS_SECONDS` | HSTS `max-age` on API responses. Default `0` = off; a negative or non-numeric value stops Django. Raised in steps (§5.3) | `0`, then `3600`, then `31536000` | no | SHOULD (follow §5.3) |
| `SECURE_HSTS_INCLUDE_SUBDOMAINS` | adds `includeSubDomains` (covers subdomains of the API host only) | `False` (default) | no | optional |
| `SECURE_SSL_REDIRECT` | HTTP → HTTPS redirect in Django | `True` (default with `DEBUG=False`) | no | optional |
| ~~`SECURE_HSTS_PRELOAD`~~ | **not read**: preload is hard-coded off (`backend/project/settings.py`) | — | — | MUST NOT be relied on |
| `CLIENT_SLUG` | not needed: compose passes `.env`'s `CLIENT_SLUG` to Django as `DEPLOY_CLIENT_SLUG`. If set here it MUST be the same value, or Django refuses to start (`backend/project/settings.py`) | omit, or `<slug>` | no | optional |
| `CLIENT_BRAND_NAME`, `CLIENT_LEGAL_NAME`, `CLIENT_CURRENCY`, `CLIENT_PHONE_COUNTRY`, `CLIENT_SUPPORT_EMAIL` | fallbacks; `client-config.json` `settings` wins | `Brand`, `EGP`, `EG` | no | optional |
| `PAYMENT_INSTAPAY`, `PAYMENT_WALLET`, `PAYMENT_INSTRUCTIONS` | fallbacks; `client-config.json` `settings.payment` wins | text | no | optional |
| `HEALTH_TOKEN` | detailed `/api/health/` over HTTPS for the control plane (§10) | ≥ 32 random chars | **yes** | SHOULD |
| `LOG_LEVEL` | Django log level | `INFO` | no | optional |
| `GUNICORN_WORKERS` | web workers | `9` on 4 vCPU (measured), default `3` | no | SHOULD |
| `JWT_ACCESS_MINUTES`, `JWT_REFRESH_DAYS` | token lifetimes | `30`, `30` | no | optional |
| `MEDIA_BACKEND` | `local` or `s3` | `local` | no | optional (default `local`) |
| `MEDIA_SIGNED_URL_TTL`, `MEDIA_VIDEO_SIGNED_URL_TTL`, `MEDIA_USE_X_ACCEL`, `MEDIA_X_ACCEL_PREFIX` | signed media | `900`, `14400` | no | optional |
| `UPLOAD_MAX_IMAGE_MB`, `UPLOAD_MAX_DOCUMENT_MB`, `UPLOAD_MAX_VIDEO_MB` | upload limits (keep nginx `client_max_body_size` in sync) | `8`, `50`, `2048` | no | optional |
| `THROTTLE_*` | rate overrides | `10/min` | no | optional |
| `DB_CONNECT_TIMEOUT`, `DB_CONN_MAX_AGE` | DB tuning | `5`, `60` | no | optional |
| `AWS_PRIVATE_BUCKET`, `AWS_PUBLIC_BUCKET`, `AWS_S3_REGION_NAME`, `AWS_CLOUDFRONT_DOMAIN`, `AWS_CLOUDFRONT_KEY_ID` | S3 media (only with `MEDIA_BACKEND=s3`) | names | no | only for S3 |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_CLOUDFRONT_KEY` | S3 / CloudFront credentials (prefer an IAM role) | — | **yes** | only for S3 |
| `SENTRY_DSN` | error tracking; empty = off, nothing is sent. No personal data is sent (`backend/core/error_tracking.py`) | `https://…@…/…` | treat as **yes** | optional |
| `SENTRY_ENVIRONMENT`, `SENTRY_TRACES_SAMPLE_RATE` | Sentry environment tag (default: the client slug); share of requests traced (0–1) | `<slug>`, `0.1` | no | optional |
| `APP_VERSION` | ignored by release images (they bake `/app/RELEASE_VERSION`) | — | no | **do not set** |
| `FEATURE_*` | removed; Django refuses to start while one is set | — | — | **MUST NOT exist** |
| `DB_*`, `REDIS_URL`, `CELERY_BROKER_URL`, `CLIENT_CONFIG_PATH` | set by the compose file | — | — | **do not set here** |

### 5.2 `.env` (compose variables, next to `docker-compose.prod.yml`)

| Key | Purpose | Example format | Secret | Required |
| --- | --- | --- | --- | --- |
| `CLIENT_SLUG` | selects `edtech-frontend-<slug>` / `edtech-dashboard-<slug>`; checked against the image label | `<slug>` (`^[a-z0-9]+(-[a-z0-9]+)*$`) | no | MUST (compose `:?`, deploy.sh preflight) |
| `REGISTRY_HOST` | registry + namespace the images are named under | `registry.<cp-domain>/edtech` | no | MUST (compose `:?`, deploy.sh preflight) |
| `REGISTRY_USER` | pull account name | `<slug>` | no | optional (default `CLIENT_SLUG`) |
| `DB_NAME` | Postgres database | `lms` | no | MUST; never changed on an existing volume |
| `DB_USER` | Postgres role | `lms` | no | MUST; never changed on an existing volume |
| `DB_PASSWORD` | Postgres password | 32+ random chars, no `$` | **yes** | MUST; never changed on an existing volume |
| `PUBLIC_API_URL` | API origin; deploy.sh refuses images whose `io.edtech.api-origin` label differs | `https://api.example.com` | no | SHOULD (MUST for the label check to run) |
| `CLIENT_CONFIG_FILE` | path of `client-config.json` | `./client-config.json` | no | optional (that default) |
| `PLATFORM_VERSION` | set by `deploy.sh` per run | — | — | **MUST NOT be in `.env`**: a stale value would be used by every hand-run compose command. `deploy.sh` preflight refuses to run (exit 4) when `.env` has a `PLATFORM_VERSION` line |

### 5.3 HSTS rollout (`SECURE_HSTS_SECONDS`)

HSTS makes browsers refuse plain HTTP to the API host for `max-age` seconds after they see the header. A wrong value
cannot be taken back from browsers that already saw it until it expires, so it is raised in two steps, per server:

1. **Before:** `SECURE_HSTS_SECONDS=0` (the default; no header). HTTPS works for the API host, the certificate renews
   (`certbot renew --dry-run`), and every API URL the apps use is `https://`.
2. **Step 1:** `SECURE_HSTS_SECONDS=3600` in `backend/.env.prod`, then restart `django` (deploy, or
   `docker compose up -d django`). Check: `curl -sI https://api.<domain>/api/health/ | grep -i strict-transport`
   shows `max-age=3600`. If anything breaks, set `0` again: browsers forget within an hour.
3. **Step 2, one week later** with no HTTPS problems: `SECURE_HSTS_SECONDS=31536000` (one year), restart, check again.
   Undoing this now takes up to a year for browsers that saw it.

**Preload is never enabled.** `SECURE_HSTS_PRELOAD` is hard-coded `False` in `backend/project/settings.py` and is not
read from the environment; do not submit any domain to the browser preload list. `SECURE_HSTS_INCLUDE_SUBDOMAINS` stays
`False` unless every subdomain of the API host is HTTPS-only. With HSTS on, `check --deploy` still warns `W005`
(includeSubDomains off): expected. `W021` (preload off) is silenced on purpose.

Scope: Django sends the header on API responses only. The student site and dashboard hosts are served by nginx and
send no HSTS header (gap C12).

## 6. Images

Order of preference ([IMAGE_ACCESS.md](IMAGE_ACCESS.md)):

1. **Control plane registry.** `.env` `REGISTRY_HOST=registry.<cp-domain>/edtech`. One pull-only account per
   client (`<slug>`), allowed to pull only `edtech-backend`, `edtech-frontend-<slug>`, `edtech-dashboard-<slug>`.
   The control plane sends a short-lived token on the SSH session's stdin at deploy time only; `deploy.sh` logs
   in (RAM-only `DOCKER_CONFIG`), pulls, logs out. The token is never stored on the server.
2. **Fallback: `docker save | ssh | docker load`**, done by a human in the root shell (IMAGE_ACCESS.md (b)).
   `deploy.sh` then finds the three images locally and reads no token (`< /dev/null`).

**GHCR credentials never reach a client server**, in either path.

**Pinning.** A deploy names one version `vX.Y.Z` (never `latest`, never a pre-release). All three images carry
that tag and the label `org.opencontainers.image.version=vX.Y.Z`; `deploy.sh` refuses mismatching labels,
client or API origin. The control plane SHOULD mirror by digest (`release.json` `images.*.ref`) so the tag on
its registry cannot drift from the release. `deploy.sh` records the running version in `.deploy/current_version`
and the one before in `.deploy/previous_version`.

**Pruning: keep the current and the previous release.** For each of the three repositories, only the images
tagged `current_version` and `previous_version` stay; older `edtech-*` tags and dangling layers are removed;
`postgres` and `redis` images are never removed. The previous release MUST stay because it is the automatic
rollback target. **`deploy.sh` does this as its last step after every healthy deploy** (step `prune`, docs/DEPLOY_SCRIPT.md;
§12, C4 closed): for each of the three repositories it removes every tag other than `current_version` and
`previous_version` with `docker image rm`. It never runs a global `docker image prune`, so `postgres`, `redis` and
any other image are never touched. A prune failure is a `warning` in the JSON output: it never fails the deploy,
changes the exit code or rolls back. Layers left without a tag (dangling) are reclaimed by a later
`docker image prune -f` in a human's maintenance window, if wanted.

## 7. Deploying

The deploy itself is `deploy.sh`: steps, JSON output, exit codes and state files are in
[DEPLOY_SCRIPT.md](DEPLOY_SCRIPT.md). This section adds only what is outside the script.

**Who may run it**

| Caller | How | When |
| --- | --- | --- |
| the control plane | `ssh edtech-ops@<server> deploy vX.Y.Z [--dry-run]`, token on stdin | normal path; only releases with a `release.json` (RELEASES.md "Stable release") |
| a human with root | `/usr/local/lib/edtech/deploy.sh vX.Y.Z [--dry-run] < /dev/null` in the owner's tmux root shell | image fallback (b), or the control plane is down |
| nobody else | GitHub Actions never touches a server; Claude Code stops at merged + tagged (decision 2026-12-01); `deploy` without sudo cannot | — |

The control plane MUST run `--dry-run` first and show its plan, and MUST NOT start a second deploy while one
runs (`deploy.sh` also refuses with exit 3).

**Rollback rules**

| Situation | What happens | Who acts |
| --- | --- | --- |
| failure before the switch (exit 2–14) | nothing switched; the previous release keeps serving. After 14 some compatible migrations may be applied, which the previous release tolerates (MIGRATION_POLICY.md) | control plane reports; nobody needs to roll back |
| failure after the switch, previous version recorded | **automatic image rollback** to `.deploy/previous_version`, verified healthy: exit 20 | control plane reports; humans investigate |
| failure after the switch, **no previous version** (the first image-based deploy of a server) or the rollback itself failed | exit 21, running state unknown | **a human, manually**: in the root shell, check `docker compose ps` and logs; for a first deploy on a server that ran build-on-server before, follow runbook §5 (previous commit, env, `up -d --build`) |
| data is wrong, or an `incompatible` migration ran | the database is **never** restored automatically | **only with the owner's explicit approval** for that specific restore: verified dump in `$BACKUP_DIR/LATEST`, runbook §5 "Database recovery", `deploy/restore.sh` |

An `incompatible` migration is never deployed by the control plane: the gate aborts it (exit 13) and a human
plans that deploy and its rollback.

## 8. nginx

### 8.1 Templates vs live files

| File | Kind | Rule |
| --- | --- | --- |
| `deploy/nginx/frontend.conf`, `dashboard.conf`, `api.conf` (repo) | **templates** (placeholders `example.com`, `/opt/lms`) | used once at bootstrap: placeholders replaced (`/opt/lms` → `/opt/edtech/<slug>`), installed as `/etc/nginx/sites-available/<domain>`, `dashboard.<domain>`, `api.<domain>`, symlinked into `sites-enabled`; `/etc/nginx/sites-enabled/default` removed |
| `/etc/nginx/sites-available/<domain>`, `dashboard.<domain>`, `api.<domain>` (server) | **live, managed by certbot** after §3 | never overwritten by a template again (that drops the TLS block). A later template change is applied to a staged copy of the live file, diffed and copied back (runbook §3.2) |
| `deploy/nginx/rate-limit.conf` (repo) → `/etc/nginx/conf.d/lms-rate-limit.conf` | **verbatim copy** (no placeholders) | replaced as a whole when the repo file changes |
| `deploy/nginx/00-default-deny.conf` (repo) → `/etc/nginx/sites-available/00-default-deny` | **verbatim copy** (no placeholders), content below; checked in CI (`scripts/check-nginx-templates.sh`) | installed at bootstrap (§8.2), enabled by symlink; replaced as a whole when the repo file changes |

### 8.2 The catch-all (`00-default-deny`)

Template: `deploy/nginx/00-default-deny.conf` (the server blocks below, plus a header comment). CI runs
`scripts/check-nginx-templates.sh`: `nginx -t` with this file, the rate-limit zone and the three site templates
together (nginx 1.24, as Ubuntu 24.04 ships), then real requests in a local container: an unknown `Host` on 80
gets the connection closed (444), an unknown SNI on 443 gets TLS alert 112 (no certificate shown), and known site
names still reach their own server blocks.

**Bootstrap (new servers, as root, before certbot):**

```bash
install -m 644 -o root -g root deploy/nginx/00-default-deny.conf /etc/nginx/sites-available/00-default-deny
ln -s /etc/nginx/sites-available/00-default-deny /etc/nginx/sites-enabled/00-default-deny
rm -f /etc/nginx/sites-enabled/default          # its own default_server would clash with this one
nginx -t && systemctl reload nginx              # then the reload check of §8.4
curl -s -o /dev/null -w '%{http_code}\n' -H 'Host: unknown.example' http://127.0.0.1/   # 000: closed (444)
echo | openssl s_client -connect 127.0.0.1:443 -servername unknown.example 2>&1 | grep -c 'unrecognized name'   # 1
```

The file has no placeholders, so it is never edited per server. **Captain:** the live
`/etc/nginx/sites-available/00-default-deny` (2026-11-26, deploy log `7f52ca2` item 1) was **not read** for this
contract; whether it is byte-identical to the template is **unverified**. Compare read-only when a root shell is next
open (`diff /etc/nginx/sites-available/00-default-deny <template>`); do not replace it without that comparison.

```nginx
server {
    listen 80 default_server;
    listen [::]:80 default_server;
    server_name _;
    return 444;
}
server {
    listen 443 ssl default_server;
    listen [::]:443 ssl default_server;
    server_name _;
    ssl_reject_handshake on;      # no certificate needed; unknown SNI is refused during the handshake
}
```

### 8.3 What certbot adds

In each of the three site files certbot turns the existing server block into the HTTPS one (`listen 443 ssl`,
`ssl_certificate` / `ssl_certificate_key` under `/etc/letsencrypt/live/<domain>/`,
`include /etc/letsencrypt/options-ssl-nginx.conf`, `ssl_dhparam /etc/letsencrypt/ssl-dhparams.pem`, each line
marked `# managed by Certbot`) and appends a port-80 block that redirects (301) to HTTPS. Renewal
runs from `certbot.timer` and reloads nginx itself.

### 8.4 Reload verification

`nginx -t` and `systemctl reload nginx` can both succeed while the master rejects the new configuration and keeps
the old workers. Every reload MUST use the runbook's check (§4 "Host nginx reload check"): new worker PIDs appear,
no `[emerg|alert|crit|error]` line appended to `/var/log/nginx/error.log` since the reload, and then a
**behaviour** check: 64 parallel `GET https://api.<domain>/api/health/` from the server through nginx
(`--resolve api.<domain>:443:127.0.0.1`), all 200, and the public body exactly `{"status": "ok"}`.

### 8.5 Rate-limit zone naming

The zone is `lms_api_v<N>` (today `lms_api_v2`, defined in `conf.d/lms-rate-limit.conf`, used by `limit_req` in
the API site). Changing a zone's **key or size** under the same name passes `nginx -t` but fails the reload
silently. So any change to the `limit_req_zone` line MUST use the next name (`lms_api_v3`) in both files,
installed together. Only `burst`/`nodelay` in the site's `limit_req` may change in place.

## 9. Backups

### 9.1 Layout

All under `BACKUP_DIR` (`/opt/edtech/<slug>/backups`, 0700, files 0600):

| Folder | Written by | Content |
| --- | --- | --- |
| `nightly-YYYYmmdd-HHMMSS/` | `deploy/backup.sh` from cron | `db.dump` (pg_dump custom format, verified with `pg_restore --list`), `media.tgz` |
| `predeploy-YYYYmmdd-HHMMSS/` | `deploy.sh` step `backup` | as DEPLOY_SCRIPT.md: `db.dump` (verified), `media.tgz`, `.env`, `.env.prod`, `client-config.json`, compose file, `previous_version`, `target_version` |
| `LATEST` | `deploy.sh` | path of the newest predeploy backup |
| anything else (`nginx-*`, `hardening-*`, …) | humans | never pruned automatically |

### 9.2 Schedule and retention

`/etc/cron.d/edtech-backup` (root, 0644):

```
BACKUP_DIR=/opt/edtech/<slug>/backups
OFFSITE_CMD=/opt/edtech/<slug>/deploy/offsite-restic.sh
0 3 * * * root /opt/edtech/<slug>/deploy/backup.sh >> /var/log/edtech-backup.log 2>&1
```

with a logrotate entry for `/var/log/edtech-backup.log`. Local retention (in `backup.sh`, applied only after the
new dump is verified): newest **7** `nightly-*` and newest **3** `predeploy-*`. Off-site retention (in
`offsite-restic.sh`): 7 daily, 4 weekly, 6 monthly.

**Release version.** `docker-compose.prod.yml` needs `PLATFORM_VERSION`, which is never in `.env` (§5.2). On a server
deployed by `deploy.sh` (it has `APP_DIR/.deploy/`), `backup.sh` reads `.deploy/current_version` and exports it for
its compose calls, so the cron line above needs no version. If `.deploy/` exists but `current_version` is missing,
empty or not `vX.Y.Z`, `backup.sh` writes an error to the log and exits 2 **before** writing anything: no backup
that night, and it shows (the log, the missing `nightly-*` folder). A server without `.deploy/` (build-based, like
Captain before its first image deploy) behaves exactly as before.

### 9.3 Off-site copy (restic)

MUST be configured before a client goes live. `/etc/restic/restic.env` (from `deploy/restic.env.example`, 0600):
`RESTIC_REPOSITORY` is the **configurable target** (any restic backend: S3-compatible `s3:https://<endpoint>/<bucket>/<slug>`,
`sftp:` to a second server, …; one repository path per client), `RESTIC_PASSWORD_FILE=/etc/restic/password`
(random, 0600, with a copy kept **off** the server by the owner) and the target's credentials. Once:
`restic init`. Each night `offsite-restic.sh` runs `restic backup`, `forget --prune` and `restic check`.

### 9.4 Restore drill (monthly, and before a client goes live)

The drill never touches the live database. Run it on the operator's machine or in a throwaway container; on a
client server only with the owner's approval (it uses that server's CPU and disk).

1. `restic snapshots --tag lms` → pick the newest; `restic restore latest --target <scratch> --include <BACKUP_DIR>/nightly-<stamp>`.
2. `docker run -d --name drill-pg -e POSTGRES_PASSWORD=<throwaway> -e POSTGRES_DB=drill postgres:17.2`, then
   `docker exec -i drill-pg pg_restore -U postgres -d drill --no-owner < db.dump`.
3. Check: `pg_restore --list` entry count matches the source; `SELECT count(*)` on `accounts_user` and
   `django_migrations` is plausible against the live counts reported by the owner; `tar -tzf media.tgz | wc -l`
   matches the live media file count.
4. Record date, snapshot id, counts and duration in the deploy log; delete the scratch data and container.

A real restore of a live database happens **only** with the owner's explicit approval (§7).

## 10. Health and monitoring

The control plane polls from outside over HTTPS. It never polls over SSH (§3).

| Probe | Interval | Healthy |
| --- | --- | --- |
| `GET https://api.<domain>/api/health/` | 60 s | HTTP 200, body `{"status": "ok"}`, within 10 s. Exempt from the nginx rate limit |
| `GET https://<domain>/` and `https://dashboard.<domain>/` | 60 s | HTTP 200 within 10 s |
| same health URL with header `X-Health-Token: <HEALTH_TOKEN>` | 5 min, and after every deploy | 200, `"status": "ok"`, `"version"` equals the version the control plane last deployed; `checks` lists database, Redis and pending migrations |
| TLS certificate of the four names | daily | expires in more than 14 days |
| result line of the last `deploy.sh` run | per deploy | exit 0 |

**Down** = three consecutive failures of the same probe (non-200, timeout, TLS or connection error), i.e. about 3
minutes. One failure is a blip and is only recorded. The API probe answering 503 is **down** even though the
server answers: the public 503 means the database, Redis or a pending migration failed. A version mismatch in
the detailed probe is **degraded** (a hand-run deploy or a rollback happened), not down. During a deploy
(between the control plane's `deploy` call and its result line) failures are expected for about 15–25 s and are
not alerted.

What the control plane cannot see without a shell: disk usage, backup success, fail2ban bans. Those are in the
nightly backup log and the monthly drill (§9.4). A disk/backup probe would need a new forced command, which is
outside this contract.

## 11. Captain English today vs this contract

Captain was set up before this contract and before Epic E. The facts below come from the runbook's deploy log
(entries 2026-11-20 … 2026-11-27) and the handbook (§7, 2026-11-26); **nobody read the server for this
document**, so each is "as recorded", and the ones never recorded are **unverified**. Nothing here is migrated;
each row is a proposal for an owner-approved change. Key names only were or will be compared, never values.

| # | Difference (Captain today → contract) | Risk if left | How to migrate | Downtime | Rollback |
| --- | --- | --- | --- | --- | --- |
| 1 | App directory `/opt/captain-english` → `/opt/edtech/captain-english` | low: `deploy.sh` accepts any `APP_DIR` from `deploy.conf`; only the naming differs from other servers | **defer**: bootstrap Captain with `--app-dir /opt/captain-english`. If moved later: stop the stack, `mv`, update the nginx `alias`/`root` paths (static, public media, protected media), `deploy.conf`, cron, then `up`. The basename stays `captain-english`, so the compose project and the volume `captain-english_postgres_data` keep their names (verify the volume name first: `docker volume ls`) | the move: ~1 min (stop → up) | `mv` back, restore the nginx files and cron from the backup, reload, `up` |
| 2 | Images **built on the server** from a git checkout (HEAD `3e415c8`, deploy log 2026-11-27; old compose file with `build:`) → release images pulled or loaded | medium: every deploy is a 1-minute build by hand; no automatic rollback | first image-based deploy: needs a **`v1.0.0` release (not cut yet: no tag exists)** with Captain's images (`clients/captain-english/build.json` has its API origin). Then: backup, install the Epic E compose file (§4.1), add the `.env` keys (rows 7–8), load or pull the images, `deploy.sh v1.0.0 --dry-run`, then for real, in the root shell | ≈15–25 s switch (measured on earlier switches) | exit 21 on failure (no previous version, row 6): runbook §5 back to `3e415c8` with `up -d --build`; DB not restored |
| 3 | No `edtech-ops` user | the control plane cannot deploy | run `edtech-ops-setup.sh` from the root shell (owner-approved); it verifies that `deploy`'s and root's effective sshd settings are unchanged, or reverts | none | delete the user, `/etc/sudoers.d/60-edtech-ops`, `/etc/ssh/sshd_config.d/60-edtech-ops.conf`; `sshd -t`; reload ssh |
| 4 | No `/usr/local/lib/edtech/deploy.sh` | no scripted deploy | installed by the same setup script (row 3) | none | remove `/usr/local/lib/edtech/` |
| 5 | No `/etc/edtech/deploy.conf` | `deploy.sh` preflight fails (exit 4) | same setup script; `--app-dir` per row 1, `--backup-dir` per row 10 | none | remove `/etc/edtech/` |
| 6 | No `.deploy/` state (no `current_version`) | the first image deploy has **no automatic rollback** (exit 21) | created by the first successful `deploy.sh` run (row 2). No hand-made state file: a fake `current_version` would point the rollback at images that do not exist | none | `rm -r .deploy` returns to "never deployed" |
| 7 | `.env` has no `REGISTRY_HOST` (the key did not exist before Epic E; **unverified** by key listing) | the Epic E compose file refuses to start (`:?`) | add the key with the add-only helper (runbook §3.1). Until the control plane registry exists: `REGISTRY_HOST=ghcr.io/<owner>` with images loaded by hand (IMAGE_ACCESS.md (b)); no GHCR credential on the server | none (takes effect at the next deploy) | remove the line |
| 8 | `.env` `CLIENT_SLUG`: **unverified**. The current compose file defaults it to `captain-english`, so the key may be absent. Check with `cut -d= -f1 .env \| grep -x CLIENT_SLUG` (key name only) | the Epic E compose and `deploy.sh` refuse to run without it | add `CLIENT_SLUG=captain-english` if absent; `backend/.env.prod` `CLIENT_SLUG` is listed in the runbook (§3.1), check it the same way | none | remove the line |
| 9 | Git checkout in the app directory (`.git`, source tree, `origin` without token) → only the files in §4 | low: unused by image deploys, but `deploy/backup.sh` is run from it (row 11) and humans may `git pull` by habit | after the first image deploy succeeded and one release later: keep the checkout until then (it is the rollback path of row 2) | none | — |
| 10 | Backups in `/root/backups` → `/opt/edtech/captain-english/backups` | low; but see §12, C1: the Epic E documents name `/root/backups` as the default **decided 2026-12-01: Captain keeps `/root/backups`** (bootstrap with `--backup-dir /root/backups`); not migrated | none | — |
| 11 | Nightly cron `/etc/cron.d/lms-backup` runs `/opt/captain-english/deploy/backup.sh` from the git checkout, log `/var/log/lms-backup.log`; contract file name `edtech-backup` | low; works as long as the checkout exists | when the checkout goes (row 9), install `deploy/*.sh` from the release tag (§4.1) at the same path; renaming the cron file is cosmetic | none | restore the old cron file |
| 12 | Off-site copy: restic 0.16.4 installed, **not configured** (2026-11-26), no `OFFSITE_CMD` | **high**: every copy is on the same disk; losing the VPS loses all data | owner chooses the target and creates credentials and the password (off-server copy); `/etc/restic/restic.env` 0600, `restic init`, add `OFFSITE_CMD` to the cron file; run once by hand; then the restore drill (§9.4) | none | remove `OFFSITE_CMD` |
| 13 | Time zone `Europe/Berlin` (runbook §3.3) vs `Africa/Cairo` for new servers | low: the nightly backup runs at 04:00 Cairo time in winter, 1 h off | **decided 2026-12-01: Captain keeps `Europe/Berlin`**; `Africa/Cairo` applies to new servers only. Not migrated | none | — |
| 14 | Swap: none at discovery (SERVER_INSPECTION_CHECKLIST.md B2 note; **unverified** now) | medium: OOM kills under a spike | `fallocate -l 4G /swapfile`, `chmod 600`, `mkswap`, `swapon`, `/etc/fstab`, `vm.swappiness=10` | none | `swapoff`, remove the fstab line and file |
| 15 | Docker / Compose version and install source: **unverified** (DEPLOY.md installed with `get.docker.com`) | high if Compose < 2.17: `deploy.sh` refuses at preflight (exit 4), nothing changed | read `docker compose version`; upgrade only in a planned window | an engine upgrade restarts all containers (~30 s) | the provider snapshot, or apt downgrade |
| 16 | Unattended upgrades: active (2026-11-26); Docker blacklist and `Automatic-Reboot`: **unverified** | medium: an unplanned daemon restart = ~30 s outage | read `/etc/apt/apt.conf.d/50unattended-upgrades`; add the blacklist | none | revert the file |
| 17 | Mode/owner of `.env` and `backend/.env.prod`: **unverified** (only `client-config.json` root:root 644 is recorded, 2026-11-27) | medium if world-readable: DB password and `SECRET_KEY` readable by `deploy` without sudo | `stat -c '%a %U:%G'`; `chown root:root`, `chmod 600` | none | `chmod` back |
| 18 | `HEALTH_TOKEN` unset (deploy log 2026-11-27) | low: the control plane sees up/down but not the running version | generate it, add it to `.env.prod` and the control plane's secret store; takes effect when `django` is recreated (the next deploy) | none extra | remove the key |
| 19 | `00-default-deny`: the live file exists (2026-11-26); the repo template `deploy/nginx/00-default-deny.conf` exists since G9 (2026-12-01). Live file vs template: **unverified** (live file not read) | low | read-only `diff` against the template when a root shell is next open; replace only if they differ and the owner agrees | — | — |

Already matching the contract, each with its source. Deploy-log entries are rows of the runbook's deploy log;
the times in brackets come from the backup folder names (server time, +01:00). None was re-checked for this
document.

| Item | Source |
| --- | --- |
| root SSH login off, `PasswordAuthentication no` in `00-hardening.conf` | deploy log 2026-11-26 `f420211` "Server hardening", item (1) (`docs/TESTING_AND_DEPLOYMENT_GUIDE.md:389`; ≈18:35 UTC); runbook §3.3 (`docs/TESTING_AND_DEPLOYMENT_GUIDE.md:126`) |
| `deploy` with key + password SSH (`Match User deploy` at the end of `sshd_config`); its sudo requires its password | deploy log 2026-11-26 `f420211` (no code change), item (4) (`docs/TESTING_AND_DEPLOYMENT_GUIDE.md:390`; ≈19:23 UTC); runbook §3.3 (`docs/TESTING_AND_DEPLOYMENT_GUIDE.md:128-130`) |
| `ufw limit OpenSSH` | deploy log 2026-11-26 `f420211` (no code change), item (4) (`docs/TESTING_AND_DEPLOYMENT_GUIDE.md:390`) |
| ufw allows Nginx Full (80, 443) and nothing else | handbook §7, checked 2026-11-26 ≈18:09 UTC (`docs/PLATFORM_HANDBOOK.md:436`); not in the deploy log |
| fail2ban `sshd` jail, `mode = aggressive`, `bantime.increment` | installed: deploy log 2026-11-26 `f420211` "Server hardening", item (2) (`docs/TESTING_AND_DEPLOYMENT_GUIDE.md:389`); mode and increment: deploy log 2026-11-26 `f420211` (no code change), item (4) (`docs/TESTING_AND_DEPLOYMENT_GUIDE.md:390`) |
| nginx catch-all 444 / `ssl_reject_handshake` | deploy log 2026-11-26 `7f52ca2` (no code change), item (1) (`docs/TESTING_AND_DEPLOYMENT_GUIDE.md:388`) |
| certbot timer enabled | handbook §7, checked 2026-11-26 ≈18:09 UTC (`docs/PLATFORM_HANDBOOK.md:434`); not in the deploy log |
| rate-limit zone `lms_api_v2` | deploy log 2026-11-27 `3e415c8`, item (5) (`docs/TESTING_AND_DEPLOYMENT_GUIDE.md:393`) |
| nightly backups at 03:00, verified dump | deploy log 2026-11-26 `f420211` "Server hardening", item (6) (`docs/TESTING_AND_DEPLOYMENT_GUIDE.md:389`); runbook §3.3 (`docs/TESTING_AND_DEPLOYMENT_GUIDE.md:134`) |
| retention 7 nightly / 3 predeploy | **unverified**: stated in runbook §3.3 (`docs/TESTING_AND_DEPLOYMENT_GUIDE.md:134-136`) and the default of `deploy/backup.sh`; no deploy-log entry records it |
| compose log caps (json-file 10 MB × 5) | deploy log 2026-11-26 `f420211` "Server hardening", item (5) (`docs/TESTING_AND_DEPLOYMENT_GUIDE.md:389`) |
| `client-config.json` root:root 644 | deploy log 2026-11-27 `77b30ee`, item (2) (`docs/TESTING_AND_DEPLOYMENT_GUIDE.md:391`) |
| containers bound to 127.0.0.1 only | **unverified**: true for the compose file at `3e415c8`; the listening sockets were not recorded |

**Suggested order** (each step its own owner-approved window, none done here): read-only inspection of rows
8, 14–17 (SERVER_INSPECTION_CHECKLIST.md Part B) → off-site backup (12) → swap (14) → cut
`v1.0.0` → `edtech-ops-setup.sh` with `--app-dir /opt/captain-english` (3–5) → first image deploy (2, 6–8) →
later, optionally, the path and checkout clean-up (1, 9–11).

## 12. Conflicts and gaps found while writing this contract

Reported, not resolved. Each needs an owner decision or a follow-up task.

| # | Conflict / gap | Where | What this contract does | Decision needed |
| --- | --- | --- | --- | --- |
| C1 | Backups: the task's target is `/opt/edtech/<slug>/backups`; Epic E docs and scripts default to `/root/backups` (DEPLOY_SCRIPT.md, EDTECH_OPS.md, MIGRATION_POLICY.md "Rollback", runbook, `edtech-ops-setup.sh`, `backup.sh`, `offsite-restic.sh`) | both are supported by configuration (`--backup-dir`, `BACKUP_DIR`) | new servers: `/opt/edtech/<slug>/backups` via `--backup-dir` and the cron `BACKUP_DIR`; Captain keeps `/root/backups` (§11 row 10) | **decided 2026-12-01: accepted as written**; docs follow-up completed 2026-12-01 (G7) |
| C2 | Media: the task lists `<slug>/media`; the compose file, nginx templates, `deploy.sh` and `backup.sh` use `<APP_DIR>/backend/media` | `docker-compose.prod.yml`, `deploy/nginx/api.conf`, `deploy.sh` step `backup`, `deploy/backup.sh` | `backend/media` (changing it is a compose change, out of scope) | **decided 2026-12-01: `backend/media`** |
| C3 | `.env.prod`: the task lists it in `<slug>/`; compose and `deploy.sh` require `backend/.env.prod` | compose `env_file`, `deploy.sh` preflight | `backend/.env.prod` | **decided 2026-12-01: `backend/.env.prod`** |
| C4 | Image pruning ("keep current and previous") is not implemented anywhere, and `edtech-ops` can run nothing but `deploy.sh` | `deploy.sh`, EDTECH_OPS.md | rule stated (§6) | **closed 2026-12-01 (G8):** `deploy.sh` step `prune`, last and never fatal; tested in the throwaway-server suite |
| C5 | `deploy.sh` does not install or update `docker-compose.prod.yml`, `deploy/*.sh` or itself; the server has no checkout in the image model | DEPLOY_SCRIPT.md, RELEASES.md (compose change = major) | files come from the release tag, installed by bootstrap or by a human (§4.1) | **deferred 2026-12-01 to the control plane design** |
| C6 | `deploy.sh` preflight does not check the Compose version (≥ 2.17 for `--wait-timeout`) or that `PLATFORM_VERSION` is absent from `.env` | `deploy.sh` `step_preflight` | the bootstrap checks both (§1, §5.2) | **closed 2026-12-01 (G8):** `deploy.sh` preflight checks both (exit 4); tested in the throwaway-server suite |
| C7 | The runbook still describes `/opt/captain-english`, `/root/backups` and build-on-server as the procedure; the handbook §3 sends new servers to `DEPLOY.md` | TESTING_AND_DEPLOYMENT_GUIDE.md §3–§5, PLATFORM_HANDBOOK.md §3 | `DEPLOY.md` now points here; the handbook got a one-line pointer; the runbook's Captain-specific text is left as the record of Captain | **decided 2026-12-01: after Captain's first image deploy** |
| C8 | The nginx catch-all exists on Captain but not in the repo | `deploy/nginx/` | content given in §8.2 | **closed 2026-12-01 (G9):** template `deploy/nginx/00-default-deny.conf`, bootstrap steps in §8.2, `nginx -t` + behaviour check in CI. Captain's live file vs template: unverified (§11 row 19) |
| C9 | `edtech-ops-setup.sh` writes `HEALTH_TIMEOUT=300` and cannot set another value | `edtech-ops-setup.sh` | 300 s is the contract value | none unless a server needs more |
| C10 | Bootstrap: the control plane design bootstraps with the provider's root password, entered once in its UI, never logged, rotated afterwards. The manual way (SERVER_INSPECTION_CHECKLIST.md Part A + the owner's tmux root shell) turns root SSH off **before** anyone else gets access, and no automation ever sees a password | §2.1, SERVER_INSPECTION_CHECKLIST.md Part A, the control plane design | §2.1 defines the end state both ways must reach; the manual way is "today", the automated one "not built yet" | in the control plane design: who rotates the root password and when, and how root password login is turned off at the end of the automated bootstrap |
| C11 | Sources conflict: handbook §7 (checked 2026-11-26 ≈18:09 UTC) says root can log in with a password (`permitrootlogin yes`, `passwordauthentication yes`), fail2ban is inactive and there is no nightly backup cron. The deploy log says all three were changed later that day | `docs/PLATFORM_HANDBOOK.md:440-441` and `:426` vs `docs/TESTING_AND_DEPLOYMENT_GUIDE.md:389-390` | **handbook §7 is stale since the deploy-log entry 2026-11-26 `f420211` "Server hardening"** (backup `hardening-20261126-193509`, ≈18:35 UTC, after the §7 check). This contract follows the deploy log; neither was re-checked on the server | resolved 2026-12-01 (G7): handbook §7 updated to the deploy log |
| C12 | HSTS covers the API host only: the student site and dashboard hosts (nginx, `deploy/nginx/frontend.conf`, `dashboard.conf`) send no `Strict-Transport-Security` header | `deploy/nginx/` | §5.3 rolls out HSTS for the API through `SECURE_HSTS_SECONDS`; the site hosts are not covered | open: an nginx `add_header Strict-Transport-Security` with the same two-step rollout, if wanted |
