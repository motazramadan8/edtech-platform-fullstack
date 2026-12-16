#!/usr/bin/env bash
# panel-endpoints.sh show|set : the values on a client server that point at the control panel (GAP 15), so a panel
# move needs no hand edit per server.
#
# Installed root-owned as /usr/local/lib/edtech/panel-endpoints.sh by edtech-ops-setup.sh. Run as root:
#   * by the control plane over SSH as edtech-ops: `ssh edtech-ops@<server> panel-endpoints show` or
#     `... panel-endpoints set` (edtech-ops-dispatch -> sudo, pinned by sha256 in /etc/sudoers.d/60-edtech-ops);
#   * by a human in a root shell, the same two forms.
#
# The values (and the only files written):
#   REGISTRY_HOST       in $APP_DIR/.env (owner and mode kept): where deploy.sh pulls the images from, and the name
#                       compose gives them (docker-compose.prod.yml, docker-compose.agent.yml)
#   EDTECH_REPORT_URL   in /etc/edtech/agent.env (root 0600): <hooks base>/hooks/report/, the agent's only destination
#   EDTECH_MONTHLY_URL  in /etc/edtech/agent.env: <hooks base>/hooks/monthly/, the signed monthly report (control-plane
#                       design finance.md §2.1); written now so a panel move covers it, read by nothing yet
#   EDTECH_SALES_URL    in /etc/edtech/agent.env: <hooks base>/hooks/sales/ when sales events are on, empty when off
#                       (the agent's sales sender runs only when it is set; CP 16 Dec 13:40 (5))
# Every other line of both files is kept as it is (the token, the server id, the stats secret, the app's settings).
#
# show: no stdin. Prints the current values; changes nothing.
# set:  reads exactly ONE line from stdin (at most 512 bytes), compact JSON with exactly these keys in this order:
#         {"registry_host":"<host[:port][/path]>","hooks_base_url":"https://<host>[:port]"}
#       or, to turn real-time sales events on or off, the same with a third key:
#         {"registry_host":"...","hooks_base_url":"...","sales":"on"|"off"}
#       Without "sales" the current state is kept (on stays on, at the new base's /hooks/sales/; off stays off).
#       registry_host: lower-case DNS labels, an optional port 1-65535, optional lower-case path segments
#       ([a-z0-9._-], never . or ..), at most 200 characters (deploy.sh's REGISTRY_HOST rule, stricter).
#       hooks_base_url: https only, a DNS host and an optional port, no path, query, user or trailing slash.
#       Nothing else is accepted (other keys, spaces, escapes, a second line): exit 2, nothing changed.
#   Same values as now: "unchanged", nothing written (idempotent; a pending agent restart is retried).
#   New values, in this order, under deploy.sh's lock (never during a deploy):
#     1. when REGISTRY_HOST changes: every local tag of this server's three repositories (edtech-backend,
#        edtech-frontend-<client>, edtech-dashboard-<client>) under the old host gets the same tag under the new host
#        (the same image, no pull), so compose, a rollback and the health check still find the running and the
#        previous version; nothing is restarted (a failure removes the tags it created: exit 7);
#     2. the old values are saved to /etc/edtech/panel-endpoints.d/<UTC time>.env (root 0600; the last 10 kept);
#     3. both files are replaced atomically (a failure on the second puts the first back);
#     4. the reporting agent's container, if it exists and REPORTING_AGENT=on in deploy.conf, is recreated so it
#        reads the new URLs (nothing else is restarted: the app does not read these values; deploy.sh reads
#        REGISTRY_HOST at its next run);
#     5. the old host's tags of those repositories are removed (only tags that now also exist under the new host).
#
# Output: one JSON line (the last line on stdout):
#   {"step":"panel-endpoints","action":"show"|"set","status":"ok"|"unchanged"|"updated"|"refused"|"busy"|"failed",
#    "registry_host":"..."|null,"hooks_base_url":"..."|null,"report_url":"..."|null,"monthly_url":"..."|null,
#    "sales_url":"..."|null (null = off),
#    "retagged":N,"untagged":N,"agent":"restarted"|"not_enabled"|"restart_failed"|"not_run",
#    "backup":"<file>"|null,"exit_code":N}
#   The values are the ones in force after the run (show: now; a refusal: unchanged). hooks_base_url is null when
#   the report URL is missing or not <base>/hooks/report/.
# Exit: 0 ok / unchanged / updated; 2 bad arguments or input; 3 a deploy holds the lock; 4 not root, or a configuration
#       problem (no deploy.conf, APP_DIR, .env or CLIENT_SLUG; an old REGISTRY_HOST it cannot re-tag from; an unfinished
#       deploy); 5 a file could not be written (nothing
#       changed); 6 "updated" (or "unchanged" on a retry), but the agent restart failed (it keeps the old URLs until it
#       restarts: run set again);
#       7 an image could not be re-tagged (nothing changed).
set -uo pipefail
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C

