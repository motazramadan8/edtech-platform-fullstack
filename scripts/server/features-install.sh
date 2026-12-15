#!/usr/bin/env bash
# features-install.sh: verify a signed flags file, then install it (control-plane phase-3 §3.6; docs/FEATURES_INSTALL.md);
# and its `rotate` mode: verify a signed key rotation with its paired new-key flags file, then install both (P-ROT-b;
# control-plane docs/design/signer.md §6).
#
# Installed root-owned as /usr/local/lib/edtech/features-install.sh by edtech-ops-setup.sh. Run as root:
#   * by the control plane over SSH as edtech-ops: `ssh edtech-ops@<server> features install`, the file on stdin
#     (edtech-ops-dispatch -> sudo, pinned by sha256 in /etc/sudoers.d/60-edtech-ops, no arguments allowed);
#   * `ssh edtech-ops@<server> features rotate` -> `features-install.sh rotate` (its own sudoers entry, that one
#     argument exactly): stdin = the rotation file, immediately followed by the paired features file signed by the
#     NEW key. A rotation without a paired file is refused (rotation_unpaired);
#   * `features-install.sh rotate --without-paired-file`: ROOT SHELL ONLY (the Mac-key migration, signer.md §6.4):
#     the rotation alone. Every gated feature is OFF until a file signed by the new key is installed;
#   * `features-install.sh --init-floor`: ROOT SHELL ONLY (edtech-ops-setup.sh runs it). Writes the floor file once
#     on a server that never had one; never recreates a removed one.
#
# Verification runs INSIDE the deployed backend image, pinned by its image ID (owner decision Q6; nothing is
# installed on the host): `docker run --rm -i --network none --read-only ... <sha256:image id> python -m
# core.feature_verify` (features) or `core.feature_rotation_verify` (rotate). The image is resolved here, never taken
# from the caller: .deploy/current_version -> $REGISTRY_HOST/edtech-backend:<version> -> its image ID; every running
# django container of the stack must run exactly that ID; the image must carry io.edtech.features-verify=1, and for
# a rotation io.edtech.features-trust=1 (runtime_too_old otherwise: that runtime would never read the new key).
#
# The trusted key (P-ROT.md §4.3): /var/lib/edtech/features/trusted_key once /var/lib/edtech/features/rotated exists
# (it must hold that key's fingerprint), otherwise FEATURES_PUBLIC_KEY from backend/.env.prod. Any disagreement, or
# an /etc/edtech/features trust file without the /var/lib pair, refuses everything (trust_inconsistent): never a
# fallback to the env key. /var/lib is the source of truth; on every run the /etc pair (trusted_key.pub, rotated)
# is rewritten from it when missing or different ("trust_repaired":true). /var/lib is never repaired from /etc.
#
# Checks (all in core/feature_verify.py): size <= 65536, the envelope, the Ed25519 signature against the trusted
# key, client == CLIENT_SLUG (.env), version >= 1, issued_at < expires_at, not expired, issued_at at most 300 s
# ahead, version >= the floor; an EQUAL version only when byte-identical to the installed file (then "unchanged",
# nothing written). A rotation: core/feature_rotation_verify.py (signer.md §6.1, P-ROT.md §4.1), against the trusted
# key and rotation_state (anti-replay), and its paired file against the NEW key with the same floor rules.
# The floor: the highest of /var/lib/edtech/features/floor (root 0600), the installed file's version when its
# signature verifies for this client (even expired), and the suspended marker /etc/edtech/features/suspended
# (phase-3 §4.3), which this installer writes. A missing or unreadable floor file refuses.
#
# Writes: /etc/edtech/features/features.json (root:root 0644) through a temp file in that folder and rename, never
# following a symlink; then the floor file, atomically. Under $APP_DIR/.deploy/deploy.lock, like deploy.sh.
# The suspended marker /etc/edtech/features/suspended (root:root 0644, the version; phase-3 §4.3 item 2): written
# before a file with suspended_mode is renamed into place; removed after a (necessarily higher) file without it is.
# A rotation writes, in this order, each a temp file + fsync + rename (P-ROT.md §4.4):
#   /var/lib/edtech/features/{trusted_key,rotated,rotation_state} (root 0600), /etc/edtech/features/{trusted_key.pub,
#   rotated} (root 0644), FEATURES_PUBLIC_KEY in backend/.env.prod (that one line, owner and mode kept), then the
#   paired features file. A failed write puts every one of them back as it was; SIGHUP/SIGINT/SIGTERM are ignored
#   from the first write to the result.
# Output: one JSON line {"step":"features","status":"installed"|"unchanged"|"refused","version":N|null,
#   "sha256":"<hex>"|null,"reason":"<code>"|null,"exit_code":N[,"trust_repaired":true][,"detail":"..."]}; for a
#   rotation {"step":"features","kind":"rotation","status":"rotated"|"unchanged"|"refused",...} (FEATURES_INSTALL.md).
# Exit codes (docs/FEATURES_INSTALL.md):
#   0 installed, unchanged or rotated
#   2 usage  3 busy  4 config  5 bad_public_key  6 install_failed  7 floor_update_failed (installed; floor not raised)
#   8 no_input  9 marker_update_failed (installed or unchanged; the suspended marker could not be removed / written)
#   10 too_large  11 bad_json  12 bad_format  13 unsigned  14 bad_encoding  15 bad_signature
#   16 bad_payload  17 wrong_client  18 not_yet_valid  19 expired  20 older_version  21 equal_version_differs
#   30 floor_missing  31 floor_unreadable  32 marker_unreadable  33 unsafe_path
#   40 no_verifier_image  41 verifier_unavailable  42 verifier_failed
#   50 trust_inconsistent  51 runtime_too_old  52 rotation_unpaired  53 stale_rotation  54 bad_new_key  55 same_key
#   56 lifetime_too_long  57 rotation_rollback  58 state_unreadable  59 paired_refused  60 env_update_failed
set -uo pipefail
umask 077
trap '' PIPE   # a gone SSH client: writes fail instead of killing the script before its audit log line
export PATH=/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C

readonly CONF=/etc/edtech/deploy.conf
readonly FEATURES_DIR=/etc/edtech/features
readonly FEATURES_FILE=$FEATURES_DIR/features.json
readonly MARKER_FILE=$FEATURES_DIR/suspended
readonly ETC_KEY=$FEATURES_DIR/trusted_key.pub
readonly ETC_MARK=$FEATURES_DIR/rotated
readonly FLOOR_DIR=/var/lib/edtech/features
readonly FLOOR_FILE=$FLOOR_DIR/floor
readonly VAR_KEY=$FLOOR_DIR/trusted_key
readonly VAR_MARK=$FLOOR_DIR/rotated
readonly VAR_STATE=$FLOOR_DIR/rotation_state
readonly MAX_BYTES=65536
readonly VERSION_RE='^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$'
readonly DIGITS_RE='^[0-9]{1,19}$'
readonly KEY_RE='^[A-Za-z0-9_-]{43}$'          # a trusted key: the 32 raw bytes, base64url, no padding
readonly FP_RE='^sha256:[0-9a-f]{64}$'
readonly STATE_RE='^([0-9]{1,19}) ([0-9a-f]{64})$'
readonly MAX_INT=9223372036854775807   # 2^63-1: a floor or marker above it is unreadable (as in core/feature_verify.py)

