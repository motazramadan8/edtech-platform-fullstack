# features install: the verifying installer for the signed flags file

The control plane delivers a client's signed flags file (FEATURE_ENTITLEMENTS.md) with

```bash
ssh edtech-ops@<server> features install < features.json
```

The file goes on stdin. Nothing else is accepted. This page is the server side of control-plane design
`docs/design/phase-3.md` §3.6 (decision 28).

- Script: `scripts/server/features-install.sh`, installed root-owned as
  `/usr/local/lib/edtech/features-install.sh` by `edtech-ops-setup.sh`.
- Path: `edtech-ops-dispatch` → `sudo -n`. The sudoers rule pins the script's sha256 and allows no argument (`""`).

## What it checks, in order

The installer **verifies before it installs**. Every refusal leaves `features.json` and the floor exactly as they
were.

1. stdin: 1 to 65 536 bytes. It reads at most 65 537 bytes, with a 120 s timeout.
2. The configuration:
   - `APP_DIR` from `/etc/edtech/deploy.conf`;
   - `CLIENT_SLUG` and `REGISTRY_HOST` from `$APP_DIR/.env`;
   - `FEATURES_PUBLIC_KEY` from `$APP_DIR/backend/.env.prod`. Only that line is read; no other value of the file is
     touched or printed. **It must be a plain `FEATURES_PUBLIC_KEY=<key>` line**: no `export`, no spaces around
     `=` (surrounding quotes are allowed). If there are several, the last one counts, as in `deploy.sh`. A key the
     installer cannot read gives `bad_public_key` (exit 5).

   If `FEATURES_DIR` is set in `.env`, it must be `/etc/edtech/features`, the folder the containers mount.
   Otherwise the install would land where the runtime never looks.

   Every file the installer trusts must be owned by uid 0, must not be a symlink, and must have no group or other
   write bit; otherwise it refuses with `config` (exit 4). That covers `deploy.conf`, `APP_DIR`, `backend/`,
   `.env`, `backend/.env.prod`, the compose file, `.deploy/` and `.deploy/current_version`.
3. The deploy lock (`$APP_DIR/.deploy/deploy.lock`, 120 s), the same lock `deploy.sh` and `report-token-install.sh`
   take. An install never overlaps a deploy. A symlinked lock file is refused (`config`).
   `current_version` must hold exactly one `vX.Y.Z` on its first line.
4. The verifier image (below).
5. The installed file, the suspended marker and the floor (below).
6. Inside the image, `core/feature_verify.py`:
   - the envelope;
   - the Ed25519 signature against `FEATURES_PUBLIC_KEY`;
   - `client` equal to `CLIENT_SLUG`;
   - `version ≥ 1`;
   - `issued_at < expires_at`;
   - not expired;
   - `issued_at` at most 300 s in the future;
   - `version ≥ floor`. An **equal** version is accepted only when the file is byte-identical (same sha256) to the
     installed file. Then the result is `unchanged`, nothing is written, and a retry after a lost result is safe.
7. Install (below), then raise the floor.

## Where verification runs (owner decision Q6)

Verification runs **inside the deployed backend image**, with no network and a read-only root filesystem:

```text
docker run --rm -i --name edtech-features-verify-<pid>-<n> --pull never --network none --read-only \
  --cap-drop ALL --security-opt no-new-privileges --user 65534:65534 --pids-limit 64 --memory 256m --ipc none \
  --log-driver none --entrypoint python -w /app <sha256:image id> -m core.feature_verify <mode> --opt=value ...
```

Every option is passed in `--opt=value` form. A base64url key starts with `-` about once in 64, and in the
two-word form argparse would read it as an option. A run that exceeds 120 s is killed, and its named container is
removed. If the Docker daemon is not reachable, the installer refuses with `verifier_unavailable` (exit 41).

The client server needs no Python package of its own. The verifier is the same `core/feature_file.py` code the
runtime uses.

**How the image is chosen.** The script resolves it; the caller never names it. Steps:

