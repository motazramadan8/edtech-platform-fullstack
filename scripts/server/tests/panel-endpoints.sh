#!/usr/bin/env bash
# panel-endpoints.sh (GAP 15) in a throwaway ubuntu:24.04 container, with a fake `docker` that keeps a small image
# table and records every call. About 30 seconds; needs Docker.
#
#   scripts/server/tests/panel-endpoints.sh
#
# Proves: show changes nothing; set refuses every malformed or unsafe input (exit 2, both files byte-identical, no
# docker call); set writes REGISTRY_HOST in .env (owner, mode and every other line kept) and the two URLs in
# agent.env (root 0600, the token and every other line kept), saves the old values, re-tags the local images of the
# three repositories under the new host and removes the old tags, recreates the agent only when its container
# exists, and restarts nothing else; a second identical set is "unchanged" with no docker call; a failed agent
# restart is exit 6 and is retried by the next set; the agent is left alone unless REPORTING_AGENT=on; a re-tag
# failure (exit 7, its new tags removed again), an old host it cannot re-tag from and an unfinished deploy (exit 4)
# change neither file; a held deploy lock is exit 3.
set -uo pipefail
ROOT=$(cd "$(dirname "$0")/../../.." && pwd)

cat > "${TMPDIR:-/tmp}/panel-endpoints-inner.$$" <<'INNER'
set -uo pipefail
S=/repo/scripts/server/panel-endpoints.sh; FAILS=0
ok() { echo "PASS  $1"; }
no() { echo "FAIL  $1"; FAILS=$((FAILS + 1)); }
check() { local name=$1; shift; if "$@"; then ok "$name"; else no "$name"; fi; }

apt-get -qq update > /dev/null 2>&1; apt-get -qq install -y util-linux python3 > /dev/null 2>&1 || true
mkdir -p /etc/edtech /opt/app/.deploy /usr/local/bin
# The fake docker: /tmp/images holds "<repo:tag> <id>" lines; /tmp/agent-exists, /tmp/up-fails, /tmp/tag-fails switch
# behaviour. Every call goes to /tmp/docker.log.
cat > /usr/local/bin/docker <<'EOF'
#!/bin/bash
echo "$*" >> /tmp/docker.log
case "$1 $2" in
  "image ls") repo=${!#}; grep "^$repo:" /tmp/images | while read -r rt _; do echo "${rt##*:}"; done; exit 0 ;;
  "image inspect") ref=${!#}; id=$(grep "^$ref " /tmp/images | cut -d' ' -f2); [ -n "$id" ] && echo "$id" && exit 0; exit 1 ;;
  "image rm") ref=${!#}; grep -q "^$ref " /tmp/images || exit 1; grep -v "^$ref " /tmp/images > /tmp/images.n; mv /tmp/images.n /tmp/images; exit 0 ;;
esac
case "$1" in
  tag) [ -e /tmp/tag-fails ] && exit 1
       if [ -e /tmp/tag-fails-after ]; then n=$(cat /tmp/tag-fails-after); [ "$n" -le 0 ] && exit 1; echo $((n - 1)) > /tmp/tag-fails-after; fi
       id=$(grep "^$2 " /tmp/images | cut -d' ' -f2); [ -n "$id" ] || exit 1
       grep -v "^$3 " /tmp/images > /tmp/images.n; echo "$3 $id" >> /tmp/images.n; mv /tmp/images.n /tmp/images; exit 0 ;;
  compose)
    case "$*" in
      *" ps -a -q agent") [ -e /tmp/agent-exists ] && echo abc123; exit 0 ;;
      *" up "*) [ -e /tmp/up-fails ] && exit 1; exit 0 ;;
    esac ;;
esac
exit 0
EOF
chmod 755 /usr/local/bin/docker
export PATH=/usr/local/bin:$PATH   # the script resets PATH; the fake is found through /usr/bin below
ln -sf /usr/local/bin/docker /usr/bin/docker