code_for() {
  case $1 in
    usage) echo 2 ;; busy) echo 3 ;; config) echo 4 ;; bad_public_key) echo 5 ;; install_failed) echo 6 ;;
    floor_update_failed) echo 7 ;; no_input) echo 8 ;; marker_update_failed) echo 9 ;;
    too_large) echo 10 ;; bad_json) echo 11 ;; bad_format) echo 12 ;; unsigned) echo 13 ;; bad_encoding) echo 14 ;;
    bad_signature) echo 15 ;; bad_payload) echo 16 ;; wrong_client) echo 17 ;; not_yet_valid) echo 18 ;;
    expired) echo 19 ;; older_version) echo 20 ;; equal_version_differs) echo 21 ;;
    floor_missing) echo 30 ;; floor_unreadable) echo 31 ;; marker_unreadable) echo 32 ;; unsafe_path) echo 33 ;;
    no_verifier_image) echo 40 ;; verifier_unavailable) echo 41 ;;
    trust_inconsistent) echo 50 ;; runtime_too_old) echo 51 ;; rotation_unpaired) echo 52 ;; stale_rotation) echo 53 ;;
    bad_new_key) echo 54 ;; same_key) echo 55 ;; lifetime_too_long) echo 56 ;; rotation_rollback) echo 57 ;;
    state_unreadable) echo 58 ;; paired_refused) echo 59 ;; env_update_failed) echo 60 ;;
    *) echo 42 ;;   # verifier_failed, and anything unknown
  esac
}

MODE=install
STEP=features
UNPAIRED=0
OUT_VERSION=""; OUT_SHA=""
OUT_OLD_FP=""; OUT_NEW_FP=""; PAIRED_SHA=""; PAIRED_STATUS=""; PAIRED_REASON=""
TRUST_REPAIRED=false
QUIET=0   # 1 in a subshell that only computes a value: out() then exits without printing or logging
jstr() { if [ -n "$1" ]; then printf '"%s"' "$1"; else printf null; fi; }   # only ever fixed or regex-checked text
out() {  # out <status> <reason or ""> <exit> [detail: fixed text and numbers only, never input]
  [ "$QUIET" = 0 ] || exit "$3"
  local v=null r d="" pr="" tr=""
  [ -n "$OUT_VERSION" ] && v=$OUT_VERSION
  r=$(jstr "$2")
  [ -n "${4:-}" ] && d=",\"detail\":\"$4\""
  # The audit line first: a client that already hung up must not cost the log line (SIGPIPE is ignored too).
  local prio=auth.notice; [ "$1" = refused ] && prio=auth.warning
  case $2 in floor_missing|floor_unreadable|floor_update_failed|marker_update_failed|trust_inconsistent|env_update_failed)
    prio=auth.crit ;; esac
  [ "$TRUST_REPAIRED" = true ] && prio=auth.crit
  if [ "$MODE" = rotate ]; then
    logger -t edtech-ops -p "$prio" -- "features rotate: $1${2:+ ($2)}${PAIRED_REASON:+ paired=$PAIRED_REASON} old=${OUT_OLD_FP:-none} new=${OUT_NEW_FP:-none} sha256=${OUT_SHA:-none} paired_version=${OUT_VERSION:-none} trust_repaired=$TRUST_REPAIRED" 2>/dev/null || true
  else
    [ "$TRUST_REPAIRED" = true ] && tr=" trust_repaired"
    logger -t edtech-ops -p "$prio" -- "features ${MODE}: $1${2:+ ($2)} version=${OUT_VERSION:-none} sha256=${OUT_SHA:-none}$tr" 2>/dev/null || true
  fi
  {
    if [ "$MODE" = init ]; then
      printf '{"step":"%s","status":"%s","floor":%s,"reason":%s,"exit_code":%d%s}\n' "$STEP" "$1" "$v" "$r" "$3" "$d"
    elif [ "$MODE" = rotate ]; then
      [ -n "$PAIRED_REASON" ] && pr=",\"paired_reason\":\"$PAIRED_REASON\""
      printf '{"step":"%s","kind":"rotation","status":"%s","old_fingerprint":%s,"new_fingerprint":%s,"sha256":%s,"version":%s,"paired_sha256":%s,"paired_status":%s,"reason":%s%s,"trust_repaired":%s,"exit_code":%d%s}\n' \
        "$STEP" "$1" "$(jstr "$OUT_OLD_FP")" "$(jstr "$OUT_NEW_FP")" "$(jstr "$OUT_SHA")" "$v" "$(jstr "$PAIRED_SHA")" \
        "$(jstr "$PAIRED_STATUS")" "$r" "$pr" "$TRUST_REPAIRED" "$3" "$d"
    else
      tr=""; [ "$TRUST_REPAIRED" = true ] && tr=',"trust_repaired":true'
      printf '{"step":"%s","status":"%s","version":%s,"sha256":%s,"reason":%s,"exit_code":%d%s%s}\n' "$STEP" "$1" "$v" "$(jstr "$OUT_SHA")" "$r" "$3" "$tr" "$d"
    fi
  } 2>/dev/null || true
  exit "$3"
}
refuse() { out refused "$1" "$(code_for "$1")" "${2:-}"; }

