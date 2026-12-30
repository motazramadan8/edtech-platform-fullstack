#!/usr/bin/env bash
# set-stage.sh (the server's stage at Go-Live) in a throwaway ubuntu:24.04 container. Under a minute; needs Docker.
#
#   scripts/server/tests/set-stage.sh
#
# Proves: every malformed request is refused (bad_request; wrong_client for another slug) and changes nothing; `check`
# answers the stage as it is, writes nothing (same inode, same mtime) and answers while a purge or a deploy holds its lock; `live`
# turns uat into live and changes no other byte of deploy.conf, root:root 0600; a repeat is `already` and writes nothing;
# demo data that is still there is demo_data, and an app that does not say so is demo_check_failed (uat stays);
# no stage or any other value is not_uat; a purge lock is busy and a deploy lock (or an unfinished deploy) is
# deploy_running; a write that fails at any step is write_failed with the file untouched and no temporary file left;
# afterwards the real purge-demo.sh refuses not_uat; the dispatcher passes on exactly the two literals. What sudo allows
# is proven over SSH by tests/run.sh.
set -uo pipefail
ROOT=$(cd "$(dirname "$0")/../../.." && pwd)

cat > "${TMPDIR:-/tmp}/set-stage-inner.$$" <<'INNER'
set -uo pipefail
S=/repo/scripts/server/set-stage.sh; CONF=/etc/edtech/deploy.conf; FAILS=0
is() { if [ "$2" = "$3" ]; then echo "PASS  $1"; else echo "FAIL  $1: got [$2], want [$3]"; FAILS=$((FAILS + 1)); fi; }
yes() { local name=$1; shift; if "$@"; then echo "PASS  $name"; else echo "FAIL  $name"; FAILS=$((FAILS + 1)); fi; }
REQ=00000000-0000-4000-8000-0000000000aa
mkdir -p /etc/edtech /opt/app /usr/local/lib/edtech; ln -s /repo/scripts/server/purge-demo.sh /usr/local/lib/edtech/purge-demo.sh
# Fake docker: only `purge_uat_demo --json` is ever asked, never with --apply. /tmp/demo: nothing | planned | refused:<reason> |
# failed | junk | down | missing.
cat > /usr/bin/docker <<'EOF'
#!/bin/bash
echo "$*" >> /tmp/calls.log
line() { printf '{"step":"purge_demo","mode":"dry-run","status":"%s","request_id":null,"plan_sha256":%s,"counts":%s,"kept":0,"backup":null,"reason":%s,"exit_code":%s}\n' "$@"; }
D='"1111111111111111111111111111111111111111111111111111111111111111"'
case $(cat /tmp/demo) in
  nothing) line nothing $D '{}' null 0 ;;
  planned) line planned $D '{"accounts.user":12}' null 0 ;;
  refused:*) line refused null '{}' "\"$(cut -d: -f2 /tmp/demo)\"" 2; exit 2 ;;
  failed) line failed null '{}' '"plan_failed"' 1; exit 1 ;;
  junk) echo '"status":"nothing"' ;;
  missing) echo "Unknown command: 'purge_uat_demo'" >&2; exit 1 ;;
  down) echo "no such container" >&2; exit 1 ;;
esac
EOF
chmod 755 /usr/bin/docker
reset() {  # reset [the EDTECH_STAGE line(s), or nothing]
  printf '# the owner'"'"'s note: a=b "x" \\n\nAPP_DIR=/opt/app\n%sBACKUP_DIR=/opt/app/backups\nHEALTH_TIMEOUT=450\n\nREPORTING_AGENT=off\nstray text & more\nNOT_EDTECH_STAGE=uat\n#EDTECH_STAGE=uat\n' "${1-EDTECH_STAGE=uat$'\n'}" > $CONF
  chmod 600 $CONF; chown root:root $CONF; rm -rf /opt/app/.deploy; mkdir -p /opt/app/.deploy
  printf 'CLIENT_SLUG=demo-client\nDB_USER=app\n' > /opt/app/.env; echo v1.4.0 > /opt/app/.deploy/current_version
  echo nothing > /tmp/demo; : > /tmp/calls.log
  cp -p $CONF /tmp/before; ID=$(stat -c '%i %y' $CONF)
}
req() { printf '{"schema":"edtech-set-stage/1","request_id":"%s","client":"%s"}\n' "$REQ" "${1:-demo-client}"; }
# run <mode> [client] : OUT = the whole output, RC
# as sudo runs a script pinned by sha256: $0 is /dev/fd/N, not the script's own path
run() { OUT=$(req "${2:-demo-client}" | bash /dev/fd/7 "$1" 2>/tmp/err 7< $S); RC=$?; }
line() { printf '{"step":"set_stage","status":"%s","request_id":%s,"stage":%s,"reason":%s,"exit_code":%s}' "$1" "${5-\"$REQ\"}" "$2" "$3" "$4"; }
untouched() { [ "$(stat -c '%i %y' $CONF)" = "$ID" ] && cmp -s /tmp/before $CONF && [ "$(ls -A /etc/edtech)" = deploy.conf ]; }
# answers <name> <mode> <status> <stage> <reason> <exit> : the exact line, exit code, nothing on stderr, nothing changed
answers() { run "$2"; is "$1" "$RC $OUT" "$6 $(line "$3" "$4" "$5" "$6")"; yes "  nothing written, no stray output" bash -c "[ ! -s /tmp/err ]"; yes "  deploy.conf untouched (inode, mtime, bytes)" untouched; }
N=null; Q() { printf '"%s"' "$1"; }

