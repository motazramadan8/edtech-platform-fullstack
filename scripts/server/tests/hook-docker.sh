#!/bin/sh
# Test hook, installed by run.sh as /usr/local/bin/docker on the throwaway server (ahead of /usr/bin/docker in
# deploy.sh's PATH). Transparent unless /tmp/hook exists; then it fires ONCE, at one point of a deploy:
#   /tmp/hook = "<moment> <version> <action>"
#   moment   migrate  while `manage.py migrate` runs (before the switch)
#            switch   right AFTER an `up -d --no-build` (the switch, or the rollback's switch to the previous version)
#            health   during the health wait (one of its `ps -a -q` polls)
#   version  PLATFORM_VERSION of that docker call: the target, or the previous version for a rollback
#   action   drop: touch /tmp/hook-reached and wait 8 s (the harness kills the SSH client and the sshd session: lost session)
#            HUP, TERM or KILL: send that signal to the running deploy.sh
# deploy.sh's command line is `bash /dev/fd/N vX.Y.Z` when sudo runs it (a sha256-pinned command is run with fexecve).
# Never installed outside the test harness.
if [ -e /tmp/hook ]; then
  read -r moment ver action < /tmp/hook
  hit=
  case "$moment:$*" in
    migrate:*"manage.py migrate"*|switch:*" up -d --no-build"*|health:*" ps -a -q"*)
      [ "${PLATFORM_VERSION:-}" = "$ver" ] && hit=1 ;;
  esac
  if [ -n "$hit" ]; then
    rm -f /tmp/hook
    rc=
    if [ "$moment" = switch ]; then /usr/bin/docker "$@"; rc=$?; fi
    echo "$moment $ver $action" > /tmp/hook-fired
    case $action in
      drop) touch /tmp/hook-reached; sleep 8 ;;
      *) kill -s "$action" "$(pgrep -of '^bash (/dev/fd/[0-9]+|/usr/local/lib/edtech/deploy[.]sh) v')" ;;
    esac
    if [ -n "$rc" ]; then exit "$rc"; fi
  fi
fi
exec /usr/bin/docker "$@"
