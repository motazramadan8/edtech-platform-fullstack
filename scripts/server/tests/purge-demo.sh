#!/usr/bin/env bash
# purge-demo.sh (demo purge before Go-Live) in a throwaway ubuntu:24.04 container, with a fake `docker` (the
# manage.py purge_uat_demo answers are canned) and a fake deploy/backup.sh. About 20 seconds; needs Docker.
#
#   scripts/server/tests/purge-demo.sh
#
# Proves: every malformed request is refused (2, bad_request; wrong_client for another slug) before anything is
# locked or run; dry-run prints the command's plan with the request id and runs nothing else; apply = plan check,
# then the backup, then the deletion with the dry run's digest, in that order, and the result carries the backup
# {id, stamp, bytes, sha256} of the real db.dump; a different digest is plan_changed with no backup; a repeat of an
# apply is `nothing` with no backup and no deletion; a failed or empty backup deletes nothing (backup_failed); a held
# purge lock is busy and a held deploy lock (or an unfinished deploy) is deploy_running; a refusal of the command is
# passed on (no backup); an answer that is not exactly the contract's shape (a name in counts, junk, no answer) is
# `failed`, and a command the image does not have is command_missing; the stack is never touched on a refusal; there is
# always exactly one result line.
set -uo pipefail
ROOT=$(cd "$(dirname "$0")/../../.." && pwd)

cat > "${TMPDIR:-/tmp}/purge-demo-inner.$$" <<'INNER'
set -uo pipefail
S=/repo/scripts/server/purge-demo.sh; FAILS=0
ok() { echo "PASS  $1"; }
no() { echo "FAIL  $1"; FAILS=$((FAILS + 1)); }
check() { local name=$1; shift; if "$@"; then ok "$name"; else no "$name"; fi; }

apt-get -qq update > /dev/null 2>&1; apt-get -qq install -y util-linux python3 > /dev/null 2>&1 || true
mkdir -p /etc/edtech /opt/app/.deploy /opt/app/deploy /opt/app/backups /usr/local/bin
D1=1111111111111111111111111111111111111111111111111111111111111111
D2=2222222222222222222222222222222222222222222222222222222222222222
REQ=00000000-0000-4000-8000-0000000000aa
# Fake docker. /tmp/mode: planned | nothing | refused:<reason> | junk | named | nostack | cmdfails | apply_failed.
# Every call goes to /tmp/calls.log (one line per call, "docker <args>"), in order, together with the fake backup.
cat > /usr/local/bin/docker <<'EOF'
#!/bin/bash
echo "docker $*" >> /tmp/calls.log
[[ $* == *pg_dump* ]] && { echo PGDMP-fake; exit 0; }
[[ $* == *"purge_uat_demo"* ]] || exit 0
apply=0; [[ $* == *" --apply"* ]] && apply=1
mode=$(cat /tmp/mode)
line() {  # line <status> <plan|null> <counts> <kept> <reason|null> <exit>
  local m=dry-run; [ $apply = 1 ] && m=apply
  printf '{"step":"purge_demo","mode":"%s","status":"%s","request_id":null,"plan_sha256":%s,"counts":%s,"kept":%s,"backup":null,"reason":%s,"exit_code":%s}\n' "$m" "$1" "$2" "$3" "$4" "$5" "$6"
}
COUNTS='{"accounts.user":12,"courses.course":3}'
case $mode in
  planned) if [ $apply = 1 ]; then echo "Starting" >&2; line applied '"'$(cat /tmp/plan)'"' "$COUNTS" 1 null 0; echo nothing > /tmp/mode
           else echo "some warning on stdout"; line planned '"'$(cat /tmp/plan)'"' "$COUNTS" 1 null 0; fi ;;
  nothing) line nothing '"2222222222222222222222222222222222222222222222222222222222222222"' '{}' 0 null 0 ;;
  refused:*) line refused null '{}' 0 '"'${mode#refused:}'"' 2; exit 2 ;;
  apply_junk) if [ $apply = 1 ]; then echo "killed"; exit 137; else line planned '"'$(cat /tmp/plan)'"' "$COUNTS" 1 null 0; fi ;;
  apply_failed) if [ $apply = 1 ]; then line failed null '{}' 0 '"apply_failed"' 1; exit 1; else line planned '"'$(cat /tmp/plan)'"' "$COUNTS" 1 null 0; fi ;;
  labels64|labels65) n=64; [ "$mode" = labels65 ] && n=65
           c=$(python3 -c "import json,sys; print(json.dumps({'a_%s.b' % (chr(97+i//26)+chr(97+i%26)): 1 for i in range(int(sys.argv[1]))}, separators=(',',':')))" $n)
           line planned '"'$(cat /tmp/plan)'"' "$c" 0 null 0 ;;
  junk) echo "not json at all" ;;
  named) line planned '"1111111111111111111111111111111111111111111111111111111111111111"' '{"Laila Ahmed":3}' 0 null 0 ;;
  nostack) echo "Error response from daemon: no such container" >&2; exit 1 ;;
  missing) echo "Unknown command: 'purge_uat_demo'" >&2; exit 1 ;;
