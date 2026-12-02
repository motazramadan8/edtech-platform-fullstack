#!/bin/sh
# Test helper, installed by run.sh as /usr/local/bin/stack-state on the throwaway server.
#   stack-state [app dir]             prints the state left behind: state files, unfinished-deploy marker, each
#                                     app service (status, health, image version), the last deploy-log line
#   stack-state <app dir> <version>   the same, and exits 0 only if no deploy.sh is running, no marker is left,
#                                     current_version = <version> and django/worker/frontend/dashboard all run
#                                     (healthy where they have a healthcheck) on <version>
app=${1:-/opt/testapp}
want=${2:-}
cd "$app" || exit 1
cur=$(cat .deploy/current_version 2>/dev/null || echo -)
prev=$(cat .deploy/previous_version 2>/dev/null || echo -)
if [ -f .deploy/in_progress ]; then marker=$(tr '\n' ' ' < .deploy/in_progress); else marker=none; fi
running=no
pgrep -f '^bash (/dev/fd/[0-9]+|/usr/local/lib/edtech/deploy[.]sh) v' > /dev/null && running=yes
echo "  deploy.sh running: $running"
echo "  state files: current_version=$cur previous_version=$prev"
echo "  unfinished-deploy marker (.deploy/in_progress): $marker"
ok=yes
project=$(basename "$app")
for s in django worker frontend dashboard; do
  c=$(docker ps -aq --filter "label=com.docker.compose.project=$project" --filter "label=com.docker.compose.service=$s" | head -n 1)
  line=$(docker inspect -f '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{else}}-{{end}} {{index .Config.Labels "org.opencontainers.image.version"}}' "$c" 2>/dev/null)
  echo "  $s: ${line:-missing}"
  # shellcheck disable=SC2086  # split "status health version" on purpose
  set -- $line
  if [ "${1:-}" != running ] || { [ "${2:-}" != healthy ] && [ "${2:-}" != - ]; } || { [ -n "$want" ] && [ "${3:-}" != "$want" ]; }; then
    ok=no
  fi
done
echo "  last deploy-log line: $(tail -n 1 .deploy/deploy-log.jsonl 2>/dev/null | cut -c1-260)"
[ -z "$want" ] && exit 0
[ "$ok" = yes ] && [ "$cur" = "$want" ] && [ "$marker" = none ] && [ "$running" = no ]
