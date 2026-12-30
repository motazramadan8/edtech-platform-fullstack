#!/usr/bin/env bash
# set-stage.sh check|live : read this server's stage, or mark it Live after its demo data was removed (control-plane
# contract "Demo data purge inside Go-Live" §7; docs/EDTECH_OPS.md "The server's stage"). There is no way back to uat from
# here: that is edtech-ops-setup.sh --stage uat, by the server's owner.
#
# Installed root-owned as /usr/local/lib/edtech/set-stage.sh by edtech-ops-setup.sh. Run as root:
#   * by the control plane over SSH as edtech-ops: `ssh edtech-ops@<server> set-stage check` or `... set-stage live`
#     (edtech-ops-dispatch -> sudo, pinned by sha256 in /etc/sudoers.d/60-edtech-ops, exactly those two arguments);
#   * by a human in a root shell, the same two forms.
#
# stdin: exactly ONE line, at most 1 KiB, compact JSON with exactly these keys in this order (anything else: bad_request):
#   {"schema":"edtech-set-stage/1","request_id":"<uuid>","client":"<slug>"}
# "client" must be this server's own CLIENT_SLUG (the app's .env), else wrong_client.
#
# The stage is EDTECH_STAGE in /etc/edtech/deploy.conf; purge-demo.sh deletes demo data only while it is uat.
#   check: answers `ready` with the stage as it is. Writes nothing, takes no lock. The panel asks every server this BEFORE
#          it deletes anything, so a server that cannot be set Live later is found while its data is still there. On uat
#          an unfinished deploy (.deploy/in_progress) is `deploy_running`, as for live.
#   live:  only when purge-demo.sh finds no demo data any more (`nothing`): uat becomes live, under purge-demo.sh's lock and deploy.sh's lock. Already live: nothing is written. Only
#          the EDTECH_STAGE line changes: a temporary file in the same folder, checked, then renamed over the old one
#          (root:root 0600). On any failure the file stays as it was.
#
# Output: exactly one line on stdout:
#   {"step":"set_stage","status":"ready"|"set"|"already"|"refused"|"failed","request_id":"<uuid>"|null,
#    "stage":"uat"|"live"|"unset"|null,"reason":null|"<code>","exit_code":N}
# stage: uat or live on a success; `unset` with not_uat (no line, or any other value); null on every other refusal.
# Exit: 0 ready / set / already; 2 bad_request or wrong_client; 3 busy (a purge or another set-stage) or deploy_running;
#       4 config_error (no deploy.conf, APP_DIR, .env, CLIENT_SLUG or .deploy folder) or write_failed; 6 not_uat, or
#       demo_data (live: registered demo data is still there); 7 demo_check_failed (live: the app did not say whether it is).
set -uo pipefail
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C

CONF=${EDTECH_DEPLOY_CONF:-/etc/edtech/deploy.conf}
MODE=${1:-}
REQ=""; tmp=""
trap '[ -z "$tmp" ] || rm -f "$tmp"' EXIT

