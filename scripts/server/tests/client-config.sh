#!/usr/bin/env bash
# client-config.sh (the payment and contact details, for the control panel) in throwaway containers of the backend's base image, with a
# fake `docker` that keeps the state of the containers and answers `client_config_edit` with the app's own code
# (backend/core/client_config_edit.py). Five parts, each in its own container, at the same time; needs Docker.
#
#   scripts/server/tests/client-config.sh
#
# Proves: a request that is not exactly the contract's line changes nothing; another client's slug is refused before the app is
# asked; show changes nothing; set changes only the two blocks (owner and mode kept), recreates only django and worker on the
# same version, and tells the new values; the same values restart nothing; a file changed meanwhile, a held lock, an unfinished
# deploy and an unhealthy stack change nothing; not healthy: the old file comes back (20), or a human is called (21); a run killed
# at any moment is finished by the next one; a full disk loses nothing; a lost connection does not stop the work; no value is in
# stderr or a log.
set -uo pipefail
ROOT=$(cd "$(dirname "$0")/../../.." && pwd)
INNER_FILE=$(mktemp "${TMPDIR:-/tmp}/client-config-inner.XXXXXX")
cat > "$INNER_FILE" <<'INNER'
PART=$1; FROM=${2:-1}   # FROM: the moments 1, 3, 5... or 2, 4, 6...
set -uo pipefail
shopt -s lastpipe   # `... | run set` runs in this shell, so its result and the failures counted here are not lost
S=/repo/scripts/server/client-config.sh; F=/opt/app/client-config.json; D=/opt/app/.deploy; FAILS=0
is() { if [ "$2" = "$3" ]; then echo "PASS  $1"; else echo "FAIL  $1 (got '$2', want '$3')"; FAILS=$((FAILS + 1)); fi; }
for need in python3 flock setsid sha256sum; do command -v $need > /dev/null || { echo "FAIL  $need is missing in this image"; exit 1; }; done
mkdir -p /etc/edtech /opt/app/.deploy /usr/local/lib/edtech; cp /repo/scripts/server/deploy.sh /usr/local/lib/edtech/
cat > /tmp/edit.py <<'EOF2'
import sys
sys.path.insert(0, '/repo/backend')
from core import client_config_edit as c
print('\n'.join(['a line of a library, to be ignored', *c.answer(sys.argv[1], sys.stdin.buffer.read(), 2)]))
EOF2
# The fake docker: a recreate "applies" the file as it is then; the backend is unhealthy while the applied file has the text of /tmp/bad.
cat > /usr/local/bin/docker <<'EOF2'
#!/bin/bash
hit() { [ ! -e /tmp/kill-at ] || bash /tmp/point.sh "docker $1" || exit 137; }
echo "${PLATFORM_VERSION:-} $*" >> /tmp/docker.log; { env; echo "$*"; } >> /tmp/seen
case "$1 ${2:-}" in "image inspect") case ${!#} in *backend:v1.5.0) echo sha256:b ;; *frontend-demo:v1.5.0) echo sha256:f ;; *) echo sha256:d ;; esac; exit ;; esac
if [ "$1" = inspect ]; then
  case ${!#} in
    django) h=healthy; [ ! -s /tmp/bad ] || ! grep -qFf /tmp/bad /tmp/applied || h=unhealthy; echo "django running $h sha256:b" ;;
    worker) echo "worker running healthy sha256:b" ;; frontend) echo "frontend running healthy sha256:f" ;; *) echo "dashboard running healthy sha256:d" ;;
  esac; exit
fi
case "$*" in
  *" up -d "*) hit up; [ ! -e /tmp/up-fails ] || exit 1; [ ! -e /tmp/slow ] || sleep 2; cp /opt/app/client-config.json /tmp/applied; echo up >> /tmp/ups ;;
  *" exec -T django sh -c "*) [ ! -e /tmp/no-app ] || exit 1; if [ -e /tmp/old-release ]; then echo no; else echo yes; fi ;;
  *" ps -a -q") printf 'django\nworker\nfrontend\ndashboard\n' ;;
  *"healthcheck.py --show"*) echo '{"status": "ok", "version": "v1.5.0"}' ;;
  *" client_config_edit "*) hit edit; [ ! -e /tmp/no-app ] && [ ! -e /tmp/old-release ] || exit 1; exec python3 /tmp/edit.py "${!#}" ;;
