#!/usr/bin/env bash
# video-install.sh (the VStream values, typed by a person) in a throwaway ubuntu:24.04 container, with a fake `docker`
# that keeps the state of the containers and records every call. About a minute; needs Docker.
#
#   scripts/server/tests/video-install.sh
#
# Every run gets a real terminal (a pty): the answers are typed at the hidden questions, and what the terminal showed
# is checked too. Proves: bad arguments and bad answers are refused with nothing changed; the happy path writes the
# values, keeps every other line byte for byte (and the file's owner, mode 0600), recreates only django and worker on
# the same version with no pull and no migration, and reports them; an empty answer keeps a value; another library is
# refused without --replace-library and needs its own secrets with it; the same values again restart nothing; a stack
# that does not become healthy gets the old file back and is recreated again (20), or says so when that fails too
# (21); a stack unhealthy before, a held lock, an unfinished deploy change nothing; a cut-off run is finished by the
# next one; --status asks and changes nothing; no secret reaches the terminal, the output, a log, a process argument
# or an environment, nor any file but the env file.
set -uo pipefail
ROOT=$(cd "$(dirname "$0")/../../.." && pwd)

cat > "${TMPDIR:-/tmp}/video-install-inner.$$" <<'INNER'
set -uo pipefail
S=/repo/scripts/server/video-install.sh; FAILS=0
ENVF=/opt/app/backend/.env.prod
ok() { echo "PASS  $1"; }
no() { echo "FAIL  $1"; FAILS=$((FAILS + 1)); }
check() { local name=$1; shift; if "$@"; then ok "$name"; else no "$name"; fi; }

apt-get -qq update > /dev/null 2>&1; apt-get -qq install -y util-linux python3 > /dev/null 2>&1 || true
mkdir -p /etc/edtech /etc/nginx/sites-available /opt/app/.deploy /opt/app/backend /usr/local/bin
# The fake docker. A recreate "applies" the env file as it is then; the backend is unhealthy while the applied file
# has a line of /tmp/bad-lines. /tmp/up-fails: compose up fails. /tmp/worker-image: the worker runs another image.
cat > /usr/local/bin/docker <<'EOF2'
#!/bin/bash
{ echo "CALL ${PLATFORM_VERSION:-}|$*"; } >> /tmp/docker.log
{ env; printf '%s\n' "$*"; } >> /tmp/seen.log
unhealthy() { [ -s /tmp/bad-lines ] && grep -qxFf /tmp/bad-lines /tmp/applied; }
case "$1 ${2:-}" in
  "image inspect") case ${!#} in *edtech-backend:v1.5.0) echo sha256:b ;; *edtech-frontend-demo:v1.5.0) echo sha256:f ;; *edtech-dashboard-demo:v1.5.0) echo sha256:d ;; *) exit 1 ;; esac; exit 0 ;;
esac
case $1 in
  inspect) case ${!#} in
      c-django) if unhealthy; then h=unhealthy; else h=healthy; fi; echo "django running $h sha256:b" ;;
      c-worker) echo "worker running healthy $(cat /tmp/worker-image 2>/dev/null || echo sha256:b)" ;;
      c-frontend) echo "frontend running healthy sha256:f" ;;
      c-dashboard) echo "dashboard running healthy sha256:d" ;;
      *) echo "pgdb running healthy sha256:p" ;;
    esac; exit 0 ;;
  compose) case "$*" in
      *" up -d "*) [ ! -e /tmp/up-fails ] || exit 1; cp /opt/app/backend/.env.prod /tmp/applied; echo up >> /tmp/ups ;;
      *" ps -a -q") printf 'c-django\nc-worker\nc-frontend\nc-dashboard\nc-pgdb\n' ;;
      *"healthcheck.py --show"*) echo '{"status": "ok", "version": "v1.5.0"}' ;;
    esac; exit 0 ;;
esac
exit 0
EOF2
printf '#!/bin/bash\n{ env; printf "%%s\\n" "$*"; } >> /tmp/seen.log\nprintf "%%s\\n" "$*" >> /tmp/syslog\n' > /usr/local/bin/logger
chmod 755 /usr/local/bin/docker /usr/local/bin/logger