# ── arguments ────────────────────────────────────────────────────────────────────────────────────────────────
if [ $# -eq 1 ] && [ "$1" = --init-floor ]; then
  MODE=init; STEP=features-floor
  # Root shell only: never through the automation user's sudo rule (which allows no argument at all).
  [ "${SUDO_USER:-}" != edtech-ops ] || refuse usage
elif [ $# -ge 1 ] && [ "$1" = rotate ]; then
  MODE=rotate
  if [ $# -eq 2 ] && [ "$2" = --without-paired-file ]; then
    # Root shell only (the Mac-key migration): the sudo rule allows `rotate` alone, and this check is the second line.
    [ "${SUDO_USER:-}" != edtech-ops ] || refuse usage
    UNPAIRED=1
  elif [ $# -ne 1 ]; then
    refuse usage
  fi
elif [ $# -ne 0 ]; then
  refuse usage
fi
[ "$(id -u)" -eq 0 ] || refuse usage
if [ "$UNPAIRED" = 1 ]; then
  echo "WARNING: rotating WITHOUT a paired file (root shell, Mac-key migration only). From the moment the new key is" >&2
  echo "WARNING: trusted, the installed features file (signed by the old key) no longer verifies: EVERY gated feature" >&2
  echo "WARNING: is OFF until a features file signed by the new key is installed with 'features install'." >&2
fi

TMPS=()       # every temp file this run creates outside $WORK; the EXIT trap removes what was not renamed
cleanup() {
  local t
  for t in "${TMPS[@]}"; do [ -n "$t" ] && rm -f -- "$t"; done
  # Verifier containers that may still exist: verifier() runs inside $(...) subshells, so it records each name as
  # a file in $WORK (a variable set there would never reach this trap) and removes the file once the run is over.
  if [ -n "${WORK:-}" ]; then
    for t in "$WORK"/verifier.*; do
      [ -e "$t" ] && docker rm -f "${t##*/verifier.}" > /dev/null 2>&1 || true
    done
  fi
  [ -z "${WORK:-}" ] || rm -rf -- "$WORK"
}
trap cleanup EXIT
trap 'exit 130' HUP INT TERM
WORK=$(mktemp -d /run/edtech-features.XXXXXX 2>/dev/null || mktemp -d) || refuse install_failed

# ── configuration (parsed, never sourced; only the lines named here are read) ────────────────────────────────
conf_get() {  # conf_get <file> <key> : last KEY=value line, surrounding quotes removed
  local v
  v=$(grep -E "^$2=" "$1" 2>/dev/null | tail -n 1 | cut -d= -f2-)
  v=${v%\"}; v=${v#\"}; v=${v%\'}; v=${v#\'}
  printf '%s' "$v"
}
root_safe() {  # root_safe <path> : not a symlink, owned by uid 0, no group or other write bit
  local st
  [ ! -L "$1" ] && [ -e "$1" ] || return 1
  st=$(stat -c '%u %a' -- "$1" 2>/dev/null) || return 1
  [ "${st%% *}" = 0 ] && (( (8#${st#* } & 8#022) == 0 ))
}
path_safe() {  # path_safe <folder> : it and every folder above it up to / are root-owned folders, no symlink, no
  # group/other write (no sticky-bit exception): nobody but root can swap a path root later writes through
  local d=$1
  while :; do
    [ -d "$d" ] && root_safe "$d" || return 1
    [ "$d" = / ] && return 0
    d=$(dirname -- "$d")
  done
}
APP_DIR=""; CLIENT_SLUG=""; REGISTRY_HOST=""; PUBKEY=""; ENV_PROD=""
load_config() {
  path_safe /etc/edtech || refuse config "/etc/edtech or a folder above it is not root-owned without group/other write"
  root_safe "$CONF" && [ -f "$CONF" ] || refuse config "/etc/edtech/deploy.conf is missing, or not root-owned without group/other write"
  APP_DIR=$(conf_get "$CONF" APP_DIR)
  [[ $APP_DIR =~ ^/[A-Za-z0-9._/-]+$ && $APP_DIR != *..* ]] || refuse config "APP_DIR invalid in deploy.conf"
  path_safe "$APP_DIR" || refuse config "APP_DIR or a folder above it is not root-owned without group/other write (or is a symlink)"
  ENV_PROD=$APP_DIR/backend/.env.prod
  [ -f "$APP_DIR/.env" ] && [ -f "$ENV_PROD" ] && [ -f "$APP_DIR/docker-compose.prod.yml" ] \
    || refuse config "missing .env, backend/.env.prod or docker-compose.prod.yml in APP_DIR"
  local p
  for p in "$APP_DIR" "$APP_DIR/backend" "$APP_DIR/.env" "$ENV_PROD" "$APP_DIR/docker-compose.prod.yml"; do
    root_safe "$p" || refuse config "APP_DIR, backend/, .env, backend/.env.prod and the compose file must be root-owned, no symlink, no group/other write"
  done
  CLIENT_SLUG=$(conf_get "$APP_DIR/.env" CLIENT_SLUG)
  REGISTRY_HOST=$(conf_get "$APP_DIR/.env" REGISTRY_HOST)
  [[ $CLIENT_SLUG =~ ^[a-z0-9]+(-[a-z0-9]+)*$ ]] || refuse config ".env: CLIENT_SLUG missing or invalid"
  [[ $REGISTRY_HOST =~ ^[a-z0-9.-]+(:[0-9]{1,5})?(/[a-z0-9._-]+)*$ ]] || refuse config ".env: REGISTRY_HOST missing or invalid"
  local fd; fd=$(conf_get "$APP_DIR/.env" FEATURES_DIR)
  # The containers mount ${FEATURES_DIR:-/etc/edtech/features}: anything else would install where they never look.
  [ -z "$fd" ] || [ "$fd" = "$FEATURES_DIR" ] || refuse config ".env: FEATURES_DIR is not /etc/edtech/features"
  # A plain FEATURES_PUBLIC_KEY=<key> line (quotes allowed, no "export", no spaces around "="). Trusted only until
  # the first rotation (resolve_trust).
  PUBKEY=$(conf_get "$ENV_PROD" FEATURES_PUBLIC_KEY)
}

# ── the verifier image: the deployed backend, by image ID ──────────────────────────────────────────────────
IMAGE_ID=""
label_of() { docker image inspect -f "{{ index .Config.Labels \"$2\" }}" "$1" 2>/dev/null; }
lock_and_resolve() {
  local state=$APP_DIR/.deploy ver="" ref ids id img
  [ -e "$state" ] || [ -L "$state" ] || refuse no_verifier_image "no deployed release on this server (no .deploy)"
  [ -d "$state" ] && root_safe "$state" || refuse config ".deploy must be a root-owned folder, no symlink, no group/other write"
  [ ! -L "$state/deploy.lock" ] || refuse config ".deploy/deploy.lock is a symlink"
  exec 9> "$state/deploy.lock"
  flock -w 120 9 || refuse busy "another deploy or install holds the deploy lock"
  [ ! -e "$state/in_progress" ] || refuse no_verifier_image "a deploy switch is unfinished (.deploy/in_progress)"
  [ -e "$state/current_version" ] || refuse no_verifier_image "no current_version recorded"
  [ -f "$state/current_version" ] && root_safe "$state/current_version" \
    || refuse config ".deploy/current_version must be a root-owned regular file, no group/other write"
  IFS= read -r ver < "$state/current_version" || [ -n "$ver" ] || true
  [[ $ver =~ $VERSION_RE ]] || refuse no_verifier_image "current_version does not hold one vX.Y.Z line"
  docker info > /dev/null 2>&1 || refuse verifier_unavailable "the docker daemon is not reachable"
  ref=$REGISTRY_HOST/edtech-backend:$ver
  IMAGE_ID=$(docker image inspect -f '{{.Id}}' "$ref" 2>/dev/null)
  [[ $IMAGE_ID =~ ^sha256:[0-9a-f]{64}$ ]] || refuse no_verifier_image "the deployed backend image is not on this server"
  [ "$(label_of "$IMAGE_ID" io.edtech.features-verify)" = 1 ] \
    || refuse verifier_unavailable "the deployed backend image predates the verifier (no io.edtech.features-verify label)"
  # P-ROT.md §4.4 step 2 (Q5): a runtime that cannot read trusted_key.pub would switch every feature OFF the moment
  # the file is signed by the new key (and has no rotation verifier).
  if [ "$MODE" = rotate ] && [ "$(label_of "$IMAGE_ID" io.edtech.features-trust)" != 1 ]; then
    refuse runtime_too_old "the deployed backend image cannot read a rotated key (no io.edtech.features-trust label): deploy a newer release first"
  fi
  ids=$(PLATFORM_VERSION=$ver docker compose --project-directory "$APP_DIR" -f "$APP_DIR/docker-compose.prod.yml" \
        ps -q django 2>/dev/null) || refuse no_verifier_image "cannot list the stack's django containers"
  for id in $ids; do
    img=$(docker inspect -f '{{.Image}}' "$id" 2>/dev/null)
    [ "$img" = "$IMAGE_ID" ] || refuse no_verifier_image "a django container runs another image than current_version"
  done
}
verifier() {  # verifier <module> <mode> [--opt=value...] < file : one line on stdout. Options ALWAYS in --opt=value
  # form: a base64url key may start with "-", which argparse would take for an option in the two-word form.
  local rc name module=$1; shift
  name=edtech-features-verify-$$-$BASHPID-$RANDOM
  : > "$WORK/verifier.$name" || return 1   # recorded BEFORE the container exists: the EXIT trap removes it
  timeout 120 docker run --rm -i --name "$name" --pull never --network none --read-only --cap-drop ALL \
    --security-opt no-new-privileges --user 65534:65534 --pids-limit 64 --memory 256m --ipc none \
    --log-driver none --entrypoint python -w /app "$IMAGE_ID" -m "$module" "$@" 2>/dev/null
  rc=$?
  [ $rc -ne 124 ] || docker rm -f "$name" > /dev/null 2>&1 || true
  # Forgotten only when the container is certainly gone: it ran and exited (--rm removed it), or the timeout's rm.
  # A docker error (125-127) or a signal (>128) leaves the record, and the EXIT trap removes the container.
  [ $rc -gt 124 ] || rm -f -- "$WORK/verifier.$name"
  return $rc
}

# ── the installed file, the marker, the floor (read without following a symlink) ─────────────────────────────
INSTALLED_VERSION=0; INSTALLED_SHA=-
features_dir_ok() {  # rc 1: the folder is not a safe folder; rc 2: features.json is a symlink or not a regular file
  if [ -L "$FEATURES_DIR" ] || { [ -e "$FEATURES_DIR" ] && [ ! -d "$FEATURES_DIR" ]; }; then return 1; fi
  if [ -d "$FEATURES_DIR" ] && ! root_safe "$FEATURES_DIR"; then return 1; fi
  if [ -L "$FEATURES_FILE" ] || { [ -e "$FEATURES_FILE" ] && [ ! -f "$FEATURES_FILE" ]; }; then return 2; fi
  return 0
}
check_features_dir() {
  features_dir_ok
  case $? in
    1) refuse unsafe_path "/etc/edtech/features is not a directory, or not root-owned without group/other write" ;;
    2) refuse unsafe_path "features.json is a symlink or not a regular file" ;;
  esac
}
read_installed() {  # needs IMAGE_ID and TRUST_KEY
  local line
  [ -f "$FEATURES_FILE" ] || return 0
  cp --no-dereference -- "$FEATURES_FILE" "$WORK/installed" 2>/dev/null && [ ! -L "$WORK/installed" ] \
    || refuse unsafe_path "features.json could not be read as a regular file"
  INSTALLED_SHA=$(sha256sum < "$WORK/installed" | cut -c1-64)
  line=$(verifier core.feature_verify installed --client="$CLIENT_SLUG" --public-key="$TRUST_KEY" < "$WORK/installed") \
    || refuse verifier_failed
  if [[ $line =~ ^version\ ([0-9]{1,19})$ ]]; then INSTALLED_VERSION=${BASH_REMATCH[1]}
  elif [ "$line" = "refused bad_public_key" ]; then refuse bad_public_key "the trusted key is not a valid Ed25519 key"
  else refuse verifier_failed; fi
}
read_count() {  # read_count <file> <absent word> : prints the value, <absent word>, or "unreadable"
  local f=$1 v
  if [ ! -e "$f" ] && [ ! -L "$f" ]; then printf '%s' "$2"; return; fi
  if [ -L "$f" ] || [ ! -f "$f" ] || [ "$(stat -c %u "$f")" != 0 ]; then printf unreadable; return; fi
  v=$(head -c 32 -- "$f" 2>/dev/null) || { printf unreadable; return; }
  [[ $v =~ $DIGITS_RE ]] || { printf unreadable; return; }
  # Same length, so string order is numeric order (bash arithmetic would overflow above 2^63-1).
  # shellcheck disable=SC2071  # a string comparison on purpose (LC_ALL=C, equal lengths)
  if [ ${#v} -eq 19 ] && [[ "$v" > "$MAX_INT" ]]; then printf unreadable; return; fi
  printf '%s' "$v"
}
floor_dir_state() {  # ok | missing | unsafe
  if [ ! -e "$FLOOR_DIR" ] && [ ! -L "$FLOOR_DIR" ]; then echo missing; return; fi
  if [ -L "$FLOOR_DIR" ] || [ ! -d "$FLOOR_DIR" ] || [ "$(stat -c '%u %a' "$FLOOR_DIR")" != "0 700" ] \
     || ! path_safe /var/lib/edtech; then echo unsafe; return; fi
  echo ok
}
write_floor() {  # write_floor <version> : temp file in the same folder, fsync, rename, fsync the folder
  local tmp
  tmp=$(mktemp "$FLOOR_DIR/.floor.XXXXXX") || return 1
  TMPS+=("$tmp")
  if printf '%s\n' "$1" > "$tmp" && chown root:root "$tmp" && chmod 0600 "$tmp" && sync "$tmp" \
     && mv -f -T "$tmp" "$FLOOR_FILE"; then
    sync "$FLOOR_DIR" 2>/dev/null || true
    return 0
  fi
  rm -f -- "$tmp"; return 1
}
write_marker() {  # write_marker <version> : /etc/edtech/features/suspended, root:root 0644, temp + fsync + rename
  local tmp
  tmp=$(mktemp "$FEATURES_DIR/.suspended.XXXXXX") || return 1
  TMPS+=("$tmp")
  if printf '%s\n' "$1" > "$tmp" && chown root:root "$tmp" && chmod 0644 "$tmp" && sync "$tmp" \
     && [ ! -L "$MARKER_FILE" ] && mv -f -T -- "$tmp" "$MARKER_FILE"; then
    sync "$FEATURES_DIR" 2>/dev/null || true
    return 0
  fi
  rm -f -- "$tmp"; return 1
}
remove_marker() {  # also checks, after the removal, that no file and no link is left (review of #162)
  [ ! -L "$MARKER_FILE" ] && rm -f -- "$MARKER_FILE" && sync "$FEATURES_DIR" 2>/dev/null
  [ ! -e "$MARKER_FILE" ] && [ ! -L "$MARKER_FILE" ]
}
max() { local m=0 x; for x in "$@"; do [[ $x =~ $DIGITS_RE ]] && [ "$x" -gt "$m" ] && m=$x; done; echo "$m"; }

# ── the trusted key (P-ROT.md §4.3; SERVER_CONTRACT.md §4) ──────────────────────────────────────────────────
TRUST_KEY=""; TRUST_FP=""; ROTATED=0
trust_line() {  # trust_line <file> <regex> : prints its one line. rc 1: absent. rc 2: unusable (a symlink, not a
  # regular file, not root-owned or group/other-writable, larger than 256 bytes, or not exactly "<value>\n")
  local f=$1 v sz
  if [ ! -e "$f" ] && [ ! -L "$f" ]; then return 1; fi
  [ -f "$f" ] && root_safe "$f" || return 2
  sz=$(stat -c %s -- "$f" 2>/dev/null) || return 2
  [ "$sz" -le 256 ] || return 2
  v=$(head -c 257 -- "$f" 2>/dev/null) || return 2
  [[ $v =~ $2 ]] && [ "$sz" -eq $(( ${#v} + 1 )) ] || return 2
  printf '%s' "$v"
}
exists() { [ -e "$1" ] || [ -L "$1" ]; }
key_canonical() {  # key_canonical <43 chars> : base64url that decodes to 32 bytes and re-encodes to the same text
  local re
  [[ $1 =~ $KEY_RE ]] || return 1
  re=$(printf '%s=' "$1" | tr -- '-_' '+/' | base64 -d 2>/dev/null | base64 -w 0 | tr -- '+/' '-_' | tr -d '=')
  [ "$re" = "$1" ]
}
fp_of() {  # fp_of <key text> : "sha256:<hex>" of the 32 raw bytes (base64url or base64, padding optional)
  local k=${1//=/} n
  k=$(printf '%s' "$k" | tr -- '-_' '+/')
  case $(( ${#k} % 4 )) in 2) k="$k==" ;; 3) k="$k=" ;; 1) return 1 ;; esac
  n=$(printf '%s' "$k" | base64 -d 2>/dev/null | wc -c) || return 1
  [ "$n" -eq 32 ] || return 1
  printf 'sha256:%s' "$(printf '%s' "$k" | base64 -d 2>/dev/null | sha256sum | cut -c1-64)"
}
mode_is() { [ "$(stat -c '%u:%g %a' -- "$1" 2>/dev/null)" = "0:0 $2" ]; }
write_line() {  # write_line <dest> <mode> <line> : temp file in the same folder, fsync, rename (never through a
  # link: rename replaces the link itself), fsync the folder
  local dest=$1 dir tmp
  dir=$(dirname -- "$dest")
  tmp=$(mktemp "$dir/.$(basename -- "$dest").XXXXXX") || return 1
  TMPS+=("$tmp")
  if printf '%s\n' "$3" > "$tmp" && chown root:root "$tmp" && chmod "$2" "$tmp" && sync "$tmp" \
     && { [ -L "$dest" ] || [ ! -d "$dest" ]; } && mv -f -T -- "$tmp" "$dest"; then
    sync "$dir" 2>/dev/null || true
    return 0
  fi
  rm -f -- "$tmp"; return 1
}
etc_pair_ok() {  # the /etc pair holds exactly the installer's key and fingerprint, root:root 0644
  local ek em
  ek=$(trust_line "$ETC_KEY" "$KEY_RE") && em=$(trust_line "$ETC_MARK" "$FP_RE") \
    && [ "$ek" = "$TRUST_KEY" ] && [ "$em" = "$TRUST_FP" ] && mode_is "$ETC_KEY" 644 && mode_is "$ETC_MARK" 644
}
resolve_trust() {  # sets TRUST_KEY, TRUST_FP, ROTATED; repairs the /etc pair (not in --init-floor). Needs the
  # features folder checked (check_features_dir) and the deploy lock held.
  local vk vm rc
  if [ "$(floor_dir_state)" = ok ]; then
    vm=$(trust_line "$VAR_MARK" "$FP_RE"); rc=$?
  elif exists "$VAR_MARK"; then
    rc=2   # a marker in a folder that is not root 0700: unusable
  else
    rc=1
  fi
  case $rc in
    2) refuse trust_inconsistent "/var/lib/edtech/features/rotated is not a root-owned file holding one fingerprint (or its folder is not root 0700); restore the trust with features-trust-reset.sh" ;;
    0)
      { vk=$(trust_line "$VAR_KEY" "$KEY_RE") && key_canonical "$vk"; } \
        || refuse trust_inconsistent "/var/lib/edtech/features/rotated exists but trusted_key is missing or unreadable; restore the trust with features-trust-reset.sh"
      [ "$(fp_of "$vk")" = "$vm" ] \
        || refuse trust_inconsistent "/var/lib/edtech/features/trusted_key does not match the rotated marker; restore the trust with features-trust-reset.sh"
      TRUST_KEY=$vk; TRUST_FP=$vm; ROTATED=1
      if ! etc_pair_ok && [ "$MODE" != init ]; then
        # /var/lib is the source of truth; /etc is its projection (key first, then the marker, as a rotation does).
        { install -d -o root -g root -m 0755 "$FEATURES_DIR" && features_dir_ok \
            && write_line "$ETC_KEY" 0644 "$TRUST_KEY" && write_line "$ETC_MARK" 0644 "$TRUST_FP" && etc_pair_ok; } \
          || refuse trust_inconsistent "the /etc/edtech/features trust files differ from the installer's and could not be repaired"
        TRUST_REPAIRED=true
      fi
      # features install: the env line follows the trusted key too (review of #169), so deleting both /etc trust files
      # can never bring back an old key. A rotation updates it itself.
      if [ "$MODE" = install ] && [ "$PUBKEY" != "$TRUST_KEY" ]; then
        if env_set_key "$TRUST_KEY"; then
          TRUST_REPAIRED=true
        else
          logger -t edtech-ops -p auth.crit -- "features install: FEATURES_PUBLIC_KEY in backend/.env.prod differs from the trusted key and could not be updated (it must be exactly one plain line)" 2>/dev/null || true
        fi
      fi ;;
    *)
      # Never rotated (as far as /var/lib says). Anything else that says otherwise refuses: falling back to the env
      # key would re-trust the old key.
      if exists "$VAR_KEY" || exists "$VAR_STATE"; then
        refuse trust_inconsistent "/var/lib/edtech/features has trusted_key or rotation_state without the rotated marker; restore the trust with features-trust-reset.sh"
      fi
      if exists "$ETC_MARK" || exists "$ETC_KEY"; then
        refuse trust_inconsistent "/etc/edtech/features has trust files but /var/lib/edtech/features/rotated is missing; restore the trust with features-trust-reset.sh"
      fi
      [[ $PUBKEY =~ ^[A-Za-z0-9_+/=-]{40,64}$ ]] || refuse bad_public_key "FEATURES_PUBLIC_KEY in backend/.env.prod is missing or malformed"
      TRUST_FP=$(fp_of "$PUBKEY") || refuse bad_public_key "FEATURES_PUBLIC_KEY in backend/.env.prod is not 32 bytes"
      TRUST_KEY=$PUBKEY ;;
  esac
}

# ── FEATURES_PUBLIC_KEY in backend/.env.prod (P-ROT-b: updated to the new key on every rotation) ──────────────
env_line_ok() {  # exactly one FEATURES_PUBLIC_KEY line, in the plain form; no other line is read or printed
  [ "$(grep -c '^FEATURES_PUBLIC_KEY=' "$ENV_PROD" 2>/dev/null)" = 1 ] \
    && [ "$(grep -cE '^[[:space:]]*(export[[:space:]]+)?FEATURES_PUBLIC_KEY[[:space:]]*=' "$ENV_PROD" 2>/dev/null)" = 1 ]
}
env_set_key() {  # env_set_key <key> : that one line replaced, owner and mode kept, temp + fsync + rename
  local key=$1 st tmp dir
  [[ $key =~ $KEY_RE ]] && env_line_ok && root_safe "$ENV_PROD" && [ -f "$ENV_PROD" ] || return 1
  [ "$(conf_get "$ENV_PROD" FEATURES_PUBLIC_KEY)" != "$key" ] || return 0
  st=$(stat -c '%u:%g %a' -- "$ENV_PROD") || return 1
  dir=$(dirname -- "$ENV_PROD")
  tmp=$(mktemp "$dir/.env.prod.XXXXXX") || return 1
  TMPS+=("$tmp")
  if sed "s/^FEATURES_PUBLIC_KEY=.*\$/FEATURES_PUBLIC_KEY=$key/" -- "$ENV_PROD" > "$tmp" \
     && cmp -s <(grep -v '^FEATURES_PUBLIC_KEY=' -- "$ENV_PROD") <(grep -v '^FEATURES_PUBLIC_KEY=' -- "$tmp") \
     && [ "$(wc -l < "$tmp")" = "$(wc -l < "$ENV_PROD")" ] && [ "$(grep -cx "FEATURES_PUBLIC_KEY=$key" "$tmp")" = 1 ] \
     && chown "${st% *}" "$tmp" && chmod "${st#* }" "$tmp" && sync "$tmp" \
     && [ ! -L "$ENV_PROD" ] && mv -f -T -- "$tmp" "$ENV_PROD"; then
    sync "$dir" 2>/dev/null || true
    return 0
  fi
  rm -f -- "$tmp"; return 1
}

# ── installing a verified features file (features install, and a rotation's paired file) ─────────────────────
# A temp file in the same folder (mktemp creates it exclusively), root:root 0644, fsync, rename over features.json
# (rename replaces a path, it never writes through a link), fsync the folder.
# The suspended marker (phase-3 §4.3 item 2): for a file with suspended_mode it is written BEFORE the file is
# renamed into place, so no crash can leave a suspended file installed without its marker; if the rename then
# fails, the marker is put back as it was. For a file without suspended_mode (always a higher version than the
# marker: the marker is part of the floor) it is removed only AFTER the new file is in place.
# install_file <candidate> <version> <suspended 0|1> : 0 installed; 1 nothing changed; 2 not installed and the
# suspended marker could not be put back. Never exits (a rotation must be able to undo its trust writes).
install_file() {
  local cand=$1 version=$2 susp=$3 tmp
  install -d -o root -g root -m 0755 "$FEATURES_DIR" && features_dir_ok || return 1
  if [ "$susp" = 1 ]; then write_marker "$version" || return 1; fi
  tmp=$(mktemp "$FEATURES_DIR/.features.json.XXXXXX") || { restore_marker "$susp" && return 1; return 2; }
  TMPS+=("$tmp")
  if ! { cat -- "$cand" > "$tmp" && chown root:root "$tmp" && chmod 0644 "$tmp" && sync "$tmp" \
         && cmp -s -- "$cand" "$tmp" && [ ! -L "$FEATURES_FILE" ] && mv -f -T -- "$tmp" "$FEATURES_FILE"; }; then
    rm -f -- "$tmp"
    restore_marker "$susp" && return 1
    return 2
  fi
  sync "$FEATURES_DIR" 2>/dev/null || true
  return 0
}
restore_marker() {  # restore_marker <suspended> : the marker as it was before install_file
  [ "$1" = 1 ] || return 0
  if [ "$marker" = absent ]; then remove_marker; else write_marker "$marker"; fi
}
after_install() {  # after_install <status> <version> <suspended> : raise the floor, then remove a marker (exits on failure)
  write_floor "$2" || out "$1" floor_update_failed 7 "installed, but the floor file was not raised; it still counts through the installed file"
  if [ "$3" = 0 ] && [ "$marker" != absent ]; then
    remove_marker || out "$1" marker_update_failed 9 "installed, but the suspended marker could not be removed: the server stays suspended"
  fi
}

# ── --init-floor (root shell; edtech-ops-setup.sh) ───────────────────────────────────────────────────────────
if [ "$MODE" = init ]; then
  case $(floor_dir_state) in
    unsafe) refuse floor_unreadable "/var/lib/edtech/features is not a root 0700 directory" ;;
    ok)
      f=$(read_count "$FLOOR_FILE" missing)
      if [ "$f" = missing ] || [ "$f" = unreadable ]; then
        # The restore value: the highest of the verified installed file and the marker (computed quietly; if it
        # cannot be computed, the message says how to find it).
        others=$(QUIET=1; m=$(read_count "$MARKER_FILE" absent); [ "$m" != unreadable ] || exit 1
                 if [ -e "$FEATURES_FILE" ] || [ -L "$FEATURES_FILE" ]; then
                   load_config; lock_and_resolve; check_features_dir; resolve_trust; read_installed
                 fi
                 max "$INSTALLED_VERSION" "${m/absent/0}") || others=""
        restore="restore it by hand (docs/FEATURES_INSTALL.md) to at least ${others:-the version of the installed features.json and of the suspended marker (they could not be read now)}"
        [ "$f" = missing ] && refuse floor_missing "the floor file was removed: it is never recreated; $restore"
        refuse floor_unreadable "the floor file is not a root-owned whole number; $restore"
      fi
      OUT_VERSION=$f; out exists "" 0 ;;
  esac
  # First time on this server: the highest of the verified installed file and the suspended marker, or 0.
  check_features_dir
  marker=$(read_count "$MARKER_FILE" absent)
  [ "$marker" != unreadable ] || refuse marker_unreadable "/etc/edtech/features/suspended is not a root-owned whole number"
  if [ -e "$FEATURES_FILE" ]; then
    load_config
    lock_and_resolve
    resolve_trust
    read_installed
  fi
  floor=$(max "$INSTALLED_VERSION" "${marker/absent/0}")
  install -d -o root -g root -m 0755 /var/lib/edtech && install -d -o root -g root -m 0700 "$FLOOR_DIR" \
    && write_floor "$floor" || { rm -f -- "$FLOOR_FILE"; rmdir -- "$FLOOR_DIR" 2>/dev/null; refuse install_failed "could not write the floor file"; }
  OUT_VERSION=$floor; out created "" 0
fi

# ── stdin, bounded, before any lock is taken ─────────────────────────────────────────────────────────────────
if [ "$MODE" = rotate ]; then
  # The rotation file, then (with no separator) the paired features file. The rotation file ends at its first line
  # that is exactly "}" (the signer writes the envelope indent 2 with a final newline); its size is the verifier's
  # --rotation-length, and the bytes hashed here are the bytes verified and installed.
  timeout 120 head -c $((2 * MAX_BYTES + 1)) > "$WORK/input" 2>/dev/null
  size=$(stat -c %s "$WORK/input")
  [ "$size" -gt 0 ] || refuse no_input "nothing on stdin"
  [ "$size" -le $((2 * MAX_BYTES)) ] || refuse too_large "more than 2 x 65536 bytes"
  n=$(grep -a -n -m 1 -x '}' "$WORK/input" | cut -d: -f1)
  if [[ $n =~ ^[0-9]+$ ]]; then
    head -n "$n" "$WORK/input" > "$WORK/rotation"; tail -n +"$((n + 1))" "$WORK/input" > "$WORK/paired"
  else
    [ "$size" -le $MAX_BYTES ] || refuse too_large "the rotation file is more than 65536 bytes"
    refuse bad_format "no_envelope_end: no line that is exactly } ends the rotation file (the signer's indent-2 envelope)"
  fi
  rsize=$(stat -c %s "$WORK/rotation"); psize=$(stat -c %s "$WORK/paired")
  cmp -s "$WORK/input" <(cat "$WORK/rotation" "$WORK/paired") || refuse install_failed "stdin could not be split"
  OUT_SHA=$(sha256sum < "$WORK/rotation" | cut -c1-64)
  [ "$rsize" -le $MAX_BYTES ] || refuse too_large "the rotation file is more than 65536 bytes"
  [ "$psize" -le $MAX_BYTES ] || refuse too_large "the paired features file is more than 65536 bytes"
  if [ "$psize" -eq 0 ]; then
    [ "$UNPAIRED" = 1 ] || refuse rotation_unpaired "a rotation needs its paired features file signed by the new key on the same stdin"
    PAIRED_STATUS=absent
  else
    [ "$UNPAIRED" = 0 ] || refuse usage "--without-paired-file was given, but a paired file followed the rotation"
    PAIRED_SHA=$(sha256sum < "$WORK/paired" | cut -c1-64)
  fi
else
  timeout 120 head -c $((MAX_BYTES + 1)) > "$WORK/candidate" 2>/dev/null
  size=$(stat -c %s "$WORK/candidate")
  [ "$size" -gt 0 ] || refuse no_input "nothing on stdin"
  [ "$size" -le $MAX_BYTES ] || refuse too_large "more than 65536 bytes"
  OUT_SHA=$(sha256sum < "$WORK/candidate" | cut -c1-64)
fi

load_config
lock_and_resolve
check_features_dir
resolve_trust
read_installed
marker=$(read_count "$MARKER_FILE" absent)
case $(floor_dir_state) in
  missing) floor=missing ;;
  unsafe) floor=unreadable ;;
  ok) floor=$(read_count "$FLOOR_FILE" missing) ;;
esac

# ── features install ─────────────────────────────────────────────────────────────────────────────────────────
if [ "$MODE" = install ]; then
  line=$(verifier core.feature_verify check --client="$CLIENT_SLUG" --public-key="$TRUST_KEY" --floor="$floor" \
         --marker="$marker" --installed-version="$INSTALLED_VERSION" --installed-sha256="$INSTALLED_SHA" < "$WORK/candidate") \
    || refuse verifier_failed
  [[ $line =~ ^(install|unchanged|refused)\ ([a-z_]+|-)\ ([0-9]{1,19}|-)\ ([0-9a-f]{64})\ ([0-9]{1,19}|-)\ ([01])$ ]] \
    || refuse verifier_failed
  decision=${BASH_REMATCH[1]}; reason=${BASH_REMATCH[2]}; version=${BASH_REMATCH[3]}; others=${BASH_REMATCH[5]}
  suspended=${BASH_REMATCH[6]}
  [ "${BASH_REMATCH[4]}" = "$OUT_SHA" ] || refuse verifier_failed
  [ "$version" = - ] || OUT_VERSION=$version

  case $decision in
    refused)
      case $reason in
        floor_missing) refuse floor_missing "the floor file /var/lib/edtech/features/floor is missing; restore it by hand to at least $others (the highest of the verified installed file and the suspended marker)" ;;
        floor_unreadable) refuse floor_unreadable "the floor file /var/lib/edtech/features/floor is unreadable; restore it by hand to at least $others (the highest of the verified installed file and the suspended marker)" ;;
        older_version) refuse older_version "the version is below the floor" ;;
        equal_version_differs) refuse equal_version_differs "the version equals the floor, but the file is not the one installed" ;;
        *) refuse "$reason" ;;
      esac ;;
    unchanged)
      # The very file that is installed: nothing is written, except raising a floor file that is behind it and
      # restoring the suspended marker of a suspended file (fail closed: it never removes one here).
      if [ "$floor" -lt "$version" ] 2>/dev/null; then write_floor "$version" || out unchanged floor_update_failed 7; fi
      if [ "$suspended" = 1 ] && { [ "$marker" = absent ] || [ "$marker" -lt "$version" ]; }; then
        write_marker "$version" || out unchanged marker_update_failed 9 "the suspended marker could not be written"
      fi
      out unchanged "" 0 ;;
    install) ;;
    *) refuse verifier_failed ;;
  esac

  install_file "$WORK/candidate" "$version" "$suspended"
  case $? in
    0) ;;
    2) refuse install_failed "the file could not be written and the suspended marker could not be put back" ;;
    *) refuse install_failed "the file could not be written; nothing changed" ;;
  esac
  after_install installed "$version" "$suspended"
  out installed "" 0
