#!/usr/bin/env bash
# features-install.sh: verify a signed flags file, then install it (control-plane phase-3 §3.6; docs/FEATURES_INSTALL.md).
#
# Installed root-owned as /usr/local/lib/edtech/features-install.sh by edtech-ops-setup.sh. Run as root:
#   * by the control plane over SSH as edtech-ops: `ssh edtech-ops@<server> features install`, the file on stdin
#     (edtech-ops-dispatch -> sudo, pinned by sha256 in /etc/sudoers.d/60-edtech-ops, no arguments allowed);
#   * `features-install.sh --init-floor`: ROOT SHELL ONLY (edtech-ops-setup.sh runs it). Writes the floor file once
#     on a server that never had one; never recreates a removed one.
#
# Verification runs INSIDE the deployed backend image, pinned by its image ID (owner decision Q6; nothing is
# installed on the host): `docker run --rm -i --network none --read-only ... <sha256:image id> python -m
# core.feature_verify`. The image is resolved here, never taken from the caller: .deploy/current_version ->
# $REGISTRY_HOST/edtech-backend:<version> -> its image ID; every running django container of the stack must run
# exactly that ID; the image must carry io.edtech.features-verify=1.
#
# Checks (all in core/feature_verify.py): size <= 65536, the envelope, the Ed25519 signature against
# FEATURES_PUBLIC_KEY (backend/.env.prod), client == CLIENT_SLUG (.env), version >= 1, issued_at < expires_at, not
# expired, issued_at at most 300 s ahead, version >= the floor; an EQUAL version only when byte-identical to the
# installed file (then "unchanged", nothing written).
# The floor: the highest of /var/lib/edtech/features/floor (root 0600), the installed file's version when its
# signature verifies for this client (even expired), and the suspended marker /etc/edtech/features/suspended
# (phase-3 §4.3), which this installer writes. A missing or unreadable floor file refuses.
#
# Writes: /etc/edtech/features/features.json (root:root 0644) through a temp file in that folder and rename, never
# following a symlink; then the floor file, atomically. Under $APP_DIR/.deploy/deploy.lock, like deploy.sh.
# The suspended marker /etc/edtech/features/suspended (root:root 0644, the version; phase-3 §4.3 item 2): written
# before a file with suspended_mode is renamed into place; removed after a (necessarily higher) file without it is.
# Output: one JSON line {"step":"features","status":"installed"|"unchanged"|"refused","version":N|null,
#   "sha256":"<hex>"|null,"reason":"<code>"|null,"exit_code":N[,"detail":"..."]}
# Exit codes (docs/FEATURES_INSTALL.md):
#   0 installed or unchanged
#   2 usage  3 busy  4 config  5 bad_public_key  6 install_failed  7 floor_update_failed (installed; floor not raised)
#   8 no_input  9 marker_update_failed (installed or unchanged; the suspended marker could not be removed / written)
#   10 too_large  11 bad_json  12 bad_format  13 unsigned  14 bad_encoding  15 bad_signature
#   16 bad_payload  17 wrong_client  18 not_yet_valid  19 expired  20 older_version  21 equal_version_differs
#   30 floor_missing  31 floor_unreadable  32 marker_unreadable  33 unsafe_path
#   40 no_verifier_image  41 verifier_unavailable  42 verifier_failed
# Next (P-ROT, not here): a `rotate` mode for signed key-rotation files, and the trusted key read from
# /var/lib/edtech/features/trusted_key instead of FEATURES_PUBLIC_KEY once a rotation happened.
set -uo pipefail
umask 077
trap '' PIPE   # a gone SSH client: writes fail instead of killing the script before its audit log line
export PATH=/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C

readonly CONF=/etc/edtech/deploy.conf
readonly FEATURES_DIR=/etc/edtech/features
readonly FEATURES_FILE=$FEATURES_DIR/features.json
readonly MARKER_FILE=$FEATURES_DIR/suspended
readonly FLOOR_DIR=/var/lib/edtech/features
readonly FLOOR_FILE=$FLOOR_DIR/floor
readonly MAX_BYTES=65536
readonly VERSION_RE='^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$'
readonly DIGITS_RE='^[0-9]{1,19}$'
readonly MAX_INT=9223372036854775807   # 2^63-1: a floor or marker above it is unreadable (as in core/feature_verify.py)

