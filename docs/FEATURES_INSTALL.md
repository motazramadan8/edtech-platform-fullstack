# features install: the verifying installer for the signed flags file

The control plane delivers a client's signed flags file (FEATURE_ENTITLEMENTS.md) with

```bash
ssh edtech-ops@<server> features install < features.json
```

The file goes on stdin. Nothing else is accepted. This page is the server side of control-plane design
`docs/design/phase-3.md` §3.6 (decision 28), and of the signed key rotation (`features rotate`, signer.md §6; "Key
rotation" below).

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
   - `FEATURES_PUBLIC_KEY` from `$APP_DIR/backend/.env.prod`, **only while the server never rotated** (after a
     rotation the trusted key is `/var/lib/edtech/features/trusted_key`, "Key rotation" below). Only that line is
     read; no other value of the file is touched or printed. **It must be a plain `FEATURES_PUBLIC_KEY=<key>` line**: no `export`, no spaces around
     `=` (surrounding quotes are allowed). If there are several, the last one counts, as in `deploy.sh`. A key the
     installer cannot read gives `bad_public_key` (exit 5).

   If `FEATURES_DIR` is set in `.env`, it must be `/etc/edtech/features`, the folder the containers mount.
   Otherwise the install would land where the runtime never looks.

   Every file the installer trusts must be owned by uid 0, must not be a symlink, and must have no group or other
   write bit; otherwise it refuses with `config` (exit 4). That covers `deploy.conf`, `APP_DIR`, `backend/`,
   `.env`, `backend/.env.prod`, the compose file, `.deploy/` and `.deploy/current_version`, and **every folder
   above `APP_DIR` and above `/etc/edtech` up to `/`** (`/etc/edtech` itself included; no sticky-bit exception): root
   later writes `backend/.env.prod` and `/etc/edtech/features`, so no other user may be able to swap a folder on the
   way. `/var/lib/edtech` and every folder above it follow the same rule (otherwise `floor_unreadable`).
3. The deploy lock (`$APP_DIR/.deploy/deploy.lock`, 120 s), the same lock `deploy.sh` and `report-token-install.sh`
   take. An install never overlaps a deploy. A symlinked lock file is refused (`config`).
   `current_version` must hold exactly one `vX.Y.Z` on its first line.
4. The verifier image (below).
5. The installed file, the suspended marker and the floor (below).
6. Inside the image, `core/feature_verify.py`:
   - the envelope;
   - the Ed25519 signature against the trusted key (`FEATURES_PUBLIC_KEY`, or the rotated key);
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
  and 4). The runtime reads the marker through `core.suspension.is_suspended()` (marker OR the accepted file's
  `suspended_mode`, cached 2 s; [FEATURE_ENTITLEMENTS.md](FEATURE_ENTITLEMENTS.md), "Suspended mode"): the detailed
  health answer reports `suspended: true` while the marker exists, and so do `GET /api/status/` and the staff
  `features-state`.


## Result line and exit codes

One JSON line on stdout:

```json
{"step":"features","status":"installed","version":101,"sha256":"<hex>","reason":null,"exit_code":0}
```

- `status` is `installed`, `unchanged` or `refused`.
- `version` is the candidate's version once it verified, otherwise `null`.
- `sha256` is the candidate's sha256 (`null` before it was read).
- An optional `detail` field is fixed text, with no input echoed.
- `"trust_repaired":true` appears when this run rewrote the `/etc/edtech/features` trust pair from
  `/var/lib/edtech/features` ("Key rotation", crash safety). It is logged at `auth.crit`.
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
| 50 | `trust_inconsistent` | the trust files disagree (a `rotated` marker without its matching key, `/etc` trust files without the `/var/lib` pair, a junk, non-canonical or symlinked `/var/lib/edtech/features/trusted_key` or `rotated`, a `trusted_key` or `rotation_state` without the marker), or a rotation's writes read back wrong; restore with the break-glass. A junk `rotation_state` alone (with a good marker and key) is not 50: a rotation then gets `state_unreadable` (58) and `features install` works |

The rotation codes 51 to 60 are in "Key rotation" below.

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
2. Re-run that release's `edtech-ops-setup.sh` as root, with the same `--pubkey`, `--app-dir` and `--backup-dir` as the first run (a run without `--backup-dir` sets `BACKUP_DIR` back to `/root/backups`; SERVER_CONTRACT.md §4.3). It installs the installer, pins it in sudoers, and writes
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

