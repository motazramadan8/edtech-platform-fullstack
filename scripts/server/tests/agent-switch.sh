#!/usr/bin/env bash
# The reporting-agent switch (REPORTING_AGENT in /etc/edtech/deploy.conf, A5) in a throwaway ubuntu:24.04 container,
# with a fake `docker` that records every call and a fake `systemctl`. About 30 seconds; needs Docker.
#
#   scripts/server/tests/agent-switch.sh [<reference deploy.sh> | self]
#
# The reference (default: origin/main's deploy.sh) is what "before" means for the absent/off checks; CI passes
# `self` (this checkout's own deploy.sh), so the checks there are: absent = off, and on = off plus the agent file.
#
# Proves: with the key absent or off, deploy.sh runs exactly the docker commands it ran before the switch existed
# (the reference deploy.sh, default: origin/main's); with on, every compose command adds the agent's override file;
# on without its preconditions is refused (exit 4, nothing run); observability-setup.sh refuses `on` without a
# token and changes nothing, turns the switch on and off, and leaves deploy.conf root 0600.
set -uo pipefail
ROOT=$(cd "$(dirname "$0")/../../.." && pwd)
WORK=$(mktemp -d "${TMPDIR:-/tmp}/agent-switch.XXXXXX")
trap 'rm -rf "$WORK"' EXIT
REF=${1:-}
if [ -z "$REF" ]; then
  git -C "$ROOT" show origin/main:scripts/server/deploy.sh > "$WORK/deploy-ref.sh" || exit 1
elif [ "$REF" = self ]; then
  cp "$ROOT/scripts/server/deploy.sh" "$WORK/deploy-ref.sh"
else
  cp "$REF" "$WORK/deploy-ref.sh"
fi

cat > "$WORK/inner.sh" <<'INNER'
set -uo pipefail
R=/repo; FAILS=0
ok() { echo "PASS  $1"; }
no() { echo "FAIL  $1"; FAILS=$((FAILS + 1)); }
check() { local name=$1; shift; if "$@"; then ok "$name"; else no "$name"; fi; }

apt-get -qq update > /dev/null 2>&1; apt-get -qq install -y util-linux > /dev/null 2>&1 || true
mkdir -p /etc/edtech /opt/app/backend /opt/app/.deploy /usr/local/bin
cat > /usr/local/bin/docker <<'EOF'
#!/bin/bash
echo "${PLATFORM_VERSION:-}|$*" >> /tmp/docker.log
case "$*" in
  "compose version --short") echo 2.29.0 ;;
  "compose version") echo "Docker Compose version v2.29.0" ;;
  *" ps -a -q agent") [ -e /tmp/ps-fails ] && exit 1 ;;
  *" config --quiet") [ -e /tmp/config-fails ] && exit 1 ;;
  *"image inspect"*|*"manifest"*) exit 1 ;;
esac
exit 0
EOF
cat > /usr/local/bin/systemctl <<'EOF'
#!/bin/bash
echo "$*" >> /tmp/systemctl.log
case "$1" in is-active) echo active ;; is-enabled) echo enabled ;; esac
exit 0
EOF
chmod 755 /usr/local/bin/docker /usr/local/bin/systemctl
echo "services: {}" > /opt/app/docker-compose.prod.yml
printf 'CLIENT_SLUG=demo\nREGISTRY_HOST=registry.example.com/edtech\nPUBLIC_API_URL=https://api.example.com\nDB_USER=app\nDB_NAME=app\n' > /opt/app/.env
touch /opt/app/backend/.env.prod /opt/app/client-config.json
echo v1.0.0 > /opt/app/.deploy/current_version
conf() { printf 'APP_DIR=/opt/app\nBACKUP_DIR=/opt/app/backups\nHEALTH_TIMEOUT=300\n%b' "$1" > /etc/edtech/deploy.conf; chmod 600 /etc/edtech/deploy.conf; }
run() {  # run <deploy.sh> : the dry run's docker calls, in order
  rm -f /tmp/docker.log; bash "$1" v1.0.1 --dry-run < /dev/null > /tmp/out.jsonl 2>&1; echo $? > /tmp/rc
  cat /tmp/docker.log 2>/dev/null
}

