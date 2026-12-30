#!/usr/bin/env bash
# video-install.sh: set this server's VStream video values, typed once by a person (docs/VSTREAM_VIDEO.md
# "Setting the values on a server").
#
#   sudo bash /usr/local/lib/edtech/video-install.sh --library <uuid> --site <host>[,<host>] [--staff <host>[,<host>]]
#        [--replace-library] [--signing] [--other-domain]
#   sudo bash /usr/local/lib/edtech/video-install.sh --status
#
# ROOT SHELL ONLY, at a terminal. Installed root:root 0700 by edtech-ops-setup.sh; it is in no sudoers rule, is no verb
# of edtech-ops-dispatch, and refuses to run through sudo by edtech-ops.
#
# The API key and the webhook secret (with --signing also the signing key id and secret) are asked at the terminal
# with hidden input; an empty answer keeps the value already set. They are never an argument, never in another
# process's environment or arguments, never printed or logged: only bash builtins touch them, and the only files they
# are written to are backend/.env.prod (through a 0600 temporary file in the same folder, renamed over it) and, until
# the stack is healthy, .deploy/video-install.pending (below).
#
# Changes only these lines of $APP_DIR/backend/.env.prod (every other line stays byte for byte; the file keeps its owner and is 0600):
#   VSTREAM_API_KEY VSTREAM_LIBRARY_UUID VSTREAM_WEBHOOK_SECRET VSTREAM_SIGNING_KEY_ID VSTREAM_SIGNING_SECRET
#   VSTREAM_ALLOWED_DOMAIN (--site) VSTREAM_STAFF_DOMAIN (--staff; left out: kept as it is)
# A different library already set is refused without --replace-library; with it, the new library's API key and webhook
# secret must be typed (the old ones belong to the old library).
# The wrong server: the client and the API address of this server are shown before the questions, and a --site or --staff
# host outside the domain of PUBLIC_API_URL ($APP_DIR/.env) is refused unless it is already set or --other-domain is given.
#
# Then, under deploy.sh's lock, django and worker are recreated (the same images; no pull, no migration) and the stack
# is waited for with deploy.sh's own health check. Not healthy: the old file is put back and they are recreated again.
# Nothing changed: no restart. The stack must be healthy before anything is changed.
# Before the first write the env file is copied to .deploy/video-install.pending (root 0600), the last values known to
# work; it is removed only when the stack is healthy. So a run cut off at any point (kill, power loss) is finished by
# the next one, which restarts, and goes back to that copy when the values in the file do not work. If other lines of
# the env file were edited in between, only the seven values go back.
# While it writes and restarts, Ctrl-C and a lost session are ignored; docker runs in its own session, because a
# terminal sends Ctrl-C to every process of the foreground group and docker compose would act on it.
#
# Output: one JSON line on stdout, never a value; everything for the person goes to stderr:
#   {"step":"video-install","status":"ok"|"updated"|"unchanged"|"refused"|"busy"|"failed"|"rolled_back"|"rollback_failed",
#    "set":{"VSTREAM_API_KEY":true|false,...the seven},"ready":true|false,"warning":"staff_domain_missing"|null,
#    "restarted":true|false,"reason":"<code>"|null,"exit_code":N}
#   set: what the file holds after the run. ready: API key, library, webhook secret and allowed domain are all set.
#   reason: usage no_terminal bad_input new_secrets_needed deploy_running not_root config unfinished_deploy
#     not_healthy_before write_failed library_differs other_domain not_healthy interrupted
#   restarted: the containers were recreated (true also after a rollback).
# Exit: 0 ok (--status) / updated / unchanged; 2 bad arguments or input, or no terminal; 3 a deploy holds the lock;
#       4 not root, a configuration problem, or a stack that is not healthy to begin with (nothing changed);
#       5 the file could not be written (nothing changed); 6 another library is set, or a host of another domain
#       (nothing changed);
#       20 not healthy with the new values, rolled back and healthy; 21 the rollback failed too: a human decides (the
#       last working values stay in .deploy/video-install.pending, and the next run can still go back to them); 130 interrupted at a question (nothing changed).
set +ax   # never trace or export what is typed, whatever the calling shell had on
ulimit -c 0
# A variable the caller exported stays exported when it is assigned here, so a secret could reach another process: start
# without them. Exported functions could stand in for a command.
for v in $(compgen -e); do
  case $v in HOME | TERM | SUDO_USER | EDTECH_DEPLOY_CONF | SHELLOPTS | BASHOPTS) ;; *) unset -v "$v" ;; esac