OLD=registry.old.example/edtech
reset() {
  printf 'APP_DIR=/opt/app\nBACKUP_DIR=/opt/app/backups\nHEALTH_TIMEOUT=300\n' > /etc/edtech/deploy.conf; chmod 600 /etc/edtech/deploy.conf
  printf '# app settings\nCLIENT_SLUG=demo\nREGISTRY_HOST=%s\nREGISTRY_USER=demo\nPUBLIC_API_URL=https://api.demo.example\nDB_USER=app\n' "$OLD" > /opt/app/.env
  chown 1000:1000 /opt/app/.env; chmod 640 /opt/app/.env
  printf 'EDTECH_REPORT_URL=https://hooks.old.example/hooks/report/\nEDTECH_REPORT_TOKEN=abcdefghijkl.tokentokentokentokentokentokentokentoken\nEDTECH_SERVER_ID=00000000-0000-4000-8000-000000000001\nINTERNAL_STATS_SECRET=s3cret\nEDTECH_STATS_HOST=api.demo.example\n' > /etc/edtech/agent.env
  chmod 600 /etc/edtech/agent.env
  echo v1.3.0 > /opt/app/.deploy/current_version; rm -f /opt/app/.deploy/in_progress
  echo "services: {}" > /opt/app/docker-compose.prod.yml; rm -f /opt/app/docker-compose.agent.yml
  printf '%s\n' "$OLD/edtech-backend:v1.3.0 sha256:b13" "$OLD/edtech-backend:v1.2.0 sha256:b12" \
    "$OLD/edtech-frontend-demo:v1.3.0 sha256:f13" "$OLD/edtech-dashboard-demo:v1.3.0 sha256:d13" "postgres:16 sha256:pg" \
    "$OLD/edtech-frontend-other:v1.3.0 sha256:o13" > /tmp/images
  rm -rf /etc/edtech/panel-endpoints.d /tmp/agent-exists /tmp/up-fails /tmp/tag-fails /tmp/tag-fails-after; : > /tmp/docker.log
  cp -p /opt/app/.env /tmp/env.before; cp -p /etc/edtech/agent.env /tmp/agent.before
}
GOOD='{"registry_host":"registry.khatwahq.com:5000/edtech","hooks_base_url":"https://hooks.khatwahq.com"}'
field() { python3 -c 'import json,sys; r=json.loads(sys.stdin.read().splitlines()[-1]); v=r[sys.argv[1]]; print("null" if v is None else v)' "$1"; }
unchanged_files() { cmp -s /opt/app/.env /tmp/env.before && cmp -s /etc/edtech/agent.env /tmp/agent.before; }

# ── show ──
reset
o=$(bash $S show < /dev/null); rc=$?
check "show: exit 0, status ok, current values, hooks base derived" \
  test "$rc $(field status <<< "$o") $(field registry_host <<< "$o") $(field hooks_base_url <<< "$o") $(field monthly_url <<< "$o")" \
  = "0 ok $OLD https://hooks.old.example null"
check "show: nothing written, no docker call" bash -c "cmp -s /opt/app/.env /tmp/env.before && cmp -s /etc/edtech/agent.env /tmp/agent.before && [ ! -s /tmp/docker.log ] && [ ! -e /etc/edtech/panel-endpoints.d ]"
check "show: the output is one JSON line" test "$(printf '%s\n' "$o" | wc -l)" = 1
for args in "" "show x" "get" "set --force"; do
  # shellcheck disable=SC2086
  bash $S $args < /dev/null > /dev/null; rc=$?
  check "arguments '$args': refused (2)" test $rc = 2
done

