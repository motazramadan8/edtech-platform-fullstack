#!/usr/bin/env bash
# purge-demo.sh dry-run|apply : remove the demo data of this server's client before it goes Live (control-plane
# contract "Demo data purge inside Go-Live"; docs/EDTECH_OPS.md "Demo purge").
#
# Installed root-owned as /usr/local/lib/edtech/purge-demo.sh by edtech-ops-setup.sh. Run as root:
#   * by the control plane over SSH as edtech-ops: `ssh edtech-ops@<server> purge-demo dry-run` or `... purge-demo apply`
#     (edtech-ops-dispatch -> sudo, pinned by sha256 in /etc/sudoers.d/60-edtech-ops, exactly those two arguments);
#   * by a human in a root shell, the same two forms.
#
# stdin: exactly ONE line, at most 1 KiB, compact JSON with exactly these keys in this order (unknown keys, other
# order, spaces, escapes or a second line are refused: bad_request):
#   dry-run: {"schema":"edtech-purge-demo/1","request_id":"<uuid>","client":"<slug>"}
#   apply:   {"schema":"edtech-purge-demo/1","request_id":"<uuid>","client":"<slug>","expect_sha256":"<64 hex>"}
# The stack must be marked UAT by the server's owner: EDTECH_STAGE=uat in /etc/edtech/deploy.conf (edtech-ops-setup.sh
# --stage uat); Live, unset or anything else = not_uat, before any lock, backup or command. The command checks the same
# marker itself (the script hands it EDTECH_STAGE=uat) and refuses apply without --backup-id.
# "client" must be this server's own CLIENT_SLUG (the app's .env; compose passes it to django as DEPLOY_CLIENT_SLUG),
# else wrong_client. "expect_sha256" is the plan digest of the dry run; another plan now = plan_changed.
#
# What it runs: `manage.py purge_uat_demo --json [--apply --expect-sha256 <hex>]` in the running django container
# (backend/core/management/commands/purge_uat_demo.py), which removes only the rows registered in core.DemoRecord.
#   dry-run: runs the command's plan; changes nothing.
#   apply, in this order, under two locks held to the end (this script's own, and deploy.sh's, so no deploy starts):
#     1. the plan is computed; no registered rows (a repeat of an apply) = `nothing`, no backup, nothing changed;
#        a refusal of the command or a digest that is not the plan's = that refusal, no backup;
#     2. a database backup by $APP_DIR/deploy/backup.sh (db.dump + media.tgz in BACKUP_DIR as purge-<stamp>, never pruned by the nightly rotation); it must
#        succeed, and db.dump must be non-empty: else backup_failed and nothing is deleted;
#     3. the command applies with the same digest (it recomputes the plan inside its own transaction and deletes
#        only when it is the same); `applied` carries the backup {id,stamp,bytes,sha256} of db.dump, never without.
#   Restoring after a wrong purge = that backup (deploy/restore.sh, a manual host job).
#
# Output: exactly one line on stdout, the last one:
#   {"step":"purge_demo","mode":"dry-run"|"apply","status":"planned"|"applied"|"nothing"|"refused"|"failed",
#    "request_id":"<uuid>"|null,"plan_sha256":"<hex>"|null,"counts":{"<app.model>":N,...},"kept":N,
#    "backup":{"id":"purge-...","stamp":"<UTC ISO 8601>","bytes":N,"sha256":"<hex>"}|null,"reason":null|"<code>","exit_code":N}
# counts hold model labels and numbers only, never a name, phone, e-mail or title; the line from the command is
# checked against that exact shape before it is passed on, anything else is `failed`.
# reason: wrong_client not_uat bad_request unknown_rows staff_in_registry users_would_change real_lock_rule
#   real_content_in_demo real_usage plan_changed
#         backup_failed busy deploy_running command_missing, plus apply_failed / plan_failed (the command failed and rolled back) and
#         command_failed (no usable answer from the command), config_error (no deploy.conf, APP_DIR, .env or CLIENT_SLUG)
# Exit: 0 planned / applied / nothing; 2 bad_request or wrong_client; 3 busy or deploy_running; 4 config_error;
#       5 backup_failed; 6 refused: not_uat (this script) or by the command
#       (unknown_rows staff_in_registry users_would_change real_lock_rule real_content_in_demo real_usage plan_changed);
#       7 the command failed (apply_failed plan_failed command_failed command_missing).
set -uo pipefail
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C