# drive.py <answers as JSON> <args...> : runs the script on its own terminal and types one answer per question.
# stdout -> /tmp/out, stderr -> /tmp/err, what the terminal showed -> /tmp/tty; exits with the script's code.
cat > /tmp/drive.py <<'EOF2'
import json, os, pty, select, signal, sys, time
answers = json.loads(sys.argv[1])
pid, fd = pty.fork()
if pid == 0:
    signal.signal(signal.SIGINT, signal.SIG_DFL)   # a background caller may have it ignored
    os.dup2(os.open('/tmp/out', os.O_WRONLY | os.O_CREAT | os.O_TRUNC), 1)
    os.dup2(os.open('/tmp/err', os.O_WRONLY | os.O_CREAT | os.O_TRUNC), 2)
    os.execvp('bash', ['bash', *sys.argv[2:]])
shown, asked, end = b'', 0, time.time() + 60
while time.time() < end:
    if select.select([fd], [], [], 0.2)[0]:
        try:
            data = os.read(fd, 4096)
        except OSError:
            break
        if not data:
            break
        shown += data
    if shown.count(b'): ') > asked and asked < len(answers):
        time.sleep(0.1)
        os.write(fd, answers[asked].encode())   # "\x03" is Ctrl-C
        asked += 1
else:
    os.kill(pid, signal.SIGKILL)
open('/tmp/tty', 'wb').write(shown)
code = os.waitstatus_to_exitcode(os.waitpid(pid, 0)[1])
sys.exit(code if code >= 0 else 128 - code)
EOF2
run() { : > /tmp/tty; python3 /tmp/drive.py "$1" "$S" "${@:2}"; rc=$?; o=$(cat /tmp/out); }   # run <answers> <args...>
field() { python3 -c 'import json,sys; v=json.loads(open("/tmp/out").read())[sys.argv[1]]; print(json.dumps(v) if not isinstance(v,str) else v)' "$1"; }
sets() { python3 -c 'import json; print("".join("1" if v is True else "0" if v is False else "?" for v in json.loads(open("/tmp/out").read())["set"].values()))'; }
summary() { echo "$rc $(field status) $(field reason) $(field ready) $(field restarted) $(field exit_code) $(sets)"; }
is() { [ "$2" = "$3" ] && ok "$1" || no "$1 (got '$2', want '$3')"; }
same() { cmp -s $ENVF /tmp/env.before; }
ups() { wc -l < /tmp/ups | tr -d ' '; }
meta() { stat -c '%u:%g %a' $ENVF; }