esac
EOF2
printf '#!/bin/bash\necho "$*" >> /tmp/syslog\n' > /usr/local/bin/logger
cat > /tmp/point.sh <<'EOF2'
n=$(($(cat /tmp/kill-n) + 1)); echo $n > /tmp/kill-n
[ "$n" != "$(cat /tmp/kill-at)" ] || { touch /tmp/killed; kill -9 "$(cat /tmp/pid)"; exit 1; }
EOF2
# Every command with which the script changes something, counted; and a full disk: a temporary file whose name has the
# text in /tmp/full cannot be written.
for c in mktemp mv rm sync chown chmod; do cat > /usr/local/bin/$c <<'EOF2'
#!/bin/bash
c=${0##*/}
[ ! -e /tmp/kill-at ] || bash /tmp/point.sh "$c" || exit 137
if [ $c = mktemp ] && [ -e /tmp/full ] && [[ $* == *"$(cat /tmp/full)"* ]]; then ln -sfn /dev/full /tmp/full-file; echo /tmp/full-file; exit; fi
PATH=/usr/sbin:/usr/bin:/sbin:/bin exec $c "$@"
EOF2
done
printf '#!/bin/bash\n[ "$1" != 3 ] || set -- 0.3   # the pause of the health check, shortened\nexec /bin/sleep "$@"\n' > /usr/local/bin/sleep
/bin/chmod 755 /usr/local/bin/{docker,logger,mktemp,mv,rm,sync,chown,chmod,sleep}
rm() { /bin/rm "$@"; }; mv() { /bin/mv "$@"; }; chmod() { /bin/chmod "$@"; }; chown() { /bin/chown "$@"; }   # this test's own calls are not counted

ID=00000000-0000-4000-8000-000000000001
HEAD='{"schema":"edtech-client-config/1","request_id":"'$ID'","client":"demo"'
NOPAY='"payment":{"instapay":null,"wallet":null,"instructions":null}'
NOCON='"contact":{"phone":null,"whatsapp":null,"email":null,"address":null,"address_en":null}'
ARCON='"contact":{"phone":"٠١٠١٢٣٤٥٦٧٨","whatsapp":null,"email":null,"address":null,"address_en":null}'
PAY='"payment":{"instapay":"PAYsecret@x","wallet":"01012345678","instructions":"حوّل\nثم \"أرسل\" C:\\ {"}'
CON='"contact":{"phone":"+20 101 234 5678","whatsapp":"","email":"a@b.eg","address":"شارع","address_en":null}'
now() { sha256sum $F | cut -d' ' -f1; }
req() { printf '%s,"expect_sha256":"%s",%s,%s}\n' "$HEAD" "${3:-$(now)}" "${1:-$PAY}" "${2:-$CON}"; }
# run <args...> : as sudo runs a script pinned by sha256: on a descriptor, not by its name
run() { SUDO_USER=edtech-ops bash -c 'echo $$ > /tmp/pid; exec bash /dev/fd/8 "$@" 8< '$S x "$@" > /tmp/out 2> /tmp/err; rc=$?; cat /tmp/err >> /tmp/all.err; }
f() { python3 -c 'import json,sys
v=json.loads(open("/tmp/out").read().splitlines()[-1])
for k in sys.argv[1].split("."): v=v[k]
print(v if isinstance(v,str) else json.dumps(v,ensure_ascii=False))' "$1"; }
same() { cmp -s $F /tmp/before; }
sum() { echo "$rc $(f status) $(f reason) $(f field) $(f restarted) $(f exit_code) $(same && echo same || echo other) $(wc -l < /tmp/ups)"; }
clean() { ls -A /opt/app /opt/app/.deploy | grep -cE 'client-config\.(json\.|pending)'; }
reset() {
  printf 'APP_DIR=/opt/app\nBACKUP_DIR=/opt/app/backups\nHEALTH_TIMEOUT=1\n' > /etc/edtech/deploy.conf
  printf 'CLIENT_SLUG=demo\nREGISTRY_HOST=registry.example/edtech\nDB_USER=app\nDB_NAME=app\n' > /opt/app/.env
  rm -f /opt/app/.deploy/* /opt/app/client-config.json.* /tmp/bad /tmp/up-fails /tmp/no-app /tmp/old-release /tmp/full /tmp/kill-at /tmp/kill-n /tmp/killed /tmp/slow
  echo v1.5.0 > $D/current_version
  printf '{\n  "flags": {"ui_v2": true,   "cart": false},\n  "settings": {"brand_name": "\\u0643 ك", "payment": {"wallet": "OLDsecret"}}\n}' > $F
  chown 1000:0 $F; chmod 644 $F; cp -p $F /tmp/before; cp $F /tmp/applied; : > /tmp/ups; : > /tmp/docker.log
}
: > /tmp/all.err; : > /tmp/syslog; : > /tmp/seen

if [ "$PART" = rules ]; then
# ── requests ──
bad() { reset; run "$1"; is "refused, nothing changed: $2" "$(sum) $(grep -c client_config_edit /tmp/docker.log)" "2 refused bad_input null false 2 same 0 0"; }
echo '' | bad show "an empty line"
echo "$HEAD" | bad show "no end"
echo "$HEAD,\"x\":1}" | bad show "another key"
req | bad show "a set for show"
echo "$HEAD}" | bad set "a show for set"
{ echo "$HEAD}"; echo x; } | bad show "two lines"
{ printf '%s' "$HEAD"; printf '%300s' ''; echo '}'; } | bad show "too long for show"
{ req | tr -d '\n'; printf '%8200s\n' ''; } | bad set "too long for set"
echo "$HEAD}" | sed s/demo/DEMO/ | bad show "not a slug"
bad show "nothing on stdin" < /dev/null
reset; { printf '%s' "$HEAD,\"expect_sha256\":\"$(now)\",\"payment\":{\"instapay\":null,\"wallet\":\"0100"; printf '\0'; printf '%s\n' "999\",\"instructions\":null},$NOCON}"; } | run set
is "a NUL inside a number: refused, not dropped" "$(sum)" "2 refused bad_input null false 2 same 0"
for a in "" x "show x" --show; do
  # shellcheck disable=SC2086
  reset; echo "$HEAD}" | run $a; is "argument '$a': usage" "$rc $(f reason) $(f request_id)" "2 usage null"
done
reset; echo "$HEAD}" | sed s/demo/other/ | run show
is "another client: refused before the app is asked" "$rc $(f reason) $(f request_id) $(wc -l < /tmp/docker.log)" "2 wrong_client $ID 0"
reset; req "$NOPAY" "$ARCON" | run set
is "a value the app refuses names its field; the old values are told" "$(sum) $(f payment.wallet)" "2 refused arabic_digits contact.phone false 2 same 0 OLDsecret"
reset; req '"payment":{"wallet":"1"}' | run set
is "a missing key: refused" "$(sum)" "2 refused bad_input null false 2 same 0"

# ── show ──
reset; touch $D/in_progress; echo "$HEAD}" | run show
is "show: the values, the file's sha256, the open exams; nothing changed" "$(sum) $(f payment.wallet) $(f contact.phone) $(f sha256) $(f open_timed_exams) $(f request_id)" \
  "0 ok null null false 0 same 0 OLDsecret null $(now) 2 $ID"
is "show: one line, only the app was asked" "$(wc -l < /tmp/out) $(wc -l < /tmp/docker.log)" "1 1"
printf '%s}' "$HEAD" | run show; is "show: without a line break at the end" "$rc" "0"
reset; echo '{' > $F; echo "$HEAD}" | run show; is "show: a broken file" "$rc $(f reason) $(f payment)" "4 config null"
reset; touch /tmp/no-app; echo "$HEAD}" | run show; is "show: the app does not answer" "$rc $(f status) $(f reason)" "4 failed config"
for action in show set; do
  reset; touch /tmp/old-release; if [ $action = show ]; then echo "$HEAD}"; else req; fi | run $action
  is "$action: the running release does not have the command" "$(sum)" "4 failed release_too_old null false 4 same 0"
done
reset; echo CLIENT_CONFIG_FILE=/x.json >> /opt/app/.env; echo "$HEAD}" | run show; is "another file in .env: refused" "$rc $(f reason)" "4 config"
reset; mv $F /tmp/elsewhere; ln -s /tmp/elsewhere $F; echo "$HEAD}" | run show; is "a link in its place: refused" "$rc $(f reason)" "4 config"; rm -f /opt/app/client-config.json

# ── set ──
reset; req | run set
is "set: updated, restarted once, nothing left over" "$(sum) $(clean)" "0 updated null null true 0 other 1 0"
is "set: the values and the sha256 of the new file are told" "$(f payment.instapay)|$(f contact.phone)|$(f contact.whatsapp)|$(f contact.address_en)|$(f sha256)" "PAYsecret@x|+20 101 234 5678||null|$(now)"
is "set: the other bytes, the owner and the mode stay" "$(cmp -s <(head -n 2 $F) <(head -n 2 /tmp/before) && echo same) $(grep -cF '"brand_name": "\u0643 ك"' $F) $(stat -c '%u:%g %a' $F)" "same 1 1000:0 644"
is "set: only django and worker, same version, no pull" "$(grep ' up ' /tmp/docker.log | sed 's/ compose .*yml / /')" "v1.5.0 up -d --no-deps --no-build --pull never --force-recreate django worker"
cp -p $F /tmp/before; : > /tmp/ups; req | run set
is "the same again: unchanged, no restart" "$(sum) $(f payment.wallet)" "0 unchanged null null false 0 same 0 01012345678"
req "$NOPAY" "$NOCON" | run set; is "all null: both blocks go" "$rc $(f status) $(grep -c 'payment\|contact' $F)" "0 updated 0"
reset; req "" "" "$(printf '%064d' 0)" | run set
is "changed meanwhile: refused (6)" "$(sum) $(f sha256)" "6 refused changed_meanwhile null false 6 same 0 $(now)"
reset; touch $D/in_progress; req | run set; is "an unfinished deploy: refused" "$(sum)" "4 failed unfinished_deploy null false 4 same 0"
reset; echo OLDsecret > /tmp/bad; req | run set; is "not healthy before: refused" "$(sum)" "4 failed not_healthy_before null false 4 same 0"
reset; flock -o $D/deploy.lock sleep 14 & sleep .5; req | run set
is "a deploy holds the lock: busy (3)" "$(sum)" "3 busy deploy_running null false 3 same 0"
kill %1 2> /dev/null; wait 2> /dev/null

# ── the way back ──
reset; echo PAYsecret > /tmp/bad; req | run set
is "not healthy: the old file is back (20), its values are told" "$(sum) $(f payment.wallet) $(clean) $(stat -c '%u:%g %a' $F)" "20 rolled_back not_healthy null true 20 same 2 OLDsecret 0 1000:0 644"
reset; touch /tmp/up-fails; req | run set
is "going back fails too: 21, the old file kept" "$(sum) $(f payment) $(cmp -s $D/client-config.pending /tmp/before && echo kept)" "21 rollback_failed not_healthy null true 21 same 0 null kept"
echo "$HEAD}" | run show; is "show says that a run is unfinished" "$rc $(f status) $(f reason)" "0 ok unfinished_change"
rm -f /tmp/up-fails; req | run set; is "set again finishes it" "$rc $(f status) $(clean)" "0 updated 0"
reset; req | run set; cp -p $F /tmp/new; reset; cp -p $F $D/client-config.pending; cp -p /tmp/new $F; cp $F /tmp/applied; now > $D/client-config.pending.new
echo "$HEAD}" | run show; is "cut off after the restart, before it was healthy: show still says unfinished" "$rc $(f status) $(f reason) $(f payment.instapay)" "0 ok unfinished_change PAYsecret@x"
req | run set; is "then the same values: updated and restarted, not unchanged" "$rc $(f status) $(f restarted) $(wc -l < /tmp/ups) $(clean)" "0 updated true 1 0"
echo "$HEAD}" | run show; is "and show no longer says it" "$rc $(f status) $(f reason)" "0 ok null"
reset; touch /tmp/up-fails; req | run set; rm -f /tmp/up-fails; echo ' ' >> $F; req | run set
is "edited by hand after a cut-off run: a human decides" "$rc $(f reason) $(clean)" "4 config 2"
reset; cp -p $F $D/client-config.pending; sed 's/OLDsecret/BROKEN/' /tmp/before > $F; now > $D/client-config.pending.new; touch /tmp/no-app; req | run set
is "a cut-off run and no answer from the app: the working file first" "$(sum) $(clean)" "20 rolled_back not_healthy null true 20 same 1 0"
reset; cp -p $F $D/client-config.pending; sed 's/OLDsecret/NEWvalue/' /tmp/before > $F; cp -p $F /tmp/before; now > $D/client-config.pending.new; touch /tmp/old-release; req | run set
is "a cut-off run, then an older release runs: nothing is put back, nothing restarts" "$(sum) $(clean)" "4 failed release_too_old null false 4 same 0 2"
rm -f /tmp/old-release; req | run set; is "and on the newer release again the next one finishes it" "$rc $(f status) $(clean)" "0 updated 0"
reset; cp -p $F $D/client-config.pending; flock -o $D/deploy.lock sleep 5 & sleep .5; echo "$HEAD}" | run show
is "show while a set is at work: busy, not unfinished" "$rc $(f status) $(f reason) $(f payment)" "3 busy deploy_running null"
kill %1 2> /dev/null; wait 2> /dev/null; echo "$HEAD}" | run show; is "show after a cut-off one: unfinished" "$rc $(f status) $(f reason)" "0 ok unfinished_change"
reset; flock -o $D/deploy.lock sleep 5 & sleep .5; echo "$HEAD}" | run show
is "show while a set is at work that has not written yet: busy, never the old values as if it were over" "$rc $(f status) $(f reason) $(f payment) $(f sha256)" "3 busy deploy_running null null"
kill %1 2> /dev/null; wait 2> /dev/null
for what in client-config.pending client-config.json; do
  reset; echo $what > /tmp/full; req | run set; is "a full disk ($what): nothing changed" "$(sum) $(clean)" "5 failed write_failed null false 5 same 0 0"
done

reset; touch /tmp/slow; req > /tmp/req; { SUDO_USER=edtech-ops setsid -w bash $S set < /tmp/req 2> /dev/null | true; }
for _ in $(seq 20); do [ "$(wc -l < /tmp/ups)" = 1 ] && [ "$(clean)" = 0 ] && break; sleep .5; done
is "the connection is lost at once: the work is finished" "$(wc -l < /tmp/ups) $(clean) $(cmp -s $F /tmp/applied && echo applied)" "1 0 applied"
fi

# ── killed at every moment ──
moment() { reset; echo 0 > /tmp/kill-n; echo $k > /tmp/kill-at; req > /tmp/req; run set < /tmp/req 2> /dev/null; rm -f /tmp/kill-at; [ -e /tmp/killed ]; }
if [ "$PART" = killed ]; then
k=$FROM; wrong=""; tried=0
while [ $k -lt 80 ] && moment; do
  tried=$((tried + 1)); python3 -c 'import json; json.load(open("/opt/app/client-config.json"))' || wrong+=" $k:torn"
  req | run set
  [ "$rc $(clean) $(f payment.instapay) $(cmp -s $F /tmp/applied && echo applied)" = "0 0 PAYsecret@x applied" ] || wrong+=" $k:$rc:$(f reason)"
  k=$((k + 2))
done
is "killed at each of $tried moments, every second one from $FROM on: the file is always whole and the next run finishes" "$wrong" ""
is "that were more than five moments" "$([ $tried -gt 5 ] && echo yes)" "yes"
fi
if [ "$PART" = killed-then-unhealthy ]; then
k=$FROM; wrong=""; tried=0
while [ $k -lt 80 ] && moment; do
  if [ "$(clean)" != 0 ] || same; then   # else it was killed after its work was done
    tried=$((tried + 1)); echo PAYsecret > /tmp/bad; req | run set
    same && [ "$(clean)" = 0 ] && cmp -s $F /tmp/applied || wrong+=" $k:$rc:$(f reason)"
  fi
  k=$((k + 2))
done
is "killed at any of $tried moments, every second one from $FROM on, then not healthy: always back to the old file" "$wrong" ""
is "that were more than five moments" "$([ $tried -gt 5 ] && echo yes)" "yes"
fi

is "no value in stderr, the log, a command line or an environment" \
  "$([ -s /tmp/all.err ] && [ -s /tmp/syslog ] && [ -s /tmp/seen ] && cat /tmp/all.err /tmp/syslog /tmp/seen | grep -cE 'PAYsecret|OLDsecret|01012345678|a@b\.eg')" "0"
echo "failures: $FAILS"
[ $FAILS -eq 0 ]
INNER
IMAGE=python:3.13-slim   # docker/backend/Dockerfile.prod
docker image inspect "$IMAGE" > /dev/null 2>&1 || "$ROOT/scripts/hub-pull.sh" "$IMAGE" || exit 1
parts=(rules "killed 1" "killed 2" "killed-then-unhealthy 1" "killed-then-unhealthy 2"); pids=(); rc=0
for part in "${parts[@]}"; do
  # shellcheck disable=SC2086  # a part is a name and a number
  docker run --rm -v "$ROOT:/repo:ro" -v "$INNER_FILE:/inner.sh:ro" -e PYTHONDONTWRITEBYTECODE=1 "$IMAGE" bash /inner.sh $part > "$INNER_FILE.${part// /-}" 2>&1 &
  pids+=($!)
done
for i in "${!parts[@]}"; do
  wait "${pids[$i]}" || { rc=1; echo "part ${parts[$i]}: failed"; }
  echo "── ${parts[$i]}"; cat "$INNER_FILE.${parts[$i]// /-}"; rm -f "$INNER_FILE.${parts[$i]// /-}"
done
rm -f "$INNER_FILE"
exit $rc
