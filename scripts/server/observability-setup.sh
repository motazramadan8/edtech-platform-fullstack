#!/usr/bin/env bash
# observability-setup.sh on|off|status : the per-server switch for the root checker and the reporting agent
# (control-plane design docs/design/observability.md §8.1 A5; platform PRs A2 checker, A3 agent, A4 token).
#
# Run by a HUMAN as root on the server, from a checkout or copy of the release this server runs (it installs this
# checkout's scripts/server/edtech-checker.sh, scripts/server/systemd/edtech-checker.* and docker-compose.agent.yml).
# Never run by the control plane: the edtech-ops dispatcher does not know it. Nothing changes on a server until it
# is run with `on`; a server where it never ran is exactly as before (deploy.sh: REPORTING_AGENT absent = off).
#
#   on      Needs /etc/edtech/agent.env (root 0600) with EDTECH_REPORT_URL, EDTECH_SERVER_ID, INTERNAL_STATS_SECRET,
#           EDTECH_STATS_HOST and a token (`report-token install`, A4). Installs the checker (root 0755,
#           /usr/local/lib/edtech/), its systemd service and 5-minute timer (enabled, first run now), the agent's
#           override file into APP_DIR (root 0644), sets REPORTING_AGENT=on in /etc/edtech/deploy.conf, and starts
#           the agent at the running version. From then on deploy.sh deploys, switches and rolls back the agent
#           with the stack.
#   off     Stops and removes the agent container, sets REPORTING_AGENT=off, stops and disables the checker timer.
#           The installed files stay (inert): deploy.sh ignores the override file while the switch is off.
#   status  Prints the switch, the timer and the agent container state. Changes nothing.
#
# Both on and off hold deploy.sh's lock ($APP_DIR/.deploy/deploy.lock), so they never run during a deploy.
# Output: human-readable lines; the last is "OK: ..." or "FAILED: ...". Exit: 0 done; 2 bad arguments;
# 3 a deploy holds the lock; 4 a precondition is missing (nothing changed); 5 a step failed part-way (see output).
set -uo pipefail
umask 022
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C

CONF=${EDTECH_DEPLOY_CONF:-/etc/edtech/deploy.conf}
AGENT_ENV=/etc/edtech/agent.env
LIB=/usr/local/lib/edtech
UNITS=/etc/systemd/system
CHECKER_DIR=/var/lib/edtech/checker
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
REPO=$(cd "$HERE/../.." && pwd)
TOKEN_RE='^EDTECH_REPORT_TOKEN=[A-Za-z0-9]{12}\.[A-Za-z0-9_-]{40,64}$'