CONF=${EDTECH_DEPLOY_CONF:-/etc/edtech/deploy.conf}
AGENT_ENV=${EDTECH_AGENT_ENV:-/etc/edtech/agent.env}
BAK_DIR=${EDTECH_PANEL_ENDPOINTS_DIR:-/etc/edtech/panel-endpoints.d}
LABEL='[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?'
DNS="$LABEL(\\.$LABEL)*"
PORT='(:[0-9]{1,5})?'
RH_RE="^$DNS$PORT(/[a-z0-9._-]+)*\$"
URL_RE="^https://$DNS$PORT\$"
LINE_RE='^\{"registry_host":"([^"\\]*)","hooks_base_url":"([^"\\]*)"(,"sales":"(on|off)")?\}$'

ACTION=${1:-}
REG=""; BASE=""; REPORT=""; MONTHLY=""; SALES=""; RETAGGED=0; UNTAGGED=0; AGENT=not_run; BACKUP=""
js() { if [ -n "$1" ]; then printf '"%s"' "$1"; else printf 'null'; fi; }   # values are validated: no " or \
out() {  # out <status> <exit>
  local base=$BASE
  [ -n "$base" ] || { [[ $REPORT == https://*/hooks/report/ ]] && base=${REPORT%/hooks/report/}; }
  [[ $base =~ $URL_RE ]] || base=""
  printf '{"step":"panel-endpoints","action":%s,"status":"%s","registry_host":%s,"hooks_base_url":%s,"report_url":%s,"monthly_url":%s,"sales_url":%s,"retagged":%d,"untagged":%d,"agent":"%s","backup":%s,"exit_code":%d}\n' \
    "$(js "$( [[ $ACTION =~ ^(show|set)$ ]] && echo "$ACTION")")" "$1" "$(js "$(safe "$REG")")" "$(js "$base")" \
    "$(js "$(safe "$REPORT")")" "$(js "$(safe "$MONTHLY")")" "$(js "$(safe "$SALES")")" "$RETAGGED" "$UNTAGGED" "$AGENT" "$(js "$BACKUP")" "$2"
  exit "$2"
}
safe() { [[ $1 =~ ^[A-Za-z0-9.:/_-]*$ ]] && printf '%s' "$1"; }   # a value read from a file is shown only when plain

[ $# -eq 1 ] && [[ $ACTION =~ ^(show|set)$ ]] || out refused 2
[ "$(id -u)" -eq 0 ] || out refused 4

conf_get() { local v; v=$(grep -E "^$2=" "$1" 2>/dev/null | tail -n 1 | cut -d= -f2-); v=${v%\"}; v=${v#\"}; v=${v%\'}; v=${v#\'}; printf '%s' "$v"; }
read_current() {
  REG=$(conf_get "$ENV_FILE" REGISTRY_HOST)
  REPORT=""; MONTHLY=""; SALES=""
  if [ -f "$AGENT_ENV" ]; then
    REPORT=$(conf_get "$AGENT_ENV" EDTECH_REPORT_URL); MONTHLY=$(conf_get "$AGENT_ENV" EDTECH_MONTHLY_URL)
    SALES=$(conf_get "$AGENT_ENV" EDTECH_SALES_URL)
  fi
}
[ -f "$CONF" ] || out failed 4
APP_DIR=$(conf_get "$CONF" APP_DIR)
[[ $APP_DIR =~ ^/[A-Za-z0-9._/-]+$ && $APP_DIR != *..* ]] || out failed 4
ENV_FILE=$APP_DIR/.env
[ -f "$ENV_FILE" ] && [ ! -L "$ENV_FILE" ] || out failed 4
[ ! -L "$AGENT_ENV" ] && [ -d "$(dirname "$AGENT_ENV")" ] || out failed 4

if [ "$ACTION" = show ]; then read_current; out ok 0; fi

# ── set: the input, before anything is read or locked ─────────────────────────────────────────────────────────
IFS= read -r -n 513 line || [ -n "${line:-}" ] || { read_current; out refused 2; }
if [ ${#line} -gt 512 ] || IFS= read -r -n 1 -t 1 _; then read_current; out refused 2; fi
line=${line%$'\r'}
valid_port() { local p=${1##*:}; [[ $1 != *:* ]] || { [[ $p =~ ^[1-9][0-9]{0,4}$ ]] && [ "$p" -le 65535 ]; }; }
new_reg=""; new_base=""; want_sales=""
if [[ $line =~ $LINE_RE ]]; then new_reg=${BASH_REMATCH[1]}; new_base=${BASH_REMATCH[2]}; want_sales=${BASH_REMATCH[4]}; fi
reg_host=${new_reg%%/*}; base_host=${new_base#https://}
if ! { [[ $new_reg =~ $RH_RE ]] && [ ${#new_reg} -le 200 ] && [[ ! $new_reg =~ /\.\.?(/|$) ]] && valid_port "$reg_host" \
       && [[ $new_base =~ $URL_RE ]] && [ ${#new_base} -le 200 ] && valid_port "$base_host"; }; then
  read_current; out refused 2
fi
new_report=$new_base/hooks/report/
new_monthly=$new_base/hooks/monthly/

# Same lock as deploy.sh: never change these while a deploy pulls, switches or rolls back.
STATE_DIR=$APP_DIR/.deploy
if [ -d "$STATE_DIR" ]; then
  exec 9> "$STATE_DIR/deploy.lock"
  flock -w 120 9 || { read_current; out busy 3; }
  # An unfinished switch: which version runs is not known; deploy.sh's recovery comes first.
  [ ! -e "$STATE_DIR/in_progress" ] || { read_current; out failed 4; }
fi
read_current
CLIENT_SLUG=$(conf_get "$ENV_FILE" CLIENT_SLUG)
[[ $CLIENT_SLUG =~ ^[a-z0-9]+(-[a-z0-9]+)*$ ]] || out failed 4
old_reg=$REG old_report=$REPORT old_monthly=$MONTHLY old_sales=$SALES
# Sales: on -> <base>/hooks/sales/, off -> empty; not given -> as now (on follows the new base).
case $want_sales in
  on) new_sales=$new_base/hooks/sales/ ;;
  off) new_sales="" ;;
  *) if [ -n "$old_sales" ]; then new_sales=$new_base/hooks/sales/; else new_sales=""; fi ;;
esac
# An old host this script cannot re-tag from (deploy.sh's rule is looser) would leave the running and previous version
# without a tag under the new host: refuse before anything is written (fix .env by hand first).
if [ "$old_reg" != "$new_reg" ] && [ -n "$old_reg" ] && ! [[ $old_reg =~ $RH_RE ]]; then out failed 4; fi
PENDING=$BAK_DIR/agent-restart-pending

AGENT_VERSION=""
[ -f "$STATE_DIR/current_version" ] && AGENT_VERSION=$(tr -cd 'v0-9.' < "$STATE_DIR/current_version")
compose_agent() {
  PLATFORM_VERSION=$AGENT_VERSION docker compose --project-directory "$APP_DIR" -f "$APP_DIR/docker-compose.prod.yml" \
    -f "$APP_DIR/docker-compose.agent.yml" "$@"
}
AGENT_SWITCH=$(conf_get "$CONF" REPORTING_AGENT)
restart_agent() {  # recreate the agent only where it is on (REPORTING_AGENT=on, as deploy.sh) and its container exists
  local id
  if [ "$AGENT_SWITCH" != on ] || [ ! -f "$APP_DIR/docker-compose.agent.yml" ] || ! [[ $AGENT_VERSION =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    AGENT=not_enabled; rm -f "$PENDING"; return 0
  fi
  id=$(compose_agent ps -a -q agent 2>/dev/null) || id=unknown   # cannot tell: try the restart
  if [ -z "$id" ]; then AGENT=not_enabled; rm -f "$PENDING"; return 0; fi
  if compose_agent up -d --no-deps --no-build --pull never --force-recreate agent > /dev/null 2>&1; then
    AGENT=restarted; rm -f "$PENDING"; return 0
  fi
  AGENT=restart_failed; : > "$PENDING" 2>/dev/null; return 1
}

if [ "$old_reg" = "$new_reg" ] && [ "$old_report" = "$new_report" ] && [ "$old_monthly" = "$new_monthly" ] \
   && [ "$old_sales" = "$new_sales" ]; then
  BASE=$new_base
  if [ -e "$PENDING" ]; then restart_agent || out unchanged 6; out unchanged 0; fi
  out unchanged 0
fi

# 1. The local images under the new host (same image IDs; nothing pulled, nothing restarted). On a failure the tags
#    this run created are removed again, so nothing is left behind (exit 7).
REPOS="edtech-backend edtech-frontend-$CLIENT_SLUG edtech-dashboard-$CLIENT_SLUG"
moved=(); created=()
retag_failed() { local t; for t in "${created[@]}"; do docker image rm "$t" > /dev/null 2>&1; done; RETAGGED=0; out failed 7; }
if [ "$old_reg" != "$new_reg" ] && [ -n "$old_reg" ]; then
  for repo in $REPOS; do
    tags=$(docker image ls --format '{{.Tag}}' "$old_reg/$repo") || retag_failed
    for tag in $tags; do
      [ "$tag" != "<none>" ] || continue
      existed=0; docker image inspect "$new_reg/$repo:$tag" > /dev/null 2>&1 && existed=1
      docker tag "$old_reg/$repo:$tag" "$new_reg/$repo:$tag" > /dev/null 2>&1 || retag_failed
      [ $existed -eq 1 ] || created+=("$new_reg/$repo:$tag")
      [ "$(docker image inspect -f '{{ .Id }}' "$old_reg/$repo:$tag" 2>/dev/null)" = "$(docker image inspect -f '{{ .Id }}' "$new_reg/$repo:$tag" 2>/dev/null)" ] \
        || retag_failed
      RETAGGED=$((RETAGGED + 1)); moved+=("$repo:$tag")
    done
  done
fi

# 2. The old values, kept (never the token or any other line).
install -d -o root -g root -m 0700 "$BAK_DIR" || out failed 5
BACKUP=$BAK_DIR/$(date -u +%Y%m%dT%H%M%SZ).env
if [ -e "$BACKUP" ]; then sleep 1; BACKUP=$BAK_DIR/$(date -u +%Y%m%dT%H%M%SZ).env; fi   # never overwrite one
printf 'REGISTRY_HOST=%s\nEDTECH_REPORT_URL=%s\nEDTECH_MONTHLY_URL=%s\nEDTECH_SALES_URL=%s\n' "$old_reg" "$old_report" "$old_monthly" "$old_sales" > "$BACKUP" \
  && chmod 0600 "$BACKUP" || { rm -f "$BACKUP"; BACKUP=""; out failed 5; }
kept=("$BAK_DIR"/[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]T[0-9][0-9][0-9][0-9][0-9][0-9]Z.env)   # sorted: oldest first
[ ${#kept[@]} -le 10 ] || rm -f -- "${kept[@]:0:${#kept[@]}-10}"

# 3. Both files, atomically; the first is put back if the second fails.
replace_lines() {  # replace_lines <file> <KEY=value>... : the new content on stdout, each KEY once, at its first place
  local f=$1; shift
  if [ -f "$f" ]; then
    awk -v pairs="$*" '
      BEGIN { n = split(pairs, p, " "); for (i = 1; i <= n; i++) { k = p[i]; sub(/=.*/, "", k); want[k] = p[i] } }
      { k = $0; sub(/=.*/, "", k)
        if ((k in want) && index($0, k "=") == 1) { if (!(k in done)) { print want[k]; done[k] = 1 }; next }
        print }
      END { for (k in want) if (!(k in done)) print want[k] }' "$f"
  else
    printf '%s\n' "$@"
  fi
}
write_like() {  # write_like <file> <owner:group> <mode> : stdin -> file, atomically
  local tmp
  tmp=$(mktemp "$(dirname "$1")/.panel-endpoints.XXXXXX") || return 1
  if cat > "$tmp" && chown "$2" "$tmp" && chmod "$3" "$tmp" && mv -f "$tmp" "$1"; then return 0; fi
  rm -f "$tmp"; return 1
}
env_owner=$(stat -c '%u:%g' "$ENV_FILE") env_mode=$(stat -c '%a' "$ENV_FILE")
env_before=$(mktemp "$APP_DIR/.panel-endpoints.XXXXXX") && cp -p "$ENV_FILE" "$env_before" || out failed 5
trap 'rm -f "$env_before"' EXIT
replace_lines "$ENV_FILE" "REGISTRY_HOST=$new_reg" | write_like "$ENV_FILE" "$env_owner" "$env_mode" || out failed 5
agent_pairs=("EDTECH_REPORT_URL=$new_report" "EDTECH_MONTHLY_URL=$new_monthly")
# the sales line only when sales is on, or to turn it off where it is (a server that never had it gets none)
if [ -n "$new_sales" ] || grep -q '^EDTECH_SALES_URL=' "$AGENT_ENV" 2>/dev/null; then agent_pairs+=("EDTECH_SALES_URL=$new_sales"); fi
if ! replace_lines "$AGENT_ENV" "${agent_pairs[@]}" \
     | write_like "$AGENT_ENV" root:root 0600; then
  write_like "$ENV_FILE" "$env_owner" "$env_mode" < "$env_before" || true
  out failed 5
fi
REG=$new_reg REPORT=$new_report MONTHLY=$new_monthly SALES=$new_sales BASE=$new_base
logger -t edtech-ops -p auth.notice -- "panel endpoints set: registry $new_reg, hooks $new_base, sales ${new_sales:-off} (old values in $BACKUP)" 2>/dev/null || true

# 4. The agent reads its env file only when it starts.
agent_rc=0
restart_agent || agent_rc=6

# 5. The old host's tags, now duplicates.
for rt in "${moved[@]}"; do
  docker image rm "$old_reg/$rt" > /dev/null 2>&1 && UNTAGGED=$((UNTAGGED + 1))
done
[ $agent_rc -eq 0 ] || out updated 6
out updated 0
