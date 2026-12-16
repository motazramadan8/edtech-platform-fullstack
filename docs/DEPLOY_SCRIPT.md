# deploy.sh: the server's deploy contract

`scripts/server/deploy.sh` deploys one release on one client server. It is fixed and versioned in this repo.
The control plane installs it on each server with `scripts/server/edtech-ops-setup.sh` (see docs/EDTECH_OPS.md),
and it is the **only** thing the control plane may run there. Decision 2026-12-01: the control plane deploys;
GitHub Actions never touches a server; Claude Code stops at merged + tagged.

## Interface

```
ssh edtech-ops@<server> deploy vX.Y.Z [--dry-run]     # the control plane; stdin = see "Stdin" below
sudo /usr/local/lib/edtech/deploy.sh vX.Y.Z [--dry-run]   # what the edtech-ops dispatcher runs
/usr/local/lib/edtech/deploy.sh vX.Y.Z --below-features-floor   # ROOT SHELL ONLY: the owner overrides the floor
/usr/local/lib/edtech/deploy.sh vX.Y.Z --allow-downgrade        # ROOT SHELL ONLY: the owner overrides the downgrade guard
```

| Input | Contract |
| --- | --- |
| argument 1 | the version, `^v[0-9]+\.[0-9]+\.[0-9]+$` (no leading zeros, at most 32 chars). Pre-release tags are refused. |
| arguments 2–4 | optional, each at most once, in any order: `--dry-run`; `--below-features-floor` and `--allow-downgrade` (both **root shell only**: refused with exit 2 when run through sudo by `edtech-ops`, and the dispatcher never passes them, so the control plane cannot use them; see "Features gate and floor" and "Downgrade guard"). Any other or extra argument: exit 2. |
| stdin | line 1: the registry pull token. With a release key pinned (`/etc/edtech/release_signers`), the signed `release.json` follows, length-prefixed: see **"Stdin"** below. Without one, line 1 is all, read **only** if one of the 3 images is missing locally (30 s timeout). The token is never echoed, logged, written to disk, put in argv or env. |
| `/etc/edtech/deploy.conf` | root-owned, written by the setup script: `APP_DIR`, `BACKUP_DIR` (set by setup’s `--backup-dir` to `/opt/edtech/<slug>/backups` on new servers, also set as the cron `BACKUP_DIR`; Captain keeps the script fallback `/root/backups`), `HEALTH_TIMEOUT` (seconds, default 300; a hand-tuned value from 30 to 3600 survives a setup re-run), `REPORTING_AGENT` (written by `observability-setup.sh`, kept by setup). Who writes which key: SERVER_CONTRACT.md §4.3. Parsed, never sourced. |
| `$APP_DIR/.env` | compose variables; deploy.sh reads `CLIENT_SLUG`, `REGISTRY_HOST`, `REGISTRY_USER` (default the slug), `PUBLIC_API_URL`, `DB_USER`, `DB_NAME`. Parsed, never sourced. |

Nothing else is input: no free-form command, no environment variable (sudo resets the environment).