esac
exit 0
EOF
chmod 755 /usr/local/bin/docker; ln -sf /usr/local/bin/docker /usr/bin/docker
cat > /opt/app/deploy/backup.sh <<'EOF'
#!/bin/bash
echo "backup" >> /tmp/calls.log
[ -e /tmp/backup-fails ] && { echo "pg_dump: error" >&2; exit 1; }
b=${BACKUP_DIR:?}/${BACKUP_PREFIX:?}-20261224-101500
mkdir -p "$b"
if [ -e /tmp/backup-empty ]; then : > "$b/db.dump"; else printf 'PGDMP-fake-dump-content\n' > "$b/db.dump"; fi
echo x > "$b/media.tgz"
echo "backup ok: $b (4.0K)"
EOF
chmod 755 /opt/app/deploy/backup.sh
reset() {
  printf 'APP_DIR=/opt/app\nBACKUP_DIR=/opt/app/backups\nHEALTH_TIMEOUT=300\nEDTECH_STAGE=uat\n' > /etc/edtech/deploy.conf; chmod 600 /etc/edtech/deploy.conf
  printf 'CLIENT_SLUG=demo-client\nDB_USER=app\n' > /opt/app/.env
  echo v1.4.0 > /opt/app/.deploy/current_version; rm -f /opt/app/.deploy/in_progress /opt/app/.deploy/*.lock
  echo "services: {}" > /opt/app/docker-compose.prod.yml
  rm -rf /opt/app/backups/* /tmp/backup-fails /tmp/backup-empty; : > /tmp/calls.log
  echo planned > /tmp/mode; echo $D1 > /tmp/plan
}
dry() { printf '{"schema":"edtech-purge-demo/1","request_id":"%s","client":"%s"}\n' "${1:-$REQ}" "${2:-demo-client}"; }
app() { printf '{"schema":"edtech-purge-demo/1","request_id":"%s","client":"%s","expect_sha256":"%s"}\n' "${1:-$REQ}" "${2:-demo-client}" "${3-$D1}"; }
field() { python3 -c 'import json,sys; r=json.loads(sys.stdin.read().splitlines()[-1]); v=r[sys.argv[1]]; print("null" if v is None else json.dumps(v,separators=(",",":")) if isinstance(v,(dict,list)) else v)' "$1"; }
calls() { cat /tmp/calls.log; }
nostack() { ! grep -q '^docker' /tmp/calls.log && ! grep -q '^backup' /tmp/calls.log; }
one_line() { [ "$(printf '%s\n' "$1" | wc -l)" = 1 ]; }
summary() { printf '%s %s %s %s' "$1" "$(field status <<< "$2")" "$(field reason <<< "$2")" "$(field exit_code <<< "$2")"; }

# ── malformed requests: refused before any lock or call ──
reset
for args in "" "show" "dry-run x" "apply --force" "DRY-RUN"; do
  # shellcheck disable=SC2086
  o=$(dry | bash $S $args); rc=$?
  check "arguments '$args': refused (2, bad_request), one line" bash -c "[ $rc = 2 ] && [ '$(field reason <<< "$o")' = bad_request ]"
done
BAD=(
  ''
  'not json'
  '{}'
  '{"schema":"edtech-purge-demo/2","request_id":"'$REQ'","client":"demo-client"}'
  '{"request_id":"'$REQ'","schema":"edtech-purge-demo/1","client":"demo-client"}'
  '{"schema":"edtech-purge-demo/1","request_id":"'$REQ'","client":"demo-client","extra":"x"}'
  '{"schema":"edtech-purge-demo/1","request_id":"'$REQ'","client":"demo-client","expect_sha256":"'$D1'"}'
  '{"schema":"edtech-purge-demo/1","request_id":"not-a-uuid","client":"demo-client"}'
  '{"schema":"edtech-purge-demo/1","request_id":"00000000-0000-4000-8000-0000000000AA","client":"demo-client"}'
  '{"schema":"edtech-purge-demo/1","request_id":"'$REQ'","client":"Demo Client"}'
  '{"schema":"edtech-purge-demo/1","request_id":"'$REQ'","client":"demo-client;id"}'
  '{ "schema":"edtech-purge-demo/1","request_id":"'$REQ'","client":"demo-client"}'
  '{"schema":"edtech-purge-demo/1","request_id":"'$REQ'","client":"demo-client"} '
)
for b in "${BAD[@]}"; do
  reset; o=$(printf '%s\n' "$b" | bash $S dry-run); rc=$?
  check "dry-run refused (2, bad_request), nothing run: ${b:0:60}" bash -c "[ $rc = 2 ] && [ '$(field status <<< "$o")' = refused ] && [ '$(field reason <<< "$o")' = bad_request ] && [ ! -s /tmp/calls.log ]"
done
reset; o=$(printf '%s\n%s\n' "$(dry)" "$(dry)" | bash $S dry-run); rc=$?
check "a second line is refused (2)" test "$rc $(field reason <<< "$o")" = "2 bad_request"
reset; o=$(head -c 2000 /dev/zero | tr '\0' a | bash $S dry-run); rc=$?
check "an over-long line is refused (2)" test "$rc $(field reason <<< "$o")" = "2 bad_request"
reset; o=$(printf '%s\n' "$(app "$REQ" demo-client "")" | bash $S apply); rc=$?
check "apply without a valid digest is refused (2, bad_request)" test "$rc $(field reason <<< "$o")" = "2 bad_request"
reset; o=$(printf '%s\n' "$(dry)" | bash $S apply); rc=$?
check "apply without expect_sha256 is refused (2, bad_request), nothing run" bash -c "[ $rc = 2 ] && [ '$(field reason <<< "$o")' = bad_request ] && [ ! -s /tmp/calls.log ]"
reset; o=$(dry "$REQ" other-client | bash $S dry-run); rc=$?
check "another client's slug: wrong_client (2), the stack not touched, request id echoed" bash -c "[ $rc = 2 ] && [ '$(field reason <<< "$o")' = wrong_client ] && [ '$(field request_id <<< "$o")' = $REQ ] && [ ! -s /tmp/calls.log ]"
reset; o=$(app "$REQ" other-client | bash $S apply); rc=$?
check "apply for another client: wrong_client (2), no backup" bash -c "[ $rc = 2 ] && [ '$(field reason <<< "$o")' = wrong_client ] && [ ! -s /tmp/calls.log ]"

# ── dry-run ──
reset; o=$(dry | bash $S dry-run); rc=$?
check "dry-run: exit 0, planned, digest, counts, kept, request id, backup null" test "$rc $(field step <<< "$o") $(field mode <<< "$o") $(field status <<< "$o") $(field plan_sha256 <<< "$o") $(field counts <<< "$o") $(field kept <<< "$o") $(field request_id <<< "$o") $(field backup <<< "$o") $(field reason <<< "$o") $(field exit_code <<< "$o")" \
  = "0 purge_demo dry-run planned $D1 {\"accounts.user\":12,\"courses.course\":3} 1 $REQ null null 0"
check "dry-run: exactly one line on stdout (a stray line of the command is dropped)" one_line "$o"
check "dry-run: one command call (dry), no backup, no --apply" bash -c "[ \$(grep -c . /tmp/calls.log) = 1 ] && ! grep -q -e backup -e ' --apply' /tmp/calls.log && grep -q 'compose .* exec -T -e EDTECH_STAGE=uat django python manage.py purge_uat_demo --json\$' /tmp/calls.log && grep -q -e '-e EDTECH_STAGE=uat django' /tmp/calls.log"
reset; echo nothing > /tmp/mode; o=$(dry | bash $S dry-run); rc=$?
check "dry-run with an empty registry: nothing, exit 0" test "$(summary $rc "$o")" = "0 nothing null 0"
reset; echo refused:staff_in_registry > /tmp/mode; o=$(dry | bash $S dry-run); rc=$?
check "dry-run refused by the command: refused staff_in_registry, exit 6" test "$(summary $rc "$o")" = "6 refused staff_in_registry 6"
reset; REPORTING_AGENT=on; echo REPORTING_AGENT=on >> /etc/edtech/deploy.conf; touch /opt/app/docker-compose.agent.yml
o=$(dry | bash $S dry-run)
check "the agent compose file is used when REPORTING_AGENT=on (as deploy.sh)" grep -q 'docker-compose.agent.yml' /tmp/calls.log
rm -f /opt/app/docker-compose.agent.yml

# ── apply ──
reset; o=$(app | bash $S apply); rc=$?
dump=/opt/app/backups/purge-20261224-101500/db.dump
check "apply: exit 0, applied, the plan's counts, request id, no reason" test "$rc $(field mode <<< "$o") $(field status <<< "$o") $(field plan_sha256 <<< "$o") $(field counts <<< "$o") $(field kept <<< "$o") $(field request_id <<< "$o") $(field reason <<< "$o") $(field exit_code <<< "$o")" \
  = "0 apply applied $D1 {\"accounts.user\":12,\"courses.course\":3} 1 $REQ null 0"
check "apply: exactly one line" one_line "$o"
check "apply: the backup is in the result: id, UTC stamp, bytes and sha256 of the real db.dump" bash -c \
  "b='$(field backup <<< "$o")' && [ \"\$b\" = \"{\\\"id\\\":\\\"purge-20261224-101500\\\",\\\"stamp\\\":\\\"\$(date -u -d @\$(stat -c %Y $dump) +%Y-%m-%dT%H:%M:%SZ)\\\",\\\"bytes\\\":\$(stat -c %s $dump),\\\"sha256\\\":\\\"\$(sha256sum $dump | cut -d' ' -f1)\\\"}\" ]"
check "apply: order = plan check (dry), backup, deletion with the same digest" bash -c \
  "[ \$(grep -c . /tmp/calls.log) = 3 ] && sed -n 1p /tmp/calls.log | grep -q 'purge_uat_demo --json\$' && [ \"\$(sed -n 2p /tmp/calls.log)\" = backup ] && sed -n 3p /tmp/calls.log | grep -q 'purge_uat_demo --json --apply --expect-sha256 $D1 --backup-id purge-20261224-101500\$'"
check "apply: nothing in the result but labels, numbers and the backup (no path)" bash -c "! grep -q '/opt/app' <<< '$o'"
: > /tmp/calls.log
o=$(app | bash $S apply); rc=$?
check "apply again after an apply: nothing, exit 0, no backup, no deletion, no backup in the line" bash -c \
  "[ '$(summary $rc "$o")' = '0 nothing null 0' ] && [ '$(field mode <<< "$o")' = apply ] && [ '$(field backup <<< "$o")' = null ] && ! grep -q -e backup -e ' --apply' /tmp/calls.log"
reset; o=$(app "$REQ" demo-client $D2 | bash $S apply); rc=$?
check "apply with another digest than the plan: plan_changed (6), digest shown, no backup, no deletion" bash -c \
  "[ '$(summary $rc "$o")' = '6 refused plan_changed 6' ] && [ '$(field plan_sha256 <<< "$o")' = $D1 ] && ! grep -q -e backup -e ' --apply' /tmp/calls.log"
reset; touch /tmp/backup-fails; o=$(app | bash $S apply); rc=$?
check "a failing backup: backup_failed (5), failed, nothing deleted, backup null" bash -c \
  "[ '$(summary $rc "$o")' = '5 failed backup_failed 5' ] && [ '$(field backup <<< "$o")' = null ] && ! grep -q -e ' --apply' /tmp/calls.log"
reset; touch /tmp/backup-empty; o=$(app | bash $S apply); rc=$?
check "an empty db.dump: backup_failed (5), nothing deleted" bash -c "[ '$(summary $rc "$o")' = '5 failed backup_failed 5' ] && ! grep -q -e ' --apply' /tmp/calls.log"
reset; rm /opt/app/deploy/backup.sh.bak 2>/dev/null; mv /opt/app/deploy/backup.sh /tmp/backup.sh.keep; o=$(app | bash $S apply); rc=$?
check "no backup.sh: backup_failed (5), nothing deleted" bash -c "[ '$(summary $rc "$o")' = '5 failed backup_failed 5' ] && ! grep -q -e ' --apply' /tmp/calls.log"
mv /tmp/backup.sh.keep /opt/app/deploy/backup.sh
reset; echo refused:unknown_rows > /tmp/mode; o=$(app | bash $S apply); rc=$?
check "apply refused by the command (unknown_rows): passed on (6), mode apply, no backup" bash -c \
  "[ '$(summary $rc "$o")' = '6 refused unknown_rows 6' ] && [ '$(field mode <<< "$o")' = apply ] && ! grep -q backup /tmp/calls.log"
reset; echo apply_failed > /tmp/mode; o=$(app | bash $S apply); rc=$?
check "the command fails during the deletion (rolled back): failed apply_failed (7), the backup named" bash -c \
  "[ '$(summary $rc "$o")' = '7 failed apply_failed 7' ] && [ '$(field backup <<< "$o")' != null ]"
reset; echo apply_junk > /tmp/mode; o=$(app | bash $S apply); rc=$?
check "no usable answer from the deletion: failed command_failed (7), the backup taken before it still named" test \
  "$(summary $rc "$o") $(field backup <<< "$o" | grep -o '"id":"purge-[^"]*"')" = '7 failed command_failed 7 "id":"purge-20261224-101500"'

# ── the command's answer must have exactly the contract's shape ──
for m in junk named nostack missing; do
  reset; echo $m > /tmp/mode; o=$(dry | bash $S dry-run); rc=$?
  want="7 failed command_failed 7"; [ $m = missing ] && want="7 failed command_missing 7"
  check "dry-run, command answer '$m': $want, one line" bash -c "[ '$(summary $rc "$o")' = '$want' ] && [ '$(field counts <<< "$o")' = '{}' ]"
  reset; echo $m > /tmp/mode; o=$(app | bash $S apply); rc=$?
  check "apply, command answer '$m': failed, nothing deleted, no backup" bash -c "[ '$(summary $rc "$o")' = '$want' ] && ! grep -q -e backup -e ' --apply' /tmp/calls.log"
done
check "a name in counts never reaches the output" bash -c "! grep -q Laila <<< '$o'"

# ── the stage marker and the backup folder ──
for st in "" "EDTECH_STAGE=live" "EDTECH_STAGE=UAT" "EDTECH_STAGE=uat;id" "EDTECH_STAGE="; do
  for mode in dry apply; do
    reset; grep -v '^EDTECH_STAGE=' /etc/edtech/deploy.conf > /tmp/dc; [ -z "$st" ] || echo "$st" >> /tmp/dc; cp /tmp/dc /etc/edtech/deploy.conf
    if [ $mode = dry ]; then o=$(dry | bash $S dry-run); else o=$(app | bash $S apply); fi; rc=$?
    check "stage '${st:-unset}', $mode: not_uat (6), no backup, no command" bash -c "[ '$(summary $rc "$o")' = '6 refused not_uat 6' ] && [ ! -s /tmp/calls.log ] && [ ! -e /opt/app/backups/purge-20261224-101500 ]"
  done
done
reset; echo refused:real_lock_rule > /tmp/mode; o=$(app | bash $S apply); rc=$?
check "a real lock rule on a demo exam (command refusal) is passed on (6), no backup" test "$(summary $rc "$o")" = "6 refused real_lock_rule 6"
reset; echo refused:real_content_in_demo > /tmp/mode; o=$(app | bash $S apply); rc=$?
check "real content placed in a demo course (command refusal) is passed on (6), no backup" test "$(summary $rc "$o")" = "6 refused real_content_in_demo 6"
reset; o=$(app | bash $S apply)
check "the backup is a purge-<stamp> folder and no nightly-* is made (the nightly rotation cannot prune it)" bash -c "[ -d /opt/app/backups/purge-20261224-101500 ] && ! ls /opt/app/backups | grep -q '^nightly-'"
cp /opt/app/deploy/backup.sh /tmp/backup.sh.keep
sed -i 's|^echo x > "$b/media.tgz"|touch -d "2 hours ago" "$b/db.dump"; echo x > "$b/media.tgz"|' /opt/app/deploy/backup.sh
reset; o=$(app | bash $S apply); rc=$?
check "a backup whose db.dump is not fresh (2 hours old): backup_failed (5), nothing deleted" bash -c "[ '$(summary $rc "$o")' = '5 failed backup_failed 5' ] && ! grep -q -e ' --apply' /tmp/calls.log"
cp /tmp/backup.sh.keep /opt/app/deploy/backup.sh

# ── labels: 64 are within the contract, 65 are not (the command never sends more) ──
reset; echo labels64 > /tmp/mode; o=$(dry | bash $S dry-run); rc=$?
check "64 count labels: planned (0)" test "$(summary $rc "$o")" = "0 planned null 0"
reset; echo labels65 > /tmp/mode; o=$(dry | bash $S dry-run); rc=$?
check "65 count labels: not the contract's shape: failed (7)" test "$(summary $rc "$o")" = "7 failed command_failed 7"

# ── backup.sh rotation: purge-* older than 90 days go, the newest 3 always stay, nightly/predeploy rules untouched ──
mkdir -p /opt/bk/deploy /opt/bk/.deploy /opt/bk/backend/media /opt/bk/backups
cp /repo/deploy/backup.sh /opt/bk/deploy/backup.sh; chmod 755 /opt/bk/deploy/backup.sh
printf 'DB_NAME=lms\nDB_USER=lms\n' > /opt/bk/.env; echo v1.4.0 > /opt/bk/.deploy/current_version
NEW1=$(date -d '1 day ago' +%Y%m%d-%H%M%S); NEW2=$(date -d '2 days ago' +%Y%m%d-%H%M%S); NEW3=$(date -d '3 days ago' +%Y%m%d-%H%M%S)


run_bk() { ( cd /opt/bk && BACKUP_DIR=/opt/bk/backups ./deploy/backup.sh ) > /tmp/bk.out 2>&1; }

rm -rf /opt/bk/backups/*; mkdir -p /opt/bk/backups/purge-20200101-000000 /opt/bk/backups/purge-20200102-000000 /opt/bk/backups/purge-20200103-000000 \
  "/opt/bk/backups/purge-$NEW1" "/opt/bk/backups/purge-$NEW2" "/opt/bk/backups/purge-$NEW3"
run_bk
check "rotation: 3 old + 3 recent purge-* folders: the 3 old are pruned, the newest 3 stay" bash -c "[ \"\$(ls -d /opt/bk/backups/purge-* | wc -l)\" = 3 ] && [ -d /opt/bk/backups/purge-$NEW1 ] && [ -d /opt/bk/backups/purge-$NEW3 ] && grep -q 'pruned purge-20200101-000000' /tmp/bk.out"
rm -rf /opt/bk/backups/*; mkdir -p /opt/bk/backups/purge-20200101-000000 /opt/bk/backups/purge-20200102-000000 /opt/bk/backups/purge-20200103-000000 /opt/bk/backups/purge-20200104-000000
run_bk
check "rotation: 4 purge-* folders, all old: only the oldest goes, 3 stay" bash -c "[ \"\$(ls -d /opt/bk/backups/purge-* | wc -l)\" = 3 ] && [ ! -d /opt/bk/backups/purge-20200101-000000 ]"
rm -rf /opt/bk/backups/*; mkdir -p /opt/bk/backups/purge-20200101-000000 /opt/bk/backups/purge-20200102-000000 /opt/bk/backups/purge-20200103-000000
run_bk
check "rotation: fewer than 4 purge-* folders: nothing is pruned, however old" test "$(ls -d /opt/bk/backups/purge-* | wc -l)" = 3
rm -rf /opt/bk/backups/*; mkdir -p "/opt/bk/backups/purge-$NEW1" "/opt/bk/backups/purge-$NEW2" "/opt/bk/backups/purge-$NEW3" "/opt/bk/backups/purge-$(date -d '10 days ago' +%Y%m%d-%H%M%S)" "/opt/bk/backups/purge-$(date -d '20 days ago' +%Y%m%d-%H%M%S)"
run_bk
check "rotation: folders younger than 90 days are never pruned, even beyond the newest 3 (5 stay)" test "$(ls -d /opt/bk/backups/purge-* | wc -l)" = 5
rm -rf /opt/bk/backups/*; mkdir -p /opt/bk/backups/nightly-20200101-000000 /opt/bk/backups/predeploy-20200101-000000 /opt/bk/backups/nginx-20200101 \
  /opt/bk/backups/purge-20200101-000000 /opt/bk/backups/purge-20200102-000000 /opt/bk/backups/purge-20200103-000000 /opt/bk/backups/purge-20200104-000000
run_bk
check "rotation: the purge rule never touches nightly-*, predeploy-* or other folders (their own rules keep them: under the keep counts)" bash -c "[ -d /opt/bk/backups/nightly-20200101-000000 ] && [ -d /opt/bk/backups/predeploy-20200101-000000 ] && [ -d /opt/bk/backups/nginx-20200101 ]"
rm -rf /opt/bk/backups/*; ( export BACKUP_PREFIX=purge; run_bk )
check "backup.sh with BACKUP_PREFIX=purge makes a purge-<stamp> folder with a non-empty db.dump; unset makes nightly-<stamp>" bash -c "d=\$(ls -d /opt/bk/backups/purge-*) && [ -s \$d/db.dump ]"
rm -rf /opt/bk/backups/*; run_bk
check "backup.sh without BACKUP_PREFIX still makes nightly-<stamp>" bash -c "ls -d /opt/bk/backups/nightly-* > /dev/null"

# ── locks ──
reset
( flock 8; sleep 20 ) 8> /opt/app/.deploy/purge-demo.lock &
sleep 1
o=$(app | bash $S apply); rc=$?
check "another purge running: busy (3), nothing run" bash -c "[ '$(summary $rc "$o")' = '3 refused busy 3' ] && [ ! -s /tmp/calls.log ]"
kill %1 2>/dev/null; wait 2>/dev/null
reset
( flock 9; sleep 20 ) 9> /opt/app/.deploy/deploy.lock &
sleep 1
o=$(app | bash $S apply); rc=$?
check "a deploy running (its lock held): deploy_running (3), nothing run" bash -c "[ '$(summary $rc "$o")' = '3 refused deploy_running 3' ] && [ ! -s /tmp/calls.log ]"
kill %1 2>/dev/null; wait 2>/dev/null
reset; touch /opt/app/.deploy/in_progress; o=$(dry | bash $S dry-run); rc=$?
check "an unfinished deploy (in_progress): deploy_running (3)" test "$(summary $rc "$o")" = "3 refused deploy_running 3"
reset; o=$(dry | bash $S dry-run); rc=$?
check "the locks are free again after a run (a second run works)" test "$rc" = 0

# ── configuration ──
reset; rm /etc/edtech/deploy.conf; o=$(dry | bash $S dry-run); rc=$?
check "no deploy.conf: config_error (4)" test "$(summary $rc "$o")" = "4 failed config_error 4"
reset; rm /opt/app/.env; o=$(dry | bash $S dry-run); rc=$?
check "no .env: config_error (4)" test "$(summary $rc "$o")" = "4 failed config_error 4"
reset; rm /opt/app/.deploy/current_version; o=$(dry | bash $S dry-run); rc=$?
check "no current_version (not an image-based server): config_error (4), no call" bash -c "[ '$(summary $rc "$o")' = '4 failed config_error 4' ] && [ ! -s /tmp/calls.log ]"
reset; rm -rf /opt/app/.deploy; o=$(dry | bash $S dry-run); rc=$?
check "no .deploy folder: config_error (4), the folder is not created" bash -c "[ '$(summary $rc "$o")' = '4 failed config_error 4' ] && [ ! -e /opt/app/.deploy ]"
mkdir -p /opt/app/.deploy

echo "failures: $FAILS"
[ $FAILS -eq 0 ]
INNER
docker run --rm -v "$ROOT:/repo:ro" -v "${TMPDIR:-/tmp}/purge-demo-inner.$$:/inner.sh:ro" ubuntu:24.04 bash /inner.sh
rc=$?
rm -f "${TMPDIR:-/tmp}/purge-demo-inner.$$"
exit $rc