conf ''; run /work/deploy-ref.sh > /tmp/ref.log; ref_rc=$(cat /tmp/rc)
run $R/scripts/server/deploy.sh > /tmp/absent.log; absent_rc=$(cat /tmp/rc)
conf 'REPORTING_AGENT=off\n'; run $R/scripts/server/deploy.sh > /tmp/off.log; off_rc=$(cat /tmp/rc)
check "reference dry run reaches compose (rc $ref_rc)" grep -q 'compose --project-directory /opt/app' /tmp/ref.log
check "key absent: same docker calls as before the switch existed" cmp -s /tmp/ref.log /tmp/absent.log
check "key absent: same exit code ($absent_rc = $ref_rc)" [ "$absent_rc" = "$ref_rc" ]
check "off: same docker calls as before" cmp -s /tmp/ref.log /tmp/off.log
check "off: same exit code" [ "$off_rc" = "$ref_rc" ]
check "off: the agent file is never named" bash -c '! grep -q agent /tmp/off.log'

conf 'REPORTING_AGENT=maybe\n'; run $R/scripts/server/deploy.sh > /dev/null
check "invalid switch value: preflight refuses (exit 4)" [ "$(cat /tmp/rc)" = 4 ]

conf 'REPORTING_AGENT=on\n'; run $R/scripts/server/deploy.sh > /tmp/on-missing.log
check "on without the agent file: exit 4" [ "$(cat /tmp/rc)" = 4 ]
check "on without the agent file: no compose command ran" bash -c '! grep -q "compose --project-directory" /tmp/on-missing.log'
cp $R/docker-compose.agent.yml /opt/app/docker-compose.agent.yml
printf 'EDTECH_REPORT_URL=https://hooks.example.com/hooks/report/\nEDTECH_SERVER_ID=7\nINTERNAL_STATS_SECRET=x\nEDTECH_STATS_HOST=api.example.com\n' > /etc/edtech/agent.env
chmod 600 /etc/edtech/agent.env
run $R/scripts/server/deploy.sh > /dev/null
check "on without a token: exit 4" [ "$(cat /tmp/rc)" = 4 ]
echo "EDTECH_REPORT_TOKEN=abcdefghijkl.$(printf 'A%.0s' $(seq 43))" >> /etc/edtech/agent.env
chmod 644 /etc/edtech/agent.env; run $R/scripts/server/deploy.sh > /dev/null
check "on with agent.env not 0600: exit 4" [ "$(cat /tmp/rc)" = 4 ]
chmod 600 /etc/edtech/agent.env
run $R/scripts/server/deploy.sh > /tmp/on.log
check "on: same exit code as off ($(cat /tmp/rc))" [ "$(cat /tmp/rc)" = "$off_rc" ]
check "on: every compose command adds the agent file" bash -c \
  'n=$(grep -c "compose --project-directory" /tmp/on.log); m=$(grep -c "docker-compose.agent.yml" /tmp/on.log); [ "$n" -gt 0 ] && [ "$n" = "$m" ]'
check "on: otherwise the same calls as off" bash -c \
  'diff <(sed "s# -f /opt/app/docker-compose.agent.yml##" /tmp/on.log) /tmp/off.log > /dev/null'