done
for v in $(compgen -A function); do unset -f "$v"; done
set -uo pipefail
umask 077
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C

# shellcheck disable=SC2034  # read by deploy.sh's load_config, loaded below
readonly CONF=${EDTECH_DEPLOY_CONF:-/etc/edtech/deploy.conf}
readonly NGINX_SITES=/etc/nginx/sites-available
readonly KEYS=(VSTREAM_API_KEY VSTREAM_LIBRARY_UUID VSTREAM_WEBHOOK_SECRET VSTREAM_SIGNING_KEY_ID VSTREAM_SIGNING_SECRET
               VSTREAM_ALLOWED_DOMAIN VSTREAM_STAFF_DOMAIN)
# Printable, and plain in a compose env file: no space, quote, $, backslash or # (compose interpolates and unquotes).
readonly SECRET_RE='^[A-Za-z0-9._~+/=:@%,-]+$'
readonly UUID_RE='^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'

declare -A CUR=() WANT=()
RESTARTED=false; TMP=""; TMP2=""; TTY_STATE=""
say() { printf 'video-install: %s\n' "$*" >&2; }
out() {  # out <status> <reason or ""> <exit> [message for the person: never a value]
  local k set="" ready=true warning=null reason=null
  for k in "${KEYS[@]}"; do
    set+="${set:+,}\"$k\":$([ -n "${CUR[$k]:-}" ] && echo true || echo false)"
  done
  for k in VSTREAM_API_KEY VSTREAM_LIBRARY_UUID VSTREAM_WEBHOOK_SECRET VSTREAM_ALLOWED_DOMAIN; do
    [ -n "${CUR[$k]:-}" ] || ready=false
  done
  [ -n "${CUR[VSTREAM_STAFF_DOMAIN]:-}" ] || warning='"staff_domain_missing"'
  [ -z "$2" ] || reason="\"$2\""
  [ -z "${4:-}" ] || say "$4"
  printf '{"step":"video-install","status":"%s","set":{%s},"ready":%s,"warning":%s,"restarted":%s,"reason":%s,"exit_code":%d}\n' \
    "$1" "$set" "$ready" "$warning" "$RESTARTED" "$reason" "$3"
  exit "$3"
}
on_exit() {
  [ -z "$TTY_STATE" ] || stty "$TTY_STATE" <&7 2> /dev/null
  [ -z "$TMP" ] || rm -f -- "$TMP"
  [ -z "$TMP2" ] || rm -f -- "$TMP2"
}
trap on_exit EXIT
usage() { out refused usage 2 "$1. Usage: --library <uuid> --site <host>[,<host>] [--staff <host>[,<host>]] [--replace-library] [--signing] [--other-domain], or --status"; }

