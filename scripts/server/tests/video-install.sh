#!/usr/bin/env bash
# video-install.sh (the VStream values, typed by a person) in a throwaway ubuntu:24.04 container, with a fake `docker`
# that keeps the state of the containers and records every call. About five minutes; needs Docker.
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
# next one, whatever moment it was killed at (every command that changes something is tried), and goes back to the last
# working values when the new ones are bad; Ctrl-C, Ctrl-\, Ctrl-Z and a lost session do not disturb a restart; a full
# disk loses nothing; two runs at once both count; a host of another domain than the server's API is refused without
# --other-domain; no line break or control character in an argument reaches the file; --status asks and changes nothing; no secret reaches the terminal, the output, a log, a process argument
# or an environment, nor any file but the env file.
# The panel's `set` and `show` (no terminal, the script on /dev/fd/N as sudo runs a script pinned by sha256): every request
# that is not exactly the one line of the contract is refused with nothing changed; another client's slug is refused before
# the env file is read; the same guards, rollback and lock; the answer's fields, fingerprints and webhook check.
set -uo pipefail
ROOT=$(cd "$(dirname "$0")/../../.." && pwd)

cat > "${TMPDIR:-/tmp}/video-install-inner.$$" <<'INNER'
set -uo pipefail
S=/repo/scripts/server/video-install.sh; FAILS=0
ENVF=/opt/app/backend/.env.prod
ok() { echo "PASS  $1"; }
no() { echo "FAIL  $1"; FAILS=$((FAILS + 1)); }
check() { local name=$1; shift; if "$@"; then ok "$name"; else no "$name"; fi; }

apt-get -qq update > /dev/null 2>&1; apt-get -qq install -y util-linux python3 openssl > /dev/null 2>&1 || true
mkdir -p /etc/edtech /etc/nginx/sites-available /opt/app/.deploy /opt/app/backend /usr/local/bin
# The fake docker. A recreate "applies" the env file as it is then; the backend is unhealthy while the applied file
# has a line of /tmp/bad-lines. /tmp/up-fails: compose up fails. /tmp/worker-image: the worker runs another image.
cat > /usr/local/bin/docker <<'EOF2'
#!/bin/bash
hit() { [ ! -e /tmp/kill-at ] || /usr/bin/env bash /tmp/point.sh "docker $1" || exit 137; }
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
      *" up -d "*) hit up; [ ! -e /tmp/full-after-up ] || echo env.prod > /tmp/full
        [ ! -e /tmp/up-fails ] || exit 1
        # like docker compose (a Go program): it acts on Ctrl-C even when its parent ignores it
        [ ! -e /tmp/slow-up ] || python3 /tmp/slow.py || exit 1
        cp /opt/app/backend/.env.prod /tmp/applied; echo up >> /tmp/ups ;;
      *" ps -a -q") printf 'c-django\nc-worker\nc-frontend\nc-dashboard\nc-pgdb\n' ;;
      *" exec -T django python manage.py vstream_webhook_check --address "*) cat /tmp/webhook-says 2> /dev/null || exit 1 ;;
      *"healthcheck.py --show"*) hit health; echo '{"status": "ok", "version": "v1.5.0"}' ;;
    esac; exit 0 ;;
esac
exit 0
EOF2
printf '#!/bin/bash\n{ env; printf "%%s\\n" "$*"; } >> /tmp/seen.log\nprintf "%%s\\n" "$*" >> /tmp/syslog\n' > /usr/local/bin/logger
cat > /tmp/slow.py <<'EOF2'
import signal, sys, time
for s in (signal.SIGINT, signal.SIGQUIT, signal.SIGHUP):
    signal.signal(s, lambda *a: sys.exit(130))