fi

# ── features rotate (P-ROT-b) ────────────────────────────────────────────────────────────────────────────────
# rotation_state: "<issued_at> <sha256>" of the last accepted rotation (Q4). Both or neither; once the rotated marker
# exists, a missing or unreadable state is `unreadable`, never `absent`: a lost state must not reopen the replay window.
if [ "$ROTATED" = 1 ]; then
  if st=$(trust_line "$VAR_STATE" "$STATE_RE") && [[ $st =~ $STATE_RE ]]; then
    state_issued=${BASH_REMATCH[1]}; state_sha=${BASH_REMATCH[2]}
  else
    state_issued=unreadable; state_sha=-
  fi
else
  state_issued=absent; state_sha=-
fi
[ "$(floor_dir_state)" = ok ] || refuse floor_unreadable "/var/lib/edtech/features is not a root 0700 directory"
env_line_ok || refuse env_update_failed "backend/.env.prod must have exactly one plain FEATURES_PUBLIC_KEY= line (the installer updates it to the new key); nothing changed"

line=$(cat -- "$WORK/rotation" "$WORK/paired" | verifier core.feature_rotation_verify check --client="$CLIENT_SLUG" \
       --trusted-key="$TRUST_KEY" --rotation-length="$rsize" --state-issued-at="$state_issued" \
       --state-sha256="$state_sha" --floor="$floor" --marker="$marker" --installed-version="$INSTALLED_VERSION" \
       --installed-sha256="$INSTALLED_SHA") || refuse verifier_failed
