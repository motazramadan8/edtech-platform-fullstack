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
- the suspended marker `/etc/edtech/features/suspended` (phase-3 §4.3), which holds a version. This installer
  writes and removes it (below). Absent means 0. A marker that is present but is not a root-owned regular file
  with a whole number refuses (`marker_unreadable`).

**The floor file always exists on a server that can receive a file.** The phase-3 design says `bootstrap.sh` writes
it; this repository has no `bootstrap.sh`. **The root setup step writes it instead** (Supervisor 22:35, Q3):
`edtech-ops-setup.sh`, which the control plane's bootstrap runs as root. Specifically, `edtech-ops-setup.sh` runs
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

### The suspended marker (phase-3 §4.3 item 2)

§4.3 item 2 says: "The root installer (§3.6) writes `/etc/edtech/features/suspended` (root:root 0644, holding the
version) when it installs a file with `suspended_mode`, and removes it only when it installs a valid,
higher-version file without it." This installer follows that exactly (Supervisor 22:35, Q4):

- **A file whose signed `enabled` names `suspended_mode`.** The marker is written first, holding the file's
  version: temp file, `root:root 0644`, fsync, rename, then the folder is fsynced. Only then is `features.json`
  renamed into place. A crash can therefore leave a marker without its suspended file, which fails closed, but
  never a suspended file without its marker. If the rename of `features.json` fails, the marker is put back as it
  was, and the result is `install_failed` with nothing changed.
- **A valid file without `suspended_mode`.** The marker is removed only **after** the new file is in place and the
  floor is raised. Such a file is always of a higher version than the marker, because the marker is part of the
  floor and an equal version is accepted only as the identical installed file. If the removal fails, the result is
  `installed` with exit 9 (`marker_update_failed`) and the server stays suspended.
- **The identical suspended file sent again (`unchanged`).** The installer puts the marker back if root had removed
  it. It never removes a marker on `unchanged`.
- **The marker only ever raises the floor.** An older file, a junk file, an expired file or a deleted file never
  removes it.
- **When a retry of the same file does not help** (all fail closed; the panel signs version N+1 to finish):
  - a crash between writing the marker and renaming a suspended version N into place leaves marker N with the old
    file installed: health already says `suspended: true`, and the same bytes are then refused
    (`equal_version_differs`, 21) because the marker counts N;
  - on the unsuspend path, exit 7 (`floor_update_failed`, the marker removal is not attempted) or exit 9
    (`marker_update_failed`) leaves the server suspended, and the same file again answers `unchanged`, which never
    removes a marker.
- **Not built here:** the backend latch (§4.3 item 1) and the runtime's suspended pages and gates (§4.3 items 3
  and 4). The detailed health answer already reports `suspended: true` while the marker exists.


## Result line and exit codes

One JSON line on stdout:

```json
{"step":"features","status":"installed","version":101,"sha256":"<hex>","reason":null,"exit_code":0}
```

- `status` is `installed`, `unchanged` or `refused`.
- `version` is the candidate's version once it verified, otherwise `null`.
- `sha256` is the candidate's sha256 (`null` before it was read).
- An optional `detail` field is fixed text, with no input echoed.
- `--init-floor` prints `{"step":"features-floor","status":"created"|"exists"|"refused","floor":N,...}`. When the
  floor is missing or unreadable, its `detail` names the restore value: the highest of the verified installed file
  and the marker (Supervisor 22:35, Q8). Setup then exits 1 and prints that line.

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
| 9 | `marker_update_failed` | the file is installed (or `unchanged`), but the suspended marker could not be removed (the server stays suspended) or put back |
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

**Order (Supervisor 22:35, Q1 = c): bootstrap, then the first deploy, then `features install`.** The installer
verifies inside the deployed backend image, so on a server with no release yet it refuses with `no_verifier_image`
(exit 40). There is no root override. The first deploy relies on the deploy guards: a release that gates modules
needs a valid file only where the module already has data, and a new server has none.

Phase-3 §3.8 item 6 still reads "bootstrap, `features install`, then the first deploy". That is the panel's
document, and its update belongs to the panel.

## Rollout to existing servers (Supervisor 22:35, Q2)

Servers running a release built before this installer answer `verifier_unavailable` (exit 41): their image has no
`io.edtech.features-verify=1` label. The rollout goes one server at a time:

1. Deploy a release that carries the label (one with this change).
2. Re-run that release's `edtech-ops-setup.sh` as root. It installs the installer, pins it in sudoers, and writes
   the floor. On a server that already has a `features.json`, the floor needs the new image to verify that file.
3. Only then deliver with `features install`.

Before step 1, `--init-floor` on a server with an installed file also answers 41, and setup exits 1 at the end;
every other setup step is done.

## Tests

- `backend/core/tests_feature_verify.py`: the verifier's decision for every case (including `suspended_mode`), its
  command line (a key starting with `-`, `--opt=value` only), the exit-code table above against the script,
  duplicate JSON keys, the fingerprint, and the health block (envelope only behind the token, the marker).
