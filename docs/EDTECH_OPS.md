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
 "sha256":{"setup":"<hex>","deploy":"<hex>","dispatch":"<hex>","features_install":"<hex>","report_token_install":"<hex>"}}
```

| Field | Values |
| --- | --- |
| `status`, `exit_code` | `ok` with 0; `failed` with 1 (refused or failed: `reason` says why: the refusal text also on stderr, or "a setup step failed at line N" for an unexpected failure) or 2 (an unknown argument) |
| `changed` | how many files or settings this run changed (0 on an idempotent re-run) |
| `floor` | the features installer floor: `created` (this run), `present` (already there), `failed` (the run fails; FEATURES_INSTALL.md), `not_run` (the script stopped before that step) |
| `release_key` | `pinned` when `/etc/edtech/release_signers` holds a key, else `not_pinned` |
| `sha256` | the files installed under `/usr/local/lib/edtech/` as they are after the run (`null` when missing) and the script itself; compare them with `server_scripts` |

A caller treats a missing or unparsable last line as a failure.

## What it sets up

| Item | Setting | Why |
| --- | --- | --- |
| user `edtech-ops` | system user, password field `*` (no password can ever match; not `!`, which some sshd setups treat as locked), no extra groups | no password anywhere; never in `docker` or `sudo` |
| login shell | `/usr/local/lib/edtech/edtech-ops-dispatch` | even `su edtech-ops` or a session without a command only reaches the dispatcher |
| `~edtech-ops/.ssh/authorized_keys` | root-owned 0644, one line: `restrict,command="/usr/local/lib/edtech/edtech-ops-dispatch"[,from="<cp-ip>"] <key>` | `restrict` = no pty, no port/agent/X11 forwarding, no `~/.ssh/rc`; the key can only start the dispatcher; the user cannot edit the file |
| `/etc/ssh/sshd_config.d/60-edtech-ops.conf` | `Match User edtech-ops`: publickey only, `PermitTTY no`, no TCP/stream/agent/X11 forwarding, no tunnel, `ForceCommand` = the dispatcher | the same limits again at the sshd level, independent of the key line; also covers sftp/scp subsystems |
| `/etc/sudoers.d/60-edtech-ops` | `edtech-ops ALL=(root) NOPASSWD: sha256:<digest> /usr/local/lib/edtech/deploy.sh`, `… sha256:<digest> /usr/local/lib/edtech/report-token-install.sh ""` (no arguments), `… features-install.sh ""` and `… features-install.sh rotate` (exactly that one argument) | the privileged actions, see below |
| `/usr/local/lib/edtech/` | root-owned 0755: `deploy.sh`, `edtech-ops-dispatch`, `report-token-install.sh`, `features-install.sh`; root-owned **0700**: `features-trust-reset.sh` (the break-glass, in no sudoers rule) | edtech-ops cannot change what it runs, and cannot run the break-glass at all |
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

**`report-token install`** (exactly; observability A4) is the only other command. The dispatcher `exec`s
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

## How deploy.sh gets root: a pinned sudoers rule, not the docker group

**Chosen: a sudoers drop-in.** It lets `edtech-ops` run exactly three root-owned files as root, with no password:
`/usr/local/lib/edtech/deploy.sh`, and the two installers `report-token-install.sh` and `features-install.sh` (these
two with no argument at all, and `features-install.sh` also with exactly `rotate`). Each rule pins its file's sha256: if a file changes, sudo refuses to run it until the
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
  over SSH (126).