# One line of 13 fields (core/feature_rotation_verify.py), parsed strictly; anything else is verifier_failed.
ROT_RE='^(rotate|unchanged|refused) ([a-z_]+|-) ([0-9a-f]{64}) ([0-9]{1,19}|-) (sha256:[0-9a-f]{64}|-) (sha256:[0-9a-f]{64}|-) ([A-Za-z0-9_-]{43}|-) (install|unchanged|refused|absent|skipped) ([a-z_]+|-) ([0-9]{1,19}|-) ([0-9a-f]{64}|-) ([0-9]{1,19}|-) ([01])$'
[[ $line =~ $ROT_RE ]] || refuse verifier_failed
decision=${BASH_REMATCH[1]}; reason=${BASH_REMATCH[2]}; issued=${BASH_REMATCH[4]}
old_fp=${BASH_REMATCH[5]}; new_fp=${BASH_REMATCH[6]}; new_key=${BASH_REMATCH[7]}
p_decision=${BASH_REMATCH[8]}; p_reason=${BASH_REMATCH[9]}; p_version=${BASH_REMATCH[10]}; p_sha=${BASH_REMATCH[11]}
p_others=${BASH_REMATCH[12]}; suspended=${BASH_REMATCH[13]}
[ "${BASH_REMATCH[3]}" = "$OUT_SHA" ] || refuse verifier_failed
if [ "$psize" -eq 0 ]; then
  [ "$p_decision" = absent ] && [ "$p_sha" = - ] || refuse verifier_failed