# observability-setup.sh
rm /opt/app/docker-compose.agent.yml; conf ''
grep -v TOKEN /etc/edtech/agent.env > /tmp/a && cat /tmp/a > /etc/edtech/agent.env
before=$(md5sum /etc/edtech/deploy.conf)
bash $R/scripts/server/observability-setup.sh on > /tmp/setup.out 2>&1; rc=$?
check "setup on without a token: exit 4" [ $rc = 4 ]
check "setup on without a token: deploy.conf unchanged" [ "$(md5sum /etc/edtech/deploy.conf)" = "$before" ]
check "setup on without a token: nothing installed" bash -c '[ ! -e /usr/local/lib/edtech/edtech-checker.sh ] && [ ! -e /opt/app/docker-compose.agent.yml ]'
echo "EDTECH_REPORT_TOKEN=abcdefghijkl.$(printf 'A%.0s' $(seq 43))" >> /etc/edtech/agent.env
touch /opt/app/.deploy/in_progress
bash $R/scripts/server/observability-setup.sh on > /tmp/setup.out 2>&1; rc=$?
check "setup on during an unfinished deploy: exit 4, nothing changed" bash -c \
  "[ $rc = 4 ] && [ \"\$(md5sum /etc/edtech/deploy.conf)\" = '$before' ] && [ ! -e /usr/local/lib/edtech/edtech-checker.sh ]"
rm /opt/app/.deploy/in_progress
touch /tmp/config-fails
bash $R/scripts/server/observability-setup.sh on > /tmp/setup.out 2>&1; rc=$?
check "setup on with an invalid compose config: exit 4, nothing installed" bash -c \
  "[ $rc = 4 ] && [ ! -e /usr/local/lib/edtech/edtech-checker.sh ] && [ ! -e /opt/app/docker-compose.agent.yml ]"
rm /tmp/config-fails
rm -f /tmp/docker.log
bash $R/scripts/server/observability-setup.sh on > /tmp/setup.out 2>&1; rc=$?
cat /tmp/setup.out
check "setup on: exit 0" [ $rc = 0 ]
check "setup on: switch on, deploy.conf still root 0600, other lines kept" bash -c \
  'grep -qx REPORTING_AGENT=on /etc/edtech/deploy.conf && [ "$(stat -c "%u %a" /etc/edtech/deploy.conf)" = "0 600" ] && grep -qx APP_DIR=/opt/app /etc/edtech/deploy.conf'
check "setup on: checker installed root 0755, timer enabled" bash -c \
  '[ "$(stat -c "%u %a" /usr/local/lib/edtech/edtech-checker.sh)" = "0 755" ] && grep -q "enable --now edtech-checker.timer" /tmp/systemctl.log'
check "setup on: agent started at the running version" grep -q '^v1.0.0|compose .*docker-compose.agent.yml up -d --no-deps --no-build --pull never agent' /tmp/docker.log
bash $R/scripts/server/observability-setup.sh on > /dev/null 2>&1
check "setup on twice: one switch line" [ "$(grep -c '^REPORTING_AGENT=' /etc/edtech/deploy.conf)" = 1 ]
touch /tmp/ps-fails
bash $R/scripts/server/observability-setup.sh off > /tmp/setup.out 2>&1; rc=$?
check "setup off when compose cannot list the agent: exit 5, switch still on" bash -c \
  "[ $rc = 5 ] && grep -qx REPORTING_AGENT=on /etc/edtech/deploy.conf"
rm /tmp/ps-fails
bash $R/scripts/server/observability-setup.sh off > /tmp/setup.out 2>&1; rc=$?
cat /tmp/setup.out
check "setup off: exit 0, switch off, timer disabled" bash -c \
  "[ $rc = 0 ] && grep -qx REPORTING_AGENT=off /etc/edtech/deploy.conf && grep -q 'disable --now edtech-checker.timer' /tmp/systemctl.log"
run $R/scripts/server/deploy.sh > /tmp/off2.log
check "after setup off: deploy.sh calls are the pre-switch ones again" cmp -s /tmp/ref.log /tmp/off2.log
bash $R/scripts/server/observability-setup.sh bogus > /dev/null 2>&1
check "setup with a bad argument: exit 2" [ $? = 2 ]
echo "failures: $FAILS"
exit $([ $FAILS = 0 ] && echo 0 || echo 1)
INNER

docker run --rm -v "$ROOT:/repo:ro" -v "$WORK:/work:ro" ubuntu:24.04 bash /work/inner.sh