# ── arguments ────────────────────────────────────────────────────────────────────────────────────────────────
plain() { [[ $1 != *[[:cntrl:]]* ]]; }   # no newline, tab, escape or other control character
for arg in "$@"; do plain "$arg" || usage "an argument has a line break or another control character"; done
hosts_ok() {  # hosts_ok <list> : host[:port] entries separated by commas; lower case, no scheme, no path, no space
  local label='[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?' entry rest=$1,
  plain "$1" && [ -n "$1" ] && [ ${#1} -le 500 ] || return 1
  while [ -n "$rest" ]; do   # cut by hand: `read` would look at the first line only
    entry=${rest%%,*}; rest=${rest#*,}
    [[ $entry =~ ^$label(\.$label)+(:([1-9][0-9]{0,4}))?$ ]] || return 1
    [ "${BASH_REMATCH[5]:-1}" -le 65535 ] || return 1
  done
}
LIBRARY=""; SITE=""; STAFF=""; REPLACE=0; SIGNING=0; OTHER_DOMAIN=0; STATUS=0; ARGS=$#
while [ $# -gt 0 ]; do
  case $1 in
    --library) [ $# -ge 2 ] && [ -z "$LIBRARY" ] || usage "--library takes one value"; LIBRARY=$2; shift 2 ;;
    --site) [ $# -ge 2 ] && [ -z "$SITE" ] || usage "--site takes one value"; SITE=$2; shift 2 ;;
    --staff) [ $# -ge 2 ] && [ -n "$2" ] && [ -z "$STAFF" ] || usage "--staff takes one value"; STAFF=$2; shift 2 ;;
    --replace-library) REPLACE=1; shift ;;
    --signing) SIGNING=1; shift ;;
    --other-domain) OTHER_DOMAIN=1; shift ;;
    --status) STATUS=1; shift ;;
    *) usage "unknown argument" ;;   # never echoed: it could be a secret typed in the wrong place
  esac
done
if [ $STATUS -eq 1 ]; then
  [ "$ARGS" -eq 1 ] || usage "--status takes no other argument"
else
  [[ $LIBRARY =~ $UUID_RE ]] || usage "--library must be the library's uuid, in lower case"
  hosts_ok "$SITE" || usage "--site must be host names separated by commas, without https:// or a path"
  [ -z "$STAFF" ] || hosts_ok "$STAFF" || usage "--staff must be host names separated by commas, without https:// or a path"
fi
[ "$(id -u)" -eq 0 ] || out refused not_root 4 "run it as root (sudo)"
[ "${SUDO_USER:-}" != edtech-ops ] || out refused not_root 4 "root shell only: never through the automation user"

# ── configuration: deploy.sh's own functions, from the copy installed next to this script ────────────────────
# deploy.sh has no entry point for this (the version already running is a no-op), so its settings, compose command and
# health check are loaded by name and not copied. A function that is not there stops this script before anything else.
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
docker() { setsid --wait docker "$@" 7>&-; }   # its own session: no Ctrl-C or hangup of the terminal reaches it
for fn in conf_get load_config load_env compose_v wait_healthy; do
  def=$(awk -v f="$fn" 'index($0, f "() {") == 1 { on = 1 } on { print } on && $0 == "}" { exit }' "$HERE/deploy.sh" 2> /dev/null)
  [[ $def == "$fn() {"*$'\n}' ]] && eval "$def" || out failed config 4 "deploy.sh next to this script is missing or has no $fn: run edtech-ops-setup.sh of one release"
done
# What those functions read (deploy.sh sets the same names). SIGNED=0 and WANT_IDS="": the containers must run the
# images the version's tags name.
APP_DIR=""; HEALTH_TIMEOUT=""; STATE_DIR=""; TARGET=""
# shellcheck disable=SC2034  # read by deploy.sh's functions, loaded above
SIGNED=0 WANT_IDS="" BACKUP_DIR="" REPORTING_AGENT=off
msg=$(load_config 2>&1) || out failed config 4 "$msg"
load_config > /dev/null
ENV_PROD=$APP_DIR/backend/.env.prod
[ -f "$ENV_PROD" ] && [ ! -L "$ENV_PROD" ] && [ ! -L "$APP_DIR/backend" ] \
  || out failed config 4 "backend/.env.prod is missing or not a regular file"