else
  [ "$p_decision" != absent ] && [ "$p_sha" = "$PAIRED_SHA" ] || refuse verifier_failed
fi
[ "$old_fp" = - ] || OUT_OLD_FP=$old_fp
[ "$new_fp" = - ] || OUT_NEW_FP=$new_fp
[ "$p_version" = - ] || OUT_VERSION=$p_version

case $decision in
  refused)
    if [ "$reason" = paired_refused ]; then
      [ "$p_decision" = refused ] && [ "$p_reason" != - ] || refuse verifier_failed
      PAIRED_STATUS=refused; PAIRED_REASON=$p_reason
      case $p_reason in
        floor_missing|floor_unreadable) refuse paired_refused "the paired file was refused: the floor file is missing or unreadable; restore it by hand to at least $p_others" ;;
        *) refuse paired_refused "the rotation verifies, but its paired features file does not (see paired_reason); nothing changed" ;;
      esac
    fi
    case $reason in
      bad_public_key|state_unreadable|too_large|bad_json|bad_format|unsigned|bad_encoding|bad_signature|bad_payload) refuse "$reason" ;;
      wrong_client|stale_rotation|bad_new_key|same_key|not_yet_valid|expired|lifetime_too_long|rotation_rollback) refuse "$reason" ;;
      *) refuse verifier_failed ;;
    esac ;;
  rotate)
    # Checked again here: the verifier's old fingerprint is the key trusted now, and the new key has the new one.
    [[ $issued =~ $DIGITS_RE ]] && [ "$old_fp" = "$TRUST_FP" ] && key_canonical "$new_key" && [ "$new_key" != "$TRUST_KEY" ] \
      && [ "$(fp_of "$new_key")" = "$new_fp" ] || refuse verifier_failed ;;
  unchanged)
    [ "$ROTATED" = 1 ] && [ "$new_fp" = "$TRUST_FP" ] && [ "$new_key" = "$TRUST_KEY" ] || refuse verifier_failed ;;
  *) refuse verifier_failed ;;