**By hand (root shell, no panel: the manual fallback).** stdin matters here too. With the images not yet on the server,
a run with an empty stdin (`< /dev/null`, or a terminal left alone for 30 s) ends with exit 11 ("images missing locally
and no valid registry token on stdin"; a token outside `[A-Za-z0-9._~+/=:-]`, 8–4096 chars, ends the same way). Either pipe the pull token without putting it in argv or the shell history
(`read -rs TOKEN; printf '%s\n' "$TOKEN" | /usr/local/lib/edtech/deploy.sh vX.Y.Z; unset TOKEN`), or `docker load`
the three images first; the `images` step then logs "images present locally (loaded): no registry login". Both apply only
without a release key. With one pinned, stdin must carry the signed `release.json` (see "Stdin"), loaded images
or not; a bare token or an empty stdin is refused in `preflight` with exit 4: use the panel instead
(deploy-day rehearsal, 16 Dec, correction C1).

## Stdin

The control plane writes stdin and closes it. Byte-exact framing (the panel adopts exactly this; P10, control plane
design/phase-3.md §5.3, review note 13):

```
<registry token>\n                 line 1, as before P10. May be empty when no pull is needed.
<L>\n                              the byte length of release.json, in decimal ASCII
<exactly L bytes>                  release.json, byte for byte as published (no separator after it)
<S>\n                              the byte length of release.json.sig, in decimal ASCII
<exactly S bytes>                  release.json.sig, byte for byte as published: the armored block
                                   -----BEGIN SSH SIGNATURE----- ... -----END SSH SIGNATURE-----\n
```

- Each line ends with one `\n` (no `\r`). A length is `^[1-9][0-9]{0,6}$`: no sign, no leading zero, no space;
  `1 ≤ L ≤ 1048576`, `1 ≤ S ≤ 16384`. The bytes after a length line are read with `head -c`, so the release file
  needs no escaping and may contain any byte; it is not followed by a newline of the frame (the published
  `release.json` itself ends with `\n`, which is part of its L bytes). Nothing after the signature is read.
- The token line is read with at most 4100 characters and each length line with at most 9, so a mis-framed
  stream is never read whole; an error message reports only how many characters a bad length line had, never its
  content (it could be a token).
- The caller **closes stdin right after the signature**, and sends **no blank line before the token line** (an empty
  first line is an empty token, and the frame then starts at the next line).
- Each read has a 30 s timeout. Fewer bytes than announced, a malformed length line, a missing signature part or a
  signature part that is not an armored SSH signature: **exit 4**, `release_signature: "refused"`.
- **When it is read.** With `/etc/edtech/release_signers` present: the whole frame, in `preflight`, on every real run
  (also a re-run of the running version). With it absent: only line 1, and only when an image must be pulled (as
  before P10); anything after line 1 is ignored.
- **A dry-run** (`--dry-run`) with the key pinned may get the same frame: it verifies it (`verified`, or exit 4 when
  it is bad) and plans the pull by digest. With stdin closed (or only line 1) it reports `not_provided` and plans the
  refusal of the real run, exit 0. Its token line is never used.
- **The old single-line stdin** (token only, or nothing): accepted while no key is pinned (with the WARNING below);
  refused with exit 4 once a key is pinned.

Shell example (the root shell, or a test):

```sh
{ printf '%s\n' "$TOKEN"
  printf '%s\n' "$(wc -c < release.json | tr -d ' ')"; cat release.json
  printf '%s\n' "$(wc -c < release.json.sig | tr -d ' ')"; cat release.json.sig
} | ssh edtech-ops@<server> deploy v1.4.0
```

## Signed releases (P10)

The release workflow signs each `release.json` with the release key (docs/RELEASES.md "Signed release.json") and
publishes `release.json.sig` beside it. Each server pins the public key at `/etc/edtech/release_signers` (root 0644,
`allowed_signers` format, one line `edtech-release namespaces="edtech-release-v1" ssh-ed25519 <base64>`), written by
`edtech-ops-setup.sh` from the repo's `scripts/server/release-signing.pub` (docs/EDTECH_OPS.md).

With the key pinned, `preflight` refuses (**exit 4**, nothing changed) unless all of these hold:

1. stdin carries the frame above;
2. `ssh-keygen -Y verify -f /etc/edtech/release_signers -I edtech-release -n edtech-release-v1 -s <sig> < release.json`
   succeeds (the pinned key, that identity, that namespace);
3. the signed file is well-formed JSON with `"schema": 1`, `"stable": true` and `"version"` **equal to the requested
   `vX.Y.Z`**;
4. it lists **this server's client** (`CLIENT_SLUG` from `.env`) under `images.clients`, and
   `images.backend.digest`, `images.clients.<slug>.frontend.digest` and `.dashboard.digest` are each
   `sha256:<64 hex>` (their `image` names end in `edtech-backend`, `edtech-frontend-<slug>`, `edtech-dashboard-<slug>`).

Then the images are handled **by those digests**: `images` pulls `$REGISTRY_HOST/<repository>@sha256:…` (never the
tag; no login when all 3 digests are already local), `verify_images` reads the labels from the digest references,
and only then points the version tags (`<repository>:vX.Y.Z`, which compose, the health check and the prune use) at
exactly those images, replacing a tag that was pulled or loaded earlier. `verify` requires every container to run
the image ID of the signed digest. The registry (the control plane's mirror) keeps the digests, since it copies by
digest. A `docker load`ed image has no registry digest, so with a key pinned it is pulled again.

- **Pinned servers need the registry.** A `docker load`ed image has no registry digest, so the `docker save | docker
  load` fallback (SERVER_CONTRACT §6, option 2) does not satisfy a pinned server: the images must come from a registry
  that keeps the release's digests.
- **Same-version replay (accepted).** A same-version re-deploy is allowed (owner decision), so an *older signature
  of the same version*, e.g. the `release.json` that build-client later superseded with another client's images, is
  still accepted for that version. It names the same release (same tag, same backend, and this client's own images
  were either the same or absent, in which case it is refused by check 4). Accepted for now; the future fix is a
  signed, monotonic field (a manifest sequence number or `signed_at`) that deploy.sh records per version and never
  lets go backwards.
- The version tags are checked again right before `migrate` and before the switch: if they no longer point at the
  signed digests, exit 11, nothing switched.
- **No override.** There is no flag, over SSH or from the root shell, that skips the signature while the key is
  pinned. Removing `/etc/edtech/release_signers` by hand is the only way back to unsigned deploys (a root decision).
- **Anti-replay:** an older, genuinely signed `release.json` is refused by the downgrade guard (P5) below, a signed
  file for another version by check 3, and one for another client by check 4.
- **The transition (no key pinned yet).** While `/etc/edtech/release_signers` is absent (the real key is not committed
  yet, or setup has not run since), deploy.sh behaves as before P10, prints `WARNING: unsigned release (no release key
  pinned …)` in the preflight output, logs the same to syslog (tag `edtech-deploy`), and reports
  `"release_signature":"not_pinned"`. A file that exists but is not a root-owned regular file without group/other
  write is refused (exit 4).
- deploy.sh's own rollback and recovery use the previous version's local images and tags; they never need a
  signature.

## Downgrade guard (P5)

A requested target **older** than `.deploy/current_version` (compared numerically, `version_lt`) is refused in
`preflight` with **exit 4** and the reason named (`vX is older than the running version vY …`); a dry-run reports the
same. The **same version** is allowed (a re-run: `unchanged` when healthy). This also stops the replay of an older
signed `release.json` (P10).

- **Override, root shell only:** `/usr/local/lib/edtech/deploy.sh vX.Y.Z --allow-downgrade` (a warning in `preflight`).
  Like `--below-features-floor`, it is refused with exit 2 through `edtech-ops`' sudo rule and the dispatcher never
  passes it. With a key pinned the root shell still needs the signed `release.json` of the older version on stdin.
- **Audit:** every override that was needed (this one or `--below-features-floor`) adds one line
  `{"step":"override","status":"warning",…,"output":"root-shell override by <user> (uid 0): …"}` to the output and to
  `deploy-log.jsonl`, and the same text to syslog (tag `edtech-deploy`, `auth.warning`).
- deploy.sh's own automatic rollback and the recovery of an interrupted run never check it (they go back to the
  previous version by design). After a recovery, the requested target is compared again with the version the recovery
  recorded: if it is now older, the run stops there with exit 4 (a `downgrade` line), unless `--allow-downgrade` was
  given from the root shell.

## Steps

Each step prints one JSON line on stdout and appends it to `$APP_DIR/.deploy/deploy-log.jsonl`:

```json
{"step":"backup","status":"ok","start":"2026-12-01T10:00:01.123Z","end":"2026-12-01T10:00:09.456Z","duration_ms":8333,"exit_code":0,"output":"db.dump verified: pg_restore --list 463 entries\nmedia.tgz: 113 files\nbackup: /opt/edtech/example/backups/predeploy-20261201-120001 (52M)"}
```

`status` is `ok`, `failed`, `planned` (dry-run) or `warning` (only the `prune` step: it failed, the deploy did not). `output` is the step's last 1500 characters, control characters
removed. The last line is always the result:

```json
{"step":"result","status":"deployed","version":"v1.1.0","previous":"v1.0.0","exit_code":0,"dry_run":false,"fresh":false,"output":"..."}
```

The `preflight` line (P4, control plane WORKFLOWS.md §5 and design/phase-3.md §5.3) also has the server's file hashes,
so the control plane reads them from a dry-run instead of a human recording them:

```json
{"step":"preflight","status":"ok",…,"output":"…","deploy_sh_sha256":"<64 hex>","compose_sha256":"<64 hex>","release_signature":"verified"}
```

| Field | What is hashed |
| --- | --- |
| `deploy_sh_sha256` | the deploy.sh file bash is running (`BASH_SOURCE`, resolved with `readlink -f`): through the dispatcher, `/usr/local/lib/edtech/deploy.sh`, the file sudo checked against the sudoers digest |
| `compose_sha256` | `$APP_DIR/docker-compose.prod.yml`, the file every compose command uses (not `docker-compose.agent.yml`) |

Each is the file's sha256 as 64 lowercase hex characters, or `""` when it could not be read. Both keys are always on
the preflight line, also when preflight fails: `deploy_sh_sha256` is set first; `compose_sha256` is `""` when preflight
failed before the compose file was found (not root, bad `deploy.conf`, a missing file). No other line has them.

`release_signature` (P10) is always on the preflight line too:

| Value | Meaning |
| --- | --- |
| `not_checked` | preflight failed before the signature check (it comes last, after the downgrade guard) |
| `not_pinned` | no release key on this server (`/etc/edtech/release_signers` absent): unsigned, the output has the WARNING |
| `verified` | the signed `release.json` verified and matches the version and this client; images by digest |
| `not_provided` | dry-run only: a key is pinned and stdin had no signed `release.json`; the real run would refuse |
| `refused` | a key is pinned and the signed `release.json` is missing, malformed, badly signed or for another version or client (exit 4) |

A dry-run's result line also has `"gate"`: `passed`, `blocked`, `error`, `not run: images not local` or
`not run: database not running` (see below), and `"features_gate"`: `passed`, `refused`, `error`, `skipped: target
image has no features gate`, `not run: images not local` or `not run: database not running`.

**`fresh` on the result line (contract: the control panel's fresh-server signal).** Every result line has
`"fresh":true|false`. The panel treats a server as fresh (a first deploy, which also installs the signed features
file) only from `"fresh":true` on a result line with `"dry_run":true` **and** `"exit_code":0`. deploy.sh computes it
at the end of preflight, read-only and before a real run writes any state; it is `true` only when **all** hold:

- no `.deploy/current_version`;
- no `.deploy/in_progress`;
- no `.deploy/history.jsonl`, or one with no non-blank line (every finished or failed switch appends a line:
  `deployed`, `rolled_back`, `rollback_failed`, `failed_no_rollback`, and `updated_images` from the same-version
  image update);
- `docker compose ps -a -q` for this app's compose project (the same files and project as every other compose
  command) lists no container, running, stopped or created; if that command fails, `fresh` is `false`.

Otherwise, and on any run that stops before preflight passes (exit 4 in preflight; exit 2 prints no result line at
all, only an `arguments` line), it is `false`. A real first deploy's result line also says `"fresh":true`, as an audit
of what the server was before it.

`fresh` reads only `.deploy/` under `APP_DIR` and the compose project that `APP_DIR` names, so two deliberate manual
actions can make a used server read `true`, and the panel cannot tell:

- `docker compose down` **without** `-v` plus a hand-deleted `.deploy/`: the containers are gone, but the
  `postgres_data` volume still holds the old release's database, already migrated (and media stays in the
  `backend/media` bind mount under `APP_DIR`);