PENDING=$STATE_DIR/video-install.pending
# ── the env file, in memory only ─────────────────────────────────────────────────────────────────────────────
OLD=""
LINE_RE='^[[:blank:]]*(export[[:blank:]]+)?(VSTREAM_[A-Z_]+)[[:blank:]]*[=:](.*)$'   # the forms compose reads
is_ours() { local k; for k in "${KEYS[@]}"; do [ "$k" != "$1" ] || return 0; done; return 1; }
value_of() {  # value_of <text after the => : sets VALUE as compose reads it (quotes and a trailing comment removed)
  local v=$1 q
  v=${v#"${v%%[![:space:]]*}"}
  q=${v:0:1}
  if [ "$q" = '"' ] || [ "$q" = "'" ]; then
    v=${v:1}; VALUE=${v%%"$q"*}
  else
    [[ $v != '#'* ]] || v=""
    v=${v%%[[:blank:]]#*}; VALUE=${v%"${v##*[![:space:]]}"}
  fi
}
next_line() {  # takes the first line off REST into LINE (without its newline) and NL (the newline, or nothing)
  if [[ $REST == *$'\n'* ]]; then LINE=${REST%%$'\n'*}; NL=$'\n'; REST=${REST#*$'\n'}; else LINE=$REST; NL=""; REST=""; fi
}
read_env() {  # OLD = the file, byte for byte; CUR = the seven values in force (compose takes a key's last line)
  local k
  OLD=$(cat -- "$ENV_PROD" && printf x) || return 1
  OLD=${OLD%x}
  [ -n "$OLD" ] && [ "${#OLD}" = "$(stat -c %s -- "$ENV_PROD")" ] || return 1   # a NUL byte: bash cannot hold it, so never rewrite it
  for k in "${KEYS[@]}"; do CUR[$k]=""; done
  REST=$OLD
  while [ -n "$REST" ]; do
    next_line
    if [[ $LINE =~ $LINE_RE ]] && is_ours "${BASH_REMATCH[2]}"; then
      k=${BASH_REMATCH[2]}; value_of "${BASH_REMATCH[3]}"; CUR[$k]=$VALUE
    fi
  done
}
build_env() {  # NEW = OLD with each key of WANT on one line (at its first place, else at the end); nothing else changes
  local k; local -A done_keys=()
  NEW=""; REST=$OLD
  while [ -n "$REST" ]; do
    next_line
    if [[ $LINE =~ $LINE_RE ]] && [ -n "${WANT[${BASH_REMATCH[2]}]:-}" ]; then
      k=${BASH_REMATCH[2]}
      [ -z "${done_keys[$k]:-}" ] || continue
      done_keys[$k]=1; LINE="$k=${WANT[$k]}"
    fi
    NEW+=$LINE$NL
  done
  for k in "${KEYS[@]}"; do
    [ -n "${WANT[$k]:-}" ] && [ -z "${done_keys[$k]:-}" ] || continue
    [ -z "$NEW" ] || [[ $NEW == *$'\n' ]] || NEW+=$'\n'
    NEW+="$k=${WANT[$k]}"$'\n'
  done
}
others() {  # others <content> : sets OTHERS and OURS, the lines that are not / are of the seven keys (each ends in a newline)
  OTHERS=""; OURS=""; REST=$1
  while [ -n "$REST" ]; do
    next_line
    if [[ $LINE =~ $LINE_RE ]] && is_ours "${BASH_REMATCH[2]}"; then OURS+=$LINE$'\n'; else OTHERS+=$LINE$'\n'; fi
  done
}
same_others() {  # same_others <a> <b> : both contents have the same lines beside ours
  local first
  others "$1"; first=$OTHERS; others "$2"
  [ "$first" = "$OTHERS" ]
}
fill() {  # fill <file> <content> : into a fresh temporary file, read back, on the disk
  local back
  printf '%s' "$2" 2> /dev/null > "$1" && back=$(cat -- "$1" && printf x) && [ "$back" = "$2x" ] && chmod 0600 "$1" && sync "$1"
}
write_env() {  # write_env <content> : temporary file in the same folder, then rename; owner kept, mode 0600
  local owner k
  # Whatever was checked before: a value is one line, and no line but ours may differ from the file as it is.
  for k in "${!WANT[@]}"; do plain "${WANT[$k]}" || return 1; done
  same_others "$1" "$OLD" || return 1
  owner=$(stat -c '%u:%g' -- "$ENV_PROD") && TMP=$(mktemp "$ENV_PROD.video-install.XXXXXX") || return 1
  fill "$TMP" "$1" && chown "$owner" "$TMP" && [ ! -L "$ENV_PROD" ] && mv -f -- "$TMP" "$ENV_PROD" \
    || { rm -f -- "$TMP"; TMP=""; return 1; }
  TMP=""
  sync "$APP_DIR/backend" 2> /dev/null || true
}
read_env || out failed config 4 "backend/.env.prod cannot be read"
if [ $STATUS -eq 1 ]; then
  [ ! -e "$PENDING" ] || say "an earlier run was cut off or failed: run the command again to finish it (Enter keeps each value)"
  out ok "" 0
fi

# Temporary files with these two names hold secrets. When no other run is alive they are left over from one that was
# killed, and they go before anything can be refused below. (A run that is alive has the lock: then the next one does it.)
clean_leftovers() { rm -f -- "$ENV_PROD".video-install.?????? "$STATE_DIR"/video-install.new.??????; }
if [ -d "$STATE_DIR" ] && { exec 9> "$STATE_DIR/deploy.lock"; } 2> /dev/null; then
  if flock -n 9; then clean_leftovers; fi
  exec 9>&-   # the questions are asked without the lock
fi

library_guard() {
  [ -n "${CUR[VSTREAM_LIBRARY_UUID]}" ] && [ "${CUR[VSTREAM_LIBRARY_UUID]}" != "$LIBRARY" ] || return 0
  [ $REPLACE -eq 1 ] || out refused library_differs 6 "another library is already set on this server. Its videos would stop playing. Check the uuid; to change it on purpose add --replace-library"
  [ -n "${WANT[VSTREAM_API_KEY]:-}" ] && [ -n "${WANT[VSTREAM_WEBHOOK_SECRET]:-}" ] \
    || out refused new_secrets_needed 2 "a new library needs its own API key and webhook secret: type both"
}
# Before the questions too, so nobody types for nothing (the secrets are asked for next, so only the uuid is checked).
if [ $REPLACE -eq 0 ]; then library_guard; fi

# The wrong server: every host must share the domain of this server's API address.
msg=$(load_env 2>&1) || out failed config 4 "$msg"
load_env > /dev/null
# Read here as compose reads it (an indented line, `export`, quotes, a comment, a Windows line end), not as deploy.sh does.
API_URL=""; REST=$(cat -- "$APP_DIR/.env") || out failed config 4 ".env cannot be read"
REST=${REST#$'\xef\xbb\xbf'}   # a byte order mark, which compose skips
while [ -n "$REST" ]; do
  next_line
  if [[ $LINE =~ ^[[:blank:]]*(export[[:blank:]]+)?PUBLIC_API_URL[[:blank:]]*[=:](.*)$ ]]; then value_of "${BASH_REMATCH[2]}"; API_URL=$VALUE; fi
done
api_host=${API_URL#*://}; api_host=${api_host%%[/:]*}; api_host=${api_host,,}; api_host=${api_host%.}
api_domain=${api_host#api.}
# a name that many owners share (com, edu.eg, co.uk): being above the API's host says nothing
readonly SHARED_RE='^((ac|co|com|edu|eun|gob|gov|info|mil|name|net|org|sch|sci|tv)\.[a-z]{2}|[a-z0-9-]+)$'
domain_guard() {  # domain_guard <flag> <hosts> <the value set now>
  local rest=$2, entry
  [ "$2" != "$3" ] || return 0
  while [ -n "$rest" ]; do
    entry=${rest%%,*}; rest=${rest#*,}; entry=${entry%%:*}; entry=${entry#www.}
    # related: the API's domain or under it, or the API is under it, or (staff) under one of the --site hosts
    if ! [[ $entry =~ $SHARED_RE ]]; then
      [[ $entry != "$api_domain" && $entry != *."$api_domain" && $api_host != *."$entry" ]] || continue
    fi
    if [ "$1" = --staff ] && under_site "$entry"; then continue; fi
    out refused other_domain 6 "$1 names $entry, but this server is client $CLIENT_SLUG with the API at $api_host. Is this the right server? If it is, add --other-domain"
  done
}
under_site() {
  local rest=$SITE, entry
  while [ -n "$rest" ]; do
    entry=${rest%%,*}; rest=${rest#*,}; entry=${entry%%:*}; entry=${entry#www.}
    [[ $1 != "$entry" && $1 != *."$entry" ]] || return 0
  done
  return 1
}
say "this server: client $CLIENT_SLUG, API $([[ $api_host =~ ^[A-Za-z0-9.-]+$ ]] && echo "$api_host" || echo 'address not set')"
if [ -n "$API_URL" ] && ! [[ $api_host =~ ^[a-z0-9.-]+$ ]]; then
  [ $OTHER_DOMAIN -eq 1 ] || out failed config 4 "PUBLIC_API_URL in .env is not an address, so the hosts cannot be compared with this server: correct it, or add --other-domain"
elif [ -z "$API_URL" ]; then
  say "PUBLIC_API_URL is not set in .env, so the hosts cannot be compared with this server: check them yourself"
elif [ $OTHER_DOMAIN -eq 0 ]; then
  domain_guard --site "$SITE" "${CUR[VSTREAM_ALLOWED_DOMAIN]}"
  [ -z "$STAFF" ] || domain_guard --staff "$STAFF" "${CUR[VSTREAM_STAFF_DOMAIN]}"
fi

# ── the questions ────────────────────────────────────────────────────────────────────────────────────────────
{ exec 7<> /dev/tty; } 2> /dev/null || out refused no_terminal 2 "run it at a terminal (over ssh: ssh -t): the secrets are typed, never piped"
TTY_STATE=$(stty -g <&7 2> /dev/null) || TTY_STATE=""
trap 'printf "\n" >&7; out refused interrupted 130 "interrupted: nothing changed"' HUP INT QUIT TERM
ask() {  # ask <KEY> <what it is> : hidden; empty keeps the value; three tries
  local key=$1 answer extra char try note="not set yet: Enter leaves it empty"
  [ -z "${CUR[$key]}" ] || note="already set: Enter keeps it"
  for try in 1 2 3; do
    printf '%s (hidden; %s): ' "$2" "$note" >&7
    answer=""
    set -o posix   # only then does a trapped signal (Ctrl-C) end `read` at once, and not at the next Enter
    IFS= read -r -s -u 7 answer || { printf '\n' >&7; out refused no_terminal 2 "no answer: nothing changed"; }
    set +o posix
    # A pasted second line must reach neither the next question nor the shell afterwards (one character at a time:
    # that also takes a last line without a newline off the terminal). Blank lines after the answer are fine.
    extra=0; while IFS= read -r -s -n 1 -t 0.3 -u 7 char; do [ -z "$char" ] || extra=1; done
    printf '\n' >&7
    if [ $extra -eq 0 ]; then
      [ -n "$answer" ] || return 0
      if [[ $answer =~ $SECRET_RE ]] && [ ${#answer} -ge 8 ] && [ ${#answer} -le 512 ]; then WANT[$key]=$answer; return 0; fi
    fi
    [ "$try" = 3 ] || printf 'Not accepted: one line of 8 to 512 letters, digits or . _ ~ + / = : @ %% , - with no space or quote. Try again.\n' >&7
  done
  out refused bad_input 2 "$2: not accepted three times; nothing changed"
}
ask VSTREAM_API_KEY "VStream API key"
ask VSTREAM_WEBHOOK_SECRET "VStream webhook secret"
if [ $SIGNING -eq 1 ]; then
  ask VSTREAM_SIGNING_KEY_ID "VStream signing key id"
  ask VSTREAM_SIGNING_SECRET "VStream signing secret"
fi
library_guard   # the new library's secrets, before waiting for the lock
WANT[VSTREAM_LIBRARY_UUID]=$LIBRARY
WANT[VSTREAM_ALLOWED_DOMAIN]=$SITE
[ -z "$STAFF" ] || WANT[VSTREAM_STAFF_DOMAIN]=$STAFF

# ── under deploy.sh's lock: never beside a deploy ────────────────────────────────────────────────────────────
[ -d "$STATE_DIR" ] || out failed config 4 "no release is deployed on this server yet: deploy one first"
exec 9> "$STATE_DIR/deploy.lock" || out failed config 4 "the deploy lock cannot be opened"
flock -w 120 9 || out busy deploy_running 3 "a deploy is running: try again when it has finished"
[ ! -e "$STATE_DIR/in_progress" ] || out failed unfinished_deploy 4 "a deploy was cut off: run the deploy again first"
TARGET=$(tr -cd 'v0-9.' 2> /dev/null < "$STATE_DIR/current_version") || TARGET=""
[[ $TARGET =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || out failed config 4 "no release is deployed on this server yet: deploy one first"
load_env > /dev/null || out failed config 4 ".env changed meanwhile and is not valid"
read_env || out failed config 4 "backend/.env.prod cannot be read"   # as it is now, under the lock
clean_leftovers
library_guard

GOOD=""   # the last values known to work, when an earlier run was cut off
if [ -e "$PENDING" ] || [ -L "$PENDING" ]; then
  [ -f "$PENDING" ] && [ ! -L "$PENDING" ] && GOOD=$(cat -- "$PENDING" && printf x) \
    || out failed config 4 "$PENDING cannot be read: a human decides"
  GOOD=${GOOD%x}
  [ -n "$GOOD" ] || out failed config 4 "$PENDING is empty: a human decides"
  say "an earlier run was cut off or failed: this one finishes it, and goes back to the last working values if it has to"
fi
changed=()
for k in "${KEYS[@]}"; do
  if [ -n "${WANT[$k]:-}" ] && [ "${WANT[$k]}" != "${CUR[$k]}" ]; then changed+=("$k"); else unset "WANT[$k]"; fi
done
csp_slot() {  # csp_slot <hosts> <slot> : set | empty | unknown, from the installed nginx site file (only read)
  local host hosts file
  IFS=, read -r -a hosts <<< "$1"
  for host in "${hosts[@]}"; do
    file=$NGINX_SITES/${host%%:*}
    [ -f "$file" ] || continue
    if grep -Eq "^[[:space:]]*set[[:space:]]+\\\$$2[[:space:]]+\"?https://" "$file"; then echo set; else echo empty; fi
    return
  done
  echo unknown
}
csp_line() {  # csp_line <student|staff> <hosts> <slot> <value> [note] : a reminder, unless the slot is filled
  case $(csp_slot "$2" "$3") in
    empty) say "still to do in the $1 site's nginx file: set \$$3 $4;${5:-}" ;;
    unknown) say "could not find the $1 site's nginx file; check that it has: set \$$3 $4;${5:-}" ;;
  esac
}
reminder() {
  local site=${CUR[VSTREAM_ALLOWED_DOMAIN]} staff=${CUR[VSTREAM_STAFF_DOMAIN]} missing="" k
  for k in VSTREAM_API_KEY VSTREAM_WEBHOOK_SECRET; do [ -n "${CUR[$k]}" ] || missing+=" $k"; done
  [ -z "$missing" ] || say "not ready yet, still empty:$missing"
  [ -n "$staff" ] || say "no staff domain: the preview in the lecture studio will not play (add --staff)"
  csp_line student "$site" csp_player '"https://app.v-stream.net"'
  csp_line staff "$staff" csp_player '"https://app.v-stream.net"'
  csp_line staff "$staff" csp_upload '"https://<upload host>"' ' (the upload host is to be confirmed with VStream)'
  say 'nginx is never changed by this script: docs/CONTENT_SECURITY_POLICY.md "Turning on VStream"'
}
if [ ${#changed[@]} -eq 0 ] && [ -z "$GOOD" ]; then reminder; out unchanged "" 0 "nothing changed, nothing restarted"; fi

# Same images, healthy before: otherwise a failure afterwards would say nothing about the new values.
if [ -z "$GOOD" ]; then
  say "checking the running stack"
  (HEALTH_TIMEOUT=0; wait_healthy "$TARGET") > /dev/null 2>&1 \
    || out failed not_healthy_before 4 "the stack is not healthy on $TARGET now, before any change: fix that first (nothing changed)"
fi
restart_backend() {  # both read the env file only when their container is created
  RESTARTED=true
  compose_v "$TARGET" up -d --no-deps --no-build --pull never --force-recreate django worker < /dev/null > /dev/null 2>&1 \
    && wait_healthy "$TARGET" > /dev/null 2>&1
}

finished() { rm -f -- "$PENDING" && sync "$STATE_DIR" 2> /dev/null; read_env || true; }

# From here to the result nothing is interrupted: a lost session, Ctrl-C, Ctrl-\ or Ctrl-Z must not leave the stack
# half changed.
trap '' HUP INT QUIT TERM TSTP PIPE
build_env
if [ -z "$GOOD" ]; then   # the working values, on the disk before anything is written; an earlier run's copy is kept
  GOOD=$OLD
  TMP2=$(mktemp "$STATE_DIR/video-install.new.XXXXXX") && fill "$TMP2" "$OLD" && mv -f -- "$TMP2" "$PENDING" \
    || out failed write_failed 5 "cannot write in $STATE_DIR (disk full?): nothing changed"
  TMP2=""
  sync "$STATE_DIR" 2> /dev/null || true
  if ! write_env "$NEW"; then
    rm -f -- "$PENDING"
    out failed write_failed 5 "backend/.env.prod could not be written (disk full?): nothing changed"
  fi
elif [ ${#changed[@]} -gt 0 ]; then
  write_env "$NEW" || out failed write_failed 5 "backend/.env.prod could not be written (disk full?): nothing changed, and the earlier run is still unfinished: run this again"
fi
logger -t edtech-ops -p auth.notice -- "video-install by ${SUDO_USER:-root}: changed ${changed[*]:-nothing (restart of a cut-off run)}" 2> /dev/null || true
say "restarting the backend and the worker, then waiting until they are healthy (at most ${HEALTH_TIMEOUT} s; do not close the terminal)"
if restart_backend; then
  finished
  reminder
  out updated "" 0 "done: the backend and the worker are healthy"
fi
say "not healthy with these values: putting the last working ones back"
WANT=()
back=failed
if read_env; then   # OLD: the file as it is now
  if same_others "$OLD" "$GOOD"; then back=$GOOD
  else others "$GOOD"; mine=$OURS; others "$OLD"; back=$OTHERS$mine; fi   # other lines were edited since: they stay
  if { [ "$back" = "$OLD" ] || write_env "$back"; } && restart_backend; then
    finished
    out rolled_back not_healthy 20 "the last working values are back and the stack is healthy; the new values are not in use"
  fi
fi
read_env || true
out rollback_failed not_healthy 21 "going back failed too: a human decides (docker compose logs django). The last working values are kept in $PENDING (root only); running this command again tries again"
