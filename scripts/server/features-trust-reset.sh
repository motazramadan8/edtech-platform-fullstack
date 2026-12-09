#!/usr/bin/env bash
# features-trust-reset.sh: the break-glass for the signed flags file's key (control-plane docs/design/signer.md §6.3;
# the platform's design check P-ROT.md §4.7; docs/FEATURES_INSTALL.md "Break-glass").
#
#   features-trust-reset.sh --pubkey <43 base64url chars> --fingerprint sha256:<64 hex>
#
# ROOT SHELL ONLY. Installed root:root 0700 as /usr/local/lib/edtech/features-trust-reset.sh by edtech-ops-setup.sh.
# It is never in sudoers and never reachable through edtech-ops-dispatch; run through sudo by edtech-ops it refuses.
#
# A suspected leak of the trusted key: a revocation never relies on a file signed by the leaked key. This one command
# writes the new public key into EVERY place a key is trusted, so none can be forgotten:
#   /var/lib/edtech/features/trusted_key      root 0600  the installer's key (the source of truth)
#   /var/lib/edtech/features/rotated          root 0600  its fingerprint (created on a server that never rotated)
#   /var/lib/edtech/features/rotation_state   root 0600  "<now> <64 zeros>": no rotation issued before now replays
#   /etc/edtech/features/trusted_key.pub      root 0644  the runtime's key (mounted read-only into django and worker)
#   /etc/edtech/features/rotated              root 0644  its fingerprint
#   FEATURES_PUBLIC_KEY in backend/.env.prod             that one line; the file's owner, mode and other lines kept
# Each a temp file + fsync + rename (never through a symlink), in that order, under the deploy lock. It checks that the
# fingerprint is the key's before writing anything, and reads every file back after. It restarts nothing: once a
# rotated marker exists the runtime reads trusted_key.pub (within its 2 s cache) and never the env key, so no
# `django`/`worker` recreate is needed for the .env.prod change either.
# Safe to re-run with the same arguments (a failure part way: run it again). Afterwards, every features file signed by
# the old key is refused: install one signed by the new key (`features install`).
# Output: one JSON line {"step":"features-trust-reset","status":"reset"|"refused","fingerprint":...,"reason":...,
# "exit_code":N}. Exit: 0 reset, 2 usage, 3 busy, 4 config, 6 write_failed, 50 trust_inconsistent (read back differs).
set -uo pipefail
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C

readonly CONF=/etc/edtech/deploy.conf
readonly FEATURES_DIR=/etc/edtech/features
readonly FLOOR_DIR=/var/lib/edtech/features
readonly KEY_RE='^[A-Za-z0-9_-]{43}$'
readonly FP_RE='^sha256:[0-9a-f]{64}$'
readonly ZEROS=0000000000000000000000000000000000000000000000000000000000000000

FP=""
out() {  # out <status> <reason or ""> <exit> <message: fixed text only>
  local r=null f=null; [ -n "$2" ] && r="\"$2\""; [[ $FP =~ $FP_RE ]] && f="\"$FP\""
  logger -t edtech-ops -p auth.crit -- "features trust-reset: $1${2:+ ($2)} fingerprint=${FP:-none}" 2>/dev/null || true
  [ -z "${4:-}" ] || echo "features-trust-reset: $4" >&2
  printf '{"step":"features-trust-reset","status":"%s","fingerprint":%s,"reason":%s,"exit_code":%d}\n' "$1" "$f" "$r" "$3"
  exit "$3"
}
refuse() { out refused "$1" "$2" "$3"; }

PUB=""
while [ $# -gt 0 ]; do
  case $1 in
    --pubkey) [ $# -ge 2 ] && [ -z "$PUB" ] || refuse usage 2 "usage: --pubkey <key> --fingerprint <fp>"; PUB=$2; shift 2 ;;
    --fingerprint) [ $# -ge 2 ] && [ -z "$FP" ] || refuse usage 2 "usage: --pubkey <key> --fingerprint <fp>"; FP=$2; shift 2 ;;
    *) refuse usage 2 "usage: features-trust-reset.sh --pubkey <43 base64url chars> --fingerprint sha256:<64 hex>" ;;
  esac
done
[ "$(id -u)" -eq 0 ] || refuse usage 2 "run as root, from the root shell"
[ "${SUDO_USER:-}" != edtech-ops ] || refuse usage 2 "root shell only: never through the automation user"
[[ $PUB =~ $KEY_RE ]] || refuse usage 2 "--pubkey must be the 32-byte public key as 43 base64url characters (no padding)"
[[ $FP =~ $FP_RE ]] || refuse usage 2 "--fingerprint must be sha256:<64 lowercase hex>"