esac
case $p_decision in
  install|unchanged) PAIRED_STATUS=$p_decision ;;
  absent) [ "$UNPAIRED" = 1 ] || refuse verifier_failed ;;
  *) refuse verifier_failed ;;
esac
[ "$p_decision" != install ] || [[ $p_version =~ $DIGITS_RE ]] || refuse verifier_failed

# From here on nothing is interrupted by a hangup or a signal: every step either completes or is put back.
trap '' HUP INT TERM

if [ "$decision" = unchanged ]; then
  # A retry after a lost result: the trust is already the new key. Finish what may be missing: the env key line,
  # then the paired file.
  if [ "$(conf_get "$ENV_PROD" FEATURES_PUBLIC_KEY)" != "$TRUST_KEY" ]; then
    env_set_key "$TRUST_KEY" || out unchanged env_update_failed 60 "the trust is rotated, but FEATURES_PUBLIC_KEY in backend/.env.prod could not be updated"
    TRUST_REPAIRED=true
  fi
  if [ "$p_decision" = install ]; then
    install_file "$WORK/paired" "$p_version" "$suspended"
    case $? in
      0) PAIRED_STATUS=installed ;;
      2) out unchanged install_failed 6 "the paired file could not be written and the suspended marker could not be put back" ;;
      *) out unchanged install_failed 6 "the paired file could not be written; the trust was already rotated" ;;
    esac
    after_install unchanged "$p_version" "$suspended"
  fi
  out unchanged "" 0
