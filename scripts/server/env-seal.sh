#!/usr/bin/env bash
# env-seal.sh: seal this server's two env files to the company's recovery key and hand out the ciphertext
# (docs/EDTECH_OPS.md "Sealed env files").
#
# Installed root-owned as /usr/local/lib/edtech/env-seal.sh by edtech-ops-setup.sh. Run as root:
#   env-seal.sh seal                     by the control plane over SSH as edtech-ops: `ssh edtech-ops@<server> server-env seal`
#                                        (edtech-ops-dispatch -> sudo, pinned by sha256, exactly this argument); or by a human
#   env-seal.sh --set-recipient <file>   ROOT SHELL ONLY, in no sudoers rule and refused for edtech-ops: fixes the public key
#                                        everything is sealed to (one ssh-ed25519 or age recipient line)
#
# WHO CAN READ THE SEALED FILE is decided by /etc/edtech/seal-recipient (root:root 0644) alone. `seal` never takes a
# recipient: whoever holds the panel's key could otherwise name a key of their own and read every secret of the client. The
# file is written by --set-recipient and by server-env.sh --seal-to (Prepare), byte for byte the line they were given,
# a comment at its end included, plus one newline. A new company key needs the root step on every server, by design.
#
# seal: stdin is exactly ONE line of at most 512 bytes, compact JSON with exactly these keys in this order:
#   {"schema":"edtech-env-seal/1","request_id":"<uuid>","client":"<slug>","recipient_sha256":"<64 hex>"}
# "client" must be this server's CLIENT_SLUG. recipient_sha256 (of the recipient line plus one newline) is only the caller's
# check: another recipient fixed here refuses the run.
# It seals $APP_DIR/.env and backend/.env.prod as one deterministic tar, armored, and keeps the result in
# /root/edtech-env-<slug>.armored.age with a .meta beside it (the sha256 of the recipient line, of the tar and of the
# armored text; both root:root 0600). Env files and recipient the same as at the last seal: that text is handed out again.
# Never a plaintext copy on the disk: the tar is only ever a stream. Nothing is installed: without `age` it is a config error.
#
# Output of seal: the armored text (only when sealed or unchanged; nothing before it), then one JSON line, the last line:
#   {"step":"env-seal","request_id":"<uuid>"|null,"status":"sealed"|"unchanged"|"refused"|"busy"|"failed",
#    "sealed_sha256":"<64 hex>"|null,"size":N,"recipient_sha256":"<64 hex>"|null,"reason":"<code>"|null,"exit_code":N}
#   sealed_sha256 and size: of exactly that text, its last newline included. recipient_sha256: the one fixed here.
#   --set-recipient prints the same line alone, with the status "recipient_set" or "unchanged".
# Exit: 0; 2 usage, bad_input, wrong_client; 3 busy (another seal or server-env.sh) or deploy_running; 4 not_root or config;
#       5 seal_failed or too_large (over 1 MB); 6 no_recipient or recipient_differs. A refusal changes nothing.
set -uo pipefail
umask 077
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C

CONF=${EDTECH_DEPLOY_CONF:-/etc/edtech/deploy.conf}
readonly RECIPIENT=/etc/edtech/seal-recipient
readonly MAX_TEXT=999000   # with the answer line under 1 MB
REQ=""; FIXED=""; SHA=""; SIZE=0; TMP=""
trap '[ -z "$TMP" ] || rm -rf -- "$TMP"' EXIT
say() { printf 'env-seal: %s\n' "$*" >&2; }
js() { if [ -n "$1" ]; then printf '"%s"' "$1"; else printf 'null'; fi; }   # only checked values: no " or \
answer() {  # answer <status> <reason or ''> <exit> [message for a person: never a value]
  [ -z "${4:-}" ] || say "$4"
  printf '{"step":"env-seal","request_id":%s,"status":"%s","sealed_sha256":%s,"size":%d,"recipient_sha256":%s,"reason":%s,"exit_code":%d}\n' \
    "$(js "$REQ")" "$1" "$(js "$SHA")" "$SIZE" "$(js "$FIXED")" "$(js "$2")" "$3"
  exit "$3"
}
sha() { sha256sum | cut -d' ' -f1; }
valid_recipient() {  # one line, an ssh-ed25519 public key or an age recipient (server-env.sh has the same check)
  local file=$1 bytes line
  local -a lines=()
  [ -f "$file" ] && mapfile -tn 2 lines < "$file" && [ "${#lines[@]}" -eq 1 ] || return 1
  line=${lines[0]}
  bytes=$(stat -c %s -- "$file") || return 1
  if [ "$bytes" -ne "${#line}" ]; then   # mapfile drops NUL bytes: only the line and one newline may be there
    [ "$bytes" -eq "$((${#line} + 1))" ] && [ "$(wc -l < "$file")" -eq 1 ] || return 1
  fi
  [[ ! $line =~ ^age1[0-9a-z]{58}$ ]] || return 0
  [[ $line =~ ^ssh-ed25519[[:blank:]]+[A-Za-z0-9+/]+={0,2}([[:blank:]][[:print:][:blank:]]*)?$ ]] \
    && ssh-keygen -l -f "$file" > /dev/null 2>&1
}
load_recipient() {  # FIXED = the hash of the recipient fixed on this server; false when there is none
  [ -e "$RECIPIENT" ] || [ -L "$RECIPIENT" ] || return 1
  [ -f "$RECIPIENT" ] && [ ! -L "$RECIPIENT" ] && [ "$(stat -c '%u:%g:%a' -- "$RECIPIENT")" = 0:0:644 ] && valid_recipient "$RECIPIENT" \
    || answer failed config 4 "$RECIPIENT must be one public key line, root:root 0644"
  FIXED=$(printf '%s\n' "$(< "$RECIPIENT")" | sha)
}