# ── set: refusals ──
bad=(
  ''
  '{}'
  "$GOOD "
  ' '"$GOOD"
  '{"hooks_base_url":"https://hooks.khatwahq.com","registry_host":"registry.khatwahq.com/edtech"}'
  '{"registry_host": "registry.khatwahq.com/edtech","hooks_base_url":"https://hooks.khatwahq.com"}'
  '{"registry_host":"registry.khatwahq.com/edtech","hooks_base_url":"https://hooks.khatwahq.com","x":"y"}'
  '{"registry_host":"Registry.khatwahq.com/edtech","hooks_base_url":"https://hooks.khatwahq.com"}'
  '{"registry_host":"registry.khatwahq.com/../edtech","hooks_base_url":"https://hooks.khatwahq.com"}'
  '{"registry_host":"registry.khatwahq.com/./x","hooks_base_url":"https://hooks.khatwahq.com"}'
  '{"registry_host":"registry.khatwahq.com:0/edtech","hooks_base_url":"https://hooks.khatwahq.com"}'
  '{"registry_host":"registry.khatwahq.com:70000","hooks_base_url":"https://hooks.khatwahq.com"}'
  '{"registry_host":"-reg.example/edtech","hooks_base_url":"https://hooks.khatwahq.com"}'
  '{"registry_host":"reg..example","hooks_base_url":"https://hooks.khatwahq.com"}'
  '{"registry_host":"reg.example;id","hooks_base_url":"https://hooks.khatwahq.com"}'
  '{"registry_host":"reg.example$(id)","hooks_base_url":"https://hooks.khatwahq.com"}'
  '{"registry_host":"reg.example\"x","hooks_base_url":"https://hooks.khatwahq.com"}'
  '{"registry_host":"reg.exampleA","hooks_base_url":"https://hooks.khatwahq.com"}'
  '{"registry_host":"reg.example/edtech/","hooks_base_url":"https://hooks.khatwahq.com"}'
  '{"registry_host":"reg.example","hooks_base_url":"http://hooks.khatwahq.com"}'
  '{"registry_host":"reg.example","hooks_base_url":"https://hooks.khatwahq.com/"}'
  '{"registry_host":"reg.example","hooks_base_url":"https://hooks.khatwahq.com/hooks"}'
  '{"registry_host":"reg.example","hooks_base_url":"https://user@hooks.khatwahq.com"}'
  '{"registry_host":"reg.example","hooks_base_url":"https://hooks.khatwahq.com?x=1"}'
  '{"registry_host":"reg.example","hooks_base_url":"https://hooks.khatwahq.com:99999"}'
  '{"registry_host":"reg.example","hooks_base_url":"https://hooks.khatwahq.com#x"}'
  '{"registry_host":"reg.example","hooks_base_url":"https://hooks.khatwahq.com\nEDTECH_REPORT_TOKEN=x"}'
  "{\"registry_host\":\"$(printf 'a%.0s' $(seq 1 201))\",\"hooks_base_url\":\"https://hooks.khatwahq.com\"}"
)
for b in "${bad[@]}"; do
  reset
  o=$(printf '%s\n' "$b" | bash $S set); rc=$?; st=$(field status <<< "$o")
  check "set refused (2), nothing changed: ${b:0:70}" bash -c "[ $rc = 2 ] && [ $st = refused ] && cmp -s /opt/app/.env /tmp/env.before && cmp -s /etc/edtech/agent.env /tmp/agent.before && [ ! -s /tmp/docker.log ] && [ ! -e /etc/edtech/panel-endpoints.d ]"
done
reset
o=$(printf '%s\n%s\n' "$GOOD" "$GOOD" | bash $S set); rc=$?
check "set: a second line refused (2), nothing changed" bash -c "[ $rc = 2 ] && cmp -s /opt/app/.env /tmp/env.before && cmp -s /etc/edtech/agent.env /tmp/agent.before"
reset
o=$(head -c 600 /dev/zero | tr '\0' a | bash $S set); rc=$?
check "set: an over-long line refused (2)" test $rc = 2

# ── set: the change ──
reset
o=$(printf '%s\n' "$GOOD" | bash $S set); rc=$?
NEW=registry.khatwahq.com:5000/edtech
check "set: exit 0, status updated, new values in the result" \
  test "$rc $(field status <<< "$o") $(field registry_host <<< "$o") $(field hooks_base_url <<< "$o") $(field report_url <<< "$o") $(field monthly_url <<< "$o") $(field agent <<< "$o")" \
  = "0 updated $NEW https://hooks.khatwahq.com https://hooks.khatwahq.com/hooks/report/ https://hooks.khatwahq.com/hooks/monthly/ not_enabled"
check "set: .env has the new REGISTRY_HOST once, at its place; every other line identical; owner + mode kept" bash -c \
  "diff <(sed 's#^REGISTRY_HOST=.*#REGISTRY_HOST=X#' /tmp/env.before) <(sed 's#^REGISTRY_HOST=.*#REGISTRY_HOST=X#' /opt/app/.env) && grep -cx 'REGISTRY_HOST=$NEW' /opt/app/.env | grep -qx 1 && [ \"\$(stat -c '%u:%g %a' /opt/app/.env)\" = '1000:1000 640' ]"
check "set: agent.env has both URLs once, the token and every other line kept, root 0600" bash -c \
  "grep -qx 'EDTECH_REPORT_URL=https://hooks.khatwahq.com/hooks/report/' /etc/edtech/agent.env && grep -qx 'EDTECH_MONTHLY_URL=https://hooks.khatwahq.com/hooks/monthly/' /etc/edtech/agent.env && [ \$(grep -c '^EDTECH_REPORT_URL=' /etc/edtech/agent.env) = 1 ] && diff <(grep -v -e '^EDTECH_REPORT_URL=' -e '^EDTECH_MONTHLY_URL=' /tmp/agent.before) <(grep -v -e '^EDTECH_REPORT_URL=' -e '^EDTECH_MONTHLY_URL=' /etc/edtech/agent.env) && [ \"\$(stat -c '%U %a' /etc/edtech/agent.env)\" = 'root 600' ]"