- `scripts/server/tests/run.sh`, section "features install", in the throwaway server:
  - refused: junk, oversize, empty stdin, wrong slug, expired, a future `issued_at`, another key, an equal version
    with other bytes, an older version, a symlinked `features.json` (its target untouched), below the suspended
    marker, an unreadable or symlinked marker, a missing floor (even with a valid installed file), a junk floor, a
    floor that is a folder or a symlink (file or folder), a malformed key (5), `.deploy/in_progress` and a django on
    another image (40), an image without the label (41), a held deploy lock (3);
  - accepted: the first install after a fresh setup (floor 0 → 100), the same file again (`unchanged`), a higher
    file over a junk installed file; the test key always starts with `-`;
  - the marker: a suspended file writes it (version, root 0644, no later than the file by mtime, seen by django);
    a lower version is refused; a higher unsuspension file removes it;
  - `--init-floor`: never recreates the floor; it sets the floor from the installed file on a server set up before
    the installer;
  - the sudoers pin, and the dispatcher refusing every other `features …` request.

## Next: P-ROT-b (the `rotate` mode; not in this script yet)

Signed key rotation (control-plane `docs/design/signer.md` §6). P-ROT-a built the backend half:

- the format and `core.feature_file.verify_rotation` (FEATURE_ENTITLEMENTS.md, "Which key the server trusts");
- the runtime trust (`core/feature_trust.py`): `trusted_key.pub` > `FEATURES_PUBLIC_KEY`, fail closed when the
  `rotated` marker disagrees; the health answer's `trusted_fingerprint` and `trust_source` report that key;
- the image label `io.edtech.features-trust=1`;
- the in-image verifier for the rotation and its paired new-key file in one call:

  ```
  docker run --rm -i --network none --read-only --entrypoint python <image id> -m core.feature_rotation_verify \
      check --client=<slug> --trusted-key=<key> --rotation-length=<N> \
            --state-issued-at=<N|absent|unreadable> --state-sha256=<hex|-> \
            --floor=<N|missing|unreadable> --marker=<N|absent|unreadable> \
            --installed-version=<N> --installed-sha256=<hex|->
  ```

  stdin: the rotation file's N bytes, then the paired features file (or nothing). One line of 13 fields:
  `<rotate|unchanged|refused> <reason|-> <rotation sha256> <issued_at|-> <old fp|-> <new fp|-> <new key|->`
  followed by the paired file's six `core.feature_verify` fields (`absent - - - - 0` without one,
  `skipped - - <sha256> - 0` when the rotation is refused first). A refused paired file refuses the whole call
  (`paired_refused`). Reasons: `core.feature_rotation_verify.REASONS`.

P-ROT-b adds, in this script and on the server:

- a `rotate` mode (Q8), reached through its own dispatcher verb and sudoers entry, refused (`runtime_too_old`) while
  the running image lacks `io.edtech.features-trust=1` (Q5);
- the installer's trusted key from `/var/lib/edtech/features/trusted_key` once a rotation happened, never again from
  `FEATURES_PUBLIC_KEY`, and `trust_inconsistent` when `/etc/edtech/features/rotated` exists without the
  `/var/lib` pair;
- the writes, each a temp file, `fsync` and `rename` (SERVER_CONTRACT.md lists the paths and modes):
  `/var/lib/edtech/features/{trusted_key,rotated,rotation_state}`, then `/etc/edtech/features/{trusted_key.pub,rotated}`;
  `/var/lib` is the source of truth and the `/etc` pair is repaired from it;
- `rotation_state` (Q4): the last accepted rotation's `issued_at` and sha256, passed to the verifier as
  `--state-issued-at` / `--state-sha256` (both or neither: the verifier refuses one without the other as
  `state_unreadable`). Whenever `/var/lib/edtech/features/rotated` exists but `rotation_state` does not (or cannot be
  read), the installer passes `--state-issued-at=unreadable`, **never** `absent`: a lost state must not reopen the
  replay window;
- on every accepted rotation, `FEATURES_PUBLIC_KEY` in `backend/.env.prod` is updated to the new key (or blanked),
  as the break-glass does. Otherwise deleting both `/etc` trust files would make the runtime fall back to the env
  key, which after a planned rotation is still the old one;
- the delivery of the pair (security review of #165, Q2): the installer takes `--rotation-length` from the size of
  the rotation file it received, installs exactly the bytes it hashed, and compares the paired file's sha256 with
  the verifier's answer before installing it;
- `deploy.sh`'s guard against a pre-P-ROT target once a rotation happened, and the root-only break-glass script.
- a nit from the #162 review: `remove_marker` should also check `[ ! -L ]` after the removal.

The floor, the lock, the result line and the verifier image stay as they are.

Every temp file the installer creates (`.features.json.*`, `.floor.*`) is removed by its EXIT trap if it was not
renamed. SIGPIPE is ignored, and the syslog line is written before the result line, so a client that hangs up never
costs the audit record.