# ── a person fixes the recipient ─────────────────────────────────────────────────────────────────────────────
if [ $# -eq 2 ] && [ "$1" = --set-recipient ]; then
  [ "$(id -u)" -eq 0 ] || answer failed not_root 4 "run it as root"
  [ "${SUDO_USER:-}" != edtech-ops ] || answer refused not_root 4 "root shell only: never through the automation user"
  TMP=$(mktemp -d /etc/edtech/.env-seal.XXXXXX) && cat -- "$2" > "$TMP/given" 2> /dev/null && valid_recipient "$TMP/given" \
    || answer refused bad_input 2 "expected a file with one ssh-ed25519 or age recipient line"
  printf '%s\n' "$(< "$TMP/given")" > "$TMP/line"
  new=$(sha < "$TMP/line")
  old=none; if [ -f "$RECIPIENT" ] && [ ! -L "$RECIPIENT" ]; then old=$(printf '%s\n' "$(< "$RECIPIENT")" | sha); fi   # also a broken one
  FIXED=$new
  [ "$old" != "$new" ] || [ "$(stat -c '%u:%g:%a' -- "$RECIPIENT")" != 0:0:644 ] || answer unchanged "" 0 "this recipient is already fixed here: $new"
  chown 0:0 "$TMP/line" && chmod 0644 "$TMP/line" && mv -fT -- "$TMP/line" "$RECIPIENT" \
    || { FIXED=""; answer failed seal_failed 5 "the recipient could not be written: nothing changed"; }
  logger -t edtech-ops -p auth.notice -- "env-seal: recipient set to sha256 $new (before: $old)" 2> /dev/null || true
  answer recipient_set "" 0 "from now on this server's env files are sealed to $new (before: $old)"
fi

# ── seal ─────────────────────────────────────────────────────────────────────────────────────────────────────
[ $# -eq 1 ] && [ "$1" = seal ] || answer refused usage 2 "usage: seal, or --set-recipient <file> in a root shell"
[ "$(id -u)" -eq 0 ] || answer failed not_root 4 "run it as root (sudo)"
line=$(timeout 30 head -c 514 | tr '\0' '\n'; printf x)   # a NUL byte becomes a line break, so it is refused
line=${line%x}; line=${line%$'\n'}
[ ${#line} -le 512 ] && [[ $line != *[[:cntrl:]]* ]] || answer refused bad_input 2 "stdin must be one line of at most 512 bytes"
RE='^\{"schema":"edtech-env-seal/1","request_id":"([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})","client":"([a-z0-9]+(-[a-z0-9]+)*)","recipient_sha256":"([0-9a-f]{64})"\}$'
[[ $line =~ $RE ]] || answer refused bad_input 2 "not the request of seal"
REQ=${BASH_REMATCH[1]}; CLIENT=${BASH_REMATCH[2]}; EXPECTED=${BASH_REMATCH[4]}

conf_get() { local v; v=$(grep -E "^$2=" "$1" 2>/dev/null | tail -n 1 | cut -d= -f2-); v=${v%\"}; v=${v#\"}; v=${v%\'}; v=${v#\'}; printf '%s' "$v"; }
[ -f "$CONF" ] && [ ! -L "$CONF" ] || answer failed config 4 "$CONF is missing"
APP_DIR=$(conf_get "$CONF" APP_DIR)
[[ $APP_DIR =~ ^/[A-Za-z0-9._/-]+$ && $APP_DIR != *..* ]] || answer failed config 4 "APP_DIR in $CONF is not valid"
[ -f "$APP_DIR/.env" ] && [ ! -L "$APP_DIR/.env" ] || answer failed config 4 "the app's .env is missing"
SLUG=$(conf_get "$APP_DIR/.env" CLIENT_SLUG)
[[ $SLUG =~ ^[a-z0-9]+(-[a-z0-9]+)*$ ]] || answer failed config 4 "CLIENT_SLUG in the app's .env is not valid"
[ "$CLIENT" = "$SLUG" ] || answer refused wrong_client 2 "the request is for another client than this server's"
[ -f "$APP_DIR/backend/.env.prod" ] && [ ! -L "$APP_DIR/backend/.env.prod" ] && [ ! -L "$APP_DIR/backend" ] \
  || answer failed config 4 "backend/.env.prod is missing or not a regular file"

load_recipient || answer refused no_recipient 6 "no recipient is fixed on this server: env-seal.sh --set-recipient <file> in a root shell"
[ "$FIXED" = "$EXPECTED" ] || answer refused recipient_differs 6 "this server seals to another recipient than the caller expects"
command -v age > /dev/null || answer failed config 4 "age is not installed on this server"

# Never while the env files may change: video-install.sh and panel-endpoints.sh write them under deploy.sh's lock,
# server-env.sh under its own. The locks are let go before the text is handed out.
exec 8>> /run/edtech-env.lock || answer failed config 4 "the env lock cannot be opened"
flock -w 10 8 || answer busy busy 3 "server-env.sh or another seal is running"
if [ -d "$APP_DIR/.deploy" ]; then   # an image-based server; the folder is never created here
  exec 9>> "$APP_DIR/.deploy/deploy.lock" || answer failed config 4 "the deploy lock cannot be opened"
  flock -w 10 9 || answer busy deploy_running 3 "a deploy or a change of the settings is running"
fi

KEPT=/root/edtech-env-$SLUG.armored.age
for file in "$KEPT" "$KEPT.meta"; do
  [ ! -L "$file" ] && { [ ! -e "$file" ] || { [ -f "$file" ] && [ "$(stat -c '%u:%g:%a' -- "$file")" = 0:0:600 ]; }; } \
    || answer failed config 4 "$file must be a regular file, root:root 0600"
done
env_tar() { tar --sort=name --owner=0 --group=0 --numeric-owner --mtime=@0 -C "$APP_DIR" -cf - -- .env backend/.env.prod 2> /dev/null; }
tar_sha=$(env_tar | sha) || answer failed seal_failed 5 "the env files cannot be read"
status=unchanged; text=""
if [ -f "$KEPT" ] && [ -f "$KEPT.meta" ]; then
  text=$(cat -- "$KEPT")
  [ "$(cat -- "$KEPT.meta")" = "$FIXED"$'\n'"$tar_sha"$'\n'"$(printf '%s\n' "$text" | sha)" ] || text=""
fi
if [ -z "$text" ]; then
  status=sealed
  TMP=$(mktemp -d /root/.env-seal.XXXXXX) && env_tar | age -a -R "$RECIPIENT" > "$TMP/age" 2> /dev/null \
    || answer failed seal_failed 5 "the env files could not be sealed"
  # prove that the sealed stream is the one hashed (nobody holds a lock against an editor)
  [ "$(env_tar | sha)" = "$tar_sha" ] || answer failed seal_failed 5 "the env files changed while they were sealed"
  [ "$(stat -c %s -- "$TMP/age")" -le $MAX_TEXT ] || answer failed too_large 5 "the sealed file is over 1 MB"
  text=$(cat -- "$TMP/age")
  [[ $text == '-----BEGIN AGE ENCRYPTED FILE-----'$'\n'*$'\n''-----END AGE ENCRYPTED FILE-----' ]] \
    || answer failed seal_failed 5 "age gave no armored file"
  printf '%s\n' "$text" > "$TMP/age" && printf '%s\n%s\n%s\n' "$FIXED" "$tar_sha" "$(sha < "$TMP/age")" > "$TMP/meta" \
    && rm -f -- "$KEPT.meta" && mv -fT -- "$TMP/age" "$KEPT" && mv -fT -- "$TMP/meta" "$KEPT.meta" \
    || answer failed seal_failed 5 "the sealed file could not be kept (disk full?)"
  logger -t edtech-ops -p auth.notice -- "env-seal: sealed to sha256 $FIXED" 2> /dev/null || true
fi
exec 8>&- 9>&-
SHA=$(printf '%s\n' "$text" | sha); SIZE=$((${#text} + 1))
printf '%s\n' "$text"
answer "$status" "" 0
