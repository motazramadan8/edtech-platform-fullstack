#!/usr/bin/env bash
# env-seal.sh (the env files sealed to the company's recovery key) in a throwaway ubuntu:24.04 container with throwaway
# keys. About two minutes; needs Docker.
#
#   scripts/server/tests/env-seal.sh
#
# Proves: only the holder of the fixed recipient's private key can read what comes out, and it is exactly the two env files; the
# armored text is all there is before the one JSON line, and the hash and size are its own; a recipient cannot come with a
# request (nor any other extra or malformed input), another expected hash and a missing recipient refuse the run; the same
# files again hand out the same text, a changed file, recipient or kept copy seals anew; the recipient's line is stored and
# hashed the same way by --set-recipient and by server-env.sh --seal-to, a comment at its end included; edtech-ops
# (SUDO_USER) cannot fix a recipient; locks, a missing age and files of the wrong kind are refused; no secret reaches the
# output, a log, an argument or another file, and no temporary file stays. The script runs from /dev/fd/N, as sudo runs a
# script pinned by sha256. What sudo and the dispatcher allow is proven over SSH by tests/run.sh.
set -uo pipefail
ROOT=$(cd "$(dirname "$0")/../../.." && pwd)
INNER_FILE=${TMPDIR:-/tmp}/env-seal-inner.$$
cat > "$INNER_FILE" <<'INNER'
set -uo pipefail
shopt -s lastpipe   # `… | seal` runs here, so that rc is kept
S=/repo/scripts/server/env-seal.sh; FAILS=0; PIN=/etc/edtech/seal-recipient; APP=/opt/edtech/demo; KEPT=/root/edtech-env-demo.armored.age
is() { if [ "$2" = "$3" ]; then echo "PASS  $1"; else echo "FAIL  $1: got [$2], want [$3]"; FAILS=$((FAILS + 1)); fi; }
export DEBIAN_FRONTEND=noninteractive
{ apt-get -qq update && apt-get -qq install -y --no-install-recommends python3 openssl age openssh-client; } > /dev/null 2>&1 || { echo "FAIL  packages"; exit 1; }
printf '#!/bin/bash\nprintf "%%s\\n" "$*" >> /tmp/syslog\n' > /usr/local/bin/logger
# every program the script starts writes its arguments and environment down first
for c in age tar sha256sum head tr cat mv mktemp stat; do printf '#!/bin/bash\n{ printf "%%s\\n" "$0 $*"; /usr/bin/env; } >> /tmp/seen.log\nPATH=/usr/sbin:/usr/bin:/sbin:/bin exec %s "$@"\n' $c > /usr/local/bin/$c; done
chmod 755 /usr/local/bin/*; : > /tmp/syslog; : > /tmp/seen.log; : > /tmp/all.out
SECRET1=topsecretAAAAAAAA; SECRET2=topsecretBBBBBBBB
mkdir -p /etc/edtech $APP/backend $APP/.deploy /keys
printf 'APP_DIR=%s\n' $APP > /etc/edtech/deploy.conf
fresh() {
  printf 'DB_PASSWORD=%s\nCLIENT_SLUG=demo\n' $SECRET1 > $APP/.env; printf 'SECRET_KEY=%s\nLAST=1' $SECRET2 > $APP/backend/.env.prod
  chmod 600 $APP/.env $APP/backend/.env.prod; rm -rf /root/edtech-env-* $PIN $PIN.bak
}
for k in one two; do age-keygen -o /keys/$k 2> /dev/null; age-keygen -y /keys/$k > /keys/$k.pub; done
ssh-keygen -q -t ed25519 -N '' -C 'company recovery, 2026' -f /keys/ssh
line_sha() { printf '%s\n' "$(< "$1")" | /usr/bin/sha256sum | cut -d' ' -f1; }
ONE=$(line_sha /keys/one.pub); TWO=$(line_sha /keys/two.pub); SSH=$(line_sha /keys/ssh.pub)
RID=00000000-0000-4000-8000-0000000000bb
req() { printf '{"schema":"edtech-env-seal/1","request_id":"%s","client":"%s","recipient_sha256":"%s"}\n' $RID "${2:-demo}" "$1"; }
run() { SUDO_USER=${AS-edtech-ops} bash /dev/fd/7 "$@" > /tmp/out 2> /tmp/err 7< $S; rc=$?; /usr/bin/cat /tmp/out /tmp/err >> /tmp/all.out; }
seal() { run seal; }
pin() { AS="" run --set-recipient "$1"; }
f() { python3 -c 'import json,sys; print(*(json.loads(open("/tmp/out").read().rstrip("\n").split("\n")[-1])[k] for k in sys.argv[1:]))' "$@"; }
text() { python3 -c 'import sys; d=open("/tmp/out").read(); i=d.rstrip("\n").rfind("\n")+1; sys.stdout.write(d[:i])'; }
only_json() { [ "$(wc -l < /tmp/out)" = 1 ] && ! grep -q AGE /tmp/out && echo only-json; }
opens_with() { text > /tmp/sealed; age -d -i "$1" /tmp/sealed 2> /dev/null > /tmp/plain.tar || { echo no; return; }
  [ "$(tar -tf /tmp/plain.tar | tr '\n' ' ')" = ".env backend/.env.prod " ] && tar -xOf /tmp/plain.tar .env | cmp -s - $APP/.env \
    && tar -xOf /tmp/plain.tar backend/.env.prod | cmp -s - $APP/backend/.env.prod && echo yes; rm -f /tmp/plain.tar; }

# ── the recipient ──
fresh; req $ONE | seal
is "no recipient fixed: refused (6), nothing sealed" "$rc $(f status reason recipient_sha256 sealed_sha256 size) $(only_json) $(ls /root | grep -c edtech-env)" "6 refused no_recipient None None 0 only-json 0"
run --set-recipient /keys/one.pub
is "edtech-ops cannot fix a recipient" "$rc $(f status reason) $(ls $PIN 2> /dev/null)" "4 refused not_root "
pin /keys/one.pub
is "root fixes it: one line, root 0644, its hash told" "$rc $(f status recipient_sha256) $(stat -c '%u:%g %a' $PIN) $(cmp -s $PIN /keys/one.pub && echo same)" "0 recipient_set $ONE 0:0 644 same"
pin /keys/one.pub; is "the same again: unchanged" "$rc $(f status)" "0 unchanged"
/usr/bin/cat /keys/one.pub /keys/two.pub > /keys/both; printf 'AGE-SECRET-KEY-1X\n' > /keys/private; printf '%s\0\n' "$(< /keys/one.pub)" > /keys/nul; : > /keys/empty; printf 'ssh-ed25519 AAAA\n' > /keys/broken; printf '%s\r\n' "$(< /keys/one.pub)" > /keys/crlf
for bad in both private nul empty broken crlf missing; do pin /keys/$bad; is "a recipient file that is not one public key line is refused, the fixed one stays: $bad" "$rc $(f reason) $(cmp -s $PIN /keys/one.pub && echo same)" "2 bad_input same"; done

# ── sealing ──
req $ONE | seal
is "sealed: told so, with the fixed recipient" "$rc $(f step request_id status reason recipient_sha256 exit_code)" "0 env-seal $RID sealed None $ONE 0"
text > /tmp/sealed; cp /tmp/sealed /tmp/first
is "the armored text first, then the JSON line; hash and size are of exactly that text" "$(head -n 1 /tmp/out) $(tail -n 1 /tmp/sealed) $(f sealed_sha256 size)" \
  "-----BEGIN AGE ENCRYPTED FILE----- -----END AGE ENCRYPTED FILE----- $(/usr/bin/sha256sum < /tmp/sealed | cut -d' ' -f1) $(wc -c < /tmp/sealed)"
is "the recipient's private key opens it: exactly the two env files, byte for byte; another key does not" "$(opens_with /keys/one) $(opens_with /keys/two)" "yes no"
is "kept on the server too, root 0600" "$(cmp -s /tmp/first $KEPT && echo same) $(stat -c '%u:%g %a' $KEPT $KEPT.meta | sort -u)" "same 0:0 600"
req $ONE | seal; text > /tmp/sealed
is "the same files again: unchanged, the same text" "$rc $(f status) $(cmp -s /tmp/first /tmp/sealed && echo same)" "0 unchanged same"
echo NEW=1 >> $APP/backend/.env.prod; req $ONE | seal
is "a changed env file: sealed anew" "$rc $(f status) $(opens_with /keys/one)" "0 sealed yes"
sed -i '3s/./A/;3s/^A\(.\)/B\1/' $KEPT; req $ONE | seal
is "a damaged kept copy is not handed out: sealed anew" "$rc $(f status) $(opens_with /keys/one)" "0 sealed yes"
rm -f $KEPT.meta; req $ONE | seal; is "a missing meta file: sealed anew" "$rc $(f status) $(opens_with /keys/one)" "0 sealed yes"
req $TWO | seal
is "the caller expects another recipient: refused (6), the fixed one told, no text" "$rc $(f status reason recipient_sha256) $(only_json)" "6 refused recipient_differs $ONE only-json"
pin /keys/two.pub; req $TWO | seal
is "a new recipient fixed by root: sealed anew, only for the new key" "$rc $(f status) $(opens_with /keys/two) $(opens_with /keys/one)" "0 sealed yes no"

# ── the line, its comment included, is the same for both writers ──
pin /keys/ssh.pub; req $SSH | seal
is "an ssh-ed25519 line with a comment: hashed as the whole line plus one newline, and it opens" "$rc $(f status recipient_sha256) $(grep -c 'company recovery, 2026$' $PIN) $(opens_with /keys/ssh)" "0 sealed $SSH 1 yes"
cp $PIN /tmp/pin.by-hand; printf '%s' "$(< /keys/ssh.pub)" > /keys/ssh-no-newline.pub; pin /keys/one.pub; pin /keys/ssh-no-newline.pub
is "the same line without a newline at its end: the same file, the same hash" "$(cmp -s $PIN /tmp/pin.by-hand && echo same) $(f recipient_sha256)" "same $SSH"
# server-env.sh wants every key: a server as Prepare makes it
rm -f $PIN $APP/.env $APP/backend/.env.prod; chmod 755 $APP $APP/backend
bash /repo/scripts/server/server-env.sh --app-dir $APP --slug demo --domain example.test --features-key ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopq \
  --registry-host ghcr.io/edtech --seal-to /keys/ssh.pub > /tmp/env.out 2>&1
is "server-env.sh --seal-to (Prepare) fixes the same line, root 0644" "$? $(cmp -s $PIN /tmp/pin.by-hand && echo same) $(stat -c '%u:%g %a' $PIN) $(ls -A /etc/edtech | grep -c 'edtech-env')" "0 same 0:0 644 0"
is "and records the same hash in its own archive's meta" "$(head -n 1 /root/edtech-env-demo.age.meta)" "$SSH"
req $SSH | seal; is "so the panel's hash of the line it passed to Prepare is accepted at once" "$rc $(f status) $(opens_with /keys/ssh)" "0 sealed yes"

# ── refused requests ──
fresh; pin /keys/one.pub
bad() { is "refused (2, bad_input), nothing sealed: $1" "$rc $(f status reason request_id) $(only_json) $(ls /root | grep -c edtech-env)" "2 refused bad_input None only-json 0"; }
while IFS= read -r -u 3 what && IFS= read -r -u 3 edit; do req $ONE | sed -E "$edit" | seal; bad "$what"; done 3<<EOF2
a recipient in the request
s#\}\$#,"recipient":"$(< /keys/two.pub)"}#
a recipient instead of the hash
s#"recipient_sha256":"[^"]*"#"recipient":"$(< /keys/two.pub)"#
another schema
s#seal/1#seal/2#
the keys in another order
s#("request_id":"[^"]*"),("client":"[^"]*")#\2,\1#
a key left out
s#,"client":"[^"]*"##
a key twice
s#("client":"[^"]*")#\1,\1#
a space
s#,"client"#, "client"#
a hash in capitals
s#"recipient_sha256":"[0-9a-f]#"recipient_sha256":"F#
a short hash
s#[0-9a-f]"\}#"}#
a tab at the end
s#\$#$(printf '\t')#
a Windows line end
s#\$#$(printf '\r')#
a slug with a path
s#"client":"demo#"client":"../demo#
EOF2
{ req $ONE; req $ONE; } | seal; bad "a second line"
{ req $ONE | tr -d '\n'; printf '\0\n'; } | seal; bad "a NUL byte"
seal < /dev/null; bad "no input"
{ req $ONE | tr -d '\n'; printf '%600s\n' ''; } | seal; bad "over 512 bytes"
req $ONE other | seal; is "another client's slug: refused (2)" "$rc $(f status reason) $(only_json)" "2 refused wrong_client only-json"
for args in "" "seal x" "Seal" "--set-recipient" "--status"; do
  # shellcheck disable=SC2086
  req $ONE | run $args; is "arguments '$args': usage (2)" "$rc $(f reason)" "2 usage"
done

# ── this server is not ready for it ──
flock -o $APP/.deploy/deploy.lock sleep 30 & sleep 1; req $ONE | seal; kill %1; wait 2> /dev/null
is "a deploy holds the lock: busy (3)" "$rc $(f status reason) $(only_json)" "3 busy deploy_running only-json"
flock -o /run/edtech-env.lock sleep 30 & sleep 1; req $ONE | seal; kill %1; wait 2> /dev/null
is "server-env.sh is running: busy (3)" "$rc $(f status reason)" "3 busy busy"
mv /usr/bin/age /usr/bin/age.off; mv /usr/local/bin/age /tmp/age.wrap; req $ONE | seal; mv /usr/bin/age.off /usr/bin/age; mv /tmp/age.wrap /usr/local/bin/age
is "no age: a config error (4), nothing is installed" "$rc $(f status reason)" "4 failed config"
chmod 666 $PIN; req $ONE | seal; is "a recipient file that others could write: 4" "$rc $(f reason) $(only_json)" "4 config only-json"
rm $PIN; ln -s /keys/one.pub $PIN; req $ONE | seal; is "a recipient file that is a link: 4" "$rc $(f reason)" "4 config"
pin /keys/one.pub; is "root repairs it" "$rc $(f status) $([ -L $PIN ] || echo file)" "0 recipient_set file"
echo x > /tmp/elsewhere; ln -s /tmp/elsewhere $KEPT; req $ONE | seal; is "the kept file is a link: 4, not followed" "$rc $(f reason) $(cat /tmp/elsewhere)" "4 config x"; rm $KEPT
mv $APP/backend/.env.prod /tmp/prod; req $ONE | seal; is "no backend/.env.prod: 4" "$rc $(f reason)" "4 config"; mv /tmp/prod $APP/backend/.env.prod
head -c 800000 /dev/urandom | base64 -w 0 > /tmp/big; { printf 'BIG='; cat /tmp/big; } >> $APP/.env; req $ONE | seal
is "over 1 MB: too_large (5), no text, nothing kept" "$rc $(f status reason) $(only_json) $(ls /root | grep -c edtech-env)" "5 failed too_large only-json 0"
rm -f /tmp/big; fresh; pin /keys/one.pub; rm -rf $APP/.deploy; req $ONE | seal
is "before the first deploy: sealed, no folder made" "$rc $(f status) $(ls -A $APP | tr '\n' ' ')" "0 sealed .env backend "

# ── nothing leaks, nothing stays ──
for file in all.out seen.log syslog; do is "no secret in $file" "$([ -s /tmp/$file ] && grep -c topsecret /tmp/$file)" 0; done
is "no copy of a secret outside the two env files" "$(grep -rl topsecret /root /etc /run /tmp /var /opt 2> /dev/null | sort | tr '\n' ' ')" "$APP/.env $APP/backend/.env.prod "
is "no temporary file left" "$(find /root /etc/edtech /run -name '.env-seal.*' -o -name '.edtech-env.*' | wc -l)" 0
echo "failures: $FAILS"
[ $FAILS -eq 0 ]
INNER
docker run --rm -v "$ROOT:/repo:ro" -v "$INNER_FILE:/inner.sh:ro" ubuntu:24.04 bash /inner.sh
rc=$?
rm -f "$INNER_FILE"
exit $rc