# ── malformed requests ──
reset
for args in "" "uat" "LIVE" "live x" "check live" "--stage live"; do
  # shellcheck disable=SC2086
  OUT=$(req | bash $S $args); RC=$?
  is "arguments '$args': bad_request (2)" "$RC $OUT" "2 $(line refused null '"bad_request"' 2 null)"
done
BAD=(
  '' 'not json' '{}'
  '{"schema":"edtech-set-stage/2","request_id":"'$REQ'","client":"demo-client"}'
  '{"schema":"edtech-purge-demo/1","request_id":"'$REQ'","client":"demo-client"}'
  '{"request_id":"'$REQ'","schema":"edtech-set-stage/1","client":"demo-client"}'
  '{"schema":"edtech-set-stage/1","request_id":"'$REQ'","client":"demo-client","stage":"live"}'
  '{"schema":"edtech-set-stage/1","request_id":"not-a-uuid","client":"demo-client"}'
  '{"schema":"edtech-set-stage/1","request_id":"00000000-0000-4000-8000-0000000000AA","client":"demo-client"}'
  '{"schema":"edtech-set-stage/1","request_id":"'$REQ'","client":"demo-client;id"}'
  '{"schema":"edtech-set-stage/1","request_id":"'$REQ'","client":""}'
  '{"schema":"edtech-set-stage/1","request_id":"'$REQ'"}'
  '{ "schema":"edtech-set-stage/1","request_id":"'$REQ'","client":"demo-client"}'
  '{"schema":"edtech-set-stage/1","request_id":"'$REQ'","client":"demo-client"} '
)
for m in live check; do
  for b in "${BAD[@]}"; do
    OUT=$(printf '%s\n' "$b" | bash $S $m); RC=$?
    is "$m, bad_request (2): ${b:0:70}" "$RC $OUT" "2 $(line refused null '"bad_request"' 2 null)"
  done
  OUT=$( (req; req) | bash $S $m); is "$m: a second line is bad_request" "$? $OUT" "2 $(line refused null '"bad_request"' 2 null)"
  OUT=$(head -c 2000 /dev/zero | tr '\0' a | bash $S $m); is "$m: an over-long line is bad_request" "$? $OUT" "2 $(line refused null '"bad_request"' 2 null)"
  OUT=$(bash $S $m < /dev/null); is "$m: no input is bad_request" "$? $OUT" "2 $(line refused null '"bad_request"' 2 null)"
  run $m other-client; is "$m: another client's slug is wrong_client (2)" "$RC $OUT" "2 $(line refused null '"wrong_client"' 2)"
done
yes "deploy.conf untouched by all of them" untouched

# ── check ──
answers "check on uat: ready" check ready '"uat"' $N 0
reset $'EDTECH_STAGE=live\n'; answers "check on live: ready" check ready '"live"' $N 0

