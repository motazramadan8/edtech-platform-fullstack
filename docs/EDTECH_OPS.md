# edtech-ops: the control plane's restricted user

Decision 2026-12-01, rule 4: the control plane reaches a client server as a separate user, `edtech-ops`, whose SSH
key can do exactly one thing: run `deploy.sh` (docs/DEPLOY_SCRIPT.md). Humans keep the `deploy` user, which
needs its sudo password; nothing here changes it.

`scripts/server/edtech-ops-setup.sh` creates everything. It is idempotent and rewrites a file only when its
content differs. The control plane's bootstrap runs it as root. **Nobody runs it on a live server without the
owner's approval.** It has only been run in throwaway test containers (`scripts/server/tests/run.sh`).

```bash
edtech-ops-setup.sh --pubkey control-plane.pub --app-dir /opt/<app> --backup-dir /opt/edtech/<slug>/backups [--from <cp-ip>]
```

Set the nightly cron’s `BACKUP_DIR` to the same directory. Captain keeps `/root/backups` for both.

### Unattended runs and the result line (the panel's "prepare a new server", CP GAP 4)

Every input is a flag and the script never asks anything, so it can run over SSH with no terminal. The panel:
- fetches `scripts/server/*` from the **release tag**;
- checks each file against `server_scripts` in that release's signed `release.json` (RELEASES.md): never `main`,
  never "latest";
- copies the files to one folder on the server, writes its own public key to a file there, and runs the script as
  root with `--pubkey`, `--app-dir` and `--backup-dir`.

Re-running after a failure is safe: the script is idempotent (each file is rewritten only when it differs; a second
successful run reports `changed: 0`).

The **last line on stdout** is always one JSON result line, also after a refusal or a failure (an EXIT trap). The
human-readable report stays above it:

```json
{"step":"result","tool":"edtech-ops-setup","status":"ok","exit_code":0,"changed":9,"floor":"created",
 "release_key":"not_pinned","app_dir":"/opt/edtech/<slug>","backup_dir":"/opt/edtech/<slug>/backups","reason":null,
 "report_key_fingerprint":"sha256:<64 hex>",
 "sha256":{"setup":"<hex>","deploy":"<hex>","dispatch":"<hex>","features_install":"<hex>","report_token_install":"<hex>",
 "panel_endpoints":"<hex>"}}
```