fi

# rotate: keep what is there now, so a failed step puts every file back as it was.
{ install -d -o root -g root -m 0755 "$FEATURES_DIR" && features_dir_ok; } \
  || refuse unsafe_path "/etc/edtech/features is not a root-owned folder without group/other write; nothing changed"
mkdir -p "$WORK/keep" || refuse install_failed
keep_names=(var_key var_mark var_state etc_key etc_mark)
keep_paths=("$VAR_KEY" "$VAR_MARK" "$VAR_STATE" "$ETC_KEY" "$ETC_MARK")
keep_modes=(0600 0600 0600 0644 0644)
for i in "${!keep_paths[@]}"; do
  p=${keep_paths[$i]}
  if [ -f "$p" ] && [ ! -L "$p" ]; then
    cp -p -- "$p" "$WORK/keep/${keep_names[$i]}" || refuse install_failed "could not keep a copy of the trust files; nothing changed"
  fi
done
cp -p -- "$ENV_PROD" "$WORK/keep/env_prod" || refuse install_failed "could not keep a copy of backend/.env.prod; nothing changed"
env_restore() {  # back to the kept copy, only when it was changed
  local tmp
  cmp -s -- "$WORK/keep/env_prod" "$ENV_PROD" && return 0
  tmp=$(mktemp "$(dirname -- "$ENV_PROD")/.env.prod.XXXXXX") || return 1
  TMPS+=("$tmp")
  cp -p -- "$WORK/keep/env_prod" "$tmp" && sync "$tmp" && [ ! -L "$ENV_PROD" ] && mv -f -T -- "$tmp" "$ENV_PROD" \
    && { sync "$(dirname -- "$ENV_PROD")" 2>/dev/null; true; } && cmp -s -- "$WORK/keep/env_prod" "$ENV_PROD"
}
restore_trust() {  # every trust file and the env line as they were (a file that did not exist is removed)
  local i p ok=0
  for i in "${!keep_paths[@]}"; do
    p=${keep_paths[$i]}
    if [ -f "$WORK/keep/${keep_names[$i]}" ]; then
      write_line "$p" "${keep_modes[$i]}" "$(cat -- "$WORK/keep/${keep_names[$i]}")" || ok=1
    else
      { { [ -L "$p" ] || [ ! -d "$p" ]; } && rm -f -- "$p"; } || ok=1
    fi
  done
  env_restore || ok=1
  sync "$FLOOR_DIR" "$FEATURES_DIR" 2>/dev/null || true
  return $ok
}
undo() {  # undo <reason> <detail> : put everything back, then refuse; if that fails, trust_inconsistent (critical)
  restore_trust || refuse trust_inconsistent "a rotation step failed and the trust files could not all be put back: check them, then restore with features-trust-reset.sh"
  refuse "$1" "$2"
}

# P-ROT.md §4.4 step 3: /var/lib first (the source of truth), then the /etc projection.
write_line "$VAR_KEY" 0600 "$new_key" && write_line "$VAR_MARK" 0600 "$new_fp" \
  && write_line "$VAR_STATE" 0600 "$issued $OUT_SHA" && write_line "$ETC_KEY" 0644 "$new_key" \
  && write_line "$ETC_MARK" 0644 "$new_fp" \
  || undo install_failed "the trust files could not be written; nothing changed"
# Step 4: read all four back (and the state); they must agree.
TRUST_KEY=$new_key; TRUST_FP=$new_fp
{ [ "$(trust_line "$VAR_KEY" "$KEY_RE")" = "$new_key" ] && [ "$(trust_line "$VAR_MARK" "$FP_RE")" = "$new_fp" ] \
  && [ "$(trust_line "$VAR_STATE" "$STATE_RE")" = "$issued $OUT_SHA" ] && etc_pair_ok; } \
  || undo trust_inconsistent "the trust files read back differ from what was written; nothing changed"
# The env key follows (signer.md §6.3; review of #165): deleting both /etc trust files must never bring back the old key.
env_set_key "$new_key" || undo env_update_failed "FEATURES_PUBLIC_KEY in backend/.env.prod could not be updated; nothing changed"

if [ "$p_decision" = install ]; then
  install_file "$WORK/paired" "$p_version" "$suspended"
  case $? in
    0) PAIRED_STATUS=installed ;;
    2) undo install_failed "the paired file could not be written and the suspended marker could not be put back" ;;
    *) undo install_failed "the paired file could not be written; nothing changed" ;;
  esac
  after_install rotated "$p_version" "$suspended"
fi
if [ "$UNPAIRED" = 1 ]; then
  out rotated "" 0 "rotated WITHOUT a paired file: every gated feature is OFF until a features file signed by the new key is installed"
fi
out rotated "" 0