js() { if [ -n "$1" ]; then printf '"%s"' "$1"; else printf 'null'; fi; }   # values are validated: no " or \
answer() {  # answer <status> <stage or ''> <reason or ''> <exit>
  printf '{"step":"set_stage","status":"%s","request_id":%s,"stage":%s,"reason":%s,"exit_code":%d}\n' \
    "$1" "$(js "$REQ")" "$(js "$2")" "$(js "$3")" "$4"
  exit "$4"
}
[ $# -eq 1 ] && [[ $MODE =~ ^(check|live)$ ]] || answer refused "" bad_request 2
[ "$(id -u)" -eq 0 ] || answer failed "" config_error 4

# ── the input, before anything is read or locked ─────────────────────────────────────────────────────────────
IFS= read -r -n 1025 line || [ -n "${line:-}" ] || answer refused "" bad_request 2
if [ ${#line} -gt 1024 ] || IFS= read -r -n 1 -t 1 _; then answer refused "" bad_request 2; fi
line=${line%$'\r'}
UUID='[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
SLUG='[a-z0-9]+(-[a-z0-9]+)*'
RE="^\\{\"schema\":\"edtech-set-stage/1\",\"request_id\":\"($UUID)\",\"client\":\"($SLUG)\"\\}\$"
[[ $line =~ $RE ]] || answer refused "" bad_request 2
REQ=${BASH_REMATCH[1]}; CLIENT=${BASH_REMATCH[2]}

conf_get() { local v; v=$(grep -E "^$2=" "$1" 2>/dev/null | tail -n 1 | cut -d= -f2-); v=${v%\"}; v=${v#\"}; v=${v%\'}; v=${v#\'}; printf '%s' "$v"; }
[ -f "$CONF" ] && [ ! -L "$CONF" ] || answer failed "" config_error 4
APP_DIR=$(conf_get "$CONF" APP_DIR)
[[ $APP_DIR =~ ^/[A-Za-z0-9._/-]+$ && $APP_DIR != *..* ]] || answer failed "" config_error 4
ENV_FILE=$APP_DIR/.env
[ -f "$ENV_FILE" ] && [ ! -L "$ENV_FILE" ] || answer failed "" config_error 4
OWN_SLUG=$(conf_get "$ENV_FILE" CLIENT_SLUG)
[[ $OWN_SLUG =~ ^$SLUG$ ]] || answer failed "" config_error 4
[ "$CLIENT" = "$OWN_SLUG" ] || answer refused "" wrong_client 2
STATE_DIR=$APP_DIR/.deploy
[ -d "$STATE_DIR" ] || answer failed "" config_error 4   # an image-based server (deploy.sh made it); never created here

# ── answers that change nothing: no lock ───────────────────────────────────────────────────────────────────
answer_unless_uat() {  # read as purge-demo.sh reads it: the last line, quotes removed
  case $(conf_get "$CONF" EDTECH_STAGE) in
    uat) ;;
    live) if [ "$MODE" = check ]; then answer ready live "" 0; else answer already live "" 0; fi ;;
    *) answer refused unset not_uat 6 ;;
  esac
}
answer_unless_uat
if [ "$MODE" = check ]; then
  [ ! -e "$STATE_DIR/in_progress" ] || answer refused "" deploy_running 3   # an unfinished deploy: `live` would refuse too
  answer ready uat "" 0
fi

# ── live: only without demo data. purge-demo.sh's own dry run answers (it changes nothing), so a purge that was skipped
#    or did not finish cannot go Live, also when the caller forgot it. It takes the two locks below itself: hence before.
#    Its installed path, not "next to $0": sudo runs a script pinned by sha256 as /dev/fd/N.
left=$(printf '{"schema":"edtech-purge-demo/1","request_id":"%s","client":"%s"}\n' "$REQ" "$CLIENT" \
  | EDTECH_DEPLOY_CONF=$CONF bash /usr/local/lib/edtech/purge-demo.sh dry-run 2> /dev/null | tail -n 1)
case $left in
  '{"step":"purge_demo","mode":"dry-run","status":"nothing",'*) ;;
  *'"status":"refused",'*'"reason":"busy",'*) answer refused "" busy 3 ;;
  *'"status":"refused",'*'"reason":"deploy_running",'*) answer refused "" deploy_running 3 ;;
  *'"status":"refused",'*'"reason":"not_uat",'*) answer_unless_uat; answer failed "" demo_check_failed 7 ;;
  *'"status":"planned",'* | *'"status":"refused",'*) answer refused "" demo_data 6 ;;   # a refused plan: demo rows are there
  *) answer failed "" demo_check_failed 7 ;;   # the app does not answer, or has no such command: not known, so not Live
esac

# ── live: never beside a purge, another set-stage or a deploy (the locks of purge-demo.sh and deploy.sh) ─────────────
exec 8> "$STATE_DIR/purge-demo.lock"
flock -n 8 || answer refused "" busy 3
exec 9> "$STATE_DIR/deploy.lock"
flock -n 9 || answer refused "" deploy_running 3
[ ! -e "$STATE_DIR/in_progress" ] || answer refused "" deploy_running 3
answer_unless_uat   # again, now that nobody else can be changing it

write_failed() {
  logger -t edtech-ops -p auth.warning -- "set-stage live: deploy.conf could not be written, still uat" 2> /dev/null || true
  answer failed "" write_failed 4
}
rest() { grep -v '^EDTECH_STAGE=' "$1"; }
tmp=$(mktemp "$(dirname "$CONF")/.set-stage.XXXXXX") || { tmp=""; write_failed; }
# every EDTECH_STAGE line, should there be two: no reader may still find uat
sed 's/^EDTECH_STAGE=.*$/EDTECH_STAGE=live/' "$CONF" > "$tmp" || write_failed
[ "$(conf_get "$tmp" EDTECH_STAGE)" = live ] && cmp -s <(rest "$CONF") <(rest "$tmp") || write_failed
chown root:root "$tmp" && chmod 0600 "$tmp" && mv -f "$tmp" "$CONF" || write_failed
tmp=""
logger -t edtech-ops -p auth.notice -- "set-stage live: this server is now marked Live" 2> /dev/null || true
answer set live "" 0