open('/tmp/up-started', 'w').close()
time.sleep(2)
EOF2
# point.sh <name> : one counted moment; the script is killed (SIGKILL) at the moment number of /tmp/kill-at.
cat > /tmp/point.sh <<'EOF2'
n=$(($(cat /tmp/kill-n) + 1)); echo $n > /tmp/kill-n; echo "$n $1" >> /tmp/points
[ "$n" != "$(cat /tmp/kill-at)" ] && ! { [ -e /tmp/kill-at-up ] && [ "$1" = "docker up" ]; } || { kill -9 "$(cat /tmp/pid)"; [ -e /tmp/kill-go-on ]; }
EOF2
# Every command with which the script changes something, counted; and a full disk: a temporary file whose name has the
# text in /tmp/full cannot be written.
for c in mktemp mv rm sync chown chmod; do cat > /usr/local/bin/$c <<'EOF2'
#!/bin/bash
c=${0##*/}
[ ! -e /tmp/kill-at ] || /usr/bin/env bash /tmp/point.sh "$c ${!###*/}" || exit 137
if [ $c = mktemp ] && [ -e /tmp/full ] && [[ $* == *"$(cat /tmp/full)"* ]]; then
  if [ -e /dev/full ]; then ln -s /dev/full /tmp/full-file; echo /tmp/full-file; else echo /tmp/no-such-folder/file; fi
  exit 0
fi
PATH=/usr/sbin:/usr/bin:/sbin:/bin exec $c "$@"
EOF2
done
chmod() { /bin/chmod "$@"; }; rm() { /bin/rm "$@"; }; mv() { /bin/mv "$@"; }   # this test's own calls are not counted
chmod 755 /usr/local/bin/*

# drive.py <answers as JSON> <args...> : runs the script on its own terminal and types one answer per question.
# stdout -> /tmp/out, stderr -> /tmp/err, what the terminal showed -> /tmp/tty; exits with the script's code.
# DRIVE_KEYS: typed once while `up` runs ("hangup": the terminal is closed). DRIVE_SUFFIX: other file names.
cat > /tmp/drive.py <<'EOF2'
import json, os, pty, select, signal, sys, time
answers = json.loads(sys.argv[1])
keys, sfx = os.environ.pop('DRIVE_KEYS', ''), os.environ.pop('DRIVE_SUFFIX', '')
pid, fd = pty.fork()
if pid == 0:
    signal.signal(signal.SIGINT, signal.SIG_DFL)   # a background caller may have it ignored
    open('/tmp/pid', 'w').write(str(os.getpid()))
    os.dup2(os.open('/tmp/out' + sfx, os.O_WRONLY | os.O_CREAT | os.O_TRUNC), 1)
    os.dup2(os.open('/tmp/err' + sfx, os.O_WRONLY | os.O_CREAT | os.O_TRUNC), 2)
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
    if keys and os.path.exists('/tmp/up-started'):
        if keys == 'hangup':
            os.close(fd)
            break
        for key in keys:
            os.write(fd, key.encode())
            time.sleep(0.2)
        keys = ''
    if shown.count(b'): ') > asked and asked < len(answers):
        time.sleep(0.1)
        os.write(fd, answers[asked].encode())   # "\x03" is Ctrl-C
        asked += 1
else:
    os.kill(pid, signal.SIGKILL)
open('/tmp/tty' + sfx, 'wb').write(shown)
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
  printf 'CLIENT_SLUG=demo\nREGISTRY_HOST=registry.example/edtech\nDB_USER=app\nDB_NAME=app\nPUBLIC_API_URL=https://api.school.example\n' > /opt/app/.env
  # awkward on purpose: spaces, quotes, $$, a CR, a UTF-8 comment, a look-alike key and no newline at the end
  printf '# settings \xd8\xb9\nSECRET_KEY="a b$$c\\n"\nDEBUG=False\r\n\n  ODD = x # y\nXVSTREAM_API_KEY=no\n#VSTREAM_API_KEY=old\nVSTREAM_API_BASE=\nLAST=1' > $ENVF
  chmod 600 $ENVF; cp -p $ENVF /tmp/env.before; cp $ENVF /tmp/applied
  echo v1.5.0 > /opt/app/.deploy/current_version; rm -f /opt/app/.deploy/in_progress /opt/app/.deploy/video-install.pending
  rm -f /tmp/webhook-says /tmp/bad-lines /tmp/up-fails /tmp/worker-image /tmp/full* /tmp/kill-* /tmp/slow-up /tmp/up-started /opt/app/.deploy/video-install.* /opt/app/backend/.env.prod.* /etc/nginx/sites-available/*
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
for flag in --site --staff --library; do
  for bad in $'a.example\nDEBUG=True\nVSTREAM_API_BASE=https://evil.example' $'a.example\n' $'\na.example' $'a.example\r' $'a.example\t' $'a.example,\nb.example' $'a.example\e[2J'; do
    case $flag in --site) set -- --library $LIB --site "$bad" ;; --staff) set -- --library $LIB --site a.example --staff "$bad" ;; *) set -- --site a.example --library "$LIB${bad#a.example}" ;; esac
    reset; run '[]' "$@"
    is "a control character in $flag: refused first, nothing changed: $(printf %q "$bad")" "$rc $(field reason) $(same && echo same) $(ups) $(wc -c < /tmp/tty | tr -d ' ')" "2 usage same 0 0"
  done
done
# The last line of defence: without the checks of the arguments, write_env itself refuses the value.
sed -e 's/^for arg in .*//' -e 's/^hosts_ok() {.*/&\n  return 0/' $S > /tmp/unchecked.sh; cp "$(dirname "$S")/deploy.sh" /tmp/deploy.sh
reset; python3 /tmp/drive.py '["\n","\n"]' /tmp/unchecked.sh --library $LIB --site $'a.school.example\nDEBUG=True' --other-domain; rc=$?
is "write_env refuses a value with a line break by itself" "$rc $(field reason) $(same && echo same) $(ups)" "5 write_failed same 0"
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
is "after the rollback: owner and mode kept, no marker, and it is said" "$(meta) $(ls /opt/app/.deploy/video-install.pending 2>/dev/null) $(grep -c 'working values are back' /tmp/err)" "$(stat -c '%u:%g' /tmp/env.before) 600  1"
installed; touch /tmp/up-fails
run "[\"$AK2\n\",\"\n\"]" "${ARGS[@]}"; keep
is "the recreate and the rollback both fail: 21, the old file back, the marker kept" "$(summary) $(same && echo same) $(ls /opt/app/.deploy | grep -c pending)" "21 rollback_failed not_healthy true true 21 1110011 same 1"
rm -f /tmp/up-fails; run '["\n","\n"]' "${ARGS[@]}"; keep
is "the next run finishes a cut-off one: restarted with nothing typed, marker gone" "$(summary) $(ups) $(ls /opt/app/.deploy | grep -c pending)" "0 updated null true true 0 1110011 1 0"

# ── the wrong server ──
installed; run '[]' --library $LIB --site other.example; keep
is "a --site of another domain than the server's API: refused, nothing asked or changed, the server is named" \
  "$rc $(field reason) $(same && echo same) $(wc -c < /tmp/tty | tr -d ' ') $(grep -c 'client demo.*api.school.example' /tmp/err)" "6 other_domain same 0 2"
installed; run '[]' --library $LIB --site school.example,notschool.example
is "one host of the list on another domain: refused" "$rc $(field reason)" "6 other_domain"
installed; run '[]' --library $LIB --site school.example --staff dashboard.other.example
is "a --staff of another domain: refused" "$rc $(field reason)" "6 other_domain"
installed; run '["\n","\n"]' --library $LIB --site other.example --staff dashboard.other.example --other-domain
is "--other-domain: accepted" "$rc $(field status)" "0 updated"
run '["\n","\n"]' --library $LIB --site other.example --staff dashboard.other.example
is "the same foreign hosts again: already set, no flag needed" "$rc $(field status)" "0 unchanged"
installed; sed -i.bak 's/^PUBLIC_API_URL=.*//' /opt/app/.env; run '["\n","\n"]' --library $LIB --site other.example
is "no PUBLIC_API_URL: said, not refused" "$rc $(grep -c 'PUBLIC_API_URL is not set' /tmp/err)" "0 1"

# <what> | <the line in .env> | <--site> | <exit code and reason>
while IFS='|' read -r -u 3 what line site want; do
  installed; grep -v '^PUBLIC_API_URL=' /opt/app/.env > /tmp/dotenv; { cat /tmp/dotenv; printf '%b\n' "$line"; } > /opt/app/.env
  run '["\n","\n"]' --library $LIB --site "$site"
  is "PUBLIC_API_URL $what, --site $site: $want" "$rc $(field reason)" "$want"
done 3<<'EOF2'
in capitals|PUBLIC_API_URL=https://API.School.Example|b.example|6 other_domain
in capitals|PUBLIC_API_URL=https://API.School.Example|www.school.example|0 null
with a Windows line end|PUBLIC_API_URL=https://api.school.example\r|b.example|6 other_domain
with a Windows line end|PUBLIC_API_URL=https://api.school.example\r|school.example|0 null
with a comment|PUBLIC_API_URL=https://api.school.example # the API|b.example|6 other_domain
indented|  PUBLIC_API_URL=https://api.school.example|b.example|6 other_domain
exported and quoted|export PUBLIC_API_URL="https://api.school.example/"|b.example|6 other_domain
with a dot at the end|PUBLIC_API_URL=https://api.school.example.|school.example|0 null
under edu.eg|PUBLIC_API_URL=https://api.school.edu.eg|edu.eg|6 other_domain
under edu.eg|PUBLIC_API_URL=https://api.school.edu.eg|school.edu.eg|0 null
under a longer name|PUBLIC_API_URL=https://api.lms.school.example|school.example|0 null
that is no address|PUBLIC_API_URL=https://api_school!|school.example|4 config
EOF2

installed; { printf '\357\273\277PUBLIC_API_URL=https://api.school.example\n'; grep -v '^PUBLIC_API_URL=' /opt/app/.env; } > /tmp/dotenv; cat /tmp/dotenv > /opt/app/.env
run '["\n","\n"]' --library $LIB --site b.example
is "PUBLIC_API_URL on the first line after a byte order mark: a foreign --site is refused" "$rc $(field reason)" "6 other_domain"

# ── what the caller exported ──
installed
OLD=x NEW=x answer=x LINE=x REST=x VALUE=x GOOD=x OURS=x OTHERS=x back=x v=x k=x key=x WANT=x CUR=x first=x mine=x def=x \
  run "[\"$AK2\n\",\"$WS2\n\"]" "${ARGS[@]}"; keep
is "variables exported by the caller change nothing (their values are checked at the end)" "$rc $(field status)" "0 updated"

# ── Ctrl-C, Ctrl-\, Ctrl-Z and a lost session while the containers restart ──
for keys in $'\x03' $'\x03\x03\x03' $'\x1c' $'\x1a' hangup; do
  installed; touch /tmp/slow-up
  DRIVE_KEYS=$keys run "[\"$AK2\n\",\"\n\"]" "${ARGS[@]}"; keep
  is "$(printf %q "$keys") during the restart: good values stay, finished cleanly" \
    "$rc $(field status) $(ups) $(grep -cxF "VSTREAM_API_KEY=$AK2" /tmp/applied) $(ls /opt/app/.deploy | grep -c pending)" "0 updated 1 1 0"
done

# ── killed (SIGKILL) at any moment, then run again with Enter, Enter ──
installed; cp -p $ENVF /tmp/first.env
settled() {  # the end state is whole: the file is the old or the new one, the containers run it, nothing is left over
  { cmp -s $ENVF /tmp/first.env || { [ "$1" = good ] && cmp -s $ENVF /tmp/new.env; }; } && cmp -s $ENVF /tmp/applied \
    && [ "$(ls -A /opt/app/backend)" = .env.prod ] && [ "$(ls -A /opt/app/.deploy | sort | tr '\n' ' ')" = "current_version deploy.lock " ]
}
sed "s|^VSTREAM_API_KEY=.*|VSTREAM_API_KEY=$AK2|" /tmp/first.env > /tmp/new.env
for kind in good bad; do
  prepare() { installed; sed -i.bak 's/^HEALTH_TIMEOUT=.*/HEALTH_TIMEOUT=1/' /etc/edtech/deploy.conf; [ $kind = good ] || echo "VSTREAM_API_KEY=$AK2" > /tmp/bad-lines; }
  prepare; echo 0 > /tmp/kill-n; echo none > /tmp/kill-at; : > /tmp/points
  run "[\"$AK2\n\",\"\n\"]" "${ARGS[@]}"; total=$(cat /tmp/kill-n); cp /tmp/points /tmp/points.$kind
  is "$kind key, not killed: $total moments counted" "$rc $([ "$total" -ge 15 ] && echo enough) $(settled $kind && echo whole)" "$([ $kind = good ] && echo 0 || echo 20) enough whole"
  for at in $(seq 1 "$total"); do
    prepare; echo 0 > /tmp/kill-n; echo "$at" > /tmp/kill-at
    run "[\"$AK2\n\",\"\n\"]" "${ARGS[@]}"; killed=$rc; cat /tmp/out /tmp/err /tmp/tty >> /tmp/all.out
    rm -f /tmp/kill-at
    run '["\n","\n"]' "${ARGS[@]}"; keep
    is "$kind key, killed before $(sed -n "${at}p" /tmp/points.$kind | sed 's/\.[A-Za-z0-9]\{6\}$/.*/'): the next run settles it" \
      "$killed $([ $rc = 0 ] || [ "$kind $rc" = 'bad 20' ] && echo done) $(settled $kind && echo whole)" "137 done whole"
  done
done
# killed while it changes the library, then run again with Enter, Enter: refused (both secrets are needed), but no file
# with the new secrets stays; Enter, Enter for the library that is set settles it
NL2="[\"$AK2\n\",\"$WS2\n\"]"; OTHER_LIB=99999999-8888-4777-8666-555555555555
for at in $(seq 1 "$(grep -n -m 1 'mv .env.prod$' /tmp/points.good | cut -d: -f1)"); do
  prepare; echo 0 > /tmp/kill-n; echo "$at" > /tmp/kill-at
  run "$NL2" --library $OTHER_LIB --site school.example --replace-library; killed=$rc; rm -f /tmp/kill-at
  run '["\n","\n"]' --library $OTHER_LIB --site school.example --replace-library; keep
  is "another library, killed at moment $at, then Enter, Enter: refused, no new secret in a file" \
    "$killed $rc $(field reason) $(grep -rlF -e "$AK2" -e "$WS2" /opt/app | wc -l | tr -d ' ')" "137 2 new_secrets_needed 0"
done
at=$(grep -m 1 'docker up' /tmp/points.bad | cut -d' ' -f1)
prepare; echo 0 > /tmp/kill-n; echo "$at" > /tmp/kill-at; touch /tmp/kill-go-on
run "[\"$AK2\n\",\"\n\"]" "${ARGS[@]}"; rm -f /tmp/kill-at; sleep 1
is "killed during up, docker goes on: the bad key runs, the working values are kept (0600)" \
  "$rc $(grep -cxF "VSTREAM_API_KEY=$AK2" /tmp/applied) $(cmp -s /opt/app/.deploy/video-install.pending /tmp/first.env && echo kept) $(stat -c %a /opt/app/.deploy/video-install.pending)" "137 1 kept 600"
run '[]' --status
is "--status says that a run is unfinished" "$rc $(grep -c 'cut off or failed' /tmp/err)" "0 1"
printf 'EXTRA=1\n' >> $ENVF
run '["\n","\n"]' "${ARGS[@]}"; keep
is "a line added by hand in between stays; the seven go back" "$(field status) $rc $(cmp -s <(sort $ENVF) <({ cat /tmp/first.env; echo EXTRA=1; } | sort) && echo exact) $(cmp -s $ENVF /tmp/applied && echo applied)" "rolled_back 20 exact applied"

for typed in "[\"$AK2\n\",\"\n\"]" "[\"\n\",\"$WS2\n\"]"; do
  [ "$typed" != "[\"$AK2\n\",\"\n\"]" ] || { prepare; echo "VSTREAM_WEBHOOK_SECRET=$WS2" >> /tmp/bad-lines; }
  # the first run is killed at its up, the second (another bad value, no first health check) at its own
  echo 0 > /tmp/kill-n; echo none > /tmp/kill-at; : > /tmp/points; touch /tmp/kill-at-up
  run "$typed" "${ARGS[@]}"; rm -f /tmp/kill-at /tmp/kill-at-up
done
run '["\n","\n"]' "${ARGS[@]}"; keep
is "two runs killed one after the other: still back to the first working file" "$rc $(settled bad && echo whole)" "20 whole"

# ── a full disk ──
installed; echo video-install.new > /tmp/full; run "[\"$AK2\n\",\"\n\"]" "${ARGS[@]}"; keep
is "no room for the copy of the working values: 5, nothing changed" "$rc $(same && echo same) $(ups) $(ls /opt/app/.deploy | grep -c video)" "5 same 0 0"
installed; echo env.prod > /tmp/full; run "[\"$AK2\n\",\"\n\"]" "${ARGS[@]}"; keep
is "no room for the env file: 5, nothing changed, no marker" "$rc $(same && echo same) $(ups) $(ls /opt/app/.deploy | grep -c video)" "5 same 0 0"
installed; touch /tmp/full-after-up; echo "VSTREAM_API_KEY=$AK2" > /tmp/bad-lines
run "[\"$AK2\n\",\"\n\"]" "${ARGS[@]}"; keep
is "no room when going back: 21, the working values are kept" "$rc $(cmp -s /opt/app/.deploy/video-install.pending /tmp/env.before && echo kept)" "21 kept"
rm -f /tmp/full*; run '["\n","\n"]' "${ARGS[@]}"; keep
is "room again: the next run goes back to them" "$rc $(same && echo same) $(cmp -s $ENVF /tmp/applied && echo applied)" "20 same applied"
installed; echo 0 > /tmp/kill-n; grep -m 1 'docker up' /tmp/points.good | cut -d' ' -f1 > /tmp/kill-at
run "[\"$AK2\n\",\"\n\"]" "${ARGS[@]}"; rm -f /tmp/kill-at; echo env.prod > /tmp/full
run "[\"\n\",\"$WS2\n\"]" "${ARGS[@]}"; keep
is "a failed write after a cut-off run: 5, the marker stays" "$rc $(ls /opt/app/.deploy | grep -c pending)" "5 1"
rm -f /tmp/full*; run '["\n","\n"]' "${ARGS[@]}"; keep
is "so the next run still restarts, and the containers get the pending key" "$rc $(field restarted) $(grep -cxF "VSTREAM_API_KEY=$AK2" /tmp/applied)" "0 true 1"

# ── two runs at once ──
installed; touch /tmp/slow-up
DRIVE_SUFFIX=.a python3 /tmp/drive.py "[\"$AK2\n\",\"\n\"]" $S "${ARGS[@]}" & one=$!
DRIVE_SUFFIX=.b python3 /tmp/drive.py "[\"\n\",\"$WS2\n\"]" $S "${ARGS[@]}"; two=$?; wait $one; one=$?
is "two runs at once: one after the other, both values in the file and in the containers" \
  "$one $two $(grep -cxF -e "VSTREAM_API_KEY=$AK2" -e "VSTREAM_WEBHOOK_SECRET=$WS2" /tmp/applied) $(cmp -s $ENVF /tmp/applied && echo applied) $(ls -A /opt/app/.deploy | grep -c video)" "0 0 2 applied 0"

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
installed; sed 's/LOCK_WAIT=120/LOCK_WAIT=1/' $S > /tmp/quick.sh; cp "$(dirname "$S")/deploy.sh" /tmp/deploy.sh
flock -o /opt/app/.deploy/deploy.lock sleep 20 & sleep 1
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

# ── the control panel: set and show, no terminal, one line on stdin ──
mkdir -p /usr/local/lib/edtech; cp "$(dirname "$S")/deploy.sh" /usr/local/lib/edtech/deploy.sh
RID=00000000-0000-4000-8000-0000000000aa
shopt -s lastpipe   # `… | panel` runs here, so that rc is kept
HEAD='{"schema":"edtech-video-install/1","request_id":"'$RID'","client":"demo"'
# req <library> <replace> <site> <staff> <api key> <webhook secret> [<signing id> <signing secret>, as JSON]
req() { printf '%s,"library":"%s","replace_library":%s,"site":"%s","staff":"%s","api_key":"%s","webhook_secret":"%s","signing_key_id":%s,"signing_secret":%s}\n' "$HEAD" "$1" "$2" "$3" "$4" "$5" "$6" "${7:-null}" "${8:-null}"; }
good() { req $LIB false school.example,www.school.example dashboard.school.example "${1:-$AK}" "${2:-$WS}" "${3:-null}" "${4:-null}"; }
# panel <set|show> : stdin is the request; run as edtech-ops's sudo runs it, in its own session, without a terminal
panel() { SUDO_USER=edtech-ops setsid -w bash /dev/fd/8 "$@" > /tmp/out 2> /tmp/err 8< $S; rc=$?; cat /tmp/out /tmp/err >> /tmp/all.out; }
psum() { echo "$rc $(field action) $(field request_id) $(field status) $(field reason) $(field exit_code) $(field restarted) $(field webhook_check)"; }
print_of() { python3 -c 'import hmac,sys; print(hmac.new(sys.argv[1].encode(), f"edtech-video/1:{sys.argv[2]}:{sys.argv[3]}".encode(), "sha256").hexdigest()[:16])' "$@"; }
prints() { python3 -c 'import json; print(*json.load(open("/tmp/out"))["fingerprints"].values())'; }
PRINTS="$(print_of $LIB api_key "$AK") $(print_of $LIB webhook_secret "$WS")"

reset; echo ok > /tmp/webhook-says; good | panel set
is "panel set, first time: updated and restarted, the webhook check ok" "$(psum) $(field ready) $(sets)" "0 set $RID updated null 0 true ok true 1110011"
is "panel set: one line; library, site and staff in force; the fingerprints as the panel works them out" \
  "$(wc -l < /tmp/out | tr -d ' ') $(field library) $(field site) $(field staff) $(prints)" "1 $LIB school.example,www.school.example dashboard.school.example $PRINTS None None"
{ cat /tmp/env.before; printf '\nVSTREAM_API_KEY=%s\nVSTREAM_LIBRARY_UUID=%s\nVSTREAM_WEBHOOK_SECRET=%s\nVSTREAM_ALLOWED_DOMAIN=school.example,www.school.example\nVSTREAM_STAFF_DOMAIN=dashboard.school.example\n' $AK $LIB $WS; } > /tmp/want
is "panel set: the env file as a person's run writes it, owner kept, 0600" "$(cmp -s $ENVF /tmp/want && echo exact) $(meta)" "exact $(stat -c '%u:%g' /tmp/env.before) 600"
is "panel set: the check goes to this server's public address, after the restart" "$(grep -c 'exec -T django python manage.py vstream_webhook_check --address https://api.school.example$' /tmp/docker.log) $(tail -n 1 /tmp/docker.log | grep -c webhook_check)" "1 1"
cp -p $ENVF /tmp/env.before; : > /tmp/ups; echo failed > /tmp/webhook-says; good | panel set
is "panel set, the same again: unchanged, no restart; a failed webhook check changes no exit code" "$(psum) $(same && echo same) $(ups)" "0 set $RID unchanged null 0 false failed same 0"
rm -f /tmp/webhook-says; good | panel set
is "panel set: an image without the check command: not_run" "$(psum)" "0 set $RID unchanged null 0 false not_run"
good "$AK" "$WS" "\"$KID\"" "\"$SS\"" | panel set
is "panel set with a signing pair: all seven set, its fingerprints too (an id under 16 characters would have none)" "$(psum) $(sets) $(prints)" \
  "0 set $RID updated null 0 true not_run 1111111 $PRINTS $(print_of $LIB signing_key_id "$KID") $(print_of $LIB signing_secret "$SS")"
good "$AK2" | panel set
is "panel set without a pair: the pair set before is kept" "$rc $(sets) $(grep -cxF -e "VSTREAM_SIGNING_KEY_ID=$KID" -e "VSTREAM_API_KEY=$AK2" $ENVF)" "0 1111111 2"

cp -p $ENVF /tmp/env.before; : > /tmp/docker.log; echo "$HEAD}" | panel show
is "panel show: the same answer, nothing changed or run" "$(psum) $(sets) $(field library) $(same && echo same) $(wc -l < /tmp/docker.log | tr -d ' ')" "0 show $RID ok null 0 false not_run 1111111 $LIB same 0"
reset; printf 'VSTREAM_API_KEY=short\nVSTREAM_LIBRARY_UUID=%s\nVSTREAM_WEBHOOK_SECRET=%s\nVSTREAM_ALLOWED_DOMAIN=a"b\nVSTREAM_STAFF_DOMAIN=\n' $LIB "$WS" > /tmp/more; { echo; cat /tmp/more; } >> $ENVF; echo "$HEAD}" | panel show
is "panel show: a short value has no fingerprint, a host list edited by hand is null, the line stays JSON" "$rc $(field site) $(field staff) $(field warning) $(prints)" "0 null null staff_domain_missing None $(print_of $LIB webhook_secret "$WS") None None"
installed; sed -i.bak "s/^VSTREAM_LIBRARY_UUID=.*/VSTREAM_LIBRARY_UUID=x/" $ENVF; echo "$HEAD}" | panel show
is "panel show: no valid library, so no fingerprint" "$rc $(field library) $(prints)" "0 null None None None None"

# refused requests: nothing read, nothing changed, nothing asked of docker
refused() { is "panel $1: $2" "$rc $(field status) $(field reason) $(field set) $(field fingerprints) $(field ready) $(same && echo same) $(ups) $(wc -l < /tmp/docker.log | tr -d ' ')" "2 refused ${3:-bad_input} null null null same 0 0"; }
long=$(printf 'a%.0s' $(seq 1 513))
installed
while IFS= read -r -u 3 what && IFS= read -r -u 3 edit; do
  good | sed -E "$edit" | panel set; refused set "$what"
done 3<<EOF2
another schema
s#install/1#install/2#
the keys in another order
s#("site":"[^"]*"),("staff":"[^"]*")#\2,\1#
a key left out
s#,"staff":"[^"]*"##
an extra key
s#\}\$#,"other_domain":true}#
the same key twice
s#("library":"[^"]*")#\1,\1#
a space between the keys
s#,"site"#, "site"#
a space at the end
s#\$# #
a Windows line end
s#\$#$(printf '\r')#
an escape in a value
s#"site":"school#"site":"\\\\u0073chool#
a uuid in capitals
s#aa","client#AA","client#
replace_library as text
s#:false#:"false"#
a list for site
s#"site":"[^"]*"#"site":["school.example"]#
an empty staff
s#"staff":"[^"]*"#"staff":""#
a host with https://
s#"site":"#"site":"https://#
two commas in the hosts
s#example,www#example,,www#
a port over 65535
s#"site":"school.example#"site":"school.example:65536#
the API key null
s#"api_key":"[^"]*"#"api_key":null#
a key of 15 characters
s#"api_key":"[^"]*"#"api_key":"123456789012345"#
a key of 513 characters
s#"api_key":"[^"]*"#"api_key":"$long"#
a dollar in a secret
s#whsec_#whsec_\$HOME#
a tab in a secret
s#whsec_#whsec_$(printf '\t')#
a signing id without its secret
s#"signing_key_id":null#"signing_key_id":"$KID"#
a signing secret without its id
s#"signing_secret":null#"signing_secret":"$SS"#
EOF2
{ good; good; } | panel set; refused set "a second line"
{ good; echo; } | panel set; refused set "an empty second line"
{ good | tr -d '\n'; printf '\0\n'; } | panel set; refused set "a NUL byte"
panel set < /dev/null; refused set "no input"
{ good | tr -d '\n'; head -c 5000 /dev/zero | tr '\0' ' '; echo; } | panel set; refused set "too long"
good | panel show; refused show "the request of set"
{ printf '%s}' "$HEAD"; head -c 300 /dev/zero | tr '\0' ' '; echo; } | panel show; refused show "too long"
echo "$HEAD}" | panel set; refused set "the request of show"
for v in set show; do
  if [ $v = set ]; then good; else echo "$HEAD}"; fi | sed 's/"client":"demo"/"client":"demo-two"/' | panel $v; refused $v "another client's slug" wrong_client
done
installed; mv $ENVF /tmp/real.env; good | sed 's/"client":"demo"/"client":"other"/' | panel set
is "panel set: another client's slug is refused before the env file is looked at" "$rc $(field reason)" "2 wrong_client"; mv /tmp/real.env $ENVF
installed; good | panel set --other-domain; is "panel set with a second argument: refused" "$rc $(same && echo same) $(ups)" "2 same 0"
good | panel --status; is "the automation user gets no other form: --status is refused" "$rc $(field reason)" "4 not_root"
panel "${ARGS[@]}" < /dev/null; is "the automation user gets no other form: the typed one is refused" "$rc $(field reason) $(same && echo same)" "4 not_root same"

# the same guards, lock and way back as for a person
installed; req $LIB2 false school.example dashboard.school.example "$AK2" "$WS2" | panel set
is "panel set, another library: refused (6), nothing changed, the values in force are told" "$rc $(field reason) $(field library) $(sets) $(same && echo same) $(ups)" "6 library_differs $LIB 1110011 same 0"
req $LIB2 true school.example dashboard.school.example "$AK2" "$WS2" | panel set
is "panel set, another library on purpose: changed" "$rc $(field status) $(field library)" "0 updated $LIB2"
installed; printf 'VSTREAM_SIGNING_KEY_ID=%s\nVSTREAM_SIGNING_SECRET=%s\n' "$KID" "$SS" >> $ENVF; cp -p $ENVF /tmp/env.before; cp $ENVF /tmp/applied
req $LIB2 true school.example dashboard.school.example "$AK2" "$WS2" | panel set
is "panel set, another library while the old one's signing pair is set: a new pair is needed" "$rc $(field reason) $(same && echo same) $(ups)" "2 new_secrets_needed same 0"
req $LIB2 true school.example dashboard.school.example "$AK2" "$WS2" '"vskid_NEWNEWNEWNEW"' '"vss_NEWNEWNEWNEWNEW"' | panel set
is "panel set, another library with a new pair: changed" "$rc $(field status) $(sets) $(grep -c '^VSTREAM_SIGNING_KEY_ID=vskid_NEWNEWNEWNEW$' $ENVF)" "0 updated 1111111 1"
for hosts in "school.example,evil.example dashboard.school.example" "school.example dashboard.evil.example"; do
  installed; req $LIB false ${hosts% *} ${hosts#* } "$AK2" "$WS2" | panel set
  is "panel set, a host of another domain: refused (6): $hosts" "$rc $(field reason) $(same && echo same)" "6 other_domain same"
done
installed; grep -v '^PUBLIC_API_URL=' /opt/app/.env > /tmp/dotenv; cat /tmp/dotenv > /opt/app/.env; good "$AK2" | panel set
is "panel set, no PUBLIC_API_URL to compare with: refused, not only said" "$rc $(field reason) $(same && echo same)" "4 config same"
installed; echo ok > /tmp/webhook-says; echo "VSTREAM_API_KEY=$AK2" > /tmp/bad-lines; good "$AK2" | panel set
is "panel set, not healthy with the new key: rolled back (20), no webhook check, the old fingerprints" "$(psum) $(same && echo same) $(prints)" "20 set $RID rolled_back not_healthy 20 true not_run same $PRINTS None None"
installed; touch /tmp/up-fails; good "$AK2" | panel set; rm -f /tmp/up-fails
is "panel set, going back fails too: 21, the marker kept" "$rc $(field status) $(ls /opt/app/.deploy | grep -c pending)" "21 rollback_failed 1"
echo "$HEAD}" | panel show; is "panel show: says on stderr that a run is unfinished" "$rc $(grep -c 'cut off or failed' /tmp/err)" "0 1"
good | panel set; is "panel set again finishes it" "$rc $(field status) $(ls /opt/app/.deploy | grep -c pending)" "0 updated 0"
installed; flock -o /opt/app/.deploy/deploy.lock sleep 30 & sleep 1; t=$(date +%s); good "$AK2" | panel set; t=$(($(date +%s) - t)); kill %1 2> /dev/null; wait 2> /dev/null
is "panel set, a deploy holds the lock: busy (3) after about 10 s, nothing changed" "$rc $(field status) $(field reason) $(same && echo same) $([ $t -ge 9 ] && [ $t -le 20 ] && echo short)" "3 busy deploy_running same short"
installed; touch /tmp/slow-up; good "$AK2" > /tmp/request; { bash -c 'SUDO_USER=edtech-ops exec setsid -w bash /dev/fd/8 set 8< '"$S"' < /tmp/request 2> /dev/null' | true; }; rm -f /tmp/request
for _ in $(seq 1 40); do [ -e /opt/app/.deploy/video-install.pending ] || [ "$(ups)" = 0 ] || break; sleep 0.5; done
is "panel set, the connection is lost at once: the work is finished on the server" "$(ups) $(grep -cxF "VSTREAM_API_KEY=$AK2" /tmp/applied) $(ls /opt/app/.deploy | grep -c pending)" "1 1 0"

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
