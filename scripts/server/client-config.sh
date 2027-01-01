#!/usr/bin/env bash
# client-config.sh show|set : the payment and contact details of this client's site, told to or changed by the control
# panel (docs/EDTECH_OPS.md "client-config"). Installed root-owned as /usr/local/lib/edtech/client-config.sh; run over SSH
# as edtech-ops (edtech-ops-dispatch -> sudo, pinned by sha256, exactly these two arguments) or in a root shell.
#
# stdin: ONE line of compact JSON, the keys in this order.
#   show (at most 256 bytes)   {"schema":"edtech-client-config/1","request_id":"<uuid>","client":"<slug>"}
#   set  (at most 8192 bytes)  the same three, then "expect_sha256":"<64 hex>",
#        "payment":{"instapay":..,"wallet":..,"instructions":..},
#        "contact":{"phone":..,"whatsapp":..,"email":..,"address":..,"address_en":..}       each a text or null
# Only settings.payment and settings.contact of $APP_DIR/client-config.json change; every other byte stays. The running
# app checks the values and makes the new file (`manage.py client_config_edit`); it writes nothing itself.
#
# set, under deploy.sh's lock: the stack must be healthy; the old file is kept in .deploy/client-config.pending; the new one
# is written (temporary file, rename); django and worker are recreated (the same images; no pull, no migration). Not healthy:
# the old file comes back and they are recreated again. The same values: nothing is written, nothing restarts. A run that
# was cut off (kill, power loss) leaves the .pending file: the next `set` finishes it.
#
# Output, the last line on stdout:
#   {"step":"client-config","action":"show"|"set","request_id":"<uuid>"|null,"status":"ok"|"updated"|"unchanged"|"refused"|
#    "busy"|"failed"|"rolled_back"|"rollback_failed","payment":{..}|null,"contact":{..}|null,"sha256":"<64 hex>"|null,
#    "field":"contact.phone"|null,"open_timed_exams":N|null,"restarted":true|false,"reason":"<code>"|null,"exit_code":N}
#   payment and contact are the values the site shows after the run. A value stands in this line only: never in stderr or a log.
#   show with reason unfinished_change: a `set` was cut off, so the site may still run with the values before it.
#   show while a `set` is at work: busy, deploy_running (the values are not settled yet).
# Exit: 0 ok, updated, unchanged; 2 usage bad_input wrong_client bad_value arabic_digits; 3 deploy_running; 4 not_root config
#       unfinished_deploy not_healthy_before; 5 write_failed; 6 changed_meanwhile; 20 rolled_back; 21 rollback_failed (the old
#       file stays in .deploy/client-config.pending: a human decides).
set +ax
for v in $(compgen -e); do
  case $v in HOME | TERM | SUDO_USER | EDTECH_DEPLOY_CONF | SHELLOPTS | BASHOPTS) ;; *) unset -v "$v" ;; esac
done
for v in $(compgen -A function); do unset -f "$v"; done
set -uo pipefail
umask 077
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C

# shellcheck disable=SC2034  # read by deploy.sh's load_config, loaded below
readonly CONF=${EDTECH_DEPLOY_CONF:-/etc/edtech/deploy.conf}
readonly LIB=/usr/local/lib/edtech   # not "next to this script": sudo runs a script pinned by sha256 as /dev/fd/N
ACTION=""; REQ=""; VALUES=""; FIELD=""; EXAMS=""; RESTARTED=false; TMP=""
say() { printf 'client-config: %s\n' "$*" >&2; }   # never a value
js() { if [ -n "$1" ]; then printf '"%s"' "$1"; else printf 'null'; fi; }   # only for checked words: no " or \
out() {  # out <status> <reason or ""> <exit> [message, never a value]
  [ -z "${4:-}" ] || say "$4"
  [ -z "$TMP" ] || rm -f -- "$TMP"
  printf '{"step":"client-config","action":%s,"request_id":%s,"status":"%s",%s,"field":%s,"open_timed_exams":%s,"restarted":%s,"reason":%s,"exit_code":%d}\n' \
    "$(js "$ACTION")" "$(js "$REQ")" "$1" "${VALUES:-\"payment\":null,\"contact\":null,\"sha256\":null}" "$(js "$FIELD")" "${EXAMS:-null}" \
    "$RESTARTED" "$(js "$2")" "$3"
  exit "$3"
}