# ── live ──
reset; run live
is "live on uat: set" "$RC $OUT" "0 $(line set '"live"' $N 0)"
is "live: only the EDTECH_STAGE line changed" "$(diff /tmp/before $CONF)" $'3c3\n< EDTECH_STAGE=uat\n---\n> EDTECH_STAGE=live'
is "live: root:root 0600, no temporary file left" "$(stat -c '%U:%G %a' $CONF) $(ls -A /etc/edtech)" "root:root 600 deploy.conf"
cp -p $CONF /tmp/before; ID=$(stat -c '%i %y' $CONF)
answers "live again: already" live already '"live"' $N 0
answers "check after it: ready live" check ready '"live"' $N 0
P='{"schema":"edtech-purge-demo/1","request_id":"'$REQ'","client":"demo-client"'
o=$(printf '%s}\n' "$P" | bash /repo/scripts/server/purge-demo.sh dry-run); is "purge-demo dry-run afterwards: not_uat" "$? $(grep -o '"reason":"[a-z_]*"' <<< "$o")" '6 "reason":"not_uat"'
o=$(printf '%s,"expect_sha256":"%064d"}\n' "$P" 1 | bash /repo/scripts/server/purge-demo.sh apply); is "purge-demo apply afterwards: not_uat" "$? $(grep -o '"reason":"[a-z_]*"' <<< "$o")" '6 "reason":"not_uat"'
reset $'EDTECH_STAGE="uat"\n'; run live; is "a quoted value (as purge-demo.sh reads it): set" "$RC $(grep ^EDTECH_STAGE $CONF)" "0 EDTECH_STAGE=live"
reset $'EDTECH_STAGE=live\nEDTECH_STAGE=uat\n'; run live; is "two lines, the last says uat: set, and no line says uat any more" "$RC $(grep -c '^EDTECH_STAGE=live$' $CONF) $(grep -c '^EDTECH_STAGE=uat' $CONF)" "0 2 0"
reset; printf 'LAST=x' >> $CONF; run live; is "a last line without a newline is kept as it is" "$RC $(tail -c 6 $CONF)" "0 LAST=x"
reset; chmod 644 $CONF; run live; is "a file that was open to others becomes 0600" "$RC $(stat -c %a $CONF)" "0 600"

# ── live only without demo data ──
reset; run live; is "live asks the app once, and never for a deletion" "$(grep -c purge_uat_demo /tmp/calls.log) $(grep -c -e --apply /tmp/calls.log)" "1 0"
for d in planned refused:real_lock_rule refused:real_content_in_demo refused:real_usage refused:unknown_rows; do
  reset; echo $d > /tmp/demo; answers "live, demo data is still there ($d): demo_data (6)" live refused null '"demo_data"' 6
done
for d in failed junk down missing; do
  reset; echo $d > /tmp/demo; answers "live, the app does not say ($d): demo_check_failed (7)" live failed null '"demo_check_failed"' 7
done
reset; rm /opt/app/.deploy/current_version; answers "live, no version is deployed: demo_check_failed (7)" live failed null '"demo_check_failed"' 7
reset; echo planned > /tmp/demo; answers "check does not look at demo data" check ready '"uat"' $N 0; is "  nor ask the app" "$(wc -c < /tmp/calls.log)" 0
reset $'EDTECH_STAGE=live\n'; echo down > /tmp/demo; answers "live on a Live server does not need the app" live already '"live"' $N 0

# ── no stage, or another value ──
for st in "" $'EDTECH_STAGE=\n' $'EDTECH_STAGE=UAT\n' $'EDTECH_STAGE=uat;id\n' $'EDTECH_STAGE=uat \n' $'EDTECH_STAGE=prod\n' $'EDTECH_STAGE=uat\nEDTECH_STAGE=x\n' $' EDTECH_STAGE=uat\n' $'EDTECH_STAGE=uat\r\n'; do
  for m in live check; do reset "$st"; answers "$m, stage '$(printf %q "$st")': not_uat (6)" $m refused '"unset"' '"not_uat"' 6; done
done