## Key rotation (`features rotate`, P-ROT-b)

Signed key rotation (control-plane `docs/design/signer.md` §6; the platform's design check P-ROT.md §4.3-4.7). The
backend half (P-ROT-a) is the format and `core.feature_file.verify_rotation`, the runtime trust
(`core/feature_trust.py`), the health answer's `trusted_fingerprint` / `trust_source`, the image label
`io.edtech.features-trust=1`, and the in-image verifier `core.feature_rotation_verify` (FEATURE_ENTITLEMENTS.md
"Which key the server trusts"). This section is the server half.

```bash
cat rotation.json paired-features.json | ssh edtech-ops@<server> features rotate
```

The dispatcher runs `sudo -n features-install.sh rotate`: its own sudoers entry, pinned by the same sha256, that one
argument exactly.

### Delivery: the pair on one stdin

- stdin is the rotation file, **immediately followed** by the paired features file signed by the **new** key (the
  panel signs both in one transaction, signer.md §6.2 step 2). It reads at most 2 × 65 536 + 1 bytes, with a 120 s
  timeout.
- **The framing contract** (security review of #169; the panel must send exactly this): `features rotate` reads
  the rotation file's bytes, then the paired file's bytes, **verbatim, with no separator**. The rotation file must be
  the signer's `indent=2` output, ending in a line that is exactly `}` (and its newline). The installer splits after
  the **first** such line: everything before and including it is the rotation file, everything after it the paired
  file. Each part must be at most 65 536 bytes (`too_large`). No line that is exactly `}` (a compact or
  reformatted rotation, or a `}\r` line) is refused as `bad_format` (12) with `"detail":"no_envelope_end: ..."`,
  never guessed. `core/tests_features_rotation.py` splits the control plane's shared vector (`rotation.json` +
  `features-new-key.json`, concatenated) with the installer's own commands and gets both files back byte for byte.
- **The bytes verified are the bytes installed.** The installer hashes the two parts it received, passes the
  rotation's size as `--rotation-length`, and checks the verifier's answer against both hashes: the rotation's
  sha256 (field 3) and the paired file's (field 11). The paired file is installed from exactly those bytes and
  compared again after the copy.
- **No rotation without a paired file over SSH** (`rotation_unpaired`, exit 52: the rotation's `}` line is the last
  line of stdin). Installing the key alone would turn
  every gated feature OFF until a new-key file arrives (P-ROT.md C1).
- **Root shell only:** `features-install.sh rotate --without-paired-file` installs a rotation alone, for the Mac-key
  migration (signer.md §6.4). It prints a loud WARNING on stderr, and its result line carries the same warning as
  `detail`: every gated feature is OFF until a file signed by the new key is installed. Through sudo
  (`SUDO_USER=edtech-ops`) it is refused, and the sudoers rule does not allow that argument anyway. With
  `--without-paired-file` and a paired file on stdin, it refuses (`usage`).

### Which key it trusts (P-ROT.md §4.3)

| `/var/lib/edtech/features/rotated` | Anything else | The installer trusts |
| --- | --- | --- |
| absent | no `/var/lib` `trusted_key` or `rotation_state`, no `/etc` `trusted_key.pub` or `rotated` | `FEATURES_PUBLIC_KEY` (never rotated) |
| absent | any of those present | nothing: `trust_inconsistent` (50) |
| present, one `sha256:<hex>` line, root-owned | `trusted_key` present, one 43-character base64url line whose fingerprint is the marker's | `trusted_key` |
| present | `trusted_key` missing, junk, a symlink, or another fingerprint | nothing: `trust_inconsistent` |
| junk, a symlink, not root-owned, or in a folder that is not root 0700 | | nothing: `trust_inconsistent` |

`trust_inconsistent` refuses **every** request, `features install` too, and the env key is never a fallback: it
would re-trust the old key. The owner restores the trust with the break-glass (below).

**The `/etc` pair is repaired from `/var/lib`** on every `features install` and `features rotate` (P-ROT.md §4.4):
if `trusted_key.pub` or `rotated` in `/etc/edtech/features` is missing, different, a symlink, or not
`root:root 0644`, it is rewritten (key first, then the marker) and the result says `"trust_repaired":true`
(`auth.crit`). A symlink is replaced, never followed. `/var/lib` is never repaired from `/etc`.

**`features install` also repairs the env line** (security review of #169): on a server that rotated, when
`FEATURES_PUBLIC_KEY` in `backend/.env.prod` is not the trusted key, it is rewritten to it with the same
one-line, owner-and-mode-keeping swap as a rotation, `"trust_repaired":true`, logged at `auth.crit`. If the file does
not have exactly one plain `FEATURES_PUBLIC_KEY=` line, it is left alone and an `auth.crit` line says so; the install
itself goes on (the env key is never read once a server rotated).

A trusted key file whose text is not canonical base64url of 32 bytes (decoding and re-encoding must give the same 43
characters) is `trust_inconsistent`, and so is a non-canonical new key in a verifier answer (`verifier_failed`).

### Checks, in order

1. stdin and the framing (above).
2. The configuration, the deploy lock and the verifier image, as for `features install`. Also: the deployed image
   must carry `io.edtech.features-trust=1`, else `runtime_too_old` (51). That runtime reads only the env key and
   would switch everything OFF at the first new-key file (P-ROT.md §4.4 step 2, owner Q5).
3. The trust (above), the installed file, the suspended marker and the floor.
4. `rotation_state`: `"<issued_at> <sha256>"` of the last accepted rotation (Q4). It is passed as
   `--state-issued-at` / `--state-sha256`: `absent -` when the server never rotated. When the `rotated` marker
   exists but `rotation_state` is missing or unreadable, the installer passes **`unreadable`, never `absent`**, and
   the verifier refuses `state_unreadable` (58). A lost state must not reopen the replay window.
5. The floor folder must be a root 0700 folder (`floor_unreadable`), and `backend/.env.prod` must have exactly one
   plain `FEATURES_PUBLIC_KEY=` line (`env_update_failed`, 60): it is rewritten below. Both are checked before
   anything is written.
6. Inside the image, `python -m core.feature_rotation_verify check --client=… --trusted-key=… --rotation-length=…
   --state-issued-at=… --state-sha256=… --floor=… --marker=… --installed-version=… --installed-sha256=…`, every
   option in `--opt=value` form, with the same container flags as `core.feature_verify`. It verifies the rotation
   (signer.md §6.1: signature by the trusted key, client, `old_fingerprint`, the new key, times, the 7-day cap, the
   anti-replay) and then the paired file **against the new key** with the floor rules.
7. Its answer is parsed strictly: exactly one line of 13 space-separated fields, each against its own pattern
   (`rotate|unchanged|refused`, a reason or `-`, 64 hex, digits or `-`, two `sha256:<hex>` or `-`, a 43-character key
   or `-`, then the paired file's six fields). Anything else is `verifier_failed` (42). For `rotate` the installer
   checks again that the old fingerprint is the key it trusts and that the new key's fingerprint is the new one.

### Writes (P-ROT.md §4.4)

From the first write to the result line, SIGHUP, SIGINT and SIGTERM are ignored: a dropped session lets the run
finish (its result goes to syslog). Before writing, the installer keeps a copy of every file it will touch. Each write
is a temp file in the same folder, `fsync`, `rename` (never through a symlink), then an `fsync` of the folder:

1. `/var/lib/edtech/features/trusted_key` (root 0600): the new key;
2. `/var/lib/edtech/features/rotated` (root 0600): its fingerprint;
3. `/var/lib/edtech/features/rotation_state` (root 0600): `<issued_at> <sha256 of the rotation file>`;
4. `/etc/edtech/features/trusted_key.pub` (root 0644);
5. `/etc/edtech/features/rotated` (root 0644);
6. all five are read back and must agree (`trust_inconsistent` otherwise);
7. **`FEATURES_PUBLIC_KEY` in `backend/.env.prod` becomes the new key** (decision: updated, not blanked, the same
   value the break-glass writes). Only that line changes: a temp copy with the line replaced is checked to have the
   same other lines and line count, gets the file's owner and mode, and is renamed over it. The installer reads only
   that key's line, never prints or logs another line;
8. the paired file, exactly as `features install` installs a file (suspended marker, rename, floor, marker removal).

If any of steps 1 to 8 fails, every file is put back as it was (a file that did not exist is removed) and the result
is a refusal with nothing changed. If putting back fails too: `trust_inconsistent` (critical), and the break-glass
fixes it.

**The crash window (a power loss or SIGKILL, which nothing can put back).** Signals other than SIGKILL are ignored
during the writes, and a failed write is undone; a crash is not:

| The crash lands | Left behind | What happens next |
| --- | --- | --- |
| before the first write | the old trust | nothing to do; send the pair again |
| between `trusted_key` and `rotated` in `/var/lib` (writes 1 and 2) | `trusted_key` = new key, `rotated` = the old fingerprint (or, on a first rotation, `trusted_key` with no marker) | **every** request is refused (`trust_inconsistent`, 50) until the owner runs the break-glass; the runtime still trusts the old key through the untouched `/etc` pair |
| after `rotated` and before `rotation_state` (writes 2 and 3) | the new trust in `/var/lib`, the old `rotation_state` (or none) | installs work and `/etc` is repaired. After a **first** rotation (no state file yet), every later rotation is refused (`state_unreadable`) until the break-glass resets the state. After a **later** rotation, the old state's `issued_at` is lower than any new rotation's, so the next rotation is accepted. Resending the crashed pair is refused (`bad_signature`, because it is signed by the key that is no longer trusted), not `unchanged`. |
| between the `/var/lib` writes and the `/etc` writes | `/var/lib` ahead of `/etc` | the runtime still trusts the old key; the next `features install` or `features rotate` repairs `/etc` (`trust_repaired`) |
| between the two `/etc` writes (`trusted_key.pub`, then `rotated`) | the new `trusted_key.pub` with the old marker (or, on a first rotation, no marker) | a first rotation: the runtime trusts the new key without its marker, with a WARNING. A later rotation: the key does not match its marker, so the runtime turns **every feature OFF** (CRITICAL). The next `features install` or `features rotate` repairs `/etc` |
| after the trust, before the env line or the paired file | the new trust, the old env line and/or the old-key flags file | every gated feature is OFF (the installed file is signed by the old key) until the same pair is sent again: it is `unchanged` and finishes the env line and the paired file |

So the design note's "at worst a runtime that trusts the old key" (P-ROT.md §4.4) is not the whole story: the
window between the first two `/var/lib` writes leaves the **installer** refusing everything until the break-glass,
the window between the two `/etc` writes of a later rotation turns every feature OFF until the next install, and a
crash after the trust writes leaves every gated feature OFF until the retry. The installer never repairs
`/var/lib` itself (security review of #169, Q4): that would mean trusting a key no verified file named. Never two
keys trusted at once.

`unchanged` (the identical rotation again, after a lost result; same sha256 and `issued_at` as `rotation_state`, and
its new key is the one trusted now): nothing is written for the trust. The installer still brings
`FEATURES_PUBLIC_KEY` up to date if it differs (`"trust_repaired":true`), and installs the paired file if it is not
installed yet.

### Result line

```json
{"step":"features","kind":"rotation","status":"rotated","old_fingerprint":"sha256:…","new_fingerprint":"sha256:…",
 "sha256":"<rotation file>","version":105,"paired_sha256":"<paired file>","paired_status":"installed",
 "reason":null,"trust_repaired":false,"exit_code":0}
```

- `status`: `rotated`, `unchanged` or `refused`.
- `version` / `paired_status`: the paired file's version and `installed`, `unchanged`, `refused` or `absent`.
- `paired_reason`: present when the paired file was refused (`reason` is then `paired_refused`): its
  `core.feature_verify` reason.
- Fingerprints only, never a key. Syslog: `features rotate: <status> (<reason>) old=… new=… sha256=…`.

| Exit | `reason` | Meaning |
| --- | --- | --- |
| 0 | `null` | `rotated` or `unchanged` |
| 2-42 | as above | the same codes as `features install` (`bad_format` 12 with `"detail":"no_envelope_end: ..."`: no line that is exactly `}`, see the framing contract; `bad_signature` 15: signed by another key, e.g. the old key after a rotation; `wrong_client` 17; `not_yet_valid` 18; `expired` 19; …) |
| 50 | `trust_inconsistent` | see above |
| 51 | `runtime_too_old` | the deployed backend image has no `io.edtech.features-trust=1` |
| 52 | `rotation_unpaired` | `features rotate` without a paired file (root shell: `--without-paired-file`) |
| 53 | `stale_rotation` | signed by the trusted key, but its `old_fingerprint` is another key |
| 54 | `bad_new_key` | the new key is not 32 bytes, or its fingerprint does not match |
| 55 | `same_key` | the new key is the trusted key (or `old_fingerprint` equals `new_fingerprint`) |
| 56 | `lifetime_too_long` | `expires_at - issued_at` over 7 days |
| 57 | `rotation_rollback` | `issued_at` not after the last accepted rotation (a replay) |
| 58 | `state_unreadable` | `rotation_state` missing or junk while the server has rotated |
| 59 | `paired_refused` | the rotation verifies but its paired file does not (`paired_reason`); nothing written |
| 60 | `env_update_failed` | `backend/.env.prod` does not have exactly one plain `FEATURES_PUBLIC_KEY=` line, or it could not be rewritten (nothing changed); with `unchanged`, the trust is rotated but the env line is behind |

### Break-glass

A suspected leak of the trusted key, or a `trust_inconsistent` server after a crash: `features-trust-reset.sh`
(SERVER_CONTRACT.md §4.2), **root shell only**, never in sudoers or the dispatcher. It needs
`/var/lib/edtech/features` (root 0700): on a server never set up with the installer, run `edtech-ops-setup.sh` first
(its `--init-floor` creates the folder and the floor), then the break-glass. One command writes the new key into the five trust places and `FEATURES_PUBLIC_KEY`,
creates the markers on a server that never rotated, and resets `rotation_state` to `<now> <64 zeros>`. It restarts
nothing.

### Rollout

`features rotate` needs a deployed release with `io.edtech.features-trust=1` (P-ROT-a) and this installer
(re-run `edtech-ops-setup.sh` as root, with the same `--pubkey`, `--app-dir` and `--backup-dir` as before, to install it and re-pin its sha256 for both sudoers entries). Once any
server has rotated, `deploy.sh` refuses older releases there (DEPLOY_SCRIPT.md "Key-trust guard").

### Tests (P-ROT-b)

- `backend/core/tests_feature_verify.py`: the installer passes every verifier option, including the rotation's, in
  `--opt=value` form, and every reason (rotation ones included) has its own exit code.
- `scripts/server/tests/run.sh`, section "features rotate" (P-ROT.md §6, the 14 cases, plus the review's):
  setup (the break-glass root 0700 and in no sudoers rule, the `rotate` sudoers entry); a rotation without a paired
  file refused through the dispatcher; empty, oversize and junk input; a paired file signed by the old key; A→B with
  its pair (the five places, modes, the read-only mounts, `features_status` `trust: rotated`, an A-signed file
  INVALID at once, `.env.prod`'s other lines byte-identical); the identical pair again (`unchanged`); a B-signed
  `features install`; S-V7 (A-signed after the rotation), `stale_rotation`, another client, expired, 8 days, a
  refused pair with `paired_reason`; B→A then a replay of A→B (`rotation_rollback`); `rotation_state` missing or junk
  with the marker present (`state_unreadable`); `/etc` `trusted_key.pub` removed (runtime INVALID, repaired by the
  next install); `/var/lib` `rotated` removed (every install refused, the runtime never falls back); a symlinked
  `trusted_key.pub` (replaced, its target untouched); `runtime_too_old`; `deploy.sh` refusing an unlabelled image
  after a rotation (15, also as a dry-run); the break-glass (wrong fingerprint refused, refused through sudo, the
  five places and the env line, a new-key file accepted with no restart, the leaked key's rotation and files
  refused); a dropped SSH session during a rotation (entirely the old or the new trust, then the same pair again
  completes).

Every temp file the installer creates (`.features.json.*`, `.floor.*`, `.trusted_key*.*`, `.rotated.*`,
`.rotation_state.*`, `.env.prod.*`) is removed by its EXIT trap if it was not
renamed. SIGPIPE is ignored, and the syslog line is written before the result line, so a client that hangs up never
costs the audit record.