check "set: the old values saved (root 0600, no token), named in the result" bash -c \
  "f=\$(ls /etc/edtech/panel-endpoints.d/*.env) && [ \"\$f\" = '$(field backup <<< "$o")' ] && [ \"\$(stat -c '%U %a' \"\$f\")\" = 'root 600' ] && grep -qx 'REGISTRY_HOST=$OLD' \"\$f\" && grep -qx 'EDTECH_REPORT_URL=https://hooks.old.example/hooks/report/' \"\$f\" && ! grep -q TOKEN \"\$f\""
check "set: the 4 local images of this client re-tagged under the new host, same IDs; old tags removed; others untouched" bash -c \
  "grep -qx '$NEW/edtech-backend:v1.3.0 sha256:b13' /tmp/images && grep -qx '$NEW/edtech-backend:v1.2.0 sha256:b12' /tmp/images && grep -qx '$NEW/edtech-frontend-demo:v1.3.0 sha256:f13' /tmp/images && grep -qx '$NEW/edtech-dashboard-demo:v1.3.0 sha256:d13' /tmp/images && ! grep -q '^$OLD/edtech-backend' /tmp/images && grep -qx 'postgres:16 sha256:pg' /tmp/images && grep -qx '$OLD/edtech-frontend-other:v1.3.0 sha256:o13' /tmp/images && [ $(field retagged <<< "$o") = 4 ] && [ $(field untagged <<< "$o") = 4 ]"
check "set: no container started or recreated (agent not enabled), no pull" bash -c "! grep -E ' up | pull|^pull|restart' /tmp/docker.log"
: > /tmp/docker.log; cp -p /opt/app/.env /tmp/env.before; cp -p /etc/edtech/agent.env /tmp/agent.before
o=$(printf '%s\n' "$GOOD" | bash $S set); rc=$?
check "set again: unchanged (0), no docker call, files identical, no new backup" bash -c \
  "[ $rc = 0 ] && [ '$(field status <<< "$o")' = unchanged ] && [ ! -s /tmp/docker.log ] && cmp -s /opt/app/.env /tmp/env.before && cmp -s /etc/edtech/agent.env /tmp/agent.before && [ \$(ls /etc/edtech/panel-endpoints.d | wc -l) = 1 ]"
o=$(bash $S show < /dev/null)
check "show after set: the new values" test "$(field registry_host <<< "$o") $(field hooks_base_url <<< "$o")" = "$NEW https://hooks.khatwahq.com"

# ── the agent ──
reset; touch /opt/app/docker-compose.agent.yml /tmp/agent-exists
o=$(printf '%s\n' "$GOOD" | bash $S set); rc=$?
check "agent container exists but REPORTING_AGENT is not on: not touched (not_enabled)" bash -c \
  "[ $rc = 0 ] && [ '$(field agent <<< "$o")' = not_enabled ] && ! grep -q ' up ' /tmp/docker.log"
reset; touch /opt/app/docker-compose.agent.yml /tmp/agent-exists; echo REPORTING_AGENT=on >> /etc/edtech/deploy.conf
o=$(printf '%s\n' "$GOOD" | bash $S set); rc=$?
check "agent running: recreated alone (--no-deps --force-recreate agent, no pull, no build)" bash -c \
  "[ $rc = 0 ] && [ '$(field agent <<< "$o")' = restarted ] && [ \$(grep -c ' up ' /tmp/docker.log) = 1 ] && grep -q 'compose .* up -d --no-deps --no-build --pull never --force-recreate agent\$' /tmp/docker.log"
reset; touch /opt/app/docker-compose.agent.yml /tmp/agent-exists /tmp/up-fails; echo REPORTING_AGENT=on >> /etc/edtech/deploy.conf
o=$(printf '%s\n' "$GOOD" | bash $S set); rc=$?
check "agent restart fails: exit 6, status updated, agent restart_failed, files written" bash -c \
  "[ $rc = 6 ] && [ '$(field status <<< "$o")' = updated ] && [ '$(field agent <<< "$o")' = restart_failed ] && grep -q 'REGISTRY_HOST=$NEW' /opt/app/.env"