code_for() {
  case $1 in
    usage) echo 2 ;; busy) echo 3 ;; config) echo 4 ;; bad_public_key) echo 5 ;; install_failed) echo 6 ;;
    floor_update_failed) echo 7 ;; no_input) echo 8 ;; marker_update_failed) echo 9 ;;
    too_large) echo 10 ;; bad_json) echo 11 ;; bad_format) echo 12 ;; unsigned) echo 13 ;; bad_encoding) echo 14 ;;
    bad_signature) echo 15 ;; bad_payload) echo 16 ;; wrong_client) echo 17 ;; not_yet_valid) echo 18 ;;
    expired) echo 19 ;; older_version) echo 20 ;; equal_version_differs) echo 21 ;;
    floor_missing) echo 30 ;; floor_unreadable) echo 31 ;; marker_unreadable) echo 32 ;; unsafe_path) echo 33 ;;
    no_verifier_image) echo 40 ;; verifier_unavailable) echo 41 ;; *) echo 42 ;;   # verifier_failed, and anything unknown
  esac
}

MODE=install
STEP=features
OUT_VERSION=""; OUT_SHA=""
QUIET=0   # 1 in a subshell that only computes a value: out() then exits without printing or logging
out() {  # out <status> <reason or ""> <exit> [detail: fixed text and numbers only, never input]
  [ "$QUIET" = 0 ] || exit "$3"
  local v=null s=null r=null d=""
  [ -n "$OUT_VERSION" ] && v=$OUT_VERSION
  [ -n "$OUT_SHA" ] && s="\"$OUT_SHA\""
  [ -n "$2" ] && r="\"$2\""
  [ -n "${4:-}" ] && d=",\"detail\":\"$4\""
  # The audit line first: a client that already hung up must not cost the log line (SIGPIPE is ignored too).
  local prio=auth.notice; [ "$1" = refused ] && prio=auth.warning
  [ "$2" = floor_missing ] || [ "$2" = floor_unreadable ] || [ "$2" = floor_update_failed ] \
    || [ "$2" = marker_update_failed ] && prio=auth.crit
  logger -t edtech-ops -p "$prio" -- "features ${MODE}: $1${2:+ ($2)} version=${OUT_VERSION:-none} sha256=${OUT_SHA:-none}" 2>/dev/null || true
  {
    if [ "$MODE" = init ]; then
      printf '{"step":"%s","status":"%s","floor":%s,"reason":%s,"exit_code":%d%s}\n' "$STEP" "$1" "$v" "$r" "$3" "$d"
    else
      printf '{"step":"%s","status":"%s","version":%s,"sha256":%s,"reason":%s,"exit_code":%d%s}\n' "$STEP" "$1" "$v" "$s" "$r" "$3" "$d"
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
elif [ $# -ne 0 ]; then
  refuse usage
fi
[ "$(id -u)" -eq 0 ] || refuse usage

TMPS=()       # every temp file this run creates outside $WORK; the EXIT trap removes what was not renamed
VERIFIER_NAME=""
cleanup() {
  local t
  for t in "${TMPS[@]}"; do [ -n "$t" ] && rm -f -- "$t"; done
  [ -z "$VERIFIER_NAME" ] || docker rm -f "$VERIFIER_NAME" > /dev/null 2>&1 || true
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
APP_DIR=""; CLIENT_SLUG=""; REGISTRY_HOST=""; PUBKEY=""
load_config() {
  root_safe "$CONF" && [ -f "$CONF" ] || refuse config "/etc/edtech/deploy.conf is missing, or not root-owned without group/other write"
  APP_DIR=$(conf_get "$CONF" APP_DIR)
  [[ $APP_DIR =~ ^/[A-Za-z0-9._/-]+$ && $APP_DIR != *..* ]] || refuse config "APP_DIR invalid in deploy.conf"
  [ -f "$APP_DIR/.env" ] && [ -f "$APP_DIR/backend/.env.prod" ] && [ -f "$APP_DIR/docker-compose.prod.yml" ] \
    || refuse config "missing .env, backend/.env.prod or docker-compose.prod.yml in APP_DIR"
  local p
  for p in "$APP_DIR" "$APP_DIR/backend" "$APP_DIR/.env" "$APP_DIR/backend/.env.prod" "$APP_DIR/docker-compose.prod.yml"; do
    root_safe "$p" || refuse config "APP_DIR, backend/, .env, backend/.env.prod and the compose file must be root-owned, no symlink, no group/other write"
  done
  CLIENT_SLUG=$(conf_get "$APP_DIR/.env" CLIENT_SLUG)
  REGISTRY_HOST=$(conf_get "$APP_DIR/.env" REGISTRY_HOST)
  [[ $CLIENT_SLUG =~ ^[a-z0-9]+(-[a-z0-9]+)*$ ]] || refuse config ".env: CLIENT_SLUG missing or invalid"
  [[ $REGISTRY_HOST =~ ^[a-z0-9.-]+(:[0-9]{1,5})?(/[a-z0-9._-]+)*$ ]] || refuse config ".env: REGISTRY_HOST missing or invalid"
  local fd; fd=$(conf_get "$APP_DIR/.env" FEATURES_DIR)
  # The containers mount ${FEATURES_DIR:-/etc/edtech/features}: anything else would install where they never look.
  [ -z "$fd" ] || [ "$fd" = "$FEATURES_DIR" ] || refuse config ".env: FEATURES_DIR is not /etc/edtech/features"
  # A plain FEATURES_PUBLIC_KEY=<key> line (quotes allowed, no "export", no spaces around "=").
  PUBKEY=$(conf_get "$APP_DIR/backend/.env.prod" FEATURES_PUBLIC_KEY)
  [[ $PUBKEY =~ ^[A-Za-z0-9_+/=-]{40,64}$ ]] || refuse bad_public_key "FEATURES_PUBLIC_KEY in backend/.env.prod is missing or malformed"
}

# ── the verifier image: the deployed backend, by image ID ──────────────────────────────────────────────────
IMAGE_ID=""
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
  [ "$(docker image inspect -f '{{ index .Config.Labels "io.edtech.features-verify" }}' "$IMAGE_ID" 2>/dev/null)" = 1 ] \
    || refuse verifier_unavailable "the deployed backend image predates the verifier (no io.edtech.features-verify label)"
  ids=$(PLATFORM_VERSION=$ver docker compose --project-directory "$APP_DIR" -f "$APP_DIR/docker-compose.prod.yml" \
        ps -q django 2>/dev/null) || refuse no_verifier_image "cannot list the stack's django containers"
  for id in $ids; do
    img=$(docker inspect -f '{{.Image}}' "$id" 2>/dev/null)
    [ "$img" = "$IMAGE_ID" ] || refuse no_verifier_image "a django container runs another image than current_version"
  done
}
verifier() {  # verifier <mode> [--opt=value...] < file : one line on stdout. Options ALWAYS in --opt=value form:
  # a base64url key may start with "-", which argparse would take for an option in the two-word form.
  local rc
  VERIFIER_NAME=edtech-features-verify-$$-$RANDOM
  timeout 120 docker run --rm -i --name "$VERIFIER_NAME" --pull never --network none --read-only --cap-drop ALL \
    --security-opt no-new-privileges --user 65534:65534 --pids-limit 64 --memory 256m --ipc none \
    --log-driver none --entrypoint python -w /app "$IMAGE_ID" -m core.feature_verify "$@" 2>/dev/null
  rc=$?
  [ $rc -ne 124 ] || docker rm -f "$VERIFIER_NAME" > /dev/null 2>&1 || true
  VERIFIER_NAME=""
  return $rc
}

# ── the installed file, the marker, the floor (read without following a symlink) ─────────────────────────────
INSTALLED_VERSION=0; INSTALLED_SHA=-
check_features_dir() {
  if [ -L "$FEATURES_DIR" ] || { [ -e "$FEATURES_DIR" ] && [ ! -d "$FEATURES_DIR" ]; }; then
    refuse unsafe_path "/etc/edtech/features is not a directory"
  fi
  if [ -d "$FEATURES_DIR" ] && ! root_safe "$FEATURES_DIR"; then refuse unsafe_path "/etc/edtech/features is not root-owned without group/other write"; fi
  if [ -L "$FEATURES_FILE" ] || { [ -e "$FEATURES_FILE" ] && [ ! -f "$FEATURES_FILE" ]; }; then
    refuse unsafe_path "features.json is a symlink or not a regular file"
  fi
}
read_installed() {  # needs IMAGE_ID
  local line
  [ -f "$FEATURES_FILE" ] || return 0
  cp --no-dereference -- "$FEATURES_FILE" "$WORK/installed" 2>/dev/null && [ ! -L "$WORK/installed" ] \
    || refuse unsafe_path "features.json could not be read as a regular file"
  INSTALLED_SHA=$(sha256sum < "$WORK/installed" | cut -c1-64)
  line=$(verifier installed --client="$CLIENT_SLUG" --public-key="$PUBKEY" < "$WORK/installed") || refuse verifier_failed
  if [[ $line =~ ^version\ ([0-9]{1,19})$ ]]; then INSTALLED_VERSION=${BASH_REMATCH[1]}
  elif [ "$line" = "refused bad_public_key" ]; then refuse bad_public_key "FEATURES_PUBLIC_KEY is not a valid Ed25519 key"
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
     || ! root_safe /var/lib/edtech; then echo unsafe; return; fi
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
remove_marker() { [ ! -L "$MARKER_FILE" ] && rm -f -- "$MARKER_FILE" && sync "$FEATURES_DIR" 2>/dev/null; [ ! -e "$MARKER_FILE" ]; }
max() { local m=0 x; for x in "$@"; do [[ $x =~ $DIGITS_RE ]] && [ "$x" -gt "$m" ] && m=$x; done; echo "$m"; }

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
                 if [ -e "$FEATURES_FILE" ] || [ -L "$FEATURES_FILE" ]; then load_config; lock_and_resolve; check_features_dir; read_installed; fi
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
    read_installed
  fi
  floor=$(max "$INSTALLED_VERSION" "${marker/absent/0}")
  install -d -o root -g root -m 0755 /var/lib/edtech && install -d -o root -g root -m 0700 "$FLOOR_DIR" \
    && write_floor "$floor" || { rm -f -- "$FLOOR_FILE"; rmdir -- "$FLOOR_DIR" 2>/dev/null; refuse install_failed "could not write the floor file"; }
  OUT_VERSION=$floor; out created "" 0
fi

# ── features install ─────────────────────────────────────────────────────────────────────────────────────────
# stdin first, bounded, before any lock is taken: at most MAX_BYTES + 1 bytes are read.
timeout 120 head -c $((MAX_BYTES + 1)) > "$WORK/candidate" 2>/dev/null
size=$(stat -c %s "$WORK/candidate")
[ "$size" -gt 0 ] || refuse no_input "nothing on stdin"
[ "$size" -le $MAX_BYTES ] || refuse too_large "more than 65536 bytes"
OUT_SHA=$(sha256sum < "$WORK/candidate" | cut -c1-64)

load_config
lock_and_resolve
check_features_dir
read_installed
marker=$(read_count "$MARKER_FILE" absent)
case $(floor_dir_state) in
  missing) floor=missing ;;
  unsafe) floor=unreadable ;;
  ok) floor=$(read_count "$FLOOR_FILE" missing) ;;
esac

line=$(verifier check --client="$CLIENT_SLUG" --public-key="$PUBKEY" --floor="$floor" --marker="$marker" \
       --installed-version="$INSTALLED_VERSION" --installed-sha256="$INSTALLED_SHA" < "$WORK/candidate") \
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

# Install: a temp file in the same folder (mktemp creates it exclusively), root:root 0644, fsync, rename over
# features.json (rename replaces a path, it never writes through a link), fsync the folder.
# The suspended marker (phase-3 §4.3 item 2): for a file with suspended_mode it is written BEFORE the file is
# renamed into place, so no crash can leave a suspended file installed without its marker; if the rename then
# fails, the marker is put back as it was. For a file without suspended_mode (always a higher version than the
# marker: the marker is part of the floor) it is removed only AFTER the new file is in place.
install -d -o root -g root -m 0755 "$FEATURES_DIR" || refuse install_failed
check_features_dir
if [ "$suspended" = 1 ]; then
  write_marker "$version" || refuse install_failed "the suspended marker could not be written; nothing installed"
fi
restore_marker() {
  [ "$suspended" = 1 ] || return 0
  if [ "$marker" = absent ]; then remove_marker; else write_marker "$marker"; fi
}
tmp=$(mktemp "$FEATURES_DIR/.features.json.XXXXXX") || refuse install_failed
TMPS+=("$tmp")
if ! { cat -- "$WORK/candidate" > "$tmp" && chown root:root "$tmp" && chmod 0644 "$tmp" && sync "$tmp" \
       && cmp -s -- "$WORK/candidate" "$tmp" && mv -f -T -- "$tmp" "$FEATURES_FILE"; }; then
  rm -f -- "$tmp"
  restore_marker || refuse install_failed "the file could not be written and the suspended marker could not be put back"
  refuse install_failed "the file could not be written; nothing changed"
fi
sync "$FEATURES_DIR" 2>/dev/null || true
write_floor "$version" || out installed floor_update_failed 7 "installed, but the floor file was not raised; it still counts through the installed file"
if [ "$suspended" = 0 ] && [ "$marker" != absent ]; then
  remove_marker || out installed marker_update_failed 9 "installed, but the suspended marker could not be removed: the server stays suspended"
fi
out installed "" 0