- `APP_DIR` repointed in `/etc/edtech/deploy.conf` (a setup re-run with another `--app-dir`) to an empty folder
  **with another name**: the compose project is named after the folder, so the old project's containers and volumes
  live on under the old name. (A folder with the same name, `/opt/x` → `/srv/x`, keeps project `x`: the old
  containers are seen, so `fresh` is `false`, but the old `x_postgres_data` volume would be reused.)

Neither happens in normal operation. Starting a server over is irreversible: back up first, then run
`docker compose down -v`, and remove `.deploy/` (including `features_floor` and `history.jsonl`) and
`backend/media` together. Never repoint `APP_DIR` on a server that has run a release.

**`previous` on the result line.** On a dry-run with `exit_code` 0, `previous` is `.deploy/current_version`, or `none`
when that file is missing or empty. deploy.sh sets it after preflight, the lock and any recovery, just before the
dry-run branch (the dry-run outcomes 13, 15 and 12 carry it too); this ordering is pinned in `scripts/server/tests/run.sh`.

> **Warning: `"previous":"none"` is NOT a freshness signal.** It means only "no `current_version`", and a release can
> be running without one:
>
> - **A.** a first deploy interrupted after the switch: `in_progress` names the target with an empty previous; a
>   dry-run skips the recovery (only a `planned recover` line hints at it) and ends with exit 0 and `none`;
> - **B.** a first deploy that failed after the switch (`failed_no_rollback`, exit 21): containers run on a migrated
>   database, `current_version` was never written and only `history.jsonl` records it; a later dry-run ends with
>   exit 0 and `none`, with no hint. A real-run recovery of A with no previous version ends the same way.
>
> On a non-zero exit `previous` means nothing either way: preflight refusals (exit 4: a downgrade, a corrupt
> `current_version`, a signature refusal) and the lock (exit 3) print `none` whatever the server runs (pinned: a
> dry-run of a downgrade while v1.0.4 runs ends with exit 4 and `"previous":"none"`), while a downgrade refused after
> a recovery carries the running version. Use `fresh`.