rm -f /tmp/up-fails; : > /tmp/docker.log
o=$(printf '%s\n' "$GOOD" | bash $S set); rc=$?
check "the next identical set retries the pending restart (0, unchanged, restarted), nothing else" bash -c \
  "[ $rc = 0 ] && [ '$(field status <<< "$o")' = unchanged ] && [ '$(field agent <<< "$o")' = restarted ] && [ \$(grep -c ' up ' /tmp/docker.log) = 1 ] && ! grep -q ' tag ' /tmp/docker.log"
o=$(printf '%s\n' "$GOOD" | bash $S set)
check "and the one after it is unchanged" test "$(field status <<< "$o")" = unchanged

# ── failures that change nothing ──
reset; touch /tmp/tag-fails
o=$(printf '%s\n' "$GOOD" | bash $S set); rc=$?
check "a re-tag failure: exit 7, neither file changed, no backup taken" bash -c "[ $rc = 7 ] && cmp -s /opt/app/.env /tmp/env.before && cmp -s /etc/edtech/agent.env /tmp/agent.before && [ -z \"\$(ls -A /etc/edtech/panel-endpoints.d 2>/dev/null)\" ]"
reset; echo 2 > /tmp/tag-fails-after; cp /tmp/images /tmp/images.before
o=$(printf '%s\n' "$GOOD" | bash $S set); rc=$?
check "a re-tag failing on the 3rd image: exit 7, the 2 tags it created removed again, images as before, files unchanged" bash -c \
  "[ $rc = 7 ] && [ '$(field retagged <<< "$o")' = 0 ] && cmp -s <(sort /tmp/images) <(sort /tmp/images.before) && cmp -s /opt/app/.env /tmp/env.before"
reset; sed -i 's#^REGISTRY_HOST=.*#REGISTRY_HOST=reg..example/edtech#' /opt/app/.env; cp -p /opt/app/.env /tmp/env.before
o=$(printf '%s\n' "$GOOD" | bash $S set); rc=$?
check "an old REGISTRY_HOST it cannot re-tag from: exit 4, nothing changed, no docker call" bash -c "[ $rc = 4 ] && cmp -s /opt/app/.env /tmp/env.before && [ ! -s /tmp/docker.log ] && [ ! -e /etc/edtech/panel-endpoints.d ]"
reset; touch /opt/app/.deploy/in_progress
o=$(printf '%s\n' "$GOOD" | bash $S set); rc=$?
check "an unfinished deploy: exit 4, nothing changed" bash -c "[ $rc = 4 ] && cmp -s /opt/app/.env /tmp/env.before && cmp -s /etc/edtech/agent.env /tmp/agent.before && [ ! -s /tmp/docker.log ]"
reset
( flock 9; sleep 150 ) 9> /opt/app/.deploy/deploy.lock &
sleep 1
o=$(printf '%s\n' "$GOOD" | timeout 140 bash $S set); rc=$?
kill %1 2>/dev/null
check "a deploy holds the lock: exit 3 (busy), nothing changed" bash -c "[ $rc = 3 ] && [ '$(field status <<< "$o")' = busy ] && cmp -s /opt/app/.env /tmp/env.before"
reset; rm -f /etc/edtech/agent.env
o=$(printf '%s\n' "$GOOD" | bash $S set); rc=$?
check "no agent.env yet: created root 0600 with the two URLs only" bash -c \
  "[ $rc = 0 ] && [ \"\$(stat -c '%U %a' /etc/edtech/agent.env)\" = 'root 600' ] && [ \$(wc -l < /etc/edtech/agent.env) = 2 ]"
reset
o=$(printf '%s\n' '{"registry_host":"registry.old.example/edtech","hooks_base_url":"https://hooks.new.example"}' | bash $S set); rc=$?
check "only the hooks change: no image touched, .env identical" bash -c "[ $rc = 0 ] && [ ! -s /tmp/docker.log ] && cmp -s /opt/app/.env /tmp/env.before"
reset
mkdir -p -m 700 /etc/edtech/panel-endpoints.d
for i in $(seq 1 12); do printf 'x\n' > "/etc/edtech/panel-endpoints.d/202601$(printf %02d "$i")T000000Z.env"; done
printf '%s\n' "$GOOD" | bash $S set > /dev/null
printf '%s\n' '{"registry_host":"registry.old.example/edtech","hooks_base_url":"https://hooks.b.example"}' | bash $S set > /dev/null
printf '%s\n' '{"registry_host":"registry.old.example/edtech","hooks_base_url":"https://hooks.c.example"}' | bash $S set > /dev/null
check "backups: two sets within a second never overwrite one another" bash -c "grep -lx 'EDTECH_REPORT_URL=https://hooks.b.example/hooks/report/' /etc/edtech/panel-endpoints.d/*.env | grep -q ."
check "backups: the last 10 kept" bash -c "[ \$(ls /etc/edtech/panel-endpoints.d/*.env | wc -l) = 10 ] && [ ! -e /etc/edtech/panel-endpoints.d/20260101T000000Z.env ]"