1. `.deploy/current_version` must hold a `vX.Y.Z`, and `.deploy/in_progress` must not exist (no unfinished switch).
2. The script looks up `$REGISTRY_HOST/edtech-backend:<that version>` locally and takes its **image ID**
   (`sha256:…`, the digest of the image's config). The image is run by that ID, so a tag moved after the lookup
   changes nothing.
3. Every running `django` container of the stack (`docker compose ps -q django`; one-off `run` containers are not
   counted) must run exactly that image ID. A container on another image (a hand-run `up`, a half-finished state)
   refuses (`no_verifier_image`). A stopped stack is not a refusal: the image of `current_version` is used.
4. The image must carry the label `io.edtech.features-verify=1` (`docker/backend/Dockerfile.prod`). An older image
   that has no verifier refuses (`verifier_unavailable`).

The image ID was chosen over the RepoDigest on purpose. A RepoDigest is the registry manifest's digest, and it
exists only for pulled images: images loaded with `docker load`, or built on the server, have none. The image ID
exists for every local image and is what the running containers are pinned to. On a pulled image, the RepoDigest
names the same content.

## The floor

The floor is the highest of:

- `/var/lib/edtech/features/floor`: `root:root 0600`, in a `root 0700` folder that is never mounted into a container.
  It holds one whole number;
- the installed `features.json`'s version, **if its signature verifies for this client**, even when it is expired.
  A junk, unsigned, wrongly signed or other-client file counts as 0. It never lowers the floor;
- the suspended marker `/etc/edtech/features/suspended` (phase-3 §4.3), which holds a version.
  **Nothing writes the marker yet**: the suspension PR adds it. Absent means 0. A marker that is present but is not
  a root-owned regular file with a whole number refuses (`marker_unreadable`).

**The floor file always exists on a server that can receive a file.** `edtech-ops-setup.sh` runs
`features-install.sh --init-floor` (root shell only) as its last step:

- **First time on the server** (`/var/lib/edtech/features` does not exist): it writes the floor.
  - A new server gets 0.
  - A server set up before the installer existed gets the highest of the verified installed file and the marker,
    or 0. Verifying an installed file needs the verifier image, as above. If it cannot be resolved, nothing is
    written and setup fails at the end, after every other step is done.
- **Afterwards**: it only reports `exists`. A floor file that was removed or damaged is **never recreated**, neither
  by the installer nor by setup. Setup then fails at the end, loudly.

**A missing or unreadable floor file refuses every install.** The result names the other sources' highest version
(critical; also in syslog at `auth.crit`). Unreadable means any of: not a regular file, a symlink, not root-owned,
not a whole number, above 2^63-1 (9223372036854775807), a floor folder that is not a `root 0700` directory (or is a
symlink), or a `/var/lib/edtech` that is not root-owned without group/other write. The same rules apply to the
suspended marker (`marker_unreadable`).

To restore it by hand, an Owner in the root shell writes a value **at least** that version. Use the last version
the control plane delivered if it is higher:

```bash
install -d -o root -g root -m 0700 /var/lib/edtech/features
umask 077; printf '%s\n' <version> > /var/lib/edtech/features/floor.new
chown root:root /var/lib/edtech/features/floor.new && mv /var/lib/edtech/features/floor.new /var/lib/edtech/features/floor
```

## Install

1. A temp file is created in `/etc/edtech/features/` (`mktemp`, created exclusively). It gets the candidate bytes,
   `root:root 0644`, an fsync, and a byte comparison.
2. It is `rename`d over `features.json`.
3. The folder is fsynced.

**Symlinks are never followed.** The installer refuses (`unsafe_path`) when `/etc/edtech/features` or
`features.json` is a symlink or not what it should be. A missing `/etc/edtech/features` is created
`root:root 0755`.

**The floor is raised after the file is in place.** It is written atomically in the same way: a temp file,
`0600`, fsync, rename, then the folder is fsynced. If that write fails, the result is `installed` with exit 7. The
new version still counts through the installed file.

## Result line and exit codes

One JSON line on stdout:

```json
{"step":"features","status":"installed","version":101,"sha256":"<hex>","reason":null,"exit_code":0}
```

- `status` is `installed`, `unchanged` or `refused`.
- `version` is the candidate's version once it verified, otherwise `null`.
- `sha256` is the candidate's sha256 (`null` before it was read).
- An optional `detail` field is fixed text, with no input echoed.
- `--init-floor` prints `{"step":"features-floor","status":"created"|"exists"|"refused","floor":N,...}`.

| Exit | `reason` | Meaning |
| --- | --- | --- |
| 0 | `null` | `installed`, or `unchanged` (the identical file is already installed) |
| 2 | `usage` | an argument was given, or the script was not run as root (`--init-floor` through sudo too) |
| 3 | `busy` | the deploy lock was held for 120 s |
| 4 | `config` | `deploy.conf`, `.env`, `.env.prod` or the compose file is missing or invalid; `FEATURES_DIR` is not `/etc/edtech/features`; a trusted path (above) is not root-owned, is a symlink or is group/other-writable; the lock file is a symlink |
| 5 | `bad_public_key` | `FEATURES_PUBLIC_KEY` is missing, malformed or not a valid Ed25519 key |
| 6 | `install_failed` | the file (or, with `--init-floor`, the floor) could not be written; nothing changed |
| 7 | `floor_update_failed` | the file is installed (or unchanged) but the floor file could not be raised (`status` says which) |
| 8 | `no_input` | nothing on stdin |
| 10 | `too_large` | more than 65 536 bytes |
| 11 | `bad_json` | not UTF-8 JSON |
| 12 | `bad_format` | not an `edtech-features/1` envelope |
| 13 | `unsigned` | no `payload` / `signature` |
| 14 | `bad_encoding` | `payload` or `signature` is not base64url |
| 15 | `bad_signature` | the signature does not verify with `FEATURES_PUBLIC_KEY` |
| 16 | `bad_payload` | the payload is malformed, `version < 1`, or `issued_at ≥ expires_at` |
| 17 | `wrong_client` | signed for another client |
| 18 | `not_yet_valid` | `issued_at` more than 300 s in the future |
| 19 | `expired` | past `expires_at` |
| 20 | `older_version` | below the floor |
| 21 | `equal_version_differs` | equal to the floor, but not byte-identical to the installed file |
| 30 | `floor_missing` | the floor file is missing (critical; `detail` names the other sources' highest version) |
| 31 | `floor_unreadable` | the floor file or its folder is not as described above (critical) |
| 32 | `marker_unreadable` | the suspended marker exists but cannot be read as a version |
| 33 | `unsafe_path` | `/etc/edtech/features` or `features.json` is a symlink or not a folder / regular file, or the folder is not root-owned or is group/other-writable |
| 40 | `no_verifier_image` | no deployed release, no `current_version`, its backend image is not local, a `django` container runs another image, or a switch is unfinished |
| 41 | `verifier_unavailable` | the deployed backend image predates the verifier (no `io.edtech.features-verify=1`), or the Docker daemon is not reachable |
| 42 | `verifier_failed` | the verifier container failed or printed something unexpected |

The dispatcher itself answers 126 for any other request (EDTECH_OPS.md).

## Order on a new server

Phase-3 §3.8 item 6 orders a new server as: bootstrap, `features install`, then the first deploy. **This installer
needs a deployed backend image**, so on a server with no release yet it refuses with `no_verifier_image` (exit 40).
This is an open question for the owner; until it is answered, the installer fails closed.

## Tests

- `backend/core/tests_feature_verify.py`: the verifier's decision for every case, its command line, the exit-code
  table above against the script, the fingerprint, and the health block.
- `scripts/server/tests/run.sh`, section "features install", in the throwaway server:
  - refused: junk, oversize, empty stdin, wrong slug, expired, a future `issued_at`, another key, an equal version
    with other bytes, an older version, a symlinked `features.json` (its target untouched), below the suspended
    marker, an unreadable marker, a missing floor (even with a valid installed file), a junk floor, a floor that is
    a folder;
  - accepted: the first install after a fresh setup (floor 0 → 100), the same file again (`unchanged`);
  - `--init-floor`: never recreates the floor; it sets the floor from the installed file on a server set up before
    the installer;
  - the sudoers pin, and the dispatcher refusing every other `features …` request.

## Next: P-ROT (not in this script yet)

Signed key rotation (control-plane `docs/design/signer.md` §6) extends this installer. It is not built here.

- A `rotate` mode (Q8), reached through its own dispatcher verb and sudoers entry.
- The installer's trusted key will come from `/var/lib/edtech/features/trusted_key` once a rotation happened, and
  never again from `FEATURES_PUBLIC_KEY`.
- The runtime will prefer `/etc/edtech/features/trusted_key.pub` (Q10). The health answer's `trusted_fingerprint`
  will then report that key.

The floor, the lock, the result line and the verifier image stay as they are.

Every temp file the installer creates (`.features.json.*`, `.floor.*`) is removed by its EXIT trap if it was not
renamed. SIGPIPE is ignored, and the syslog line is written before the result line, so a client that hangs up never
costs the audit record.