A `current_version` that is not empty but holds no `v`, digit or dot (which `read_state` would read as "no release")
is corrupt: preflight exit 4, like any other corrupt state file. The same holds for `features_floor`: read as "" it
would mean "no floor" and lift the guard against releases that run every module without a signed key.

| # | Step | What it does | On failure |
| --- | --- | --- | --- |
| 1 | `preflight` | root, config, files (`docker-compose.prod.yml`, `.env`, `backend/.env.prod`, client config), docker + compose, **Docker Compose ≥ 2.17.0** (`docker compose version --short`; `up --wait-timeout` needs it), **no `PLATFORM_VERSION` line in `.env`** (also `export PLATFORM_VERSION=`), `compose config` for the target, state files, **the requested target not below `.deploy/features_floor`** (unless `--below-features-floor` from the root shell), **not older than `.deploy/current_version`** (unless `--allow-downgrade` from the root shell; "Downgrade guard"), and last, with a release key pinned, **the signed `release.json` from stdin** ("Signed releases"). Its line carries `deploy_sh_sha256`, `compose_sha256` and `release_signature` (above) | exit 4 |
| — | lock | `flock` on `$APP_DIR/.deploy/deploy.lock`, non-blocking | exit 3 |
| 2 | `images` | the 3 images (`edtech-backend`, `edtech-frontend-<slug>`, `edtech-dashboard-<slug>` at the version; signed: at the signed digests) present locally → no login. Else: the token (stdin line 1), `docker login --password-stdin` into a throwaway `DOCKER_CONFIG` in RAM (`/dev/shm`), pull, `docker logout`, directory removed. The EXIT trap logs out again whatever happens. | exit 11 |
| 3 | `verify_images` | labels: version = target, client = `CLIENT_SLUG`, API origin = `PUBLIC_API_URL` (when set). Signed: read from the digest references, then the version tags are pointed at them | exit 11 |
| 3b | `features_trust` | the key-trust guard (P-ROT.md §4.6, owner Q5): once a signed key rotation happened on this server (`/etc/edtech/features/rotated` or `/var/lib/edtech/features/rotated` exists), the NEW backend image must carry `io.edtech.features-trust=1`. Without a rotation it passes (`not required`). See "Key-trust guard" | exit 15 |
| 4 | `backup` | `predeploy-<stamp>` in `BACKUP_DIR` (700, files 600): `db.dump` (pg_dump custom format) **verified with `pg_restore --list`**, `media.tgz` (verified readable), `.env`, `.env.prod`, `client-config.json`, the compose file, `previous_version`, `target_version`; `LATEST` points to it. Same folder pattern as the runbook, so `deploy/backup.sh` keeps the newest 3 (the nightly `deploy/backup.sh` reads the running version from `.deploy/current_version`, SERVER_CONTRACT §9.2). After the image steps (a refused or unavailable release leaves no extra backup), before the first step that can recreate a container. A redeploy of the running version (unhealthy stack) takes it first instead, before `verify_images` re-points that version's tags. Pulled images stay on disk after an exit 10 (prune runs only after a healthy deploy): count them when checking space. | exit 10 |
| 5 | `dependencies` | `up -d --wait pgdb redis` (no-op when already running unchanged) | exit 12 |
| 6 | `check_deploy` | one-off container of the NEW backend image: `manage.py check --deploy --fail-level ERROR` | exit 12 |
| 7 | `migration_gate` | one-off NEW image: `manage.py release_gate`, expand/contract policy on the pending migrations (docs/MIGRATION_POLICY.md). Blocked → **abort before the switch** | exit 13 |
| 7b | `features_gate` | only when the NEW backend image has the label `io.edtech.features-gate=1` (else a `skipped` line): one-off NEW image, `manage.py features_gate --current <running version>`, read-only. Refuses when this release **newly** gates a module that has data on this server and the signed flags file does not cover it (see "Features gate and floor") | exit 15 |
| 8 | `migrate` | one-off NEW image: `manage.py migrate --noinput` (the previous release keeps serving: the migrations are compatible with it) | exit 14 |
| 9 | `switch` | writes `.deploy/in_progress` (see "Interruptions"), then `docker compose up -d` with `PLATFORM_VERSION=<target>` (pgdb/redis not recreated) | rollback |
| 10 | `verify` | every container running and healthy on the target images, and the detailed `/api/health/` (from inside the container) says `"status": "ok"` and `"version": "<target>"`, within `HEALTH_TIMEOUT` | rollback |
| 11 | state | `.deploy/current_version` = target, `.deploy/previous_version` = the one before, a line in `.deploy/history.jsonl`; `.deploy/in_progress` removed; `.deploy/features_floor` raised when the target gates modules (see below) | |
| 12 | `prune` | **last, only after a healthy deploy**: for the 3 repositories (`edtech-backend`, `edtech-frontend-<slug>`, `edtech-dashboard-<slug>` under `REGISTRY_HOST`), every tag other than `current_version` and `previous_version` is removed with `docker image rm <repo>:<tag>`. No global `docker image prune`: other images (postgres, redis, …) are never listed, so never touched | **never fatal**: status `warning`, exit code stays 0, no rollback; the result says `warning: image prune failed, see step prune` |
| R | `rollback`, `rollback_verify` | `up -d` with the previous version, then the same verification for it. **Never a database restore.** | exit 20 if healthy, else 21 |