LIB=11111111-1111-4111-8111-111111111111; LIB2=22222222-2222-4222-8222-222222222222
AK=vsk_live_AAAAsecretAAAA.1+/=; WS=whsec_BBBBsecretBBBB; KID=vskid_CCCCsecretCCCC; SS=vss_DDDDsecretDDDD; AK2=vsk_live_EEEEsecretEEEE; WS2=whsec_FFFFsecretFFFF
ARGS=(--library $LIB --site school.example,www.school.example --staff dashboard.school.example)
reset() {
  printf 'APP_DIR=/opt/app\nBACKUP_DIR=/opt/app/backups\nHEALTH_TIMEOUT=4\n' > /etc/edtech/deploy.conf
  printf 'CLIENT_SLUG=demo\nREGISTRY_HOST=registry.example/edtech\nDB_USER=app\nDB_NAME=app\n' > /opt/app/.env
  # awkward on purpose: spaces, quotes, $$, a CR, a UTF-8 comment, a look-alike key and no newline at the end
  printf '# settings \xd8\xb9\nSECRET_KEY="a b$$c\\n"\nDEBUG=False\r\n\n  ODD = x # y\nXVSTREAM_API_KEY=no\n#VSTREAM_API_KEY=old\nVSTREAM_API_BASE=\nLAST=1' > $ENVF
  chmod 600 $ENVF; cp -p $ENVF /tmp/env.before; cp $ENVF /tmp/applied
  echo v1.5.0 > /opt/app/.deploy/current_version; rm -f /opt/app/.deploy/in_progress /opt/app/.deploy/video-install.pending
  rm -f /tmp/bad-lines /tmp/up-fails /tmp/worker-image /etc/nginx/sites-available/*
  : > /tmp/ups; : > /tmp/docker.log
}
installed() {  # a server that has every value but the signing pair
  reset
  printf '\nVSTREAM_LIBRARY_UUID=%s\nVSTREAM_API_KEY=%s\nVSTREAM_WEBHOOK_SECRET="%s"\nVSTREAM_ALLOWED_DOMAIN=school.example,www.school.example\nVSTREAM_STAFF_DOMAIN=dashboard.school.example\n' $LIB $AK $WS >> $ENVF
  cp -p $ENVF /tmp/env.before; cp $ENVF /tmp/applied
}
: > /tmp/seen.log; : > /tmp/syslog; : > /tmp/all.out
keep() { cat /tmp/out /tmp/err /tmp/tty >> /tmp/all.out; }

# ── bad arguments ──
for args in "" "--library $LIB" "--site a.example" "--library nope --site a.example" "--library ${LIB}0 --site a.example" \
            "--library $LIB --site https://a.example" "--library $LIB --site a.example/x" "--library $LIB --site a.example,,b.example" \
            "--library $LIB --site a.example," "--library $LIB --site A.example" "--library $LIB --site a.example:0" \
            "--library $LIB --site a.example:65536" "--library $LIB --site a" "--library $LIB --site a.example --staff b_c.example" \
            "--library $LIB --site a.example --staff" "--library $LIB --site a.example --key x" "--status --signing" \
            "--library $LIB --site a.example;id" '--library '$LIB' --site a.example$HOME'; do
  reset
  # shellcheck disable=SC2086
  run '[]' $args
  is "refused (2, usage), nothing asked or changed: '${args//$LIB/<uuid>}'" "$rc $(field reason) $(same && echo same) $(ups) $(wc -c < /tmp/tty | tr -d ' ')" "2 usage same 0 0"
done
reset; run '[]' --library $LIB --site "a.example, b.example"
is "a space in the host list: refused" "$rc $(field reason)" "2 usage"

# ── the happy path ──
reset; run "[\"$AK\n\",\"$WS\n\"]" "${ARGS[@]}"; keep
is "first install: updated, five values set, ready, restarted" "$(summary)" "0 updated null true true 0 1110011"
is "first install: no warning, exactly one line on stdout" "$(field warning) $(wc -l < /tmp/out | tr -d ' ')" "null 1"
{ cat /tmp/env.before; printf '\nVSTREAM_API_KEY=%s\nVSTREAM_LIBRARY_UUID=%s\nVSTREAM_WEBHOOK_SECRET=%s\nVSTREAM_ALLOWED_DOMAIN=school.example,www.school.example\nVSTREAM_STAFF_DOMAIN=dashboard.school.example\n' $AK $LIB $WS; } > /tmp/want
check "first install: every other line byte for byte, the new ones added at the end" cmp -s $ENVF /tmp/want
is "first install: owner kept, mode 0600, no temporary file left" "$(meta) $(ls -A /opt/app/backend | tr '\n' ' ')" "$(stat -c '%u:%g' /tmp/env.before) 600 .env.prod "
is "first install: one recreate, of django and worker only, on the running version, no pull" \
  "$(grep -E ' (up|pull|run|build) ' /tmp/docker.log | sed 's/.*prod.yml //; s/^/v1.5.0: /')" "v1.5.0: up -d --no-deps --no-build --pull never --force-recreate django worker"
check "first install: the version is the deployed one" grep -q '^CALL v1.5.0|compose .* up -d ' /tmp/docker.log
check "first install: the reminder names both slots of the content policy" bash -c "grep -q 'csp_player \"https://app.v-stream.net\"' /tmp/err && grep -q 'csp_upload .*to be confirmed' /tmp/err"
check "first install: no cut-off marker left" test ! -e /opt/app/.deploy/video-install.pending

printf 'server {\n    set $csp_player "https://app.v-stream.net";\n}\n' > /etc/nginx/sites-available/school.example
printf 'server {\n    set $csp_player "";\n    set $csp_upload "";\n}\n' > /etc/nginx/sites-available/dashboard.school.example
cp -p $ENVF /tmp/env.before; : > /tmp/docker.log; : > /tmp/ups
run '["\n","\n"]' "${ARGS[@]}"; keep
is "the same again, empty answers: unchanged, no restart, no docker call" "$(summary) $(same && echo same) $(wc -l < /tmp/docker.log | tr -d ' ')" "0 unchanged null true false 0 1110011 same 0"
is "the reminder follows the installed nginx files: student filled, staff still to do" "$(grep -c 'student site' /tmp/err) $(grep -c 'still to do in the staff site' /tmp/err)" "0 2"

# ── keep on empty, replace one, duplicates ──
installed; run "[\"\n\",\"$WS2\n\"]" "${ARGS[@]}"; keep
sed "s/^VSTREAM_WEBHOOK_SECRET=.*/VSTREAM_WEBHOOK_SECRET=$WS2/" /tmp/env.before > /tmp/want
is "an empty answer keeps the key; the typed secret replaces its line in place" "$(summary) $(cmp -s $ENVF /tmp/want && echo exact)" "0 updated null true true 0 1110011 exact"
installed; run '["\n","\n"]' --library $LIB --site school.example; keep
is "no --staff: the staff domain set before is kept" "$rc $(field status) $(grep -c '^VSTREAM_STAFF_DOMAIN=dashboard.school.example$' $ENVF)" "0 updated 1"
reset; run '["\n","\n"]' --library $LIB --site school.example; keep
is "nothing typed on a new server: written, not ready, staff warning" "$(summary) $(field warning)" "0 updated null false true 0 0100010 staff_domain_missing"
installed; printf 'export VSTREAM_API_KEY = %s\n' "$AK2" >> $ENVF; cp -p $ENVF /tmp/env.before
run "[\"$AK\n\",\"\n\"]" "${ARGS[@]}"; keep
is "two lines of one key: one line left, the value in force is the typed one" "$rc $(field status) $(grep -c 'VSTREAM_API_KEY *=' $ENVF) $(grep -cxF "VSTREAM_API_KEY=$AK" $ENVF)" "0 updated 3 1"
reset; run "[\"$AK\n\",\"$WS\n\",\"$KID\n\",\"$SS\n\"]" "${ARGS[@]}" --signing; keep
is "--signing: four questions, all seven set" "$(summary)" "0 updated null true true 0 1111111"

# ── the library guard ──
installed; run '[]' --library $LIB2 --site school.example; keep
is "another library: refused before any question, nothing changed" "$(summary) $(same && echo same) $(ups) $(wc -c < /tmp/tty | tr -d ' ')" "6 refused library_differs true false 6 1110011 same 0 0"
installed; run "[\"$AK2\n\",\"\n\"]" --library $LIB2 --site school.example --replace-library; keep
is "--replace-library without both new secrets: refused, nothing changed" "$(summary) $(same && echo same)" "2 refused new_secrets_needed true false 2 1110011 same"
installed; run "[\"$AK2\n\",\"$WS2\n\"]" --library $LIB2 --site school.example --replace-library; keep
is "--replace-library with both: changed" "$rc $(field status) $(grep -c "^VSTREAM_LIBRARY_UUID=$LIB2\$" $ENVF)" "0 updated 1"

# ── bad answers ──
for bad in 'has space inside' 'quote\"inside1' "quote'inside1" 'dollar$inside1' 'back\\\\slash1' 'hash#inside1' 'short'; do
  installed; run "[\"$bad\n\",\"$bad\n\",\"$bad\n\"]" "${ARGS[@]}"; keep
  is "a bad answer three times: refused, nothing changed: $bad" "$(summary) $(same && echo same) $(ups)" "2 refused bad_input true false 2 1110011 same 0"
done
installed; run "[\"bad one here\n\",\"$AK2\n\",\"\n\"]" "${ARGS[@]}"; keep
is "a bad answer, then a good one: accepted" "$rc $(grep -cxF "VSTREAM_API_KEY=$AK2" $ENVF)" "0 1"
installed; run "[\"$AK2\nsecond-line-pasted\",\"$AK2\n\",\"\n\"]" "${ARGS[@]}"; keep
is "a pasted second line reaches no other question" "$rc $(grep -cxF "VSTREAM_API_KEY=$AK2" $ENVF) $(grep -c '^VSTREAM_WEBHOOK_SECRET="'$WS'"$' $ENVF)" "0 1 1"
installed; run '["\u0003"]' "${ARGS[@]}"; keep
is "Ctrl-C at a question: 130, nothing changed" "$rc $(field reason) $(same && echo same) $(ups)" "130 interrupted same 0"

# ── a stack that does not become healthy ──
installed; echo "VSTREAM_API_KEY=$AK2" > /tmp/bad-lines
run "[\"$AK2\n\",\"\n\"]" "${ARGS[@]}"; keep
is "not healthy with the new values: rolled back (20), the old file byte for byte, recreated twice" "$(summary) $(same && echo same) $(ups) $(cmp -s /tmp/applied /tmp/env.before && echo applied)" "20 rolled_back not_healthy true true 20 1110011 same 2 applied"
is "after the rollback: owner and mode kept, no marker, and it is said" "$(meta) $(ls /opt/app/.deploy/video-install.pending 2>/dev/null) $(grep -c 'old values are back' /tmp/err)" "$(stat -c '%u:%g' /tmp/env.before) 600  1"
installed; touch /tmp/up-fails
run "[\"$AK2\n\",\"\n\"]" "${ARGS[@]}"; keep
is "the recreate and the rollback both fail: 21, the old file back, the marker kept" "$(summary) $(same && echo same) $(ls /opt/app/.deploy | grep -c pending)" "21 rollback_failed not_healthy true true 21 1110011 same 1"
rm -f /tmp/up-fails; run '["\n","\n"]' "${ARGS[@]}"; keep
is "the next run finishes a cut-off one: restarted with nothing typed, marker gone" "$(summary) $(ups) $(ls /opt/app/.deploy | grep -c pending)" "0 updated null true true 0 1110011 1 0"

# ── refused before any change ──
installed; grep '^VSTREAM_API_KEY=' $ENVF > /tmp/bad-lines
run "[\"$AK2\n\",\"\n\"]" "${ARGS[@]}"; keep
is "the stack is unhealthy to begin with: 4, nothing changed" "$rc $(field reason) $(same && echo same) $(ups)" "4 not_healthy_before same 0"
installed; echo sha256:other > /tmp/worker-image
run "[\"$AK2\n\",\"\n\"]" "${ARGS[@]}"; keep
is "a container runs another image than the version's: 4, nothing changed" "$rc $(field reason) $(same && echo same) $(ups)" "4 not_healthy_before same 0"
installed; touch /opt/app/.deploy/in_progress
run "[\"$AK2\n\",\"\n\"]" "${ARGS[@]}"; keep
is "an unfinished deploy: 4, nothing changed" "$rc $(field reason) $(same && echo same) $(ups)" "4 unfinished_deploy same 0"
installed; sed 's/^flock -w 120 9/flock -w 1 9/' $S > /tmp/quick.sh; cp "$(dirname "$S")/deploy.sh" /tmp/deploy.sh
flock /opt/app/.deploy/deploy.lock sleep 20 & sleep 1
python3 /tmp/drive.py "[\"$AK2\n\",\"\n\"]" /tmp/quick.sh "${ARGS[@]}"; rc=$?; keep; kill %1 2> /dev/null; wait 2> /dev/null
is "a deploy holds the lock: 3, nothing changed" "$rc $(field status) $(same && echo same) $(ups)" "3 busy same 0"
installed; python3 -c 'import os,sys; os.setsid(); os.execvp("bash", ["bash", *sys.argv[1:]])' $S "${ARGS[@]}" < /dev/null > /tmp/out 2> /tmp/err & wait $!; rc=$?
is "no terminal: 2, nothing changed" "$rc $(field reason) $(same && echo same)" "2 no_terminal same"
installed; mv $ENVF /tmp/real.env; ln -s /tmp/real.env $ENVF; run '[]' --status
is "the env file is a symlink: 4" "$rc $(field reason)" "4 config"; rm -f $ENVF

# ── --status ──
installed; run '[]' --status; keep
is "--status: the seven, ready, nothing asked, changed or run" "$(summary) $(same && echo same) $(wc -l < /tmp/docker.log | tr -d ' ') $(wc -c < /tmp/tty | tr -d ' ')" "0 ok null true false 0 1110011 same 0 0"
reset; printf '\nVSTREAM_API_KEY=""\nVSTREAM_WEBHOOK_SECRET= # later\nVSTREAM_LIBRARY_UUID=\n' >> $ENVF; run '[]' --status
is "--status: empty quotes, a comment and nothing after the = all count as not set" "$(summary) $(field warning)" "0 ok null false false 0 0000000 staff_domain_missing"

# ── no secret anywhere but in the env file ──
printf '%s\n' "$AK" "$WS" "$KID" "$SS" "$AK2" "$WS2" secretAAAA secretBBBB second-line-pasted > /tmp/secrets
for f in all.out seen.log syslog; do check "no secret in $f" bash -c "[ -s /tmp/$f ] && ! grep -qFf /tmp/secrets /tmp/$f"; done
check "no secret in the app folder outside the env file" bash -c "! grep -rqFf /tmp/secrets /opt/app/.deploy /opt/app/.env"

echo "failures: $FAILS"
[ $FAILS -eq 0 ]
INNER
docker run --rm -v "$ROOT:/repo:ro" -v "${TMPDIR:-/tmp}/video-install-inner.$$:/inner.sh:ro" ubuntu:24.04 bash /inner.sh
rc=$?
rm -f "${TMPDIR:-/tmp}/video-install-inner.$$"
exit $rc