# Sales events (CP 16 Dec 13:40 (5)): an optional "sales":"on"|"off"; the URL is always <base>/hooks/sales/.
reset
o=$(printf '{"registry_host":"%s","hooks_base_url":"https://hooks.khatwahq.com","sales":"on"}\n' "$NEW" | bash $S set); rc=$?
check "sales on: exit 0, sales_url = <base>/hooks/sales/ in the result and in agent.env (once)" bash -c \
  "[ $rc = 0 ] && [ '$(field sales_url <<< "$o")' = https://hooks.khatwahq.com/hooks/sales/ ] && grep -qx 'EDTECH_SALES_URL=https://hooks.khatwahq.com/hooks/sales/' /etc/edtech/agent.env && [ \$(grep -c '^EDTECH_SALES_URL=' /etc/edtech/agent.env) = 1 ]"
o=$(printf '{"registry_host":"%s","hooks_base_url":"https://hooks.b.example"}\n' "$NEW" | bash $S set); rc=$?
check "sales not given: kept on, following the new base" bash -c \
  "[ $rc = 0 ] && grep -qx 'EDTECH_SALES_URL=https://hooks.b.example/hooks/sales/' /etc/edtech/agent.env && [ '$(field sales_url <<< "$o")' = https://hooks.b.example/hooks/sales/ ]"
o=$(printf '{"registry_host":"%s","hooks_base_url":"https://hooks.b.example","sales":"off"}\n' "$NEW" | bash $S set); rc=$?
check "sales off: the line emptied, sales_url null, the old URL in the backup" bash -c \
  "[ $rc = 0 ] && grep -qx 'EDTECH_SALES_URL=' /etc/edtech/agent.env && [ '$(field sales_url <<< "$o")' = null ] && grep -lx 'EDTECH_SALES_URL=https://hooks.b.example/hooks/sales/' /etc/edtech/panel-endpoints.d/*.env | grep -q ."
o=$(printf '{"registry_host":"%s","hooks_base_url":"https://hooks.b.example","sales":"off"}\n' "$NEW" | bash $S set); rc=$?
check "sales off again: unchanged" test "$rc $(field status <<< "$o")" = "0 unchanged"
o=$(bash $S show); rc=$?
check "show: sales_url is shown (null while off)" bash -c "[ $rc = 0 ] && [ '$(field sales_url <<< "$o")' = null ]"
reset
o=$(printf '{"registry_host":"%s","hooks_base_url":"https://hooks.khatwahq.com"}\n' "$NEW" | bash $S set); rc=$?
cp /etc/edtech/agent.env /tmp/agent.nosales
o=$(printf '{"registry_host":"%s","hooks_base_url":"https://hooks.khatwahq.com","sales":"off"}\n' "$NEW" | bash $S set); rc=$?
check "sales off on a server that never had it: unchanged, agent.env byte-identical (no sales line added)" bash -c \
  "[ $rc = 0 ] && [ '$(field status <<< "$o")' = unchanged ] && cmp -s /etc/edtech/agent.env /tmp/agent.nosales && ! grep -q '^EDTECH_SALES_URL' /etc/edtech/agent.env"
o=$(printf '{"sales":"on","registry_host":"%s","hooks_base_url":"https://hooks.khatwahq.com"}\n' "$NEW" | bash $S set); rc=$?
check "sales: the key before the others is refused (2)" test $rc = 2
for bad in '"sales":"yes"' '"sales":"ON"' '"sales":""' '"sales":"on","x":"y"' '"sales_url":"https://evil.example/x/"'; do
  o=$(printf '{"registry_host":"%s","hooks_base_url":"https://hooks.b.example",%s}\n' "$NEW" "$bad" | bash $S set); rc=$?
  check "sales: $bad refused (2)" test $rc = 2
done

echo "failures: $FAILS"
[ $FAILS -eq 0 ]
INNER
docker run --rm -v "$ROOT:/repo:ro" -v "${TMPDIR:-/tmp}/panel-endpoints-inner.$$:/inner.sh:ro" ubuntu:24.04 bash /inner.sh
rc=$?
rm -f "${TMPDIR:-/tmp}/panel-endpoints-inner.$$"
exit $rc