fp_of() {  # the same fingerprint as core.feature_file.fingerprint: sha256 of the 32 raw key bytes
  local k n
  k=$(printf '%s' "$1" | tr -- '-_' '+/')=
  n=$(printf '%s' "$k" | base64 -d 2>/dev/null | wc -c) || return 1
  [ "$n" -eq 32 ] || return 1
  printf 'sha256:%s' "$(printf '%s' "$k" | base64 -d 2>/dev/null | sha256sum | cut -c1-64)"
}
re=$(printf '%s=' "$PUB" | tr -- '-_' '+/' | base64 -d 2>/dev/null | base64 -w 0 | tr -- '+/' '-_' | tr -d '=')
[ "$re" = "$PUB" ] || refuse usage 2 "--pubkey is not canonical base64url of 32 bytes"
[ "$(fp_of "$PUB")" = "$FP" ] || refuse usage 2 "the fingerprint is not this key's: check both against the control plane's record"

root_safe() {  # not a symlink, owned by uid 0, no group or other write bit
  local st
  [ ! -L "$1" ] && [ -e "$1" ] || return 1
  st=$(stat -c '%u %a' -- "$1" 2>/dev/null) || return 1
  [ "${st%% *}" = 0 ] && (( (8#${st#* } & 8#022) == 0 ))
}
path_safe() {  # the folder and every folder above it up to /: root-owned, no symlink, no group/other write
  local d=$1
  while :; do
    [ -d "$d" ] && root_safe "$d" || return 1
    [ "$d" = / ] && return 0
    d=$(dirname -- "$d")
  done
}
conf_get() { local v; v=$(grep -E "^$2=" "$1" 2>/dev/null | tail -n 1 | cut -d= -f2-); v=${v%\"}; v=${v#\"}; v=${v%\'}; v=${v#\'}; printf '%s' "$v"; }

path_safe /etc/edtech || refuse config 4 "/etc/edtech or a folder above it is not root-owned without group/other write"
root_safe "$CONF" && [ -f "$CONF" ] || refuse config 4 "/etc/edtech/deploy.conf is missing or not root-owned"
APP_DIR=$(conf_get "$CONF" APP_DIR)
[[ $APP_DIR =~ ^/[A-Za-z0-9._/-]+$ && $APP_DIR != *..* ]] || refuse config 4 "APP_DIR invalid in deploy.conf"
path_safe "$APP_DIR" || refuse config 4 "APP_DIR or a folder above it is not root-owned without group/other write (or is a symlink)"
ENV_PROD=$APP_DIR/backend/.env.prod
for p in "$APP_DIR" "$APP_DIR/backend" "$ENV_PROD"; do
  root_safe "$p" || refuse config 4 "APP_DIR, backend/ and backend/.env.prod must be root-owned, no symlink, no group/other write"
done
[ -f "$ENV_PROD" ] || refuse config 4 "backend/.env.prod is not a regular file"
# Only the key NAME is ever looked at in .env.prod; no other line is read into a variable, printed or logged.
[ "$(grep -c '^FEATURES_PUBLIC_KEY=' "$ENV_PROD")" = 1 ] \
  && [ "$(grep -cE '^[[:space:]]*(export[[:space:]]+)?FEATURES_PUBLIC_KEY[[:space:]]*=' "$ENV_PROD")" = 1 ] \
  || refuse config 4 "backend/.env.prod must have exactly one plain FEATURES_PUBLIC_KEY= line; fix it by hand, then re-run"
path_safe /var/lib/edtech && [ -d "$FLOOR_DIR" ] && root_safe "$FLOOR_DIR" \
  && [ "$(stat -c %a "$FLOOR_DIR")" = 700 ] \
  || refuse config 4 "/var/lib/edtech/features must be a root 0700 folder (edtech-ops-setup.sh creates it with the floor)"
if [ -e "$FEATURES_DIR" ] || [ -L "$FEATURES_DIR" ]; then
  [ -d "$FEATURES_DIR" ] && root_safe "$FEATURES_DIR" || refuse config 4 "/etc/edtech/features must be a root-owned folder, no symlink, no group/other write"
else
  install -d -o root -g root -m 0755 "$FEATURES_DIR" || refuse write_failed 6 "could not create /etc/edtech/features"
fi

# The deploy lock, as deploy.sh and the installer take it: no install or deploy runs while the trust changes.
if [ -d "$APP_DIR/.deploy" ]; then
  root_safe "$APP_DIR/.deploy" && [ ! -L "$APP_DIR/.deploy/deploy.lock" ] || refuse config 4 ".deploy or its lock file is not safe"
  exec 9> "$APP_DIR/.deploy/deploy.lock"
  flock -w 120 9 || refuse busy 3 "another deploy or install holds the deploy lock"
fi
trap '' HUP INT TERM PIPE   # from the first write to the result, nothing is interrupted

TMPS=()
cleanup() { local t; for t in "${TMPS[@]}"; do [ -n "$t" ] && rm -f -- "$t"; done; }
trap cleanup EXIT
write_line() {  # write_line <dest> <mode> <line> : temp file in the same folder, fsync, rename, fsync the folder
  local dest=$1 dir tmp
  dir=$(dirname -- "$dest")
  tmp=$(mktemp "$dir/.$(basename -- "$dest").XXXXXX") || return 1
  TMPS+=("$tmp")
  printf '%s\n' "$3" > "$tmp" && chown root:root "$tmp" && chmod "$2" "$tmp" && sync "$tmp" \
    && { [ -L "$dest" ] || [ ! -d "$dest" ]; } && mv -f -T -- "$tmp" "$dest" && { sync "$dir" 2>/dev/null; true; }
}
env_set_key() {  # FEATURES_PUBLIC_KEY=<key>: that one line replaced, owner and mode kept
  local st tmp dir
  [ "$(conf_get "$ENV_PROD" FEATURES_PUBLIC_KEY)" != "$PUB" ] || return 0
  st=$(stat -c '%u:%g %a' -- "$ENV_PROD") || return 1
  dir=$(dirname -- "$ENV_PROD")
  tmp=$(mktemp "$dir/.env.prod.XXXXXX") || return 1
  TMPS+=("$tmp")
  sed "s/^FEATURES_PUBLIC_KEY=.*\$/FEATURES_PUBLIC_KEY=$PUB/" -- "$ENV_PROD" > "$tmp" \
    && cmp -s <(grep -v '^FEATURES_PUBLIC_KEY=' -- "$ENV_PROD") <(grep -v '^FEATURES_PUBLIC_KEY=' -- "$tmp") \
    && [ "$(wc -l < "$tmp")" = "$(wc -l < "$ENV_PROD")" ] && [ "$(grep -cx "FEATURES_PUBLIC_KEY=$PUB" "$tmp")" = 1 ] \
    && chown "${st% *}" "$tmp" && chmod "${st#* }" "$tmp" && sync "$tmp" \
    && [ ! -L "$ENV_PROD" ] && mv -f -T -- "$tmp" "$ENV_PROD" && { sync "$dir" 2>/dev/null; true; }
}
line_is() {  # line_is <file> <mode> <value> : a root-owned regular file of that mode holding exactly "<value>\n"
  [ -f "$1" ] && [ ! -L "$1" ] && [ "$(stat -c '%u:%g %a' -- "$1")" = "0:0 $2" ] \
    && [ "$(head -c 257 -- "$1")" = "$3" ] && [ "$(stat -c %s -- "$1")" -eq $(( ${#3} + 1 )) ]
}

STATE="$(date +%s) $ZEROS"
write_line "$FLOOR_DIR/trusted_key" 0600 "$PUB" && write_line "$FLOOR_DIR/rotated" 0600 "$FP" \
  && write_line "$FLOOR_DIR/rotation_state" 0600 "$STATE" \
  && write_line "$FEATURES_DIR/trusted_key.pub" 0644 "$PUB" && write_line "$FEATURES_DIR/rotated" 0644 "$FP" \
  && env_set_key \
  || refuse write_failed 6 "a write failed part way: run the same command again (the runtime fails closed meanwhile)"
line_is "$FLOOR_DIR/trusted_key" 600 "$PUB" && line_is "$FLOOR_DIR/rotated" 600 "$FP" \
  && line_is "$FLOOR_DIR/rotation_state" 600 "$STATE" \
  && line_is "$FEATURES_DIR/trusted_key.pub" 644 "$PUB" && line_is "$FEATURES_DIR/rotated" 644 "$FP" \
  && [ "$(conf_get "$ENV_PROD" FEATURES_PUBLIC_KEY)" = "$PUB" ] \
  || refuse trust_inconsistent 50 "the files read back differ from what was written: run the same command again"
echo "features-trust-reset: the server now trusts $FP only. Every file signed by the old key is refused: install one signed by the new key." >&2
out reset "" 0