CONF=${EDTECH_DEPLOY_CONF:-/etc/edtech/deploy.conf}
ACTION=${1:-}
MODE=""; REQ=""; CLIENT=""; EXPECT=""
BACKUP_JSON=""   # set once the backup is taken: every line after that names it, also a failure
[ "$ACTION" = dry-run ] && MODE=dry-run
[ "$ACTION" = apply ] && MODE=apply

js() { if [ -n "$1" ]; then printf '"%s"' "$1"; else printf 'null'; fi; }   # values are validated: no " or \
fail_line() {  # fail_line <status> <reason> <exit>
  printf '{"step":"purge_demo","mode":"%s","status":"%s","request_id":%s,"plan_sha256":null,"counts":{},"kept":0,"backup":%s,"reason":"%s","exit_code":%d}\n' \
    "${MODE:-dry-run}" "$1" "$(js "$REQ")" "${BACKUP_JSON:-null}" "$2" "$3"
  exit "$3"
}
[ $# -eq 1 ] && [ -n "$MODE" ] || fail_line refused bad_request 2
[ "$(id -u)" -eq 0 ] || fail_line failed config_error 4

# ── the input, before anything is read or locked ─────────────────────────────────────────────────────────────
IFS= read -r -n 1025 line || [ -n "${line:-}" ] || fail_line refused bad_request 2
if [ ${#line} -gt 1024 ] || IFS= read -r -n 1 -t 1 _; then fail_line refused bad_request 2; fi
line=${line%$'\r'}
HEX='[0-9a-f]{64}'
UUID='[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
SLUG='[a-z0-9]+(-[a-z0-9]+)*'
HEAD="^\\{\"schema\":\"edtech-purge-demo/1\",\"request_id\":\"($UUID)\",\"client\":\"($SLUG)\""
if [ "$MODE" = apply ]; then RE="$HEAD,\"expect_sha256\":\"($HEX)\"\\}\$"; else RE="$HEAD\\}\$"; fi
[[ $line =~ $RE ]] || fail_line refused bad_request 2
REQ=${BASH_REMATCH[1]}; CLIENT=${BASH_REMATCH[2]}; EXPECT=${BASH_REMATCH[4]:-}

conf_get() { local v; v=$(grep -E "^$2=" "$1" 2>/dev/null | tail -n 1 | cut -d= -f2-); v=${v%\"}; v=${v#\"}; v=${v%\'}; v=${v#\'}; printf '%s' "$v"; }
[ -f "$CONF" ] || fail_line failed config_error 4
APP_DIR=$(conf_get "$CONF" APP_DIR)
[[ $APP_DIR =~ ^/[A-Za-z0-9._/-]+$ && $APP_DIR != *..* ]] || fail_line failed config_error 4
BACKUP_DIR=$(conf_get "$CONF" BACKUP_DIR); BACKUP_DIR=${BACKUP_DIR:-/root/backups}
[[ $BACKUP_DIR =~ ^/[A-Za-z0-9._/-]+$ && $BACKUP_DIR != *..* ]] || fail_line failed config_error 4
REPORTING_AGENT=$(conf_get "$CONF" REPORTING_AGENT)
STAGE=$(conf_get "$CONF" EDTECH_STAGE)   # server-owned (edtech-ops-setup.sh --stage); anything but uat refuses
ENV_FILE=$APP_DIR/.env
[ -f "$ENV_FILE" ] && [ ! -L "$ENV_FILE" ] || fail_line failed config_error 4
OWN_SLUG=$(conf_get "$ENV_FILE" CLIENT_SLUG)
[[ $OWN_SLUG =~ ^$SLUG$ ]] || fail_line failed config_error 4
[ "$CLIENT" = "$OWN_SLUG" ] || fail_line refused wrong_client 2
[ "$STAGE" = uat ] || fail_line refused not_uat 6

STATE_DIR=$APP_DIR/.deploy
BACKUP_SH=${EDTECH_PURGE_BACKUP_SH:-$APP_DIR/deploy/backup.sh}

# ── locks: one purge at a time; never beside a deploy (deploy.sh's own lock, kept until this script ends) ────────
[ -d "$STATE_DIR" ] || fail_line failed config_error 4   # an image-based server (deploy.sh made it); never created here
exec 8> "$STATE_DIR/purge-demo.lock"
flock -n 8 || fail_line refused busy 3
exec 9> "$STATE_DIR/deploy.lock"
flock -n 9 || fail_line refused deploy_running 3
[ ! -e "$STATE_DIR/in_progress" ] || fail_line refused deploy_running 3

VERSION=""
[ -f "$STATE_DIR/current_version" ] && VERSION=$(tr -cd 'v0-9.' < "$STATE_DIR/current_version")
[[ $VERSION =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail_line failed config_error 4
compose() {
  if [ "$REPORTING_AGENT" = on ] && [ -f "$APP_DIR/docker-compose.agent.yml" ]; then
    PLATFORM_VERSION=$VERSION docker compose --project-directory "$APP_DIR" -f "$APP_DIR/docker-compose.prod.yml" \
      -f "$APP_DIR/docker-compose.agent.yml" "$@"
  else
    PLATFORM_VERSION=$VERSION docker compose --project-directory "$APP_DIR" -f "$APP_DIR/docker-compose.prod.yml" "$@"
  fi
}

# The command's one result line, checked against the exact shape of the contract (a label is [a-z_]+.[a-z_]+ and a
# count a number, so no name can pass), and with request_id and backup filled in here. Anything else: failed.
LABEL='"[a-z_]+\.[a-z_]+":[0-9]+'
LINE_RE="^\\{\"step\":\"purge_demo\",\"mode\":\"(dry-run|apply)\",\"status\":\"(planned|applied|nothing|refused|failed)\",\"request_id\":null,\"plan_sha256\":(null|\"$HEX\"),\"counts\":\\{($LABEL(,$LABEL){0,63})?\\},\"kept\":[0-9]+,\"backup\":null,\"reason\":(null|\"[a-z0-9_]{1,40}\"),\"exit_code\":([0-9]+)\\}\$"
CMD_LINE=""; CMD_STATUS=""; CMD_REASON=""; CMD_PLAN=""
run_command() {  # run_command [--apply --expect-sha256 <hex>] : sets CMD_LINE / CMD_STATUS / CMD_REASON; 0 = usable line
  local out err
  err=$(mktemp) || return 1
  out=$(compose exec -T -e EDTECH_STAGE=uat django python manage.py purge_uat_demo --json "$@" < /dev/null 2> "$err")
  CMD_LINE=$(printf '%s\n' "$out" | grep -E '^\{"step":"purge_demo"' | tail -n 1)
  if [[ $CMD_LINE =~ $LINE_RE ]]; then
    CMD_STATUS=${BASH_REMATCH[2]}; CMD_PLAN=${BASH_REMATCH[3]//\"/}
    CMD_REASON=${BASH_REMATCH[6]//\"/}; [ "$CMD_REASON" != null ] || CMD_REASON=""
    rm -f "$err"; return 0
  fi
  if grep -q 'Unknown command' "$err" 2> /dev/null; then rm -f "$err"; CMD_STATUS=missing; return 1; fi
  rm -f "$err"; CMD_STATUS=failed; return 1
}
command_unusable() {
  if [ "$CMD_STATUS" = missing ]; then fail_line failed command_missing 7; fi
  fail_line failed command_failed 7
}
exit_for() {  # exit_for <status> : the exit code of a command result
  case $1 in
    planned | applied | nothing) echo 0 ;;
    refused) echo 6 ;;
    *) echo 7 ;;
  esac
}
print_result() {  # print_result <backup json or null> [status reason] : the command's line, completed here
  local rc line=$CMD_LINE status=$CMD_STATUS
  if [ -n "${2:-}" ]; then   # a refusal made here (plan_changed) on the command's plan
    line=${line/\"status\":\"$CMD_STATUS\"/\"status\":\"$2\"}; line=${line/\"reason\":null/\"reason\":\"$3\"}; status=$2
  fi
  rc=$(exit_for "$status")
  line=${line/\"mode\":\"dry-run\"/\"mode\":\"$MODE\"}; line=${line/\"mode\":\"apply\"/\"mode\":\"$MODE\"}
  line=${line/\"request_id\":null/\"request_id\":\"$REQ\"}
  line=${line/\"backup\":null/\"backup\":$1}
  line=${line%,\"exit_code\":*}
  printf '%s,"exit_code":%d}\n' "$line" "$rc"
  exit "$rc"
}

if [ "$MODE" = dry-run ]; then
  run_command || command_unusable
  print_result null
fi

# ── apply ─────────────────────────────────────────────────────────────────────────────────────────────────
# 1. The plan now. Nothing to delete (a repeat), or a refusal of the command: that is the answer, no backup is taken.
run_command || command_unusable
[ "$CMD_STATUS" = planned ] || print_result null
PLAN=$CMD_PLAN
[ "$PLAN" = "$EXPECT" ] || print_result null refused plan_changed

# 2. The backup, before anything is deleted: backup.sh must succeed and its db.dump must not be empty.
[ -x "$BACKUP_SH" ] || fail_line failed backup_failed 5
bk_out=$(cd "$APP_DIR" && BACKUP_DIR=$BACKUP_DIR BACKUP_PREFIX=purge "$BACKUP_SH" < /dev/null 2>&1) || fail_line failed backup_failed 5
bk_dir=$(printf '%s\n' "$bk_out" | sed -n 's/^backup ok: \(\/[A-Za-z0-9._\/-]*\) (.*$/\1/p' | tail -n 1)
[[ $bk_dir == "$BACKUP_DIR"/purge-* && $bk_dir != *..* ]] || fail_line failed backup_failed 5
[ -d "$bk_dir" ] && [ ! -L "$bk_dir" ] && [ -s "$bk_dir/db.dump" ] && [ "$(( $(date +%s) - $(stat -c %Y "$bk_dir/db.dump") ))" -lt 600 ] && [ ! -L "$bk_dir/db.dump" ] || fail_line failed backup_failed 5
bk_id=$(basename "$bk_dir")
[[ $bk_id =~ ^[A-Za-z0-9._-]{1,120}$ ]] || fail_line failed backup_failed 5
bk_bytes=$(stat -c %s "$bk_dir/db.dump")
bk_sha=$(sha256sum "$bk_dir/db.dump" | cut -d' ' -f1)
bk_stamp=$(date -u -d "@$(stat -c %Y "$bk_dir/db.dump")" +%Y-%m-%dT%H:%M:%SZ)
[[ $bk_sha =~ ^$HEX$ && $bk_bytes -gt 0 && -n $bk_stamp ]] || fail_line failed backup_failed 5
BACKUP_JSON=$(printf '{"id":"%s","stamp":"%s","bytes":%d,"sha256":"%s"}' "$bk_id" "$bk_stamp" "$bk_bytes" "$bk_sha")
logger -t edtech-ops -p auth.notice -- "purge-demo apply: backup $bk_id taken, plan ${PLAN:0:12}" 2> /dev/null || true

# 3. The deletion, with the same digest: the command recomputes the plan in its own transaction and deletes only when
#    it is that plan.
run_command --apply --expect-sha256 "$PLAN" --backup-id "$bk_id" || command_unusable
logger -t edtech-ops -p auth.notice -- "purge-demo apply: $CMD_STATUS${CMD_REASON:+ ($CMD_REASON)}, backup $bk_id" 2> /dev/null || true
print_result "$BACKUP_JSON"