[ $# -eq 1 ] && [[ $1 =~ ^(show|set)$ ]] || out refused usage 2 "usage: client-config.sh show|set, the request on stdin"
ACTION=$1
[ "$(id -u)" -eq 0 ] || out refused not_root 4 "run it as root"

# ── the request: its form here, its values by the app ────────────────────────────────────────────────────────
MAX=256; [ "$ACTION" = show ] || MAX=8192
LINE=""; SECONDS=0
while [ ${#LINE} -le $MAX ] && [ $SECONDS -le 20 ] && IFS= read -r -t 20 -d '' -n 1 c; do   # byte by byte: a plain `read` drops a NUL in silence
  [ -n "$c" ] || out refused bad_input 2 "a NUL byte in the request"
  [ "$c" != $'\n' ] || break
  LINE+=$c
done
[ -n "$LINE" ] || out refused bad_input 2 "no request on stdin"
[ ${#LINE} -le $MAX ] || out refused bad_input 2 "the request is longer than $MAX bytes"
if IFS= read -r -t 1 -n 1 _; then out refused bad_input 2 "more than one line on stdin"; fi
LINE=${LINE%$'\r'}
HEAD='^\{"schema":"edtech-client-config/1","request_id":"([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})","client":"([a-z0-9]+(-[a-z0-9]+)*)"'
if [ "$ACTION" = show ]; then RE="$HEAD\\}\$"; else RE="$HEAD,\"expect_sha256\":\"[0-9a-f]{64}\",\"payment\":\\{.*\\},\"contact\":\\{.*\\}\\}\$"; fi
[[ $LINE =~ $RE ]] || out refused bad_input 2 "not the request of $ACTION"
REQ=${BASH_REMATCH[1]}; CLIENT=${BASH_REMATCH[2]}

# ── configuration: deploy.sh's own functions, from the installed copy (as video-install.sh does) ─────────────
docker() { setsid --wait docker "$@"; }   # its own session: the end of ours does not reach it
for fn in conf_get load_config load_env compose_v wait_healthy; do
  def=$(awk -v f="$fn" 'index($0, f "() {") == 1 { on = 1 } on { print } on && $0 == "}" { exit }' "$LIB/deploy.sh" 2> /dev/null)
  [[ $def == "$fn() {"*$'\n}' ]] && eval "$def" || out failed config 4 "$LIB/deploy.sh is missing or has no $fn: run edtech-ops-setup.sh of one release"
done
APP_DIR=""; HEALTH_TIMEOUT=""; STATE_DIR=""; TARGET=""; CLIENT_SLUG=""
# shellcheck disable=SC2034  # read by deploy.sh's functions, loaded above
SIGNED=0 WANT_IDS="" BACKUP_DIR="" REPORTING_AGENT=off
msg=$(load_config 2>&1) || out failed config 4 "$msg"
load_config > /dev/null
msg=$(load_env 2>&1) || out failed config 4 "$msg"
load_env > /dev/null
[ "$CLIENT" = "$CLIENT_SLUG" ] || out refused wrong_client 2 "the request is for another client than this server's"
FILE=$APP_DIR/client-config.json
PENDING=$STATE_DIR/client-config.pending   # the last file known to work; .pending.new lists the sha256 of each file that replaced it
other=$(conf_get "$APP_DIR/.env" CLIENT_CONFIG_FILE)
case $other in '' | ./client-config.json | "$FILE") ;; *) out failed config 4 "CLIENT_CONFIG_FILE in .env names another file than client-config.json" ;; esac
file_ok() { [ -f "$FILE" ] && [ ! -L "$FILE" ] && [ -r "$FILE" ] && [ "$(stat -c %s -- "$FILE")" -le 262144 ]; }
file_ok || out failed config 4 "client-config.json is missing or not a regular file"
[ -d "$STATE_DIR" ] || out failed config 4 "no release is deployed on this server yet"
sha() { local s; s=$(sha256sum -- "$1" 2> /dev/null) && printf '%s' "${s%% *}"; }

if [ "$ACTION" = set ]; then   # never beside a deploy
  exec 9> "$STATE_DIR/deploy.lock" || out failed config 4 "the deploy lock cannot be opened"
  flock -w 10 9 || out busy deploy_running 3 "a deploy is running: try again when it has finished"
  [ ! -e "$STATE_DIR/in_progress" ] || out failed unfinished_deploy 4 "a deploy was cut off: run the deploy again first"
  rm -f -- "$FILE".client-config.?????? "$PENDING".??????   # left by a run that was killed; whoever is alive holds the lock
fi
TARGET=$(tr -cd 'v0-9.' 2> /dev/null < "$STATE_DIR/current_version") || TARGET=""
[[ $TARGET =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || out failed config 4 "no release is deployed on this server yet"

if [ "$ACTION" = show ] && [ -e "$STATE_DIR/deploy.lock" ]; then   # a `set` at work has not written yet, or is no cut-off one: no answer about values until it ends
  flock -n "$STATE_DIR/deploy.lock" true || out busy deploy_running 3 "a change or a deploy is running: try again when it has finished"
fi
AGAIN=0
if [ -e "$PENDING" ] || [ -L "$PENDING" ]; then
  AGAIN=1
  if [ "$ACTION" = set ]; then
    [ -f "$PENDING" ] && [ ! -L "$PENDING" ] && [ -s "$PENDING" ] || out failed config 4 "$PENDING cannot be read: a human decides"
    now=$(sha "$FILE")
    [ "$now" = "$(sha "$PENDING")" ] || grep -qxF -- "$now" "$PENDING.new" 2> /dev/null \
      || out failed config 4 "client-config.json was edited by hand after a run that was cut off: a human decides (its last working file is $PENDING)"
    say "an earlier run was cut off or failed: this one finishes it"
  fi
fi
if [ "$ACTION" = set ] && [ $AGAIN -eq 0 ]; then   # otherwise a failure afterwards would say nothing about the new values
  (HEALTH_TIMEOUT=0; wait_healthy "$TARGET") > /dev/null 2>&1 \
    || out failed not_healthy_before 4 "the stack is not healthy on $TARGET now, before any change: fix that first (nothing changed)"
fi

# ── the app's answer: ASCII lines (backend/core/management/commands/client_config_edit.py) ───────────────────
BEFORE=""; AFTER=""; NEW=""; SAID=""
SAFE='^"payment":\{[ -~]*\},"contact":\{[ -~]*\},"sha256":"[0-9a-f]{64}"$'
SAID_RE='^(ok|unchanged|refused) ([a-z_]+|-) ([a-z_.]+|-) ([0-9]{1,9}|-)$'
ask() {  # ask <show|set> <request> : sets BEFORE, AFTER, NEW and SAID; false without a whole answer
  local line
  BEFORE=""; AFTER=""; NEW=""; SAID=""
  while IFS= read -r line; do
    line=${line%$'\r'}
    case $line in
      'BEFORE '*) BEFORE=${line#* } ;;
      'AFTER '*) AFTER=${line#* } ;;
      'FILE '*) NEW=${line#* } ;;
      'RESULT '*) SAID=${line#* } ;;
    esac
  done < <({ printf '%s\n' "$2"; cat -- "$FILE"; } | compose_v "$TARGET" exec -T django python manage.py client_config_edit "$1" 2> /dev/null)
  [[ $SAID =~ $SAID_RE ]] && { [ -z "$BEFORE" ] || [[ $BEFORE =~ $SAFE ]]; } && { [ -z "$AFTER" ] || [[ $AFTER =~ $SAFE ]]; }
}
# ── the change itself ────────────────────────────────────────────────────────────────────────────────────────
keep() {  # keep <from> <to> : a copy that appears complete or not at all
  TMP=$(mktemp "$2.XXXXXX") && cat -- "$1" > "$TMP" 2> /dev/null && cmp -s -- "$1" "$TMP" && sync "$TMP" && mv -f -- "$TMP" "$2" \
    || { [ -z "$TMP" ] || rm -f -- "$TMP"; TMP=""; return 1; }
  TMP=""
}
replace() {  # replace <file> : the content of client-config.json; its owner and mode stay
  local want
  want=$(sha "$1") && TMP=$(mktemp "$FILE.client-config.XXXXXX") && cat -- "$1" > "$TMP" 2> /dev/null && [ "$(sha "$TMP")" = "$want" ] \
    && chown --reference="$FILE" "$TMP" && chmod --reference="$FILE" "$TMP" && sync "$TMP" && mv -f -- "$TMP" "$FILE" \
    || { [ -z "$TMP" ] || rm -f -- "$TMP"; TMP=""; return 1; }
  TMP=""; sync "$APP_DIR" 2> /dev/null || true
}
restart_backend() {  # recreated, not restarted: a container keeps the old file of a replaced bind mount
  RESTARTED=true
  compose_v "$TARGET" up -d --no-deps --no-build --pull never --force-recreate django worker < /dev/null > /dev/null 2>&1 \
    && wait_healthy "$TARGET" > /dev/null 2>&1
}
finished() { rm -f -- "$PENDING" "$PENDING.new"; sync "$STATE_DIR" 2> /dev/null || true; }
go_back() {  # the last working file in place again, and the answer
  local show='{"schema":"edtech-client-config/1","request_id":"'$REQ'","client":"'$CLIENT'"}'
  if replace "$PENDING"; then
    if restart_backend; then
      finished
      VALUES=""; if ask show "$show"; then VALUES=$BEFORE; fi
      out rolled_back not_healthy 20 "the last working file is back and the stack is healthy; the new values are not in use"
    fi
  fi
  VALUES=""
  out rollback_failed not_healthy 21 "going back failed too: a human decides (docker compose logs django). The last working file is $PENDING"
}

if ! ask "$ACTION" "$LINE"; then
  # First: a release without this command may refuse the kept file too, so then nothing is put back.
  has=$(compose_v "$TARGET" exec -T django sh -c 'if [ ! -f manage.py ]; then echo unknown; elif [ -f core/management/commands/client_config_edit.py ]; then echo yes; else echo no; fi' < /dev/null 2> /dev/null) || has=""
  [ "${has%$'\r'}" != no ] || out failed release_too_old 4 "the running release $TARGET does not have this command: deploy a newer one first"
  if [ "$ACTION" = set ] && [ $AGAIN -eq 1 ]; then   # the cut-off run may be why: the working file first, then the values once more
    trap '' HUP INT QUIT TERM TSTP PIPE
    go_back
  fi
  out failed config 4 "the running app gave no answer (docker compose logs django)"
fi
[[ $SAID =~ $SAID_RE ]]
said=${BASH_REMATCH[1]}; reason=${BASH_REMATCH[2]#-}; FIELD=${BASH_REMATCH[3]#-}; EXAMS=${BASH_REMATCH[4]#-}
VALUES=$BEFORE
if [ "$said" = refused ]; then
  case $reason in
    changed_meanwhile) out refused changed_meanwhile 6 "client-config.json changed since it was shown: show it again" ;;
    bad_input | bad_value | arabic_digits) out refused "$reason" 2 "not accepted${FIELD:+: $FIELD}" ;;
    *) out failed config 4 "client-config.json cannot be changed by this script" ;;
  esac
fi
[ -n "$BEFORE" ] || out failed config 4 "the running app gave an answer that is not understood"
if [ "$ACTION" = show ]; then
  if [ $AGAIN -eq 1 ]; then out ok unfinished_change 0; fi
  out ok "" 0
fi
[ -n "$AFTER" ] || out failed config 4 "the running app gave an answer that is not understood"
if [ "$said" = unchanged ] && [ $AGAIN -eq 0 ]; then out unchanged "" 0; fi

# ── writing it ───────────────────────────────────────────────────────────────────────────────────────────────
trap '' HUP INT QUIT TERM TSTP PIPE   # nothing stops it half way but a kill or a power loss, and that the next run repairs
nothing() { [ $AGAIN -eq 1 ] || finished; [ -z "${1:-}" ] || rm -f -- "$1"; out failed write_failed 5 "a file could not be written (disk full?): nothing changed"; }

if [ "$said" = ok ]; then
  fresh=$(mktemp "$PENDING.XXXXXX") || nothing
  printf '%s' "$NEW" | base64 -d > "$fresh" 2> /dev/null && [[ $AFTER == *"\"sha256\":\"$(sha "$fresh")\"" ]] || nothing "$fresh"
  # On the disk before the first write: which files may stand there, and the working one (an earlier run's stays the way back).
  if [ $AGAIN -eq 0 ]; then rm -f -- "$PENDING.new"; fi
  printf '%s\n' "$(sha "$fresh")" 2> /dev/null >> "$PENDING.new" && sync "$PENDING.new" || nothing "$fresh"
  if [ $AGAIN -eq 0 ]; then keep "$FILE" "$PENDING" || nothing "$fresh"; fi
  replace "$fresh" || nothing "$fresh"
  rm -f -- "$fresh"
fi
logger -t edtech-ops -p auth.notice -- "client-config set by ${SUDO_USER:-root}: request $REQ" 2> /dev/null || true
say "restarting the backend and the worker, then waiting until they are healthy (at most $HEALTH_TIMEOUT s)"
if restart_backend; then
  finished; VALUES=$AFTER
  out updated "" 0
fi
say "not healthy with the new file: putting the last working one back"
go_back