# ── locks ──
hold() { reset "${2-EDTECH_STAGE=uat$'\n'}"; ( flock 7; sleep 30 ) 7> "/opt/app/.deploy/$1" & sleep 1; }
free() { pkill -x sleep; wait 2> /dev/null; }
hold purge-demo.lock
answers "live while a purge (or another set-stage) runs: busy (3)" live refused null '"busy"' 3
answers "check while a purge runs: ready" check ready '"uat"' $N 0
free; hold deploy.lock
answers "live while a deploy runs: deploy_running (3)" live refused null '"deploy_running"' 3
answers "check while a deploy runs: ready" check ready '"uat"' $N 0
free; hold deploy.lock $'EDTECH_STAGE=live\n'
answers "live on a Live server while a deploy runs: already (nothing to write)" live already '"live"' $N 0
free; reset; touch /opt/app/.deploy/in_progress
for m in live check; do answers "$m after an unfinished deploy: deploy_running (3)" $m refused null '"deploy_running"' 3; done
reset $'EDTECH_STAGE=live\n'; touch /opt/app/.deploy/in_progress
answers "check on a Live server after an unfinished deploy: ready live" check ready '"live"' $N 0
rm /opt/app/.deploy/in_progress /opt/app/.deploy/*.lock
run check; is "check makes no lock file" "$RC $(ls /opt/app/.deploy)" "0 current_version"
run live; run live; is "the locks are free after a run" "$RC $OUT" "0 $(line already '"live"' $N 0)"

# ── configuration ──
for m in live check; do
  reset; rm /opt/app/.env; answers "$m, no .env: config_error (4)" $m failed null '"config_error"' 4
  reset; echo 'DB_USER=app' > /opt/app/.env; answers "$m, no CLIENT_SLUG: config_error (4)" $m failed null '"config_error"' 4
  reset; rm -r /opt/app/.deploy; answers "$m, no .deploy folder: config_error (4)" $m failed null '"config_error"' 4
  yes "  the folder is not created" test ! -e /opt/app/.deploy
  reset; rm $CONF; run $m; is "$m, no deploy.conf: config_error (4), none created" "$RC $OUT $(ls -A /etc/edtech)" "4 $(line failed null '"config_error"' 4) "
  reset; mv $CONF /tmp/real.conf; ln -s /tmp/real.conf $CONF; run $m; is "$m, deploy.conf is a link: config_error (4), not followed" "$RC $OUT $(readlink $CONF)" "4 $(line failed null '"config_error"' 4) /tmp/real.conf"; rm $CONF
done
reset; chmod 644 $CONF; OUT=$(req | setpriv --reuid=65534 --clear-groups bash $S live); is "not root: config_error (4)" "$? $OUT" "4 $(line failed null '"config_error"' 4 null)"

# ── a write that fails: each step in turn, with a broken tool in its place ──
breaks() {  # breaks <name> <tool> <what the tool does instead>
  local t; t=$(command -v "$2"); cp -a "$t" /tmp/tool.keep; rm "$t"; printf '#!/bin/bash\n%s\n' "$3" > "$t"; chmod 755 "$t"
  reset; run live; local o="$RC $OUT"
  rm "$t"; cp -a /tmp/tool.keep "$t"
  is "$1: write_failed (4)" "$o" "4 $(line failed null '"write_failed"' 4)"
  yes "  deploy.conf untouched, no temporary file left" untouched
}
breaks "no temporary file (folder not writable)" mktemp '[[ $* == *set-stage* ]] && exit 1; exec /tmp/tool.keep "$@"'
breaks "the disk fills up (an error)" sed 'echo "APP_DIR=/opt/app"; exit 4'
breaks "a cut file without an error" sed 'echo EDTECH_STAGE=live; exit 0'
breaks "a copy that still says uat" sed 'cat "$2"'
breaks "the rename fails" mv 'exit 1'
breaks "chown fails" chown 'exit 1'

# ── the dispatcher: exactly the two literals ──
D=/repo/scripts/server/edtech-ops-dispatch
printf '#!/bin/bash\necho "sudo $*"\n' > /usr/bin/sudo; printf '#!/bin/bash\nexit 0\n' > /usr/bin/logger; chmod 755 /usr/bin/sudo /usr/bin/logger
for a in check live; do is "dispatcher: set-stage $a" "$(SSH_ORIGINAL_COMMAND="set-stage $a" bash $D)" "sudo -n /usr/local/lib/edtech/set-stage.sh $a"; done
for c in "set-stage" "set-stage uat" "set-stage unset" "set-stage Live" "set-stage  live" "set-stage live " " set-stage live" "set-stage live x" \
         "set-stage check live" "set-stage live; id" "set-stage check --force" $'set-stage live\n' "Set-stage live" "set_stage live"; do
  o=$(SSH_ORIGINAL_COMMAND="$c" bash $D); rc=$?
  is "dispatcher rejects $(printf %q "$c")" "$rc $(grep -c '^sudo' <<< "$o")" "126 0"
done

echo "failures: $FAILS"
[ $FAILS -eq 0 ]
INNER
docker run --rm -v "$ROOT:/repo:ro" -v "${TMPDIR:-/tmp}/set-stage-inner.$$:/inner.sh:ro" ubuntu:24.04 bash /inner.sh
rc=$?
rm -f "${TMPDIR:-/tmp}/set-stage-inner.$$"
exit $rc