| — | `recover`, `recover_verify`, `rollback`, `rollback_verify` | only when `.deploy/in_progress` exists (an earlier run was interrupted after its switch): see "Interruptions" | 20 / 21, or continue |

A re-run of the version already running is safe: if it is healthy, the result is `unchanged` (exit 0, no backup,
no token read). If it is not healthy, the deploy runs again and rolls back to the version before on failure.

`--dry-run` runs `preflight` and prints every remaining step as `planned`, including whether a registry login
would be needed. It also runs the **migration gate** when it can do so without changing anything:

- the 3 target images are already on the server **and** the database is running: `manage.py release_gate` runs
  in a one-off container of the new image (`compose run --rm --no-deps`, removed right after; the gate only
  reads). Its step line is a real `migration_gate` line (`ok` or `failed`, the gate's JSON with the pending
  migrations as output). Blocked → the dry-run stops there with **exit 13**; the gate itself fails → exit 12;
  passed → the plan continues, exit 0;
- an image is missing: **no pull** (no token is read, nothing is downloaded); the step is `planned` with
  "gate not run: images not local", exit 0. Same for a database that is not running ("gate not run: database
  not running", e.g. a first install).

A dry-run **keeps nothing**: no directory, backup, log line, state change, pull, or container left behind (the
gate's one-off container is removed). It is not a guarantee: the real run repeats every check, the gate
included, right before migrating.

## Same version, new signed images (GAP 8b)

A verified single-client rebuild (build-client.yml) republishes the signed `release.json` of a version with that
client's `frontend`/`dashboard` digests changed. When the owner accepts it, the panel sends the new signed pair on
the next deploy of that version. A server that already runs that version must then take the new images, so the run
is not `unchanged`. This happens only with the release key pinned (a verified `release.json`: the digests are the
reference). Unsigned servers keep the plain re-run.

When the requested version equals `.deploy/current_version`, deploy.sh compares, without pulling, the image of every
running `django`, `worker`, `frontend` and `dashboard` container with the signed digests. A digest that is not local
counts as different:

- **All the same:** the plain re-run, `unchanged` (exit 0) when healthy.
- **A service not running, or `django` and `worker` on different images:** not this case. The plain re-run
  checks health and re-deploys the version when it is unhealthy.
- **Something differs, the stack is whole:** first `verify` (the running images must be healthy; if they are not,
  the normal re-deploy of the version runs instead), then:

| Step | What | On failure |
| --- | --- | --- |
| `images` | pull by digest (token line, RAM-only login, logout), skipped when all 3 are local | exit 11 |
| `same_version_check` | the signed **backend** must be the image `django`/`worker` run: a release's backend is fixed by its version. The output names the old → new frontend/dashboard images and what is recreated | **exit 11, nothing changed** |
| `verify_images` | labels (version, client, API origin) from the signed digests, then the version tags point at them | exit 11 |
| `update_images` | `up -d --no-deps --no-build --pull never` for the changed services only (`frontend`, `dashboard` or both) | rollback |
| `verify` | as any deploy: every container healthy on the signed images, health reports the version | rollback |
| `rollback`, `rollback_verify` | the version tags back on the images that ran before, those services recreated again, checked healthy on them | exit 20 if healthy, else 21 |

There is no backup, migration gate, migrate, features gate, switch of the backend, state change or prune. The old
images stay on the server untagged, so a manual rollback is possible; `docker image prune` clears them later.
No `.deploy/in_progress` is written (nothing about the version changes). If a run is killed anyway, the next deploy of
the same signed release compares the running images again: it updates what still differs, or is `unchanged`, or
re-deploys the version when the stack is not healthy.
The result line carries `"changed_services"`, a JSON array of `"frontend"`/`"dashboard"`:

```json
{"step":"result","status":"updated_images","version":"v1.3.0","previous":"v1.2.0","exit_code":0,"dry_run":false,"fresh":false,"changed_services":["frontend"],"output":"..."}
```

- `updated_images`, exit 0: the new images run and are healthy. `history.jsonl` gets
  `{"result":"updated_images","services":[...]}`.
- `rolled_back`, exit 20 (with `changed_services`): the new images failed; the previous ones run again, healthy.
- `rollback_failed`, exit 21: a human decides.
- `aborted`, exit 11 at `same_version_check`: the signed backend is another image. Nothing changed.
- `unchanged`, exit 0, **no** `changed_services`: nothing differed, or (after the pull) only the backend was missing
  locally and it is the running one.

**Dry-run:** the same decision without a pull. When something differs, the result line (`dry-run`, exit 0) carries
`changed_services`, and the plan lists `verify`, `same_version_check`, `verify_images`, `update_images`, `verify`,
`rollback`, with no `unchanged` line. A signed backend that is local and differs ends the dry-run with exit 11 (a
failed `same_version_check` line). A signed backend that is not local is checked by the real run after the pull. The
panel's precheck can show "images will change: frontend, dashboard" from `changed_services` on a dry-run result
line with exit 0.

## Key-trust guard (P-ROT)

After a signed key rotation (FEATURES_INSTALL.md "Key rotation"), the runtime must read the trust files
`/etc/edtech/features/{trusted_key.pub,rotated}`. A release built before P-ROT reads only `FEATURES_PUBLIC_KEY` and
has no `io.edtech.features-trust=1` label: deploying it would mean every features file signed by the new key is
refused (every feature OFF), and a re-trust of whatever the env says. So step 3b refuses such a target with **exit 15,
nothing changed** (no backup, no migrate, no switch), and a dry-run with the images local reports
the same. Without the images local, a dry-run lists the step as `planned`.

- There is **no override flag**: unlike the features floor, a root-shell `--below-features-floor`-style escape would
  only switch every gated feature OFF. The owner deploys a release built with P-ROT instead.
- deploy.sh's own rollback and recovery never run this step: the release that was running when the rotation happened
  passed the installer's `runtime_too_old` pre-flight, so it reads the trust files.
- A re-run of the running version (`unchanged`) does not run it either.

## Features gate and floor

From the release that ships it, the backend image carries the label `io.edtech.features-gate=1` and the command
`manage.py features_gate` (docs/design/all-modules-behind-flags.md §5.2). It reads, never writes: the live flags file
(`/run/edtech/features/features.json`, verified as the running app does), the accepted version in the database, and
whether each module's own tables (`backend/core/modules.py`) hold a row.

- **When it refuses (exit 15, nothing changed):** only for a key the target image **newly** gates (its catalog's
  `gated_since` is later than the running version) whose module already has data on this server, when the file is
  missing, invalid (signature, client, version, format, expired or in its grace period), does not enable the key, or
  expires in under 10 days. The output names each key and the reason.
- **When it passes:** a first install (no running version), a release that gates nothing new (a hotfix), a newly
  gated key with no data here (the module simply starts OFF), keys gated in an earlier release, or a file that
  covers every newly gated key with data. It prints the file's state either way.
- **Dry-run:** runs it under the same conditions as the migration gate (images local and database running); a refusal
  ends the dry-run with exit 15.
- **Older targets** (no label, e.g. a rollback to a release before the gate) skip it, so rollback stays possible.
- **The image guards itself too:** `check --deploy` (step 6, exit 12) errors (`features.E001`) when a key's
  `gated_since` is the image's own version, its module has data, and the file does not cover it. So a forgotten
  install of this `deploy.sh` cannot break a server; re-deploying that release later is refused the same way until a
  valid file is installed (the server stays on its current release).

**Features floor.** After a healthy deploy of a release whose catalog gates any key, `.deploy/features_floor`
records the first release that gates one (it only ever rises). From then on, a run whose **requested** target is
below it is refused in preflight (exit 4): an older release would run every module without a signed key. The
floor never applies to `deploy.sh`'s own automatic rollback or to the recovery of an interrupted run. The owner may
override it only from the root shell: `/usr/local/lib/edtech/deploy.sh vX.Y.Z --below-features-floor` (a warning
line in `preflight`; the floor stays). The control plane cannot: its dispatcher accepts only
`deploy vX.Y.Z [--dry-run]`, and `deploy.sh` refuses the flag when run through `edtech-ops`' sudo rule.

**Not the same as the flags-file floor.** `.deploy/features_floor` is about *releases*. The *flags file's* version
floor, `/var/lib/edtech/features/floor`, belongs to `features install` (`scripts/server/features-install.sh`,
[FEATURES_INSTALL.md](FEATURES_INSTALL.md)). That installer verifies a signed flags file inside the deployed backend
image and installs it under the same `deploy.lock`, so a file is never replaced while a deploy runs. `deploy.sh`
never writes the flags file.

## Exit codes

| Code | Meaning | Running version afterwards |
| --- | --- | --- |
| 0 | deployed, or already running and healthy (`unchanged`), or the same version's new signed frontend/dashboard images running and healthy (`updated_images`), or dry-run ok (gate passed or not run) | target (or unchanged) |
| 2 | bad arguments | unchanged |
| 3 | another deploy is running | unchanged |
| 4 | preflight failed (config, files, docker, compose, Compose older than 2.17.0, `PLATFORM_VERSION` in `.env`, requested target below `.deploy/features_floor`, requested target older than `.deploy/current_version`, a release key pinned and the signed `release.json` missing, malformed, badly signed, or for another version or client) | unchanged |
| 10 | backup failed | unchanged |
| 11 | images missing/unpullable, no or wrong token, or wrong labels; or a signed `release.json` of the running version that lists another backend image (`same_version_check`) | unchanged |
| 12 | database/Redis not healthy, `check --deploy` failed, or the gate errored (also in a dry-run) | unchanged |
| 13 | migration gate: a pending migration is `incompatible` or `unreviewed` (a dry-run reports the same when its gate ran) | unchanged, nothing migrated |
| 14 | `migrate` failed | unchanged images; some compatible migrations may be applied |
| 15 | features gate: this release newly gates a module that has data here and the signed flags file does not cover it; or the key-trust guard (`features_trust`): a key rotation happened here and the target backend image lacks `io.edtech.features-trust=1` (a dry-run reports the same when the step ran) | unchanged, nothing migrated |
| 20 | failed after the switch; rolled back to the previous version, which is healthy (same-version image update: back on the images that ran before) | previous |
| 21 | failed after the switch; rollback failed or there was no previous version: **a human decides** | unknown, check |
| 130 | interrupted by SIGINT/SIGTERM (or SIGHUP before the switch). If it happened after the switch, `.deploy/in_progress` is left and the next run finishes it first | unchanged before the switch; after it, see "Interruptions" |

The database is never restored automatically. After 14, 20 or 21 the latest pre-deploy backup is in
`$BACKUP_DIR/LATEST`; restoring it is the owner's decision (runbook §5).

## Interruptions

The SSH session that runs `deploy.sh` can drop at any time. Before the switch that is harmless: the script stops
at the next step boundary (a closed stdout ends it with SIGPIPE, a terminal hangup with exit 130), nothing is
switched, and each step line is already in `deploy-log.jsonl` (the file is written before stdout).

From the switch until the verification or the rollback has a result, the script must not stop half-way:

- **A lost session does not stop it.** SIGHUP is ignored (also by the `docker compose` it runs) and SIGPIPE is
  caught: when stdout is gone, the script keeps going and writes its step and result lines to
  `.deploy/deploy-log.jsonl` only.
- **What the control plane does after a lost session.** It can only run `deploy vX.Y.Z [--dry-run]` and never
  reads files on the server. After exit 130, or when the output has no `result` line, it re-runs
  `deploy <target>` and reads that run's JSON output and exit code. Exit 3 means the earlier run is still
  finishing (it holds the lock): wait and re-run. If the earlier run had already finished with a rollback, the
  re-run is a new attempt at the target (another switch, normally ending the same way); `deploy <target>
  --dry-run` first shows `unchanged` when the target is already running and `recover` when a switch is
  unfinished, without changing anything. A human on the server may also read `deploy-log.jsonl`,
  `current_version` and `history.jsonl`.
- **A marker records the unfinished switch.** Before each `up -d` (the switch, or the rollback's) the script writes
  `.deploy/in_progress` (`target`, `previous`, `backup`, `phase` = `switch` or `rollback`, `at`) and removes it
  once there is a result. Only a run that was killed anyway (SIGKILL, SIGTERM, power loss) leaves it.
- **The next run finishes it first**, under the same lock, before anything else (a dry-run only reports it as
  `recover`): phase `switch` → verify the target; healthy → record it (`current_version`, `history.jsonl` with
  `"recovered": true`); not healthy → roll back to `previous` and verify (no previous version: exit 21). Phase
  `rollback` → redo the rollback and verify. Then:
  - the rollback failed → exit 21, a human decides;
  - the run asked for the same version that was rolled back → exit 20;
  - otherwise the requested deploy continues as a normal run (a version already running and healthy → `unchanged`).
  It never starts a second switch on top of an unfinished one, and never restores the database. A marker that
  does not parse → exit 4, a human decides.
- While the interrupted run is still alive (it keeps going without its session), it holds the lock: a new run gets
  exit 3; wait and re-run.

## Files on the server

| Path | Owner / mode | Content |
| --- | --- | --- |
| `/usr/local/lib/edtech/deploy.sh` | root 0755 | this script (sudoers pins its sha256) |
| `/etc/edtech/deploy.conf` | root 0600 | `APP_DIR`, `BACKUP_DIR`, `HEALTH_TIMEOUT` |
| `/etc/edtech/release_signers` | root 0644 | the pinned release key (P10), only once `scripts/server/release-signing.pub` exists and setup ran; absent = unsigned releases with a WARNING |
| `$APP_DIR/.deploy/` | root 0700 | `current_version`, `previous_version`, `history.jsonl`, `deploy-log.jsonl`, `deploy.lock`; `in_progress` only while a switch is unfinished; `features_floor` once a release that gates modules has been deployed |
| `$BACKUP_DIR/predeploy-<stamp>/` | root 0700 | the verified backup of each deploy |
| `/var/lib/edtech/features/floor` | root 0600 | not deploy.sh's: the flags-file version floor of `features install` ([FEATURES_INSTALL.md](FEATURES_INSTALL.md)) |

Running compose by hand on such a server:
`cd $APP_DIR && PLATFORM_VERSION=$(cat .deploy/current_version) docker compose -f docker-compose.prod.yml ps`.

## Tests

`scripts/server/tests/run.sh` (Docker, about 35 minutes, everything in throwaway containers). It runs an
Ubuntu 24.04 "server" with its own Docker daemon, sshd, sudo and syslog, plus a registry with password auth. It
covers: success, failed health → automatic rollback, unreviewed migration → abort before the switch, bad
arguments rejected (over SSH and directly), dry-run keeps nothing (gate run with local images, blocked by the test migration with exit 13, not run without images and nothing pulled), idempotent re-run, lock, the preflight hashes (`deploy_sh_sha256`, `compose_sha256`) equal to `sha256sum` of the installed files, also on a failed preflight, the docker-load
fallback with no token, logout on every failure, and the token never appearing in the process list, process
environments, any file, image history, container config or deploy output. Interruptions: a dropped SSH session
during migrate, right after `up -d`, during the health wait and during the rollback; SIGHUP after `up -d`; SIGTERM
during the health wait and SIGKILL after `up -d` and during the rollback, each followed by a re-run that recovers. Features (test
images whose catalog gates `exams`, no flags file signed): the gate passes a release that gates nothing (dry-run
included); with exam data and no file, an image gating since its own version is refused at `check_deploy` (12) and
one gating since an earlier version at `features_gate` (15, also as a dry-run and with an invalid file), nothing
switched; with no exam data a gating release deploys and records the floor; a lower target is then refused (4, also
as a dry-run), the flag is refused over SSH (126) and through edtech-ops' sudo (2), and a root-shell override
deploys while the floor stays. Key trust: after a rotation, a target without `io.edtech.features-trust=1` is refused
at `features_trust` (15, also as a dry-run, no migrate, no switch) and a labelled one passes. Downgrade guard (P5):
an older target refused over SSH (4, also as a dry-run), the same version allowed, `--allow-downgrade` refused over
SSH (126) and through edtech-ops' sudo (2), and from the root shell it deploys with the `override` line in
`deploy-log.jsonl` and syslog. Signed releases (P10, throwaway keys made in the run): with no key pinned an unsigned
deploy (old single-line stdin) works with the WARNING; setup pins the key from `release-signing.pub` (root 0644, the
allowed_signers line, idempotent, kept when the file is gone); with the key pinned: token-only and empty stdin, no
signature, eight malformed length lines, a length longer than the data, a bad signature length, a tampered file,
another key, another namespace, another version and an unlisted client are each refused (4, nothing pulled); a
dry-run reports `not_provided`, `verified` or refuses; a signed digest of another release's image is refused at
`verify_images` (11, no tag moved); a good signed release deploys with every container on the signed digests; the
same version again is `unchanged`. A signed release of the same version with new frontend/dashboard digests updates
only those (dry-run first: `changed_services`, nothing pulled; then `updated_images` with no backup, migrate or
switch, django and worker untouched). The same rebuild again is `unchanged`. Another signed backend is refused (11,
also as a dry-run). A rebuild whose frontend fails health goes back to the images that ran before (20). The replay of an older signed file is refused (4, also as a dry-run); the root
override deploys it with the signed file and is audited, and without a signed file even the root shell is refused;
a signed broken release rolls back (20). It also tests the edtech-ops user (docs/EDTECH_OPS.md) and `features install`
([FEATURES_INSTALL.md](FEATURES_INSTALL.md) "Tests").
