#!/usr/bin/env bash
# report-token-install.sh: install this server's reporting token for the agent (control-plane design
# docs/design/observability.md §5.1 and §8.1 A4; platform PR A3 is the agent).
#
# Installed root-owned as /usr/local/lib/edtech/report-token-install.sh by edtech-ops-setup.sh. Run as root:
#   * by the control plane over SSH as edtech-ops: `ssh edtech-ops@<server> report-token install`, token on stdin
#     (edtech-ops-dispatch -> sudo, pinned by sha256 in /etc/sudoers.d/60-edtech-ops);
#   * by the bootstrap with the first token, the same way (token on stdin).
# Takes NO arguments. Reads exactly one line from stdin: <key_id>.<secret> (12 letters/digits, a dot, 40-64
# base64url characters). The token is never an argument, never echoed, never logged; only bash builtins touch it.
#
# Writes /etc/edtech/agent.env (root:root 0600) atomically: its EDTECH_REPORT_TOKEN line is replaced, every other
# line (EDTECH_REPORT_URL, EDTECH_SERVER_ID, INTERNAL_STATS_SECRET, EDTECH_STATS_HOST) is kept as it was. Then, if
# the agent container exists (the server baseline starts it, platform PR A5), it is recreated so it reads the new
# token; otherwise nothing else happens.
#
# Output: one JSON line {"step":"report-token","status":...,"agent":...,"exit_code":N}
# Exit: 0 installed (agent restarted, or not enabled yet); 2 bad input; 3 another deploy holds the lock;
#       4 configuration problem; 5 the token file could not be written (nothing changed);
#       6 installed, but the agent restart failed (it keeps the old token until it is restarted).
set -uo pipefail
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C

CONF=${EDTECH_DEPLOY_CONF:-/etc/edtech/deploy.conf}
ENV_FILE=${EDTECH_AGENT_ENV:-/etc/edtech/agent.env}
TOKEN_RE='^[A-Za-z0-9]{12}\.[A-Za-z0-9_-]{40,64}$'

out() {  # out <status> <agent> <exit>
  printf '{"step":"report-token","status":"%s","agent":"%s","exit_code":%d}\n' "$1" "$2" "$3"
  exit "$3"
}

[ $# -eq 0 ] || out refused none 2
[ "$(id -u)" -eq 0 ] || out refused none 4

# One line, bounded: read at most 200 bytes; a second line or anything after it is refused.
IFS= read -r -n 200 token || [ -n "${token:-}" ] || out refused none 2
if IFS= read -r -n 1 -t 1 _; then out refused none 2; fi
token=${token%$'\r'}
[[ $token =~ $TOKEN_RE ]] || { token=""; out refused none 2; }

conf_get() { local v; v=$(grep -E "^$2=" "$1" 2>/dev/null | tail -n 1 | cut -d= -f2-); v=${v%\"}; v=${v#\"}; printf '%s' "$v"; }
[ -f "$CONF" ] || out failed none 4
APP_DIR=$(conf_get "$CONF" APP_DIR)
[[ $APP_DIR =~ ^/[A-Za-z0-9._/-]+$ && $APP_DIR != *..* ]] || out failed none 4
env_dir=$(dirname "$ENV_FILE")
[ -d "$env_dir" ] && [ ! -L "$ENV_FILE" ] || out failed none 4

# Same lock as deploy.sh: never swap the token while a deploy recreates containers.
STATE_DIR=$APP_DIR/.deploy
if [ -d "$STATE_DIR" ]; then
  exec 9> "$STATE_DIR/deploy.lock"
  flock -w 120 9 || out busy none 3
fi

# The new file: every line but the token's, then the token line. printf is a builtin (no argv in ps).
tmp=$(mktemp "$env_dir/.agent.env.XXXXXX") || out failed none 5
trap 'rm -f "$tmp"' EXIT HUP INT TERM   # a dropped session never leaves a copy of the token behind
{
  if [ -f "$ENV_FILE" ]; then grep -v -E '^EDTECH_REPORT_TOKEN=' "$ENV_FILE" || true; fi
  printf 'EDTECH_REPORT_TOKEN=%s\n' "$token"
} > "$tmp" && chown root:root "$tmp" && chmod 0600 "$tmp" && mv -f "$tmp" "$ENV_FILE" \
  || { rm -f "$tmp"; token=""; out failed none 5; }
token=""
logger -t edtech-ops -p auth.notice -- "report token installed (agent env file replaced)" 2>/dev/null || true

# Restart the agent only where the baseline runs it (A5): its container exists in this compose project.
agent_file=$APP_DIR/docker-compose.agent.yml
version=""
[ -f "$STATE_DIR/current_version" ] && version=$(tr -cd 'v0-9.' < "$STATE_DIR/current_version")
if [ ! -f "$agent_file" ] || ! [[ $version =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]; then out installed not_enabled 0; fi
compose() { PLATFORM_VERSION=$version docker compose --project-directory "$APP_DIR" -f "$APP_DIR/docker-compose.prod.yml" -f "$agent_file" "$@"; }
if [ -z "$(compose ps -a -q agent 2>/dev/null)" ]; then out installed not_enabled 0; fi
if compose up -d --no-deps --force-recreate agent > /dev/null 2>&1; then out installed restarted 0; fi
out installed restart_failed 6