| Field | Values |
| --- | --- |
| `status`, `exit_code` | `ok` with 0; `failed` with 1 (refused or failed: `reason` says why: the refusal text also on stderr, or "a setup step failed at line N" for an unexpected failure) or 2 (an unknown argument) |
| `changed` | how many files or settings this run changed (0 on an idempotent re-run) |
| `floor` | the features installer floor: `created` (this run), `present` (already there), `failed` (the run fails; FEATURES_INSTALL.md), `not_run` (the script stopped before that step) |
| `release_key` | `pinned` when `/etc/edtech/release_signers` holds a key, else `not_pinned` |
| `report_key_fingerprint` | the server's report-signing key, `sha256:` + the hex sha256 of its raw 32-byte Ed25519 public key (the panel's own form, control-plane `report_signature.fingerprint`); `""` when the run stopped before that step (CP's contract). The panel's prepare stores it and trusts the key whose envelopes carry this fingerprint (owner 16 Dec 14:15b, the installer route; finance.md §2.3) |
| `sha256` | the files installed under `/usr/local/lib/edtech/` as they are after the run (`null` when missing) and the script itself; compare them with `server_scripts` |

A caller treats a missing or unparsable last line as a failure.

### Baseline before setup (`server-baseline.sh`)

Setup refuses a server without `sshd sudo visudo ssh-keygen flock docker logger base64 getent groupadd` (`missing <tool>`, exit 1) or whose
`/etc/ssh/sshd_config` does not Include `/etc/ssh/sshd_config.d/*.conf`. On a fresh VPS the panel's prepare runs
`scripts/server/server-baseline.sh` first, as root, from the same checked folder (it is in `server_scripts` like
every file directly in `scripts/server/`):

```bash
server-baseline.sh [--timezone Africa/Cairo] [--swap 4] [--no-reload] [--accept-dropins]   # then edtech-ops-setup.sh as above
```

Ubuntu 24.04 x86_64 only (refused otherwise, before any change). One run at a time (a lock in `/run`). Each step
runs only when needed, so a re-run reports `changed: 0`:

1. installs the missing packages of SERVER_CONTRACT §1 (Docker + Compose v2, openssh-server, sudo, util-linux,
   rsyslog, nginx, certbot, ufw, fail2ban, unattended-upgrades, restic, curl, ca-certificates, jq, ...). Docker CE
   (`docker-ce`, `docker-compose-plugin`) counts as Docker; a held package counts as installed. Installed packages
   are not upgraded except as dependencies of a missing one, and apt never removes a package (`--no-remove`: a
   conflict fails the run). needrestart restarts no service. It waits for cloud-init, and retries `apt-get update`
   for up to 5 minutes while another apt holds the lock. **First-install side effects** (Ubuntu's defaults): nginx
   starts with its default site on :80; fail2ban starts with its `[sshd]` jail (repeated failed SSH logins from one
   address get banned). ufw is installed but not enabled;
2. Docker enabled and running at boot; Compose 2.17.0 or newer is required (exit 1 otherwise);
3. the time zone (`--timezone`, default `Africa/Cairo`, SERVER_CONTRACT §1);
4. the sshd `Include` line, when missing: added at the top (before any Match block), the old file kept as
   `/etc/ssh/sshd_config.before-baseline`, `sshd -t` checked. The drop-ins sshd then reads win over the main file, so
   root's and `deploy`'s effective login settings (port, listen address, root login, password/key/keyboard auth, authorized-keys source,
   allow/deny users and groups) are compared before and after: any change reverts the file byte for byte and fails
   the run, unless `--accept-dropins` (after checking the listed drop-ins). sshd is reloaded if running, unless
   `--no-reload`;
5. unattended-upgrades on, `Automatic-Reboot "false"`, Docker packages held back (`/etc/apt/apt.conf.d/20auto-upgrades`
   is rewritten whole; `52edtech-unattended-upgrades`);
6. `--swap <GB>` (1-16): a `/swapfile` when the server has no active swap and no swap line in `/etc/fstab`, added to
   fstab (old copy `/etc/fstab.before-baseline`), plus `vm.swappiness=10`. Without the flag, swap is not touched.

It never touches users, root's or `deploy`'s SSH settings, the firewall rules, nginx sites or the app folder:
hardening (SERVER_INSPECTION_CHECKLIST Part A), ufw rules and fail2ban tuning stay the owner's reviewed steps.

Its last stdout line is a result line too (exit 0 ok, 1 refused or failed, 2 a bad argument; any other failure is
reported as 1):

```json
{"step":"result","tool":"server-baseline","status":"ok","exit_code":0,"changed":4,"installed":["docker.io","..."],
 "docker":"active","compose":"2.27.1","ssh_include":"present","timezone":"Africa/Cairo","swap":"skipped",
 "reason":null,"sha256":"<hex>"}
```

`docker` is `active`, or `not_systemd` (a container: the service and time zone are not managed); `ssh_include` is
`present` or `added`; `swap` is `skipped` (no flag), `present` or `created`; a field is `null` when the run stopped
before its step. Tested on a bare ubuntu:24.04 container with setup run right after it
(`scripts/server/tests/server-baseline.sh`, CI server-scripts job when the server side changes). Not covered there (no
systemd in a container): the Docker service, time zone, sshd reload, cloud-init wait and swap creation.

### server-app.sh (Prepare stage S3)

The panel runs this stage as root on the prepared VPS. The app directory must be `/opt/edtech/<slug>`.

```bash
server-app.sh --app-dir /opt/edtech/<slug> --slug <slug> --files <abs-dir> [--owner-keys <file>] [--adopt]
```

1. Verify the ten release role files against `SHA256SUMS` and validate all supplied owner keys before changing
   the account or app. Owner keys can be Ed25519, ECDSA or RSA (at least 3072 bits). The home check uses
   `python3` and key handling also uses `ssh-keygen`.
2. Create `deploy` with UID/GID 1000, a locked password and membership in `sudo` if the account is missing.
   An existing account must have UID 1000 and its home set to `/home/deploy`. Its password is preserved.
   An ordinary run adds missing `sudo` group membership. The owner controls sudo policy.
3. Before installing files, require `/opt/edtech`, the app directory and its `backend`, `deploy` and
   `deploy/nginx` directories to be root-owned with no group or world write access. An ordinary run
   repairs unsafe ownership and permissions. With `--adopt`, unsafe metadata causes a refusal.
4. For SSH StrictModes, require `/home/deploy` to be owned by root or UID 1000 with no group or world write
   access. An ordinary run repairs unsafe metadata using deploy's UID and primary GID. With `--adopt`,
   unsafe metadata causes a refusal. If an owner key file is supplied, append any missing keys to
   `/home/deploy/.ssh/authorized_keys` and use deploy's primary GID when setting ownership.
5. Prepare private backups and media and staticfiles directories owned by `1000:1000`. Install the release
   files and seed `client-config.json` once. The nginx files are stored for the later `server-sites.sh` stage.

`--adopt` preserves existing app files, directory metadata and sudo membership while filling in missing items.
Missing owner keys are appended in either mode. An unchanged re-run reports `changed: 0`. A lock in `/run`
allows one run at a time.

The last stdout line is a JSON object with `step`, `tool`, `status`, `exit_code`, `changed`, `reason` and the script's
`sha256`. It also reports `deploy_user` (`created` or `present`), `sudo` (`group` for membership in `sudo`,
`none` otherwise, or `null` if unchecked), `password` (`locked` for `L`, `empty` for `NP` (an empty password: fix it by hand), `set` for `P`, or `null` if
unavailable), `owner_keys` (valid key lines present
after processing the supplied file), `media_owner` (`1000:1000` when verified), and `files` (role files installed
or confirmed identical). `kept` and `added` list role names, app-relative directory paths and `client-config.json`
as applicable. Exit 0 means success, 1 means refusal or failure, and 2 means a bad argument.

### server-env.sh (Prepare stage S4)

The panel runs `scripts/server/server-env.sh` as root over SSH with stdin closed, after `server-app.sh` has created
`/opt/edtech/<slug>` and its `backend/` directory. A lock in `/run` allows one run at a time.

```text
server-env.sh --app-dir <abs> --slug <slug> --domain <fqdn> --features-key <key> \
  --registry-host <host/path> [--seal-to <file>] [--adopt]
```

Pass the lowercase apex domain, the panel's 43-character base64url Ed25519 public key, and the registry host
with its optional port and namespace. The app directory must be `/opt/edtech/<slug>`. Both it and its
`backend/` directory must be real directories owned by UID 0 with group and world write permissions disabled.
The script stages files in private directories within their destination directories and cleans up on exit.
At startup it removes root-owned `.edtech-env.*` entries older than one hour from the app and backend directories.

| File | Keys in creation order |
| --- | --- |
| `.env` | `DB_NAME`, `DB_USER`, `DB_PASSWORD`, `CLIENT_SLUG`, `REGISTRY_HOST`, `PUBLIC_API_URL`, `CLIENT_CONFIG_FILE` |
| `backend/.env.prod` | `SECRET_KEY`, `DEBUG`, `ALLOWED_HOSTS`, `CORS_ALLOWED_ORIGINS`, `CSRF_TRUSTED_ORIGINS`, `NUM_PROXIES`, `SECURE_HSTS_SECONDS`, `LOG_LEVEL`, `HEALTH_TOKEN`, `FEATURES_PUBLIC_KEY` |

In a normal run, the stage creates missing files as root:root with mode 0600 and generates the database password, Django secret
key, and health token on the server. Existing values are kept. The stage checks both files for missing or
duplicate keys and repairs ownership or mode in a normal run. With `--adopt`, a missing env file stops the run
before either env file changes, and both files must already be root:root with mode 0600.
Compose v2, when available, validates `docker-compose.prod.yml` with `PLATFORM_VERSION=v0.0.0`. The
script suppresses Compose output and logs env key names only.

On a four-CPU server, `--adopt` atomically appends any missing entries from this allow-list to
`backend/.env.prod`.

- `GUNICORN_WORKERS=9`
- `GUNICORN_THREADS=1`
- `GUNICORN_MAX_REQUESTS=1000`
- `GUNICORN_MAX_REQUESTS_JITTER=100`

Other CPU counts leave the Gunicorn settings alone and report `nproc=<n>: gunicorn keys not added` on success.
`EDTECH_TEST_NPROC` is a test-only CPU count override.

`--seal-to` takes a file containing one `ssh-ed25519` public key or one age recipient. The script validates and
uses one private copy of that file. It uses `age` (installed through non-interactive apt if needed) to encrypt
a deterministic tar containing the two relative env paths. The app's archive is `/root/edtech-env-<slug>.age`.
Its `.age.meta` sidecar contains two SHA-256 hashes, one per line, for the recipient line and the tar input in
that order. Both files are root:root with mode 0600. A seal request writes a fresh archive when the archive or
sidecar is missing, the recipient changes, or the tar input changes, including when `--adopt` appends Gunicorn
settings. Otherwise it keeps the archive.

The same line (as given, a comment at its end included, plus one newline) is written to `/etc/edtech/seal-recipient`
(root 0644): the only recipient `server-env seal` ever uses ("Sealed env files" below). Pass the company's public key on
every new server. It is not counted in `changed`.

The last stdout line is JSON on success and failure. Exit codes are 0 for success, 1 for failure or refusal,
and 2 for bad arguments.

```json
{"step":"result","tool":"server-env","status":"ok","exit_code":0,"changed":2,"reason":null,
 "env":"created","env_prod":"created","added":[],"kept":[],"sealed_sha256":null,
 "nproc":4,"compose_config":"ok","sha256":"<script hash>"}
```

`env` and `env_prod` report `created`, `kept`, or `null` if the run stopped before handling that file.
`added` lists appended Gunicorn key names and `kept` lists pre-existing env files by relative path.
`changed` counts file creations, permission repairs, appends, package installation, and archive writes.
`sealed_sha256` reports the new or reused archive's hash when sealing is requested. `compose_config` is
`ok`, `failed`, `not_checked` when Compose v2 is unavailable, or `null` if the run stopped before the check.
`sha256` is the hash of the running script. The Docker suite is `scripts/server/tests/server-env.sh`.

### server-sites.sh (Prepare stage S5)

The panel runs this stage as root after `server-app.sh` has placed the five release templates in
`<app-dir>/deploy/nginx/`. The script runs non-interactively and takes a lock in `/run`.

```bash
server-sites.sh --app-dir /opt/edtech/school --domain school.example.org \
  --email admin@example.org --public-ip 203.0.113.10 [--adopt] [--no-reload] [--staging]
```

Use a 3–40 character lowercase slug under `/opt/edtech/`, a lowercase apex domain, a plain email address,
and a public IPv4 address. The IPv4 filter rejects private and other non-public ranges, including the
benchmarking range `198.18.0.0/15` and addresses from `224.0.0.0` onward. Documentation IPv4 ranges are
accepted. The script uses `getent` to resolve the apex, `www`, `dashboard`, and `api` names. Each must
resolve to at least one IPv4 address, and every IPv4 answer must match `--public-ip`. A public IPv4 absent
from the server's interfaces produces a warning because the server may be behind 1:1 NAT.

AAAA records are optional. Every native IPv6 answer must be assigned to a local interface with global
scope. The check ignores IPv4-mapped IPv6 answers. An `/etc/hosts` entry for any of the four names must
point to `--public-ip`. DNS refusals exit 3 before making changes and report
`dns_not_ready: <comma-separated names>`, `dns_not_ready: <names> (AAAA not on this server)`, or
`dns_not_ready: /etc/hosts maps <name> to <addr>`.

The script renders the three sites with the supplied domain and app path. It checks placeholder substitution
with a second render using a sentinel domain so domains such as `myexample.com` work. The frontend and
dashboard templates must each render exactly one enforcing CSP header. It saves
`sites-available`, `sites-enabled`, and `conf.d` in a root-owned 0600 archive at
`/root/edtech-nginx-backup-<UTC timestamp>.tar` before changing nginx files.

- The catch-all closes requests to unknown hosts on port 80 with nginx status 444 and rejects unknown TLS
  handshakes on 443. The script removes the stock enabled default symlink if present and preserves any
  real file at that path.
- Existing site files are kept, including Certbot's TLS and redirect edits. Identical catch-all and
  rate-limit files are kept. Differing catch-all and rate-limit files are replaced by default and kept with
  `--adopt`. The script creates missing symlinks. It keeps differing enabled symlinks with `--adopt` and
  warns on stderr. By default it replaces a differing enabled symlink if it resolves inside
  `sites-available`. An outside target causes exit 1 and restores the nginx backup.
- If the first `nginx -t` fails, the script restores the backup and exits 1. After a successful check it
  reloads nginx through systemd. With `--no-reload`, it signals nginx directly if its PID is live and skips
  the reload if nginx is stopped.

Certbot uses the apex as the certificate name. The script reuses a certificate covering all four names if
it has more than 30 days left, or more than 0 days with `--adopt`. If any of the three files in
`sites-available` lacks a port 443 listener or the named certificate's fullchain directive, it installs the
existing certificate and HTTPS redirects with `certbot install --nginx -n --cert-name <domain> --redirect`.
When a certificate needs issuance, the script requests it and HTTPS redirects through the nginx plugin.
`--staging` selects the staging CA for issuance. The script reports issuance only if the SHA-256 of the
live `cert.pem` changes or the file is newly created.

The script runs a renewal dry run, reads the live certificate's expiry, and checks `nginx -t` again.
A missing Certbot binary or failed certificate inventory exits 1 with `certbot missing` or
`certbot certificates failed`. Retryable Certbot failures exit 4 with an `acme_retry` reason
(`rate_limited`, `network`, `certbot_failed`, `install_failed`, or `renew_dry_run`). The installed nginx
configuration is available for a retry, and the script never revokes certificates.

The last stdout line is JSON on success and failure. Exit codes are 0 for success, 1 for a setup or
configuration failure, 2 for invalid arguments, 3 for DNS, and 4 for a retryable Certbot failure.

| Result keys | Meaning |
| --- | --- |
| `step`, `tool`, `status`, `exit_code`, `reason` | `result`, `server-sites`, `ok` or `failed`, the process exit code, and a short failure reason or `null` |
| `changed` | Count of nginx path changes, successful installation of an existing certificate, and new certificate issuance. Backup, reload, and renewal checks do not count. |
| `dns`, `sites` | `ok` after the DNS check, otherwise `null`. `sites` lists the three site names after the first nginx validation, otherwise it is empty. |
| `kept`, `added` | Basenames of kept config files and adopted enabled symlinks, and basenames of config files installed or replaced. Symlink changes contribute to `changed`. |
| `cert`, `cert_expiry` | `issued`, `installed`, or `kept`, and the live certificate's UTC expiry as `YYYY-MM-DD`. Each is `null` until determined. |
| `renew_dry_run`, `reload`, `sha256` | `ok` after a successful renewal check, `done` or `skipped` for reload, and the SHA-256 of the script. Pending checks are `null`. |

### server-harden.sh (Prepare stage S6)

Run `scripts/server/server-harden.sh` as root on Ubuntu 24.04 after the panel has verified an `edtech-ops` SSH
login. This is the last Prepare stage. The panel keeps its root session open and removes its root key after S6.

```bash
server-harden.sh [--adopt] [--no-reload]
```

1. The lockout guard runs before any firewall or SSH configuration change. It exits 5 with one of these reasons.

   - `no_owner_key` means `deploy` needs a usable login shell and at least one qualifying key in
     `/home/deploy/.ssh/authorized_keys`. The file must be regular, owned by `deploy`, and mode `0600` or stricter.
     Both `/home/deploy` and `/home/deploy/.ssh` must be owned by `deploy` or root and disallow group and world
     writes. A key must pass `ssh-keygen` and use an algorithm in deploy's effective `PubkeyAcceptedAlgorithms`.
     An RSA key can use `ssh-rsa` or an RSA SHA-2 algorithm. DSA keys are excluded. A key may be plain or have
     only `no-port-forwarding`, `no-agent-forwarding`, `no-X11-forwarding`, and `no-user-rc` options.
   - `no_ops_user` means the `edtech-ops` account is missing. The guard assumes the panel has proven an
     `edtech-ops` login immediately before this run and only checks that the user exists.
   - `ssh_port_not_22: <ports>` means the configured or live SSH listeners could use a port other than TCP 22.
     The guard checks effective `Port` and `ListenAddress` settings, the active systemd `ssh.socket` where
     applicable, and live sshd TCP listeners when `ss` is available. The OpenSSH firewall profile opens TCP 22.
   - `deploy_cannot_login: <why>` means the effective deploy settings do not permit the expected public-key
     login. The guard checks `PubkeyAuthentication`, a publickey-only path through `AuthenticationMethods`,
     the user and group allowlists and denylists, and an `AuthorizedKeysFile` entry for `.ssh/authorized_keys`
     or `%h/.ssh/authorized_keys`.

   An existing configuration that fails `sshd -t` gives exit 1 before any firewall or SSH configuration change.
2. UFW denies incoming traffic by default and allows outgoing traffic. It limits `OpenSSH` and allows
   `Nginx Full`. The script checks both application profiles before changing the firewall, skips settings
   already in place, and enables UFW. `--adopt` preserves existing firewall rules and refuses a required
   application rule that would replace one. `--no-reload` leaves an inactive firewall inactive while staging
   its configuration.
3. The script installs `/etc/ssh/sshd_config.d/00-hardening.conf` as root:root, mode `0644`. It sets
   `PermitRootLogin no`, `PasswordAuthentication no`, and `KbdInteractiveAuthentication no`. It validates
   syntax and effective settings globally and for root and `deploy` using `host=check.invalid,addr=192.0.2.1`
   for the connection-specific checks. It repeats the deploy login checks against the resulting configuration.
   A failed check exits 1 and restores the previous hardening file or removes a newly installed one.
   `--adopt` retains an existing file byte for byte and still validates its effective settings. A changed
   configuration is reloaded on systemd unless `--no-reload` is passed.

The script never changes the root password, any user's `authorized_keys`, the `edtech-ops` SSH drop-in
(`60-edtech-ops.conf`), or fail2ban. Only one run can hold the lock in `/run`.

The last stdout line is JSON on success and failure. Exit codes are 0 for success, 1 for other failures, 2
for an unknown argument, and 5 for the lockout guard.

```json
{"step":"result","tool":"server-harden","status":"ok","exit_code":0,"changed":4,"reason":null,
 "ufw":"enabled","sshd":"hardened","owner_keys":1,"reload":"done","sha256":"<hex>"}
```

`changed` counts completed changes. `reason` gives the failure message. `ufw` is `enabled` when the run makes
any firewall change, including a policy-only change or configuration staged while inactive. It is `kept`
when the firewall settings are already in place and the run makes no change to UFW.
`sshd` is `hardened` for a changed file or `kept` for an existing validated file. `owner_keys` counts accepted
key lines. `reload` is `done` or `skipped`. Fields without a result are `null`. `sha256` is the script's SHA-256
digest.

## What it sets up

| Item | Setting | Why |
| --- | --- | --- |
| user `edtech-ops` | system user, password field `*` (no password can ever match; not `!`, which some sshd setups treat as locked), no extra groups | no password anywhere; never in `docker` or `sudo` |
| login shell | `/usr/local/lib/edtech/edtech-ops-dispatch` | even `su edtech-ops` or a session without a command only reaches the dispatcher |
| `~edtech-ops/.ssh/authorized_keys` | root-owned 0644, one line: `restrict,command="/usr/local/lib/edtech/edtech-ops-dispatch"[,from="<cp-ip>"] <key>` | `restrict` = no pty, no port/agent/X11 forwarding, no `~/.ssh/rc`; the key can only start the dispatcher; the user cannot edit the file |
| `/etc/ssh/sshd_config.d/60-edtech-ops.conf` | `Match User edtech-ops`: publickey only, `PermitTTY no`, no TCP/stream/agent/X11 forwarding, no tunnel, `ForceCommand` = the dispatcher | the same limits again at the sshd level, independent of the key line; also covers sftp/scp subsystems |
| `/etc/sudoers.d/60-edtech-ops` | `edtech-ops ALL=(root) NOPASSWD: sha256:<digest> /usr/local/lib/edtech/deploy.sh`, `… sha256:<digest> /usr/local/lib/edtech/report-token-install.sh ""` (no arguments), `… features-install.sh ""`, `… features-install.sh rotate` (exactly that one argument), `… panel-endpoints.sh show`, `… panel-endpoints.sh set`, `… purge-demo.sh dry-run`, `… purge-demo.sh apply`, `… set-stage.sh check`, `… set-stage.sh live`, `… video-install.sh show`, `… video-install.sh set`, `… env-seal.sh seal`, `… client-config.sh show` and `… client-config.sh set` | the privileged actions, see below |
| `/usr/local/lib/edtech/` | root-owned 0755: `deploy.sh`, `edtech-ops-dispatch`, `report-token-install.sh`, `features-install.sh`, `panel-endpoints.sh`, `purge-demo.sh`, `set-stage.sh`, `video-install.sh`, `env-seal.sh`, `client-config.sh`, `server-access.sh`; root-owned **0700**: `features-trust-reset.sh` (the break-glass), in no sudoers rule | edtech-ops cannot change what it runs, and cannot run the 0700 one at all |
| `/etc/edtech/features/` | root 0755, created when missing | the signed flags folder the stack mounts read-only |
| `/etc/edtech/deploy.conf` | root 0600 | deploy.sh's server-specific values, not caller input |
| `/etc/edtech/release_signers` | root 0644, one `allowed_signers` line `edtech-release namespaces="edtech-release-v1" ssh-ed25519 <base64>`, **only when `scripts/server/release-signing.pub` is next to the script** (one `ssh-ed25519` key line; checked with `ssh-keygen -l`) | the pinned release key (P10): deploy.sh then requires a release.json signed by it (DEPLOY_SCRIPT.md "Signed releases"). Without the file nothing is pinned (the transition: unsigned deploys with a WARNING). A run without the file never removes a pinned key; a new file (a rotation) replaces it |

Before reloading sshd the script checks `sshd -t` and the effective settings (`sshd -T -C user=...`). edtech-ops
must get the forced command and every restriction, and the effective settings of `deploy` and `root` must be
byte-identical to before. Otherwise the drop-in is reverted. The server's `sshd_config` must include
`/etc/ssh/sshd_config.d/*.conf` (Ubuntu's default). If `AllowUsers`/`AllowGroups` is used, add `edtech-ops` by hand.

## The dispatcher

`SSH_ORIGINAL_COMMAND` must match exactly `^deploy (vX.Y.Z)( --dry-run)?$` (64 characters at most). Then the
dispatcher `exec`s `sudo -n /usr/local/lib/edtech/deploy.sh <version> [--dry-run]`, and stdin (the registry token
line and, once a release key is pinned, the length-prefixed signed `release.json` and its signature: DEPLOY_SCRIPT.md
"Stdin") passes straight through, never read here. Anything else exits 126 and is logged to syslog (`auth`, tag `edtech-ops`) with
the length and a sanitized 80-character prefix. Refused examples: a shell, `id`, `deploy v1.0.0; id`,
`deploy $(id)`, `deploy  v1.0.0` (two spaces), `deploy v1.0.0-test.1`, `deploy v1.0.0 --force`,
`deploy v1.0.0 --below-features-floor`, `deploy v1.0.0 --allow-downgrade`, scp, sftp. deploy.sh validates its arguments again (second line of defence).

**`ping`** (exactly; R15, the control panel's Prepare) runs nothing: no sudo, stdin is not read. It prints one result line,
`{"step":"result","tool":"edtech-ops-dispatch","status":"ok","exit_code":0,"changed":0,"reason":null,"verb":"ping"}`,
and exits 0, so the panel can prove the edtech-ops login before it removes its root access.
A server set up before this verb existed has the older dispatcher (its sha256 is in setup's result line) and refuses
`ping` with exit 126: the panel treats that as "re-run edtech-ops-setup.sh from the current release", not as a failed login.

**`report-token install`** (exactly; observability A4) is another command. The dispatcher `exec`s
`sudo -n /usr/local/lib/edtech/report-token-install.sh` with no arguments (the sudoers rule's `""` refuses any), and
stdin carries the server's reporting token, `<key_id>.<secret>`, one line. The script checks the token's shape, writes
`/etc/edtech/agent.env` (root 0600) atomically with only its `EDTECH_REPORT_TOKEN` line replaced, under the same lock
as deploy.sh, and recreates the reporting agent if this server runs it (the baseline, A5); it prints one JSON line
(`status` installed/refused/busy/failed, `agent` restarted/not_enabled/restart_failed) and never echoes or logs the
token. The bootstrap installs the first token the same way. Refused: any other spelling, extra arguments, a second line.

**`features install`** (exactly; control-plane phase-3 §3.6) delivers the signed flags file. The dispatcher `exec`s
`sudo -n /usr/local/lib/edtech/features-install.sh` with no arguments (the sudoers rule's `""` refuses any), and
stdin carries the file (at most 65 536 bytes). The installer verifies it inside the deployed backend image before it
installs it, keeps a version floor in `/var/lib/edtech/features/floor`, and prints one JSON result line with a
distinct exit code per refusal: [FEATURES_INSTALL.md](FEATURES_INSTALL.md). Its `--init-floor` mode is root-shell
only (setup runs it); through sudo it is refused. Refused at the dispatcher: `features`, `features install x`,
`features  install` and every other spelling.

**`features rotate`** (exactly; P-ROT-b, control-plane signer.md §6) delivers a signed key rotation together with its
paired features file signed by the new key. The dispatcher `exec`s `sudo -n /usr/local/lib/edtech/features-install.sh
rotate` (the sudoers rule allows that one argument and nothing more), and stdin carries the rotation file immediately
followed by the paired file. A rotation **without** a paired file is refused (`rotation_unpaired`, exit 52): only the
root shell may install one alone (`features-install.sh rotate --without-paired-file`, the Mac-key migration), and
through sudo that form is refused too. FEATURES_INSTALL.md "Key rotation" has the checks, the writes and the exit
codes. Refused at the dispatcher: `features rotate x`, `features  rotate`, `features rotate --without-paired-file`,
`features trust-reset` and every other spelling.

**`panel-endpoints show`** and **`panel-endpoints set`** (exactly; GAP 15) read and change the values on the server
that point at the control panel, so a panel move needs no hand edit per server. The dispatcher `exec`s
`sudo -n /usr/local/lib/edtech/panel-endpoints.sh show|set` (the sudoers rules allow exactly those two arguments).
See "Panel endpoints" below. Refused at the dispatcher: `panel-endpoints`, `panel-endpoints show x`,
`panel-endpoints  show`, `panel-endpoints set; id`, `panel-endpoints reset` and every other spelling.

**`purge-demo dry-run`** and **`purge-demo apply`** (exactly; demo purge before Go-Live) plan and carry out the removal
of the client's demo data. The dispatcher `exec`s `sudo -n /usr/local/lib/edtech/purge-demo.sh dry-run|apply` (the sudoers
rules allow exactly those two arguments); the request is one JSON line on stdin. See "Demo purge" below. Refused at the
dispatcher: `purge-demo`, `purge-demo dry-run x`, `purge-demo  apply`, `purge-demo apply; id`, `purge-demo reset` and
every other spelling.

**`set-stage check`** and **`set-stage live`** (exactly; Go-Live) read this server's stage, and mark it Live after the demo
purge. The dispatcher `exec`s `sudo -n /usr/local/lib/edtech/set-stage.sh check|live` (the sudoers rules allow exactly
those two arguments); the request is one JSON line on stdin. See "The server's stage" below. Refused at the dispatcher:
`set-stage`, `set-stage uat`, `set-stage live x`, `set-stage  live`, `set-stage live; id` and every other spelling.

**`video-install show`** and **`video-install set`** (exactly) tell and set this client's VStream video values. The
dispatcher `exec`s `sudo -n /usr/local/lib/edtech/video-install.sh show|set`; the request, with the secrets of `set`, is
one JSON line on stdin, so no secret is ever in a command, a process list or a log. Contract and limits: VSTREAM_VIDEO.md
"Setting the values from the panel". The form a person types is refused for `edtech-ops`.

**`server-env seal`** (exactly) hands out this server's env files, sealed. The dispatcher `exec`s
`sudo -n /usr/local/lib/edtech/env-seal.sh seal`; the request is one JSON line on stdin. See "Sealed env files" below.
Refused at the dispatcher: `server-env`, `server-env seal x`, `server-env --seal-to f`, `env-seal seal` and every other spelling.

**`client-config show`** and **`client-config set`** (exactly) tell and change the payment and contact details of this
client's site. The dispatcher `exec`s `sudo -n /usr/local/lib/edtech/client-config.sh show|set`; the request is one JSON
line on stdin. See "Payment and contact details" below.

**`access show`**, **`access add`** and **`access remove`** (exactly) tell and change people's SSH keys for the user `deploy`.
The dispatcher `exec`s `sudo -n /usr/local/lib/edtech/server-access.sh show|add|remove`; the request is one JSON line on
stdin. See "People's SSH keys" below.

**The break-glass is never reachable from here.** `features-trust-reset.sh` (a suspected leak of the trusted key,
signer.md §6.3) is root 0700, named in no sudoers rule and in no dispatcher verb: only the owner in the root shell
can run it (FEATURES_INSTALL.md "Break-glass").

**Argument contract: `--below-features-floor` is root-shell only.** `deploy.sh` also accepts it, to deploy a release
below `.deploy/features_floor` (docs/DEPLOY_SCRIPT.md "Features gate and floor"). The dispatcher never passes it,
and `deploy.sh` refuses it (exit 2) when run through sudo by `edtech-ops` (`SUDO_USER=edtech-ops`), so the control
plane can never downgrade a server below the release that started gating its modules. Only the owner, in the root
shell, can.

**Argument contract: `--allow-downgrade` is root-shell only too** (P5). deploy.sh refuses a requested version older
than `.deploy/current_version` (exit 4); the flag overrides that, and is refused the same two ways (dispatcher 126,
deploy.sh exit 2 through `edtech-ops`' sudo). So the control plane can never roll a server back to an older release,
nor replay an older signed `release.json` (P10). A used override is audited: an `override` line in
`deploy-log.jsonl` and syslog (tag `edtech-deploy`).

## Panel endpoints (GAP 15)

Shipped with v1.3.0 (`server_scripts` in its release.json pins `scripts/server/panel-endpoints.sh`). A server set up
from an older release answers `panel-endpoints …` with the dispatcher's rejection (exit 126,
`{"step":"dispatch","status":"rejected",…}`): re-run `edtech-ops-setup.sh` from v1.3.0 or later first.

| Value | File | Written as |
| --- | --- | --- |
| `REGISTRY_HOST` | `$APP_DIR/.env` (owner and mode kept) | `registry_host` as sent |
| `EDTECH_REPORT_URL` | `/etc/edtech/agent.env` (root 0600) | `<hooks_base_url>/hooks/report/` |
| `EDTECH_MONTHLY_URL` | `/etc/edtech/agent.env` | `<hooks_base_url>/hooks/monthly/` (the signed monthly report; nothing on the server reads it yet) |
| `EDTECH_SALES_URL` | `/etc/edtech/agent.env` | `<hooks_base_url>/hooks/sales/` when sales events are on, empty when turned off; absent on a server that never had them (the agent sends sales events only when it is set) |

Every other line of both files is kept byte for byte (the reporting token, the server id, the app settings).

**`show`** (no stdin) prints the result line with the current values and changes nothing.

**`set`** reads exactly one line on stdin, at most 512 bytes, compact JSON with exactly these two keys in this order
(and the optional `sales` key below):

```json
{"registry_host":"registry.example.com/edtech","hooks_base_url":"https://hooks.example.com"}
```

- `registry_host`: lower-case DNS labels, an optional port (1–65535), optional lower-case path segments
  (`[a-z0-9._-]`, never `.` or `..`, no trailing `/`), at most 200 characters.
- `hooks_base_url`: `https://` + a DNS host + an optional port; no path, query, fragment, user or trailing `/`.
- Optionally a third key, `"sales":"on"` or `"sales":"off"`, to turn real-time sales events on or off:
  `{"registry_host":"…","hooks_base_url":"…","sales":"on"}`. Without it the current state is kept (on stays on and
  follows a new `hooks_base_url`). The URL itself is never sent: it is always `<hooks_base_url>/hooks/sales/`.
- Anything else (spaces, other keys or order, escapes, a second line) is refused with exit 2 and changes nothing.

Same values as now: `unchanged`, nothing written. New values, under deploy.sh's lock (never during a deploy; an
unfinished deploy is refused): when `REGISTRY_HOST` changes, every local tag of `edtech-backend`,
`edtech-frontend-<client>` and `edtech-dashboard-<client>` under the old host gets the same tag under the new one
(same image, nothing pulled), so compose, a rollback and the health check still find the running and the previous
version (a failure removes the tags it created: exit 7); the old values are saved to
`/etc/edtech/panel-endpoints.d/<UTC time>.env` (root 0600, values only, the last 10 kept); both files are replaced
atomically; the reporting agent's container, if it exists and `REPORTING_AGENT=on`, is recreated alone
(`--no-deps --force-recreate`, it reads its env file only at start); then the old host's tags are removed. Nothing
else restarts: the app does not read these values, and deploy.sh reads `REGISTRY_HOST` at its next run (pulling
from the new registry, which must hold the release's images and accept the server's pull account). The running
containers keep their images; because their image name changed, the next deploy recreates them as part of its normal
switch (same image IDs for an unchanged version).

The result line (last line on stdout):

```json
{"step":"panel-endpoints","action":"set","status":"updated","registry_host":"registry.example.com/edtech",
 "hooks_base_url":"https://hooks.example.com","report_url":"https://hooks.example.com/hooks/report/",
 "monthly_url":"https://hooks.example.com/hooks/monthly/","sales_url":null,"retagged":6,"untagged":6,"agent":"restarted",
 "backup":"/etc/edtech/panel-endpoints.d/20261216T090000Z.env","exit_code":0}
```

| `exit_code` | `status` | Meaning |
| --- | --- | --- |
| 0 | `ok` (show), `unchanged`, `updated` | done |
| 2 | `refused` | bad argument or input; nothing changed |
| 3 | `busy` | a deploy holds the lock (waited 120 s); nothing changed; retry later |
| 4 | `failed` (`refused` when not root) | configuration problem (no deploy.conf / APP_DIR / .env / CLIENT_SLUG; an old `REGISTRY_HOST` it cannot re-tag from: fix `.env` by hand), or an unfinished deploy; nothing changed |
| 5 | `failed` | a file could not be written; nothing changed |
| 6 | `updated` (`unchanged` on a retry) | the values are written but the agent restart failed (`agent`: `restart_failed`); the next `set` with the same values retries it |
| 7 | `failed` | an image could not be re-tagged; the tags this run created are removed again, no backup is taken, neither file changed |

The values in the line are the ones in force after the run (on a refusal: the current ones). `hooks_base_url` is
`null` when the report URL is missing or not `<base>/hooks/report/`; `agent` is `restarted`, `not_enabled` (no agent
container), `restart_failed` or `not_run`. Undo = `set` with the old values (in the backup file).

## Demo purge (before Go-Live)

Needs `purge-demo.sh` on the server: re-run `edtech-ops-setup.sh` from the release that ships it first (an older server
answers `purge-demo …` with the dispatcher's rejection, exit 126).

`ssh edtech-ops@<server> purge-demo dry-run|apply`, with ONE JSON line on stdin (at most 1 KiB, keys in this order, nothing
else is accepted):

```
{"schema":"edtech-purge-demo/1","request_id":"<uuid>","client":"<slug>"}                       (dry-run)
{"schema":"edtech-purge-demo/1","request_id":"<uuid>","client":"<slug>","expect_sha256":"<64 hex>"}   (apply)
```

`client` must be the server's own `CLIENT_SLUG` (`$APP_DIR/.env`; compose passes it to django as `DEPLOY_CLIENT_SLUG`),
else `wrong_client`. **The stack must also be marked UAT by the server's owner**: `EDTECH_STAGE=uat` in
`/etc/edtech/deploy.conf`, written by `edtech-ops-setup.sh --stage uat` (`--stage live` for a Live server; without
`--stage` an existing line is kept and none is added). Live, unset or anything else is `not_uat`, before any lock, backup or
command. The script hands `EDTECH_STAGE=uat` to the command, which checks it again, and the command refuses `--apply`
without the `--backup-id` of the fresh backup (the intent of the old `--confirm` / `--backup-taken`). `expect_sha256` is the digest of the dry run: another plan now is `plan_changed`.

What is removed: only the rows registered in `core.DemoRecord` (what a demo seed registered), by
`manage.py purge_uat_demo` in the running django container (the same removal code as `seed_demo --remove`; no client
name, phone prefix or title marker is involved). Users take their profiles, orders, enrollments, attempts, sessions and
notes with them; stored files of the removed rows (documents, payment proofs, student documents, thumbnails, speaking
audio) go after the commit, except a file that a remaining row still uses (a copy that staff made shares its original's file); a demo question that a real exam or a
real lecture asks stays, with its topic (not counted in `kept`, which counts courses), and the other demo questions go; a demo course that a real user is enrolled in, has progress on, started or answered an exam of, recorded a speaking answer or answered an in-video question in, holds in
a cart or has ordered (whatever the order's status) is KEPT with its content and counted in `kept`. Lookup tables (governorates, levels, ...), roles and real accounts are
never touched. A real course's lock rule whose controlling exam is a demo exam would silently disappear with it, so the
run is refused (`real_lock_rule`) until the teacher removes or changes that rule; the same holds for a real rule that has
a demo unit, lecture, document or exam as a target (it would lose that target). A real unit, lecture, document or exam that
staff placed in a demo course or unit about to be deleted refuses the run too (`real_content_in_demo`): move it out first. **Usage of real
people is never deleted**: a demo lecture, exam or question that a real person used or answered (also one whose account was deleted since) stays, whatever course it was used in and also when it is placed
nowhere any more; should a row of a real person still be about to go, or to lose the course, lecture or exam it names, the whole run is refused (`real_usage`). The
result line carries only the code; `manage.py purge_uat_demo` without `--json` lists the demo containers and the real items by id. The command refuses the whole run, nothing deleted, when the registry holds a row of a model it does not
know (`unknown_rows`), a registered user is staff or a superuser (`staff_in_registry`), or the set of other users would change
(`users_would_change`). It is one database transaction, and the plan is what that transaction deletes (a dry run runs it and
rolls it back), so the plan cannot differ from the apply. `plan_sha256` is the sha256 of the sorted
`<app_label.model>:<pk>` list of the deleted rows, one per line, plus rows that are only changed because a link to a deleted row
is set to empty (`set_null.<app>_<model>_<field>:<pk>`, counted under that label; a real question that pointed at a demo exam
loses that link), so the digest covers every change. In `counts` every `set_null.*` label is summed as `set_null.rows`; if
more than 64 labels remain, the 63 largest are kept and the rest summed in `other.rows` (the digest still covers every row) (joined by `\n`, no trailing newline).

`apply` order, with this script's lock (`.deploy/purge-demo.lock`, else `busy`) and deploy.sh's lock (`.deploy/deploy.lock`
or an unfinished deploy, else `deploy_running`) held to the end: 1. compute the plan: no registered rows = `nothing`
(a repeat of an apply: exit 0, no backup), a refusal is passed on, a digest other than `expect_sha256` is `plan_changed`;
2. take a backup with `$APP_DIR/deploy/backup.sh` (`BACKUP_PREFIX=purge`: a `purge-<stamp>` folder in `BACKUP_DIR` that the 7-nightly / 3-predeploy rotation never matches;
`backup.sh`'s own purge rule prunes `purge-*` folders older than 90 days (`PURGE_MAX_DAYS`, by the stamp) but always keeps
the newest 3 (`PURGE_KEEP`), and never prunes anything while fewer than 4 exist), which must succeed with a non-empty, fresh (under 10 minutes) `db.dump`, else `backup_failed` and nothing is deleted; 3. run the command
with `--apply --expect-sha256 <digest>`. Restoring after a wrong purge = that backup (`deploy/restore.sh`, a manual host job).

Result: exactly one line on stdout, the last, only labels and numbers (never a name, phone, e-mail or title; a command
answer that is not exactly this shape becomes `failed`):

```
{"step":"purge_demo","mode":"dry-run","status":"planned","request_id":"<uuid>","plan_sha256":"<hex>",
 "counts":{"accounts.user":12,"courses.course":3},"kept":0,"backup":null,"reason":null,"exit_code":0}
```

`status` is `planned`, `applied`, `nothing`, `refused` or `failed`; `counts` has at most 64 labels `[a-z_]+.[a-z_]+` (the rest
is summed in `other.rows`); `backup` on an applied run is `{"id":"purge-...","stamp":"<UTC ISO 8601>","bytes":N,
"sha256":"<hex>"}` of `db.dump` (an `applied` line without it is a failure for the caller). `reason`: `wrong_client`,
`not_uat`, `bad_request`, `unknown_rows`, `staff_in_registry`, `users_would_change`, `real_lock_rule`, `real_content_in_demo`, `real_usage`, `plan_changed`, `backup_failed`, `busy`,
`deploy_running`, `command_missing` (the image has no `purge_uat_demo`), plus `apply_failed` / `plan_failed` (the command
failed and rolled back), `command_failed` (no usable answer) and `config_error` (no deploy.conf, `.env`, `.deploy` or running
version). Exit codes: 0 `planned` / `applied` / `nothing`; 2 `bad_request`, `wrong_client`; 3 `busy`, `deploy_running`; 4
`config_error`; 5 `backup_failed`; 6 refused (`not_uat`, `unknown_rows`, `staff_in_registry`, `users_would_change`, `real_lock_rule`, `real_content_in_demo`, `real_usage`, `plan_changed`); 7
the command failed (`apply_failed`, `plan_failed`, `command_failed`, `command_missing`). A dispatcher that does not know the
verb exits 126. Tests: `scripts/server/tests/purge-demo.sh` (fake `docker` and `backup.sh`, every case above), and
`backend/core/tests_purge_uat_demo.py` for the command.

## The server's stage (`set-stage`)

`EDTECH_STAGE` in `/etc/edtech/deploy.conf` says whether a server is `uat` or `live`. `purge-demo` deletes only on `uat`. The
owner writes it with `edtech-ops-setup.sh --stage uat|live`; at Go-Live the control panel uses `set-stage`. It needs
`set-stage.sh` on the server: re-run `edtech-ops-setup.sh` from the release that ships it first (an older server answers with
the dispatcher's rejection, exit 126).

- **`set-stage check`** answers the stage as it is. It writes nothing, takes no lock, and answers `ready` while a purge or a
  deploy holds its lock. After an unfinished deploy (`.deploy/in_progress`) a `uat` server answers `refused`,
  `deploy_running` (exit 3), because `live` would refuse there too: run the deploy again first.
  The panel asks every server this **before it deletes anything**: a server with old scripts (126), without a stage, or of
  another client is then found while its demo data is still there, not after the purge.
- **`set-stage live`** goes to every server once all of them are purged. `uat` becomes `live`, but only when the demo
  purge's own dry run finds nothing left: a skipped or unfinished purge answers `demo_data` (exit 6), and an app that cannot say
  so `demo_check_failed` (exit 7); the server stays `uat`. From then on `purge-demo`
  refuses `not_uat`. A repeat answers `already`, so a lost answer can be asked for again. There is no way back to `uat` over
  SSH: that is `edtech-ops-setup.sh --stage uat`, by the server's owner.

`ssh edtech-ops@<server> set-stage check|live`, with ONE JSON line on stdin (at most 1 KiB, keys in this order, nothing else
is accepted):

```
{"schema":"edtech-set-stage/1","request_id":"<uuid>","client":"<slug>"}
```

Result: exactly one line on stdout:

```
{"step":"set_stage","status":"set","request_id":"<uuid>","stage":"live","reason":null,"exit_code":0}
```

| `EDTECH_STAGE` now | `check` | `live` |
| --- | --- | --- |
| `uat` | `ready`, stage `uat`, exit 0 | `set`, stage `live`, exit 0; with demo data left `refused`, `demo_data`, exit 6 |
| `live` | `ready`, stage `live`, exit 0 | `already`, stage `live`, exit 0; nothing written |
| no line, or any other value | `refused`, stage `unset`, reason `not_uat`, exit 6 | the same |

Every other refusal has `stage` null: `refused` with `bad_request` or `wrong_client` (exit 2); `failed` with `config_error`
(exit 4: no `deploy.conf`, `APP_DIR`, `.env`, `CLIENT_SLUG` or `.deploy` folder, so also a server that was never deployed). Only
`live`, and only when it has to write: `refused` with `busy` (a purge or another `set-stage` holds `.deploy/purge-demo.lock`)
or `deploy_running` (deploy.sh's lock, or an unfinished deploy), exit 3; `demo_data`, exit 6;
`failed` with `demo_check_failed`, exit 7, or `write_failed`, exit 4.

`live` changes only the `EDTECH_STAGE` line and keeps every other byte: a temporary file in the same folder, checked, then
renamed over `deploy.conf` (root:root 0600). When any step fails the file stays as it was, still `uat`. Tests:
`scripts/server/tests/set-stage.sh`.

## Payment and contact details (`client-config show|set`)

Changes ONLY `settings.payment` and `settings.contact` of the server's `client-config.json` ([FEATURE_FLAGS.md](FEATURE_FLAGS.md));
flags, names and every other byte stay. No secret is involved (students see these values), but whoever changes a payment
number redirects money: permission, a fresh code and the audit are the panel's side.

One line of compact JSON on stdin, the keys in this order. `show` (at most 256 bytes) takes the first three only; `set` at
most 8192 bytes, always both blocks whole:

```json
{"schema":"edtech-client-config/1","request_id":"<uuid>","client":"<slug>","expect_sha256":"<64 hex>","payment":{"instapay":null,"wallet":null,"instructions":null},"contact":{"phone":null,"whatsapp":null,"email":null,"address":null,"address_en":null}}
```

- A value is a text, `""` (nothing is shown) or `null` (not set: a contact line then shows what was built into the site; for
  a payment value the same as `""`). `expect_sha256` is the `sha256` of the last answer.
- The running app checks the values and makes the new file (`manage.py client_config_edit`, `core/client_config_edit.py`):
  its own rules for the file, InstaPay and wallet of one line of at most 200 characters, only the digits 0-9 in
  a number, and no character that nobody sees (control characters, marks of the reading direction, zero-width ones): one
  inside a number can change the order in which its groups are shown.
- `set` takes the deploy lock, needs a healthy stack, keeps the old file in `.deploy/client-config.pending`, writes the new one
  (temporary file, rename), recreates `django` and `worker` (the same images; no pull, no migration) and waits until they are
  healthy; else the old file comes back. The same values: nothing is written, nothing restarts. A run that was cut off is
  finished by the next `set`; when the release running by then does not have the command, nothing is touched
  (`release_too_old`).
- `show` while a `set` is at work answers `busy`: the values are not settled yet.

The answer is the last line on stdout; a value stands nowhere else, not in stderr and not in a log:

```json
{"step":"client-config","action":"set","request_id":"<uuid>","status":"updated","payment":{},"contact":{},"sha256":"<64 hex>","field":null,"open_timed_exams":0,"restarted":true,"reason":null,"exit_code":0}
```

`payment` and `contact` hold every key, as the site shows them after the run (`null` when they are not known). A payment value
that the file does not name but the server's environment does (`PAYMENT_INSTAPAY`, `PAYMENT_WALLET`, `PAYMENT_INSTRUCTIONS`) is
shown too; taking it away writes `""` into the file, which hides it. `field` names a
value that was not accepted. `open_timed_exams`: students inside a timed exam now, `null` when the app could not say.

| Exit | status: reason |
|---|---|
| 0 | `ok` (`unfinished_change`: a `set` was cut off, the site may still run with the values before it), `updated`, `unchanged` |
| 2 | `refused`: `usage`, `bad_input`, `wrong_client`, `bad_value`, `arabic_digits` |
| 3 | `busy`: `deploy_running`: a deploy or a `set` is at work (`set` waits 10 s first, `show` answers at once and names no values) |
| 4 | `failed`: `config`, `release_too_old` (the running release does not have the command), `unfinished_deploy`, `not_healthy_before`; `refused`: `not_root` |
| 5 | `failed`: `write_failed`, nothing changed |
| 6 | `refused`: `changed_meanwhile` |
| 20 | `rolled_back`: `not_healthy`, the old file is back and the stack is healthy |
| 21 | `rollback_failed`: a human decides; the working file is in `.deploy/client-config.pending` |

Going back to a release that does not know `contact` while contacts are set: that release refuses the file, so `deploy.sh`
stops at `check_deploy` (exit 12) before anything is switched. Send a `set` with five `null` contacts first.
Tests: `scripts/server/tests/client-config.sh`.

## People's SSH keys (`access show|add|remove`)

Changes ONLY `/home/deploy/.ssh/authorized_keys`: never root's file, and never the panel's own key, which belongs to another
user. One JSON line on stdin, the keys in this order, at most 1024 bytes:

```
{"schema":"edtech-access/1","request_id":"<uuid>","client":"<slug>"}
{"schema":"edtech-access/1","request_id":"<uuid>","client":"<slug>","key":"ssh-ed25519 AAAA...","label":"<whose>","added_by":"<who>"}
{"schema":"edtech-access/1","request_id":"<uuid>","client":"<slug>","fingerprint":"SHA256:<43>"}
```

- A key is ed25519 or ecdsa (nistp256, 384, 521), without options and without a comment; its own bytes are checked. `label`
  and `added_by` are 1 to 40 of `A-Z a-z 0-9 . _ @ -`, a letter or a digit first.
- The line written is `<type> <base64> edtech-access:<label>:<added_by>:<YYYY-MM-DD>` (UTC). Only lines of exactly this form can
  be removed, and `<type> <base64> panel-access-<uuid>`: the keys that the panel listed when it prepared the server (RSA too;
  label `panel-access-<uuid>`, no name, no day). Every other line stays byte for byte and is listed with `"managed":false`.
- `remove` goes by the fingerprint alone. It refuses the last key that can sign in (`last_key`), the panel's own key
  (`panel_key`), and a key that also stands in another line or in `authorized_keys2` (`not_managed`): it would go on working.
- A key that stands there already on a line without options is `unchanged`. One that stands only behind options (`command=`,
  `cert-authority`, `from=`) is refused (`not_managed`): it does not sign in as an added key does. The line is not touched.
- **Other places that sshd may read are not shown.** `authorized_keys2` is read on a `remove` only, and never changed. What an
  administrator set up with `AuthorizedKeysFile` (another path), `AuthorizedKeysCommand` or `TrustedUserCAKeys` is not looked at:
  a key there goes on working after a `remove`. See what a server uses: `sshd -T -C user=deploy | grep -iE 'authorizedkeys|usercakeys'`.
- `add` and `remove` set the folder `.ssh` to 0700.
- The file is changed by a process of `deploy`, not of root, in a new file that takes the old one's place. A run that was cut
  off leaves the old or the new file. A link, another owner or a file others can write is refused (`unsafe_file`).
- **A removed key does not end a session that is open.** End it on the server: `pkill -KILL -u deploy sshd`.
- A key gives a shell as `deploy`; root still needs deploy's password. So whoever controls the panel can get that shell.
  `id deploy` must not show the group `docker`: that group is root without a password.

The last line on stdout:

```
{"step":"access","action":"add","request_id":"<uuid>","status":"added","keys":[{"fingerprint":"SHA256:...","type":"ssh-ed25519","label":"laptop","added_by":"owner","added_on":"2027-01-01","managed":true}],"reason":null,"exit_code":0}
```

| Exit | Meaning |
|---|---|
| 0 | `ok`, `added`, `removed`, or `unchanged` (the key is there already, or not there: a repeat is safe) |
| 2 | `usage`, `bad_input`, `wrong_client`, `bad_key`, `bad_label` |
| 3 | `busy`: another change is at work |
| 4 | `not_root`, `config`, `unsafe_file` |
| 5 | `write_failed`: call `show` to see the file |
| 6 | `panel_key`, `not_managed`, `last_key`, `too_many` (50 keys) |

Each change is in syslog (tag `edtech-ops`) with the fingerprint, the label and who added it. Tests:
`scripts/server/tests/server-access.sh`.

## Sealed env files (`server-env seal`)

The control panel keeps a copy of each server's `.env` and `backend/.env.prod` that it cannot read: they are sealed on the
server to the company's recovery key, whose private half is never on a server or in the panel.

**The recipient is fixed on the server, never in the request.** Whoever holds the panel's key could otherwise name a key of
their own and read every secret of the client. `/etc/edtech/seal-recipient` (root 0644) holds the one public key line. Two
things write it, both root: Prepare (`server-env.sh --seal-to`) and, at a root shell:

```bash
bash /usr/local/lib/edtech/env-seal.sh --set-recipient <file with the public key line>
```

**A changed company recovery key therefore needs this root step on every server.** The panel cannot change it, by design; until
it is done, a server answers `recipient_differs`. A server prepared before this script existed answers `no_recipient` until
the step is done once.

Both writers store the line byte for byte as they were given it, a comment at its end included, plus one newline.
`recipient_sha256` is the sha256 of exactly that, so the caller must hash the very line that Prepare passes.

stdin, one line of at most 512 bytes, the keys in this order, nothing else:

```json
{"schema":"edtech-env-seal/1","request_id":"<uuid>","client":"<slug>","recipient_sha256":"<64 hex>"}
```

stdout: the armored age file (a tar of the two files), nothing before it, then one JSON line, the last:

```json
{"step":"env-seal","request_id":"<uuid>","status":"sealed","sealed_sha256":"<64 hex>","size":1234,
 "recipient_sha256":"<64 hex>","reason":null,"exit_code":0}
```

`sealed_sha256` and `size` are of exactly the armored text, its last newline included. `unchanged` (exit 0): the env files and
the recipient are the same as at the last seal, and the same text comes again (kept as `/root/edtech-env-<slug>.armored.age`,
root 0600). Without a success there is only the JSON line, and nothing was sealed:

| Exit | `status`, `reason` |
| --- | --- |
| 2 | `refused`: `usage`, `bad_input`, `wrong_client` |
| 3 | `busy`: `busy` (another seal or `server-env.sh`), `deploy_running` (a deploy or a change of the settings), after 10 s |
| 4 | `failed`: `not_root`, `config` (also: `age` is not installed; this verb installs nothing) |
| 5 | `failed`: `seal_failed`, `too_large` (over 1 MB) |
| 6 | `refused`: `no_recipient`, `recipient_differs` |

There is never a plaintext copy on the disk. To read a sealed file, with the private key, away from the server:
`age -d -i <private key> sealed.age | tar -tf -`. Test: `scripts/server/tests/env-seal.sh`.

## How deploy.sh gets root: a pinned sudoers rule, not the docker group

**Chosen: a sudoers drop-in.** It lets `edtech-ops` run exactly nine root-owned files as root, with no password:
`/usr/local/lib/edtech/deploy.sh`, the two installers `report-token-install.sh` and `features-install.sh` (these
two with no argument at all, and `features-install.sh` also with exactly `rotate`), and `panel-endpoints.sh` (with
exactly `show` or `set`), `purge-demo.sh` (with exactly `dry-run` or `apply`), `set-stage.sh` (with exactly `check` or `live`), `video-install.sh`
(with exactly `show` or `set`), `env-seal.sh` (with exactly `seal`) `client-config.sh` (with exactly `show` or `set`) and `server-access.sh` (with exactly `show`, `add` or `remove`). Each rule pins its file's sha256: if a file changes, sudo refuses to run it until the
setup script runs again. The rule has no wildcard and names no other command. Its only input is a version that
both the dispatcher and the script validate.

**Why not the `docker` group:** membership in `docker` is root on the host. A user who can talk to the Docker
socket can run `docker run -v /:/host --privileged ...` and do anything: read `.env.prod`, add keys, change
sshd. Then the forced command would be the only barrier, and one bug in it would give full root. With sudoers, a
dispatcher bug still only reaches a fixed script that validates its input, and any other command needs a
password edtech-ops does not have. sudo also logs every run to the auth log with the exact arguments.

No password is involved anywhere: edtech-ops has none, the rule is `NOPASSWD`, and `deploy`'s own sudo password
stays as it is.

## Tests (throwaway container)

`scripts/server/tests/run.sh` runs the setup script twice (the second run reports `changed: 0`) in an Ubuntu
24.04 container that has a Captain-like `Match User deploy` block at the end of `sshd_config`. It then checks
over real SSH:

- refused: no command (shell), `id`, `bash -i`, `deploy v1.0.0; id`, `deploy v1.0.0 && id`, `deploy $(id)`,
  malformed versions, extra arguments, `sudo ...`, `cat /etc/edtech/deploy.conf`;
- also refused: a pty request, scp (both protocols), sftp, local and remote port forwarding;
- rejections are logged;
- sudo allows only the pinned deploy.sh and report-token-install.sh (the latter without arguments), refuses other
  commands and refuses a modified copy of either;
- `report-token install` writes the token (root 0600, other lines kept, not echoed, in no log); bad tokens, two
  lines and every other spelling are refused and change nothing;
- `deploy` keeps password login and no forced command;
- `deploy vX.Y.Z` and `--dry-run` work and run deploy.sh;
- `deploy vX.Y.Z --below-features-floor` and `--allow-downgrade` are refused over SSH (126) and through the sudo rule
  (deploy.sh exit 2);
- setup without `release-signing.pub` pins no release key; with it, `/etc/edtech/release_signers` is root 0644 with the
  allowed_signers line, a second run changes nothing, and a run without the file keeps the pinned key;
- the sudo rule lists `features-install.sh ""` and `features-install.sh rotate` and nothing else for it;
  `rotate --without-paired-file` and the break-glass are refused through sudo; the break-glass is root 0700 and in no
  sudoers file; `features rotate x`, `features rotate --without-paired-file` and `features trust-reset` are refused
  over SSH (126);
- `panel-endpoints show`/`set` over SSH: the sudo rules list exactly `show` and `set`, other arguments and a modified
  copy are refused; set adds the monthly URL and keeps the token, a second set is `unchanged`, bad input is refused;
  on a running stack a new registry host re-tags every running image (same IDs, old tags gone, no container
  restarted), setting it back restores `.env` byte for byte, and a signed deploy works afterwards. The input rules,
  the agent restart, the backups and every failure code have their own fast test:
  `scripts/server/tests/panel-endpoints.sh` (a fake `docker`, about a minute plus a 120 s lock wait).
- `purge-demo dry-run|apply` over SSH: the sudo rules list exactly those two arguments, other spellings are refused at the
  dispatcher (126) and through sudo, a modified copy is refused (digest pin), a request for another client or a malformed
  one is refused (2) before the stack is touched. Every other case: `scripts/server/tests/purge-demo.sh`.
- `set-stage check|live` over SSH: the sudo rules list exactly those two arguments, other spellings are refused at the
  dispatcher (126) and through sudo, a modified copy is refused (digest pin); check, live, and live again answer `ready`,
  `set` and `already`. Every other case: `scripts/server/tests/set-stage.sh`.
- `video-install show|set` and `server-env seal` over SSH: the sudo rules list exactly those arguments (not `--status`, not
  `--set-recipient`), a modified copy is refused, another client's request and a malformed one are refused (2), and a server
  without a fixed recipient answers `no_recipient`. Every other case: `scripts/server/tests/video-install.sh` and
  `scripts/server/tests/env-seal.sh`.
- `client-config show|set` over SSH: the same, and the value of a refused request is in no log. Every other case:
  `scripts/server/tests/client-config.sh`.
- `access show|add|remove` over SSH: a person signs in with a key that was added, and no more after it was removed. Every other
  case: `scripts/server/tests/server-access.sh`.