fail() { echo "FAILED: $2"; exit "$1"; }
[ $# -eq 1 ] && [[ $1 =~ ^(on|off|status)$ ]] || fail 2 "usage: observability-setup.sh on|off|status"
MODE=$1
[ "$(id -u)" -eq 0 ] || fail 4 "run as root"

conf_get() { local v; v=$(grep -E "^$2=" "$1" 2>/dev/null | tail -n 1 | cut -d= -f2-); v=${v%\"}; v=${v#\"}; v=${v%\'}; v=${v#\'}; printf '%s' "$v"; }
[ -f "$CONF" ] || fail 4 "missing $CONF"
APP_DIR=$(conf_get "$CONF" APP_DIR)
[[ $APP_DIR =~ ^/[A-Za-z0-9._/-]+$ && $APP_DIR != *..* ]] || fail 4 "APP_DIR invalid in $CONF"
STATE_DIR=$APP_DIR/.deploy
SWITCH=$(conf_get "$CONF" REPORTING_AGENT); SWITCH=${SWITCH:-off}
VERSION=""
[ -f "$STATE_DIR/current_version" ] && VERSION=$(tr -cd 'v0-9.' < "$STATE_DIR/current_version")
[[ -z $VERSION || $VERSION =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail 4 "$STATE_DIR/current_version is corrupt"

compose_agent() {  # the stack's compose project with the agent's override file
  PLATFORM_VERSION=$VERSION docker compose --project-directory "$APP_DIR" -f "$APP_DIR/docker-compose.prod.yml" \
    -f "$APP_DIR/docker-compose.agent.yml" "$@"
}
agent_state() {  # absent | error (compose could not list it) | the container's status
  local id
  [ -f "$APP_DIR/docker-compose.agent.yml" ] && [ -n "$VERSION" ] || { echo absent; return; }
  id=$(compose_agent ps -a -q agent 2>/dev/null) || { echo error; return; }
  [ -n "$id" ] || { echo absent; return; }
  docker inspect -f '{{ .State.Status }}' "$id" 2>/dev/null || echo unknown
}

if [ "$MODE" = status ]; then
  echo "switch:  REPORTING_AGENT=$SWITCH ($CONF)"
  echo "timer:   $(systemctl is-active edtech-checker.timer 2>/dev/null || true) / $(systemctl is-enabled edtech-checker.timer 2>/dev/null || true)"
  echo "agent:   $(agent_state)"
  echo "OK: status"
  exit 0
fi

# Same lock as deploy.sh (and report-token-install.sh): never change the stack while a deploy runs.
if [ -d "$STATE_DIR" ]; then
  exec 9> "$STATE_DIR/deploy.lock"
  flock -w 120 9 || fail 3 "a deploy holds $STATE_DIR/deploy.lock"
fi

set_switch() {  # set_switch on|off : replace (or add) the REPORTING_AGENT line, atomically, keeping root 0600
  local tmp
  tmp=$(mktemp "$(dirname "$CONF")/.deploy.conf.XXXXXX") || return 1
  { grep -v -E '^REPORTING_AGENT=' "$CONF" || true; printf 'REPORTING_AGENT=%s\n' "$1"; } > "$tmp" \
    && chown root:root "$tmp" && chmod 0600 "$tmp" && mv -f "$tmp" "$CONF" || { rm -f "$tmp"; return 1; }
}

if [ "$MODE" = off ]; then
  STATE=$(agent_state)
  [ "$STATE" != error ] || fail 5 "could not read the agent container's state (compose ps failed; switch unchanged)"
  if [ "$STATE" != absent ]; then
    compose_agent rm -s -f agent > /dev/null 2>&1 || fail 5 "could not remove the agent container (switch unchanged)"
    echo "agent container removed"
  fi
  set_switch off || fail 5 "could not write $CONF (agent already removed)"
  echo "REPORTING_AGENT=off"
  if systemctl list-unit-files edtech-checker.timer > /dev/null 2>&1; then
    systemctl disable --now edtech-checker.timer > /dev/null 2>&1 || fail 5 "could not stop the checker timer"
    echo "checker timer stopped and disabled"
  fi
  echo "OK: off (deploy.sh no longer deploys the agent; installed files left in place, inert)"
  exit 0
fi

# ── on: every precondition first, so a refusal changes nothing ───────────────────────────────────────────────
for f in "$HERE/edtech-checker.sh" "$HERE/systemd/edtech-checker.service" "$HERE/systemd/edtech-checker.timer" \
         "$REPO/docker-compose.agent.yml"; do
  [ -f "$f" ] || fail 4 "missing $f (run this from a checkout of the release)"
done
[ -f "$APP_DIR/docker-compose.prod.yml" ] || fail 4 "missing $APP_DIR/docker-compose.prod.yml"
[ -n "$VERSION" ] || fail 4 "no running version in $STATE_DIR/current_version: deploy first"
# An unfinished switch (deploy.sh's in_progress marker): current_version may not be what runs. Let the next deploy
# (or its recovery) finish first, so the agent never starts at a version the stack is not on.
[ ! -e "$STATE_DIR/in_progress" ] || fail 4 "an unfinished deploy ($STATE_DIR/in_progress): run deploy.sh to recover first"
[ -f "$AGENT_ENV" ] && [ ! -L "$AGENT_ENV" ] && [ "$(stat -c '%u %a' "$AGENT_ENV")" = "0 600" ] \
  || fail 4 "$AGENT_ENV missing or not root 0600"
for key in EDTECH_REPORT_URL EDTECH_SERVER_ID INTERNAL_STATS_SECRET EDTECH_STATS_HOST; do
  grep -Eq "^$key=.+" "$AGENT_ENV" || fail 4 "$AGENT_ENV has no $key"
done
grep -Eq "$TOKEN_RE" "$AGENT_ENV" || fail 4 "no report token in $AGENT_ENV: run report-token install first"
command -v systemctl > /dev/null || fail 4 "systemctl not available"
# The stack's compose file with this checkout's agent file must be valid before anything is installed.
PLATFORM_VERSION=$VERSION docker compose --project-directory "$APP_DIR" -f "$APP_DIR/docker-compose.prod.yml" \
  -f "$REPO/docker-compose.agent.yml" config --quiet > /dev/null 2>&1 \
  || fail 4 "compose config invalid with $REPO/docker-compose.agent.yml (nothing changed)"

install -d -o root -g root -m 0755 "$LIB" /var/lib/edtech "$CHECKER_DIR" || fail 5 "could not create directories"
install -o root -g root -m 0755 "$HERE/edtech-checker.sh" "$LIB/edtech-checker.sh" || fail 5 "could not install the checker"
install -o root -g root -m 0644 "$HERE/systemd/edtech-checker.service" "$UNITS/edtech-checker.service" \
  && install -o root -g root -m 0644 "$HERE/systemd/edtech-checker.timer" "$UNITS/edtech-checker.timer" \
  || fail 5 "could not install the systemd units"
systemctl daemon-reload && systemctl enable --now edtech-checker.timer > /dev/null 2>&1 \
  || fail 5 "could not enable the checker timer"
systemctl start edtech-checker.service > /dev/null 2>&1 || echo "warning: the first checker run failed (the timer retries in 5 minutes)"
echo "checker installed; timer enabled"
install -o root -g root -m 0644 "$REPO/docker-compose.agent.yml" "$APP_DIR/docker-compose.agent.yml" \
  || fail 5 "could not install $APP_DIR/docker-compose.agent.yml"
compose_agent config --quiet || fail 5 "compose config invalid with the agent file (switch unchanged)"
set_switch on || fail 5 "could not write $CONF"
echo "REPORTING_AGENT=on"
compose_agent up -d --no-deps --no-build --pull never agent > /dev/null 2>&1 \
  || fail 5 "switch is on but the agent did not start at $VERSION (it is retried at the next deploy; or run off)"
echo "OK: on (agent running at $VERSION; deploy.sh now deploys it with the stack)"
