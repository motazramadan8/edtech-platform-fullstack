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
| signed per-client features (flags file from the control plane) | [FEATURE_ENTITLEMENTS.md](FEATURE_ENTITLEMENTS.md) |
| what a teacher must buy | [VPS_SPEC.md](VPS_SPEC.md) |
| read-only inspection of a new server | [SERVER_INSPECTION_CHECKLIST.md](SERVER_INSPECTION_CHECKLIST.md) |

Originally written 2026-12-01 against `main` `3cad9ec`. Captain's comparison in §11 includes the
2026-12-01/02 server checks and the [2026-12-02 deploy-log entry](TESTING_AND_DEPLOYMENT_GUIDE.md#deploy-log).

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
| Required packages | `docker.io` (or `docker-ce`), `docker-compose-v2` (or `docker-compose-plugin`), `nginx`, `certbot`, `python3-certbot-nginx`, `ufw`, `fail2ban`, `unattended-upgrades`, `restic`, `openssh-server`, `sudo`, `util-linux` (`flock`), `rsyslog` (or another syslog for `logger`), `curl`, `ca-certificates`, `tar`, `gzip`, `coreutils` | `edtech-ops-setup.sh` refuses to run without `sshd sudo visudo ssh-keygen flock docker logger`; `scripts/server/server-baseline.sh` installs them (EDTECH_OPS.md "Baseline before setup") |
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
| **`edtech-ops`** (the control plane) | Exactly as [EDTECH_OPS.md](EDTECH_OPS.md): forced command, can only run `deploy vX.Y.Z [--dry-run]`, pinned sudoers rule to `/usr/local/lib/edtech/deploy.sh`. **Created only by `scripts/server/edtech-ops-setup.sh`**: today the owner runs it in a root shell (§2.1 "Today (manual)"); the control plane's bootstrap will run it once that exists. Nobody edits its files by hand. Its `authorized_keys` is root-owned and rewritten by the setup script. |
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

**Manual steps that exist today**, all by the owner in the root tmux shell (§2.2), each recorded in the runbook's
deploy log; none needs a secret in the repo:

| Step | How it is done today | Later |
| --- | --- | --- |
| §1 baseline on a new server | `server-baseline.sh` from the release's `scripts/server/` (EDTECH_OPS.md "Baseline before setup"), or the runbook's manual package steps | control plane prepare, before setup |
| Set up `edtech-ops` on a new server | `edtech-ops-setup.sh` from the release's `scripts/server/`, as in "Today (manual)" above | control plane bootstrap |
| Rotate or revoke the control plane's key | setup script again with the new `--pubkey` (and the same `--app-dir` and `--backup-dir`); revoke = delete `authorized_keys` (above) | control plane (rotation); revoking stays a human action |
| Update the installed `deploy.sh` (and the dispatcher) to a new release | run the new release's `edtech-ops-setup.sh` again, with the same `--pubkey`, `--app-dir` and `--backup-dir` (left out, `BACKUP_DIR` goes back to `/root/backups`, §4.3): it installs both files and rewrites the sudoers rule with the new file's sha256. Copying `deploy.sh` alone is refused by sudo (digest pin, [EDTECH_OPS.md](EDTECH_OPS.md)) | control plane, as part of a release rollout |
| First onboarding of a server that ran build-on-server (Captain English) | one-time, owner-approved migration: the runbook's §4 "Captain English procedure" (pre-switch backup, files from the tag installed with owner/mode and sha256 compared, images by `docker save`/`docker load`, `deploy.sh` dry-run then run) and §5 for its manual rollback. On Captain `edtech-ops` is **not** installed yet (§11) | stays human: the control plane only deploys to servers that already meet this contract |
| Supply images while the control plane registry does not exist | IMAGE_ACCESS.md (b), `docker save` / `docker load` by a human | control plane registry (§6) |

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
| fail2ban | `sshd` jail enabled, `mode = aggressive`, `maxretry = 5`, `findtime = 10m`, `bantime = 1h`, `bantime.increment = true` (repeat offenders get longer bans), nftables banaction (Ubuntu 24.04 default). The control plane's IP is **not** in `ignoreip`: a compromised control plane could then try the `deploy` user's password on every server without ever being banned. It does not need the exemption: it opens one SSH connection per deploy (next row). |
| SSH batching | Because of LIMIT + fail2ban, the control plane MUST use one SSH connection per deploy (`deploy.sh` needs only one) and MUST NOT poll over SSH (§10). |
| Control plane source IP | Pinned on its key, not in ufw: `from="<cp-ip>"` in `edtech-ops`'s `authorized_keys` (`edtech-ops-setup.sh --from`, §2.1), when the control plane has a fixed egress IP. It protects against the key being stolen and used from anywhere else. It does **not** protect against a compromised control plane, which connects from the allowed IP; that case is limited by `edtech-ops` itself (forced command, one pinned sudo rule, EDTECH_OPS.md) and by `deploy`'s sudo password, which the control plane never has. ufw keeps `limit OpenSSH` open to all, since humans log in as `deploy` from changing addresses. |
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
    └── .deploy/                              root 0700   deploy.sh state, incl. in_progress while a switch is unfinished (DEPLOY_SCRIPT.md "Files on the server")

/usr/local/lib/edtech/                        root 0755
├── deploy.sh                                 root 0755   sudoers pins its sha256
├── report-token-install.sh                   root 0755   sudoers pins its sha256 (no arguments)
├── features-install.sh                       root 0755   sudoers pins its sha256 (no arguments, or exactly `rotate`);
│                                                         FEATURES_INSTALL.md
├── panel-endpoints.sh                        root 0755   sudoers pins its sha256 (exactly `show` or `set`); GAP 15,
│                                                         EDTECH_OPS.md "Panel endpoints"
├── purge-demo.sh                             root 0755   sudoers pins its sha256 (exactly `dry-run` or `apply`); EDTECH_OPS.md
│                                                         "Demo purge"
├── set-stage.sh                              root 0755   sudoers pins its sha256 (exactly `check` or `live`); EDTECH_OPS.md
│                                                         "The server's stage"
├── features-trust-reset.sh                   root 0700   the P-ROT break-glass (§4.2): root shell only, in no sudoers
│                                                         rule, not reachable through the dispatcher
├── video-install.sh                          root 0755   sudoers pins its sha256 (exactly `show` or `set`): the VSTREAM_*
│                                                         lines of backend/.env.prod, from the panel or typed by a
│                                                         person (VSTREAM_VIDEO.md); the typed form is root shell
│                                                         only. Takes the deploy lock; recreates django and worker
├── env-seal.sh                               root 0755   sudoers pins its sha256 (exactly `seal`); EDTECH_OPS.md "Sealed
│                                                         env files". `--set-recipient` is root shell only
├── client-config.sh                          root 0755   sudoers pins its sha256 (exactly `show` or `set`): the payment
│                                                         and contact blocks of client-config.json; EDTECH_OPS.md
├── server-access.sh                          root 0755   sudoers pins its sha256 (exactly `show`, `add` or `remove`):
│                                                         people's SSH keys for `deploy`; EDTECH_OPS.md "access"
└── edtech-ops-dispatch                       root 0755
/etc/edtech/deploy.conf                       root 0600   APP_DIR=/opt/edtech/<slug>, BACKUP_DIR=/opt/edtech/<slug>/backups, HEALTH_TIMEOUT=300
                                                          optional REPORTING_AGENT=on|off (default off; §5.6);
                                                          who writes which key: §4.3
/etc/edtech/release_signers                   root 0644   P10: the pinned release key, allowed_signers format, one line
                                                          `edtech-release namespaces="edtech-release-v1" ssh-ed25519 …`.
                                                          Written only by edtech-ops-setup.sh from the tag's
                                                          scripts/server/release-signing.pub; absent until that file
                                                          is committed (unsigned deploys, with a WARNING; §6.1)
/etc/edtech/seal-recipient                    root 0644   the public key this server's env files are sealed to, one
                                                          line. Written only by root: server-env.sh --seal-to
                                                          (Prepare) or env-seal.sh --set-recipient; absent until then
/etc/edtech/features/                         root 0755   signed flags folder (FEATURE_ENTITLEMENTS.md), mounted read-only into django and
│                                                         worker at /run/edtech/features; created empty by compose if missing
├── features.json                             root 0644   optional; signed, not secret. No file = every signed feature OFF.
│                                                         Written only by features-install.sh (verify, temp file, rename)
├── suspended                                 root 0644   phase-3 §4.3 suspended marker (a version): written by
│                                                         features-install.sh before a suspended file goes in,
│                                                         removed after a higher file without suspended_mode does;
│                                                         part of the floor. Root removing it is the only other way
├── trusted_key.pub                           root 0644   P-ROT: the trusted public key, one line (43 base64url chars).
│                                                         The runtime prefers it to FEATURES_PUBLIC_KEY
│                                                         (core/feature_trust.py). Written only by the installer's
│                                                         rotate mode (and its repair, from /var/lib) and the
│                                                         break-glass (§4.2); absent until the first rotation
└── rotated                                   root 0644   P-ROT: one line, that key's fingerprint (sha256:<hex>).
                                                          Once it exists the runtime never reads the env key, and a
                                                          missing or different trusted_key.pub is fail closed
/var/lib/edtech/features/                     root 0700   installer state, never mounted into a container
├── floor                                     root 0600   the features version floor (FEATURES_INSTALL.md): written at
│                                                         setup (0, or the verified installed file's version) and
│                                                         after each install; never recreated once removed
├── trusted_key                               root 0600   P-ROT: the installer's trusted key (the source of truth;
│                                                         /etc/edtech/features/trusted_key.pub is its projection)
├── rotated                                   root 0600   P-ROT: its fingerprint, written at the first rotation
└── rotation_state                            root 0600   P-ROT: "<issued_at> <sha256>" of the last accepted rotation
                                                          (anti-replay; a byte-identical retry is "unchanged"); the
                                                          break-glass resets it to "<now> <64 zeros>"
/etc/sudoers.d/60-edtech-ops                  root 0440   edtech-ops: deploy.sh, report-token-install.sh "",
                                                          features-install.sh "" and features-install.sh rotate,
                                                          panel-endpoints.sh show and set, purge-demo.sh dry-run and apply, set-stage.sh check and live,
                                                          video-install.sh show and set, env-seal.sh seal, client-config.sh show and set,
                                                          server-access.sh show, add and remove,
                                                          each by sha256
/etc/edtech/panel-endpoints.d/                root 0700   GAP 15: the values before each `panel-endpoints set`
                                                          (<UTC time>.env, 0600, values only; the last 10 kept)
/etc/edtech/report-signing/                   root:edtech-report-key 0750   the server's report-signing key
│                                                         (finance.md §2.3; owner 16 Dec 14:15b): mounted read-only
│                                                         into the reporting agent only (docker-compose.agent.yml,
│                                                         group_add 10931); group edtech-report-key = gid 10931, no
│                                                         members, no user's primary group
└── ed25519.key                               root:edtech-report-key 0640   OpenSSH Ed25519, no passphrase; made ONCE
                                                          by edtech-ops-setup.sh, never replaced (its fingerprint is
                                                          in setup's result line); signs sales events, later monthly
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
sha256 in sudoers); pass the same `--pubkey`, `--app-dir` and `--backup-dir` as the first run (§4.3). See §12, C5. The same run pins the release key (`/etc/edtech/release_signers`, §6.1) from the
tag's `scripts/server/release-signing.pub` when the tag has it; a bundle for a server update therefore carries that
file next to `deploy.sh`, `edtech-ops-dispatch` and `edtech-ops-setup.sh`.
Every `deploy.sh` run, dry-runs included, reports the sha256 of the installed `deploy.sh` and of
`docker-compose.prod.yml` on its `preflight` line (`deploy_sh_sha256`, `compose_sha256`; DEPLOY_SCRIPT.md "Steps",
P4), so the control plane can compare them with the release tag's files without a human recording them. The same
line says whether a release key is pinned (`release_signature`: `not_pinned` or one of the pinned values, P10).

### 4.2 The features key trust and its break-glass (P-ROT)

The server trusts exactly one key for the signed flags file (FEATURE_ENTITLEMENTS.md "Which key the server trusts"):

- **Before any rotation:** `FEATURES_PUBLIC_KEY` in `backend/.env.prod`; no trust file exists anywhere.
- **After a rotation** (`features rotate`, FEATURES_INSTALL.md "Key rotation"): the key in
  `/var/lib/edtech/features/trusted_key` (the installer's, the source of truth) and its projection
  `/etc/edtech/features/trusted_key.pub` (the runtime's), each with a `rotated` marker holding the fingerprint. The
  runtime and the installer never read the env key again. The installer also rewrites `FEATURES_PUBLIC_KEY` to the
  new key on every rotation (that one line; owner, mode and every other line kept), so the env never names an old key.
- **Fail closed:** a marker without a matching key file, or `/etc` trust files without the `/var/lib` pair, means no
  valid key: the runtime turns every feature OFF (CRITICAL) and the installer refuses everything
  (`trust_inconsistent`, exit 50). The installer repairs a missing or different `/etc` pair from `/var/lib`; it never
  repairs `/var/lib`.
- **Deploys:** once a rotation happened, `deploy.sh` refuses a backend image without `io.edtech.features-trust=1`
  (DEPLOY_SCRIPT.md "Key-trust guard", exit 15).

**Break-glass (control-plane signer.md §6.3: a suspected leak of the trusted key).** A revocation never uses a file
signed by the leaked key. The owner, in the root shell (§2.2), runs **one command** per server, with the new key and
fingerprint from the control plane's record:

```bash
/usr/local/lib/edtech/features-trust-reset.sh --pubkey <43 base64url chars> --fingerprint sha256:<64 hex>
```

It checks that the fingerprint is the key's, takes the deploy lock, and writes every place a key is trusted, each
atomically (temp file, fsync, rename, never through a symlink), in this order:
`/var/lib/edtech/features/{trusted_key,rotated,rotation_state}` (root 0600), `/etc/edtech/features/{trusted_key.pub,
rotated}` (root 0644), then `FEATURES_PUBLIC_KEY` in `backend/.env.prod`. The markers are created on a server that
never rotated. `rotation_state` becomes `<now> <64 zeros>`, so no rotation issued before the reset can be replayed.
It reads everything back and prints one JSON line (`{"step":"features-trust-reset","status":"reset",...}`; exit 0
reset, 2 usage, 3 busy, 4 config, 6 a write failed, 50 read back differs: run the same command again).

- **No restart is needed**, not even for the `.env.prod` change: once a marker exists the runtime reads
  `trusted_key.pub` (within its 2 s cache) and ignores the env key.
- Afterwards every file signed by the old key is refused, so every gated feature is OFF until the control plane
  delivers a file signed by the new key (`features install`).
- It is installed by `edtech-ops-setup.sh` root 0700, is in no sudoers rule and no dispatcher verb, and refuses to run
  through sudo as `edtech-ops`.
- It never prints or logs a line of `.env.prod`; only the key name is looked at.
- It needs `/var/lib/edtech/features` (root 0700) and refuses without it: on a server never set up, run
  `edtech-ops-setup.sh` (its `--init-floor`) first, then the break-glass. Like the installer, it refuses (`config`,
  exit 4) unless `APP_DIR`, `/etc/edtech`, `/var/lib/edtech` and every folder above them up to `/` are root-owned
  without group/other write.

**The crash window: when the break-glass is needed without a leak.** A rotation's writes ignore every signal but
SIGKILL and undo a failed write, but a power loss or SIGKILL cannot be undone. One landing **between the
`/var/lib/edtech/features/trusted_key` and `rotated` writes** leaves the new key with the old marker (on a first
rotation: a key with no marker). The installer then refuses **every** request (`trust_inconsistent`, exit 50) until
the owner runs the break-glass above with the key the control plane rotated to (or, if that rotation is abandoned,
the old one). The installer never repairs `/var/lib` itself: it would trust a key no verified file named (security
review of #169). The other windows mend themselves on the next `features install` or a resend of the same pair, but
some turn every gated feature OFF meanwhile: FEATURES_INSTALL.md "The crash window" has the full table. So a crash
can leave more than "a runtime that trusts the old key"; it never leaves two keys trusted at once.

### 4.3 `/etc/edtech/deploy.conf`: who writes which key

Plain `KEY=value` lines, root:root 0600, parsed by every reader (the last line of a key wins, surrounding quotes
removed), never sourced. Each key has one owner; a script writes only its own keys and keeps every other line as it
is. Both writers replace the file atomically (temporary file in `/etc/edtech`, then rename) with root:root 0600.

| Key | Owner (writer) | Readers | Re-running the owner |
| --- | --- | --- | --- |
| `APP_DIR` | `edtech-ops-setup.sh` (`--app-dir`, required) | `deploy.sh`, `observability-setup.sh`, `report-token-install.sh`, `features-install.sh`, `features-trust-reset.sh`, `video-install.sh`, the checker unit (`EnvironmentFile=`) | set to the argument |
| `BACKUP_DIR` | `edtech-ops-setup.sh` (`--backup-dir`, default `/root/backups`) | `deploy.sh` | set to the argument, or to `/root/backups` when the option is left out: **a re-run on a server with `/opt/edtech/<slug>/backups` MUST pass `--backup-dir` again** |
| `HEALTH_TIMEOUT` | `edtech-ops-setup.sh` fills the default 300; an operator MAY tune it by hand (whole seconds, 30 to 3600) | `deploy.sh` | **kept** when valid; written as 300 when missing, and reset to 300 with a report line (`deploy.conf: HEALTH_TIMEOUT is not a whole number of seconds from 30 to 3600: reset to 300`) when it is anything else (empty, not a number, out of range, a leading zero) |
| `REPORTING_AGENT` | `observability-setup.sh on\|off` (§5.6) | `deploy.sh`, `observability-setup.sh` | `edtech-ops-setup.sh` never writes it and keeps the line as it is |
| `EDTECH_STAGE` | `edtech-ops-setup.sh --stage uat\|live`; `set-stage.sh live` turns `uat` into `live` at Go-Live | `purge-demo.sh`, `set-stage.sh` | set to `--stage`; without the option the line is kept, and none is added |

`edtech-ops-setup.sh` on an existing file: each of its three keys is written once, in place of the first line that
had it; a later line with the same key is dropped (`deploy.conf: line N: a second KEY line, dropped`). A missing one
is added at the end. Every other line (another script's key, an unknown key, a comment, a blank line) is kept,
byte for byte and in its place. A line that is not `KEY=value`, a comment or blank (`HEALTH_TIMEOUT = 600` with
spaces, stray text) is also kept, never repaired or removed, and reported (`deploy.conf: line N is not KEY=value or
a comment: kept as it is (no script reads it)`): no script takes a value from it (but see the systemd caveat below), and the operator decides. So a
re-run that changes none of setup's values leaves the file byte-identical and does not count it in `changed:`.

**Caveat: systemd reads more than the scripts do.** The checker unit loads this file with `EnvironmentFile=`, and
systemd accepts `KEY = value` (it trims the spaces around `=` and the key). So a line the scripts skip and setup
reports as "not KEY=value ... no script reads it", such as `APP_DIR = /opt/other`, still sets that key for the
checker (once a server baseline installs it), and when it comes after setup's own line it wins. The checker would then name the wrong compose
project while `deploy.sh` uses the right one. Treat every reported line as live: fix it to `KEY=value` or delete it.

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
| `AUTH_REFRESH_COOKIE` | refresh token in an httpOnly cookie (SEC-6). Default `False` = off, nothing changes. On: Django refuses to start without an explicit `CORS_ALLOWED_ORIGINS` and both origin lists below (§5.4) | `False` (default) | no | optional (switch on only per §5.4) |
| `AUTH_COOKIE_STUDENT_ORIGINS`, `AUTH_COOKIE_STAFF_ORIGINS` | cookie mode only: each app's own web origin(s). Default empty; not read while `AUTH_REFRESH_COOKIE` is off. Each origin https, in `CORS_ALLOWED_ORIGINS`, in one list only | `https://example.com,https://www.example.com`, `https://dashboard.example.com` | no | MUST when `AUTH_REFRESH_COOKIE` is on |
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
| `MEDIA_SIGNED_URL_TTL`, `MEDIA_VIDEO_SIGNED_URL_TTL`, `MEDIA_USE_X_ACCEL`, `MEDIA_X_ACCEL_PREFIX` | signed media (TTLs 60–86400 s, else startup stops) | `900`, `3600` | no | optional |
| `UPLOAD_MAX_IMAGE_MB`, `UPLOAD_MAX_DOCUMENT_MB`, `UPLOAD_MAX_VIDEO_MB` | upload limits (keep nginx `client_max_body_size` in sync) | `8`, `50`, `2048` | no | optional |
| `THROTTLE_*` | rate overrides | `10/min` | no | optional |
| `DB_CONNECT_TIMEOUT`, `DB_CONN_MAX_AGE` | DB tuning | `5`, `60` | no | optional |
| `AWS_PRIVATE_BUCKET`, `AWS_PUBLIC_BUCKET`, `AWS_S3_REGION_NAME`, `AWS_CLOUDFRONT_DOMAIN`, `AWS_CLOUDFRONT_KEY_ID` | S3 media (only with `MEDIA_BACKEND=s3`) | names | no | only for S3 |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_CLOUDFRONT_KEY` | S3 / CloudFront credentials (prefer an IAM role) | — | **yes** | only for S3 |
| `VSTREAM_API_KEY`, `VSTREAM_WEBHOOK_SECRET`, `VSTREAM_LIBRARY_UUID`, `VSTREAM_ALLOWED_DOMAIN`, `VSTREAM_STAFF_DOMAIN` (and the optional `VSTREAM_SIGNING_KEY_ID`, `VSTREAM_SIGNING_SECRET`) | VStream video, only for a client with `vstream_video` on ([VSTREAM_VIDEO.md](VSTREAM_VIDEO.md)). Written by `video-install.sh`, not by hand; until the stack is healthy `.deploy/video-install.pending` (root 0600, **secret**: the last working env file) exists; the next run finishes a cut-off one and removes it | domains: `example.com,www.example.com`, `dashboard.example.com` | key and secrets **yes** | optional |
| `SENTRY_DSN` | error tracking; empty = off, nothing is sent. No personal data is sent (`backend/core/error_tracking.py`) | `https://…@…/…` | treat as **yes** | optional |
| `SENTRY_ENVIRONMENT`, `SENTRY_TRACES_SAMPLE_RATE` | Sentry environment tag (default: the client slug); share of requests traced (0–1, default `0`: no tracing; outside that range Django refuses to start) | `<slug>`, `0` | no | optional |

The web apps' error reporting is not a server key: it is baked into the images from `clients/<slug>/build.json`
`errorReportingDsn` (build argument `VITE_SENTRY_DSN`, default off), and the student and staff nginx sites then
allow its origin in `$csp_errors` (§8.1). What is sent and how to turn it on: [ERROR_MONITORING.md](ERROR_MONITORING.md).
| `APP_VERSION` | ignored by release images (they bake `/app/RELEASE_VERSION`) | — | no | **do not set** |
| `FEATURE_*` | removed; Django refuses to start while one is set | — | — | **MUST NOT exist** |
| `FEATURES_PUBLIC_KEY` | Ed25519 public key that verifies the signed flags file (FEATURE_ENTITLEMENTS.md). Empty = every signed feature OFF. Used only until the first key rotation; after one, the installer and the break-glass keep it equal to the trusted key (§4.2) | 43 chars base64url | no (public) | optional |
| `DB_*`, `REDIS_URL`, `CELERY_BROKER_URL`, `CLIENT_CONFIG_PATH`, `FEATURES_FILE_PATH` | set by the compose file | — | — | **do not set here** |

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
| `FEATURES_DIR` | host folder holding the signed `features.json` | `/etc/edtech/features` | no | optional (that default; leave unset) |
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

### 5.4 Refresh-token cookie mode (`AUTH_REFRESH_COOKIE`)

Off by default (`False`; both origin lists default empty). While off, nothing changes: no cookie is set or read, the
apps keep the refresh token from the response body, and `GET /api/client-config/` has no `auth_refresh_cookie` key.
Design: [design/refresh-token-cookie.md](design/refresh-token-cookie.md) (PR 127 server, PR 128 web apps).

With `AUTH_REFRESH_COOKIE=True` in `backend/.env.prod`:

- `CORS_ALLOWED_ORIGINS` MUST be an explicit list (never the DEBUG allow-all).
- `AUTH_COOKIE_STUDENT_ORIGINS` (student site) and `AUTH_COOKIE_STAFF_ORIGINS` (dashboard) MUST each name at least one
  origin. Every origin MUST be a bare origin (`https://host[:port]`, no path), https (unless `DEBUG`), listed in
  `CORS_ALLOWED_ORIGINS`, and in only one of the two lists.
- Credentials (`Access-Control-Allow-Credentials`) are allowed on `/api/auth/` only; `accounts/middleware.py` removes
  the header from every other response, including `/admin`.
- `GET /api/client-config/` sends `"auth_refresh_cookie": true` only while the switch is on; the apps read it before
  sign-in to decide whether to use the cookie.

Django refuses to start (`ImproperlyConfigured`, `backend/project/auth_cookie.py`) with one of these (`<KEY>` is the
origin list concerned):

| Message | Cause |
| --- | --- |
| `AUTH_REFRESH_COOKIE needs an explicit CORS_ALLOWED_ORIGINS list.` | `CORS_ALLOWED_ORIGINS` empty |
| `AUTH_REFRESH_COOKIE needs AUTH_COOKIE_STUDENT_ORIGINS: the student web origin(s).` (or `…STAFF…: the staff web origin(s).`) | an origin list empty |
| `<KEY>: '<origin>' must be a bare origin (scheme://host[:port]).` | a path, trailing slash or missing scheme |
| `<KEY>: '<origin>' must be https when DEBUG is off.` | `http://` origin in production |
| `<KEY>: '<origin>' is not in CORS_ALLOWED_ORIGINS.` | origin missing from `CORS_ALLOWED_ORIGINS` |
| `An origin cannot serve both apps in cookie mode: [...].` | the same origin in both lists |

Rollout, per server:

1. Deploy web images that support cookie mode (PR 128; the release after v1.2.0) with the switch still off. They
   behave exactly as before while `auth_refresh_cookie` is absent.
2. Set both origin lists and `AUTH_REFRESH_COOKIE=True` in `backend/.env.prod`, then restart `django`. Check:
   `curl -s https://api.<domain>/api/client-config/ | grep -o '"auth_refresh_cookie":true'` prints the key.
3. Rolling back: `AUTH_REFRESH_COOKIE=False` and restart. Users who signed in while it was on sign in once more.

## 6. Images

Order of preference ([IMAGE_ACCESS.md](IMAGE_ACCESS.md)):

1. **Control plane registry.** `.env` `REGISTRY_HOST=registry.<cp-domain>/edtech`. One pull-only account per
   client (`<slug>`), allowed to pull only `edtech/edtech-backend`, `edtech/edtech-frontend-<slug>` and
   `edtech/edtech-dashboard-<slug>` (repository names include the `edtech/` namespace), and to push nothing.
   The control plane sends a short-lived token on the SSH session's stdin at deploy time only; `deploy.sh` logs
   in (RAM-only `DOCKER_CONFIG`), pulls, logs out. The token is never stored on the server.
2. **Fallback: `docker save | ssh | docker load`**, done by a human in the root shell (IMAGE_ACCESS.md (b)).
   `deploy.sh` then finds the three images locally and reads no token (`< /dev/null`).

**GHCR credentials never reach a client server**, in either path.

### 6.1 Signed release.json and the downgrade guard (P10, P5)

Once a server pins the release key (`/etc/edtech/release_signers`, §4), every real deploy MUST bring the release's
signed `release.json` and `release.json.sig` (the release assets, byte for byte) on stdin after the token line, in
the framing of [DEPLOY_SCRIPT.md](DEPLOY_SCRIPT.md) "Stdin":

```
<registry token>\n<byte length of release.json>\n<release.json bytes><byte length of release.json.sig>\n<release.json.sig bytes>
```

`deploy.sh` verifies it with `ssh-keygen -Y verify` (identity `edtech-release`, namespace `edtech-release-v1`), requires
its `version` to equal the requested `vX.Y.Z` and its `images.clients` to list this server's `CLIENT_SLUG`, then pulls
and checks the three images **by the digests it lists** (`$REGISTRY_HOST/<repository>@sha256:…`); the registry MUST
therefore keep the release's digests (the control plane mirrors by digest). Anything missing or wrong: exit 4,
nothing changed, and no override exists. The old single-line stdin is refused once a key is pinned. With no key
pinned (the transition) `deploy.sh` deploys as before and reports `"release_signature":"not_pinned"` with a WARNING.
A dry-run accepts the same frame (`verified`) or none (`not_provided`, exit 0).

`deploy.sh` also refuses a requested version older than `.deploy/current_version` (exit 4, also as a dry-run; the
same version is allowed), which stops the replay of an older signed `release.json`. Only the root shell can override
it (`--allow-downgrade`, audited in `deploy-log.jsonl` and syslog); its own rollback and recovery are exempt.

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
| the control plane | `ssh edtech-ops@<server> deploy vX.Y.Z [--dry-run]`, token on stdin, then (key pinned) the framed signed `release.json` (§6.1) | normal path; only releases with a `release.json` (RELEASES.md "Stable release"); never older than the running version |
| a human with root | `/usr/local/lib/edtech/deploy.sh vX.Y.Z [--dry-run] < /dev/null` in the owner's tmux root shell (key pinned: the framed signed `release.json` on stdin instead; an older version also needs `--allow-downgrade`) | image fallback (b), or the control plane is down |
| nobody else | GitHub Actions never touches a server; Claude Code stops at merged + tagged (decision 2026-12-01); `deploy` without sudo cannot | — |

The control plane MUST run `--dry-run` first and show its plan, and MUST NOT start a second deploy while one
runs (`deploy.sh` also refuses with exit 3). A dry-run keeps nothing. When the three images are already on the
server and the database runs, it also runs the migration gate (one-off container, removed) and exits 13 if the
gate would block; otherwise its result says `"gate": "not run: …"` and it never pulls. It is not a guarantee: the
real run repeats the gate right before migrating (DEPLOY_SCRIPT.md).

**Rollback rules**

| Situation | What happens | Who acts |
| --- | --- | --- |
| failure before the switch (exit 2–15) | nothing switched; the previous release keeps serving. Exit 15 (the features gate) comes before migrate, so nothing is migrated; after 14 some compatible migrations may be applied, which the previous release tolerates (MIGRATION_POLICY.md) | control plane reports; nobody needs to roll back |
| failure after the switch, previous version recorded | **automatic image rollback** to `.deploy/previous_version`, verified healthy: exit 20 | control plane reports; humans investigate |
| failure after the switch, **no previous version** (the first image-based deploy of a server) or the rollback itself failed | exit 21, running state unknown | **a human, manually**: in the root shell, check container state and logs with `docker ps` and `docker logs`; for a first deploy on a server that ran build-on-server before, follow runbook §5 (saved image tags, previous compose and env, `up -d --no-build`). Those are Captain-only commands: on another server `B`, the old commit and the anchor tags come from that server's own pre-deploy record. A server that had no pre-image stack has no first-deploy rollback: stop, keep the data volumes untouched and ask the owner; no database restore without the owner's approval. The runbook block runs its commands in a subshell that first checks the backup folder and the timestamp, and runs nothing if they are not filled in |
| the deploy is interrupted after the switch (lost SSH session, signal, power loss) | a lost session does not stop `deploy.sh`: it finishes and writes the result to `.deploy/deploy-log.jsonl` on the server. If it is killed anyway, `.deploy/in_progress` stays and the next run first verifies that switch or rolls it back (DEPLOY_SCRIPT.md "Interruptions"); same exit codes | control plane (it can only run `deploy vX.Y.Z [--dry-run]`, never read files): after exit 130, or when the output has no `result` line (the session was lost), re-run `deploy <target>` and read its JSON output and exit code. Exit 3 means the earlier run is still finishing (it holds the lock): wait and re-run. If the earlier run had already finished with a rollback, the re-run is a new attempt at the target (another switch, normally ending the same way); `deploy <target> --dry-run` first shows `unchanged` when the target is already running and `recover` when a switch is unfinished, without changing anything. A human on the server may also read `.deploy/deploy-log.jsonl`, `current_version` and `history.jsonl` |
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

The three site templates send a Content-Security-Policy (per-server `$csp_api` / `$csp_media` values, and
`$csp_errors` on the student and staff sites: `""` unless that client's browser error reporting is on,
[ERROR_MONITORING.md](ERROR_MONITORING.md); how to roll it out to a live site and when to enforce: [CONTENT_SECURITY_POLICY.md](CONTENT_SECURITY_POLICY.md)).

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

The file has no placeholders. On 2026-12-01 Captain's live catch-all differed only in comments and the two
IPv6 listen lines. nginx had no IPv6 listener, so behaviour matched the template. The image deploy left nginx untouched.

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
the old workers. Every reload MUST use the runbook's [host nginx reload check](TESTING_AND_DEPLOYMENT_GUIDE.md#host-nginx-reload-check): new worker PIDs appear,
no `[emerg|alert|crit|error]` line appended to `/var/log/nginx/error.log` since the reload, and then a
**behaviour** check: 64 parallel `GET https://api.<domain>/api/health/` from the server through nginx
(`--resolve api.<domain>:443:127.0.0.1`), all 200, and the public body exactly `{"status": "ok"}`.

### 8.5 Rate-limit zone naming

The zone is `lms_api_v<N>` (today `lms_api_v2`, defined in `conf.d/lms-rate-limit.conf`, used by `limit_req` in
the API site). Changing a zone's **key or size** under the same name passes `nginx -t` but fails the reload
silently. So any change to the `limit_req_zone` line MUST use the next name (`lms_api_v3`) in both files,
installed together. Only `burst`/`nodelay` in the site's `limit_req` may change in place.

### 8.6 Behind Cloudflare: the real client address

`conf.d/lms-rate-limit.conf` also carries Cloudflare's published ranges as `set_real_ip_from` lines plus
`real_ip_header CF-Connecting-IP`. A request whose TCP peer is a Cloudflare address gets the client address from
that header, so the rate limit (`$binary_remote_addr`) and the `X-Real-IP` / `X-Forwarded-For` sent to Django see the
student, not Cloudflare. A request from any other address keeps its own address and its `CF-Connecting-IP` is
ignored, so a domain that is not proxied behaves exactly as before and nothing can spoof the key. There is no
`real_ip_recursive` and never a wide range. Without this, a proxied domain would put every student behind a few
Cloudflare addresses and the limit would block everyone together.

The key is still `$binary_remote_addr`, so the zone name does not change (§8.5). The reload check in §8.4 applies.
Keeping the list current: `python3 scripts/cloudflare-ips.py` compares it with Cloudflare's lists (exit 1 if they
differ), `--write` rewrites the block, and the change goes through a normal PR (a new file hash in `release.json`).
`scripts/check-nginx-templates.sh` proves, with a probe site, that a forged header is ignored from a non-Cloudflare
address and honoured from a trusted one (IPv4 and IPv6). Cloudflare itself (zone, DNS, SSL Full strict, no cache for
API paths) is separate work (R25).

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
| same health URL with header `X-Health-Token: <HEALTH_TOKEN>` | 5 min, and after every deploy | 200, `"status": "ok"`, `"version"` equals the version the control plane last deployed; `checks` lists database, Redis and pending migrations; `features` is `{valid, version, expires_at, suspended, trusted_fingerprint, trust_source}` (below) |
| TLS certificate of the four names | daily | expires in more than 14 days |
| result line of the last `deploy.sh` run | per deploy | exit 0 |

**Down** = three consecutive failures of the same probe (non-200, timeout, TLS or connection error), i.e. about 3
minutes. One failure is a blip and is only recorded. The API probe answering 503 is **down** even though the
server answers: the public 503 means the database, Redis or a pending migration failed. A version mismatch in
the detailed probe is **degraded** (a hand-run deploy or a rollback happened), not down. During a deploy
(between the control plane's `deploy` call and its result line) failures are expected for about 15–25 s and are
not alerted.

**The `features` block of the detailed answer** (control-plane phase-3 §3.6 (2);
`backend/core/feature_entitlements.py` `health_block`) is how the control plane confirms a file delivered with
`features install` ([FEATURES_INSTALL.md](FEATURES_INSTALL.md)) and reads days left. It never changes the status
code, and the public answer never has it.

| Field | Value |
| --- | --- |
| `valid` | `true` while the runtime accepts the file and it is before `expires_at`. `false` in the grace period, with no file, and for any invalid file |
| `version`, `expires_at` | the accepted file's version and expiry (Unix seconds), also during the grace period; `null` when no file is accepted |
| `suspended` | `core.suspension.is_suspended()` (cached 2 s), the same answer the runtime uses: the accepted file (valid or in its grace) enables `suspended_mode`, **or** the host marker `suspended` exists in the mounted folder (any entry by that name counts: fail closed). It is `true` even with no valid file, because suspended wins (phase-3 §4.3 item 3). The backend latch (§4.3 item 1) is not built yet; when it is, it joins this rule |
| `trusted_fingerprint` | `"sha256:" + hex(SHA-256(32 raw bytes))` of the key the runtime actually verifies with (`core/feature_trust.py`: `trusted_key.pub` after a rotation, else `FEATURES_PUBLIC_KEY`), the same form as the control plane's `SigningKey.fingerprint`; `null` when there is no valid key or the trust files are inconsistent. Never the key itself. The control plane confirms a rotation with it (signer.md §6.2 step 3) |
| `trust_source` | `"env"` (never rotated), `"rotated"` (`trusted_key.pub` and its `rotated` marker), `"unmarked"` (`trusted_key.pub` without the marker, a WARNING), `"inconsistent"` (the trust files disagree: every feature OFF) |
| `envelope` | **only with a valid `X-Health-Token`** (never for in-container callers or the public): the installed `features.json` exactly as on disk, as a string, whatever its validity. At most 64 KiB; `null` when it is absent, larger, or not UTF-8. It is signed and not secret. The control plane verifies it with its own key for a hold release (phase-3 §3.5) |

What the control plane cannot see without a shell: disk usage, backup success, fail2ban bans. Those are in the
nightly backup log and the monthly drill (§9.4). A disk/backup probe would need a new forced command, which is
outside this contract.

## 11. Captain English today vs this contract

Captain's first image-based deploy was on 2026-12-02. The [deploy log](TESTING_AND_DEPLOYMENT_GUIDE.md#deploy-log)
records the switch from `3e415c8` to `v1.0.0` (tag on `48ea963`). This comparison includes the 2026-12-01/02
server checks. Earlier observations retain their dates. Items without a recorded check remain **unverified**.

| # | Captain on 2026-12-02 | Status against the contract and operator action |
|---|---|---|
| 1 | App directory `/opt/captain-english` | Naming difference retained. New servers use `/opt/edtech/<slug>`. Any later move must account for nginx paths, compose volumes, cron and deploy.conf. |
| 2 | Tag compose and the three `ghcr.io/motazramadan8` images: `edtech-backend`, `edtech-frontend-captain-english`, `edtech-dashboard-captain-english`. Pulled by digest on the owner's Mac, saved and loaded; server IDs matched release.json. | **Resolved 2026-12-02.** No server registry credentials. Exit 0; API downtime ≈18 s, sites ≈5 s. pgdb/redis retained their start times. |
| 3 | `edtech-ops` absent; owner used the root tmux shell | Automation access remains open; control plane and registry are future work. |
| 4 | `/usr/local/lib/edtech/deploy.sh` from tag, root:root 755, SHA-256 `9e03f104…` | **Resolved 2026-12-02.** Installed independently of the automation user. |
| 5 | `/etc/edtech/` root 700; `deploy.conf` root:root 600, `APP_DIR=/opt/captain-english`, `BACKUP_DIR=/root/backups`, `HEALTH_TIMEOUT=300` | **Resolved 2026-12-02.** |
| 6 | `.deploy/current_version` contains `v1.1.0`; `previous_version` `v1.0.0` | **State initialized 2026-12-02; v1.1.0 deployed 2026-12-05** (runbook deploy log). `deploy.sh` now has a previous image version for automatic rollback. The first-deploy manual rollback (runbook §5) remains as a last resort until row 9's cleanup. |
| 7 | Compose .env contains CLIENT_SLUG, DB_NAME, DB_PASSWORD, DB_USER, PUBLIC_API_URL and REGISTRY_HOST. `REGISTRY_HOST=ghcr.io/motazramadan8`; PLATFORM_VERSION absent. | **Resolved 2026-12-02.** For hand-run Compose supply the version from .deploy/current_version (runbook §4). |
| 8 | `CLIENT_SLUG=captain-english` in both env files | **Verified 2026-12-02.** |
| 9 | Old checkout at `3e415c8`, with `M docker-compose.prod.yml`, `M deploy/backup.sh`, `?? .deploy/`. Old django, worker, frontend and dashboard images retain both `:latest` and `:rollback-3e415c8` tags (~2.3 GB). | Cleanup deferred. Checkout: keep until one release after the first image deploy (the earlier rule of this row). Anchors: **decided 2026-12-05:** v1.1.0 deployed with `v1.0.0` as its verified previous image version; retire the `:rollback-3e415c8` anchors and the `3e415c8` checkout about a week after v1.1.0 is stable, in a separate owner-approved session. Preserve live config, state, media and the cron script when retiring source files. |
| 10 | `/root/backups` in deploy.conf | Accepted Captain-specific path (C1); new servers use `/opt/edtech/<slug>/backups`. |
| 11 | Tag's `/opt/captain-english/deploy/backup.sh` installed after checks and run once (exit 0). Existing `/etc/cron.d/lms-backup` still runs it at 03:00. | **Script resolved 2026-12-02.** Cron name still differs from `edtech-backup`; log remains `/var/log/lms-backup.log`. |
| 12 | restic installed, off-site backups still unconfigured. Only the manual pre-switch DB dump was copied to the owner's Mac and hash-checked. | Open. Owner selects target and credentials; configure scheduled off-site copies and verify a restore (§9). |
| 13 | `Europe/Berlin` | Accepted Captain exception. New servers use `Africa/Cairo`; cron follows local server time. |
| 14 | 11 GiB RAM, no swap | Open. Memory spikes can trigger OOM; contract swap settings in §1. |
| 15 | Ubuntu 24.04.4 LTS, Docker 29.6.1, Compose 5.3.0. Root filesystem 193 GB, ≈174 GB free after deployment. | **Version check resolved 2026-12-02.** Docker install source unverified. |
| 16 | Unattended upgrades active at last check (2026-11-26) | Docker blacklist and automatic reboot settings remain unverified. Inspect the apt configuration. |
| 17 | `backend/.env.prod` tightened from 644 to 600 after checks; quiet compose validation passed, no restart. | **Backend mode resolved 2026-12-02.** Ownership of both env files and Compose .env mode remain unverified. |
| 18 | HEALTH_TOKEN last recorded unset on 2026-11-27; current setting unverified. SENTRY_DSN absent. | Public health exposes status only; local detailed health reported v1.0.0. Token needed for remote detailed monitoring (§10). |
| 19 | Live `00-default-deny` differs from the template only in comments and two IPv6 listen lines; nginx has no IPv6 listener. | **Comparison resolved 2026-12-01.** Functionally equivalent; nginx untouched on 2026-12-02. |
| 20 | HSTS missing on nginx student/dashboard hosts (C12). Backend SECURE_HSTS_SECONDS key present; value unread. | Open. API check emitted W004. See §5.3 and C12 for the separate site-host rollout. |

Already matching the contract, each with its source. Deploy-log entries are rows of the runbook's deploy log;
the times in brackets come from the backup folder names (server time, +01:00). The dated sources below identify the last recorded checks.

| Item | Source |
| --- | --- |
| root SSH login off, `PasswordAuthentication no` in `00-hardening.conf` | deploy log 2026-11-26 `f420211` "Server hardening", item (1) (≈18:35 UTC); runbook §3.3 |
| `deploy` with key + password SSH (`Match User deploy` at the end of `sshd_config`); its sudo requires its password | deploy log 2026-11-26 `f420211` (no code change), item (4) (≈19:23 UTC); runbook §3.3 |
| `ufw limit OpenSSH` | deploy log 2026-11-26 `f420211` (no code change), item (4) |
| ufw allows Nginx Full (80, 443) and nothing else | handbook §7, row «Firewall», checked 2026-11-26 ≈18:09 UTC; not in the deploy log |
| fail2ban `sshd` jail, `mode = aggressive`, `bantime.increment` | installed: deploy log 2026-11-26 `f420211` "Server hardening", item (2); mode and increment: deploy log 2026-11-26 `f420211` (no code change), item (4) |
| nginx catch-all 444 / `ssl_reject_handshake` | deploy log 2026-11-26 `7f52ca2` (no code change), item (1) |
| certbot timer enabled | handbook §7, row «TLS», checked 2026-11-26 ≈18:09 UTC; not in the deploy log |
| rate-limit zone `lms_api_v2` | deploy log 2026-11-27 `3e415c8` (second row, the completed deploy), item (5) |
| nightly backups at 03:00, verified dump | deploy log 2026-11-26 `f420211` "Server hardening", item (6); runbook §3.3 |
| retention applied: 7 nightly / 3 predeploy; manual `imagedeploy-20261202-071818` is never pruned by backup.sh | deploy log 2026-12-02, item (6), and server inventory |
| compose log caps (json-file 10 MB × 5) | deploy log 2026-11-26 `f420211` "Server hardening", item (5) |
| `client-config.json` root:root 644 | deploy log 2026-11-27 `77b30ee`, item (2) |
| App ports 8000/8080/8081 bound to 127.0.0.1; only sshd and nginx on 0.0.0.0 | server socket check, 2026-12-01/02 |

## 12. Conflicts and gaps found while writing this contract

The decision column records closures, accepted exceptions and outstanding work.

| # | Conflict / gap | Where | What this contract does | Decision needed |
| --- | --- | --- | --- | --- |
| C1 | Backups: the task's target is `/opt/edtech/<slug>/backups`; Epic E docs and scripts default to `/root/backups` (DEPLOY_SCRIPT.md, EDTECH_OPS.md, MIGRATION_POLICY.md "Rollback", runbook, `edtech-ops-setup.sh`, `backup.sh`, `offsite-restic.sh`) | both are supported by configuration (`--backup-dir`, `BACKUP_DIR`) | new servers: `/opt/edtech/<slug>/backups` via `--backup-dir` and the cron `BACKUP_DIR`; Captain keeps `/root/backups` (§11 row 10) | **decided 2026-12-01: accepted as written**; docs follow-up completed 2026-12-01 (G7) |
| C2 | Media: the task lists `<slug>/media`; the compose file, nginx templates, `deploy.sh` and `backup.sh` use `<APP_DIR>/backend/media` | `docker-compose.prod.yml`, `deploy/nginx/api.conf`, `deploy.sh` step `backup`, `deploy/backup.sh` | `backend/media` (changing it is a compose change, out of scope) | **decided 2026-12-01: `backend/media`** |
| C3 | `.env.prod`: the task lists it in `<slug>/`; compose and `deploy.sh` require `backend/.env.prod` | compose `env_file`, `deploy.sh` preflight | `backend/.env.prod` | **decided 2026-12-01: `backend/.env.prod`** |
| C4 | Image pruning ("keep current and previous") is not implemented anywhere, and `edtech-ops` can run nothing but `deploy.sh` | `deploy.sh`, EDTECH_OPS.md | rule stated (§6) | **closed 2026-12-01 (G8):** `deploy.sh` step `prune`, last and never fatal; tested in the throwaway-server suite |
| C5 | `deploy.sh` does not install or update `docker-compose.prod.yml`, `deploy/*.sh` or itself; the server has no checkout in the image model | DEPLOY_SCRIPT.md, RELEASES.md (compose change = major) | files come from the release tag, installed by bootstrap or by a human (§4.1) | **deferred 2026-12-01 to the control plane design** |
| C6 | `deploy.sh` preflight does not check the Compose version (≥ 2.17 for `--wait-timeout`) or that `PLATFORM_VERSION` is absent from `.env` | `deploy.sh` `step_preflight` | the bootstrap checks both (§1, §5.2) | **closed 2026-12-01 (G8):** `deploy.sh` preflight checks both (exit 4); tested in the throwaway-server suite |
| C7 | Runbook transition after Captain’s first image deploy | TESTING_AND_DEPLOYMENT_GUIDE.md §§4–5, PLATFORM_HANDBOOK.md §§4–5 | Tagged image procedure is current; the prior procedure is archived. | **closed 2026-12-02 by this change (runbook rewritten for image-based deploys)** |
| C8 | The nginx catch-all exists on Captain but not in the repo | `deploy/nginx/` | content given in §8.2 | **closed 2026-12-01 (G9):** template `deploy/nginx/00-default-deny.conf`, bootstrap steps in §8.2, `nginx -t` + behaviour check in CI. Captain comparison verified 2026-12-01 (§11 row 19) |
| C9 | `edtech-ops-setup.sh` writes `HEALTH_TIMEOUT=300` and cannot set another value | `edtech-ops-setup.sh` | 300 s is the contract value. A server that needs more is tuned by hand in `deploy.conf` (30 to 3600 s); a setup re-run keeps a valid tuned value (§4.3). Until 2026-12 a re-run rewrote the whole file, resetting the value to 300 and dropping `REPORTING_AGENT` | none unless a server needs more |
| C10 | Bootstrap: the control plane design bootstraps with the provider's root password, entered once in its UI, never logged, rotated afterwards. The manual way (SERVER_INSPECTION_CHECKLIST.md Part A + the owner's tmux root shell) turns root SSH off **before** anyone else gets access, and no automation ever sees a password | §2.1, SERVER_INSPECTION_CHECKLIST.md Part A, the control plane design | §2.1 defines the end state both ways must reach; the manual way is "today", the automated one "not built yet" | in the control plane design: who rotates the root password and when, and how root password login is turned off at the end of the automated bootstrap |
| C11 | Sources conflict: handbook §7 (checked 2026-11-26 ≈18:09 UTC) says root can log in with a password (`permitrootlogin yes`, `passwordauthentication yes`), fail2ban is inactive and there is no nightly backup cron. The deploy log says all three were changed later that day | handbook §7, rows «Access: password», «Access: brute force» and «الـ backups: تلقائية», vs deploy log rows 2026-11-26 `f420211` "Server hardening" and 2026-11-26 `f420211` (no code change) | **handbook §7 is stale since the deploy-log entry 2026-11-26 `f420211` "Server hardening"** (backup `hardening-20261126-193509`, ≈18:35 UTC, after the §7 check). This contract follows the deploy log; neither was re-checked on the server | resolved 2026-12-01 (G7): handbook §7 updated to the deploy log |
| C12 | HSTS covers the API host only: the student site and dashboard hosts (nginx, `deploy/nginx/frontend.conf`, `dashboard.conf`) send no `Strict-Transport-Security` header | `deploy/nginx/` | §5.3 rolls out HSTS for the API through `SECURE_HSTS_SECONDS`; the site hosts are not covered | open: an nginx `add_header Strict-Transport-Security` with the same two-step rollout, if wanted |

## 5.6 Reporting agent switch (control-plane observability §8.1 A5)

Off by default on every server; nothing changes until a human turns it on.

- `REPORTING_AGENT` in `/etc/edtech/deploy.conf`: absent or `off` = `deploy.sh` runs exactly the commands it ran
  before (proved by `scripts/server/tests/agent-switch.sh`); `on` = every compose command also uses
  `$APP_DIR/docker-compose.agent.yml`, so the agent is deployed, switched and rolled back with the stack, and the
  predeploy backup also copies that file. `on` without the file, or without `/etc/edtech/agent.env` (root 0600)
  holding a report token, fails preflight (exit 4, nothing changed).
- Turn it on, as root, from a checkout of the release the server runs, after `/etc/edtech/agent.env` has
  `EDTECH_REPORT_URL`, `EDTECH_SERVER_ID`, `INTERNAL_STATS_SECRET`, `EDTECH_STATS_HOST` and the token
  (`report-token install`): `scripts/server/observability-setup.sh on`. It installs the root checker
  (`/usr/local/lib/edtech/edtech-checker.sh`, systemd timer every 5 minutes, snapshot in `/var/lib/edtech/checker`),
  the agent's override file, sets the switch and starts the agent at the running version, under `deploy.sh`'s lock.
- `observability-setup.sh off` removes the agent container, sets `off` and disables the checker timer; the files
  stay, inert. `observability-setup.sh status` prints the switch, timer and agent state.
- `on` refuses (exit 4, nothing changed) during an unfinished deploy (`.deploy/in_progress`: run `deploy.sh` to
  recover first) and when the stack's compose config is invalid with the agent file. `off` refuses (exit 5, switch
  unchanged) when compose cannot list the agent container.
- The override file is installed once, from the checkout `on` runs in. When a release changes
  `docker-compose.agent.yml`, run `observability-setup.sh on` again from that release's checkout after deploying it.
- Optional in `/etc/edtech/agent.env`: `EDTECH_LEARNING_SCHEMA=edtech-learning/1` also sends the daily learning document
  (docs/LEARNING_DOCUMENT.md). Absent, the default: nothing is counted or sent.
- Turn it `off` before deploying or rolling back to a release older than the agent (A3, v1.3.0): such an image has
  no `reporting_agent`, the agent would crash-loop and fail the deploy's verify.
- The control plane never runs it (the `edtech-ops` dispatcher does not know it). Rollout (owner decision
  2026-12-08): default off on every server; a server is turned on by its owner, after `report-token install`
  (the v1.3.0 deploy notes say which servers). There is no separate staging step.

