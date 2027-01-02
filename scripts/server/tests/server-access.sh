#!/usr/bin/env bash
# server-access.sh (people's SSH keys for `deploy`, for the control panel) in a throwaway container; needs Docker.
#
#   scripts/server/tests/server-access.sh
#
# Proves: a request that is not exactly the contract's line changes nothing; only real ed25519 and ecdsa keys go in, with no way
# to bring options or a second line along; lines that are not ours stay byte for byte; a key that would go on working in another
# line, and the last key, are not "removed"; the panel's own key is refused; links, owners and modes that sshd or root must not
# trust are refused and nothing outside the folder is touched; a full disk and a kill leave the old or the new file, whole.
set -uo pipefail
ROOT=$(cd "$(dirname "$0")/../../.." && pwd)
INNER_FILE=$(mktemp "${TMPDIR:-/tmp}/server-access-inner.XXXXXX")
cat > "$INNER_FILE" <<'INNER'
set -uo pipefail
shopt -s lastpipe
S=/repo/scripts/server/server-access.sh; H=/home/deploy; F=$H/.ssh/authorized_keys; FAILS=0; C=demo
is() { if [ "$2" = "$3" ]; then echo "PASS  $1"; else echo "FAIL  $1 (got '$2', want '$3')"; FAILS=$((FAILS + 1)); fi; }
(apt-get update && apt-get install -y --no-install-recommends openssh-client procps) > /tmp/apt.log 2>&1 || { tail -5 /tmp/apt.log; exit 1; }
for need in python3 flock runuser ssh-keygen timeout pkill; do command -v $need > /dev/null || { echo "FAIL  $need is missing in this image"; exit 1; }; done
useradd -m -p '*' deploy; useradd -m other
mkdir -p /etc/edtech /opt/app /usr/local/lib/edtech /var/lib/edtech-ops/.ssh /k; cp /repo/scripts/server/deploy.sh /usr/local/lib/edtech/
printf 'APP_DIR=/opt/app\n' > /etc/edtech/deploy.conf; printf 'CLIENT_SLUG=demo\n' > /opt/app/.env
printf '#!/bin/bash\necho "$*" >> /tmp/syslog\n' > /usr/local/bin/logger; chmod 755 /usr/local/bin/logger; : > /tmp/syslog
for n in a b c panel; do ssh-keygen -q -t ed25519 -N '' -C '' -f /k/$n; done
for n in 256 384 521; do ssh-keygen -q -t ecdsa -b $n -N '' -C '' -f /k/e$n; done
ssh-keygen -q -t rsa -b 2048 -N '' -C '' -f /k/rsa
pub() { cut -d' ' -f1,2 /k/$1.pub; }; fp() { ssh-keygen -lf /k/$1.pub | cut -d' ' -f2; }
printf 'restrict,command="/usr/local/lib/edtech/edtech-ops-dispatch" %s\n' "$(pub panel)" > /var/lib/edtech-ops/.ssh/authorized_keys
mkdir -p /root/.ssh; cp /k/rsa.pub /root/.ssh/authorized_keys; chmod 600 /root/.ssh/authorized_keys; touch -d @1000000000 /root/.ssh/authorized_keys; cp /k/rsa.pub /k/root
ID=00000000-0000-4000-8000-000000000001
HEAD='{"schema":"edtech-access/1","request_id":"'$ID'","client":"demo"'
add() { printf '%s,"key":"%s","label":"%s","added_by":"%s"}\n' "$HEAD" "$1" "${2-laptop}" "${3-owner}"; }
rem() { printf '%s,"fingerprint":"%s"}\n' "$HEAD" "$1"; }
run() { SUDO_USER=edtech-ops bash -c 'exec bash /dev/fd/8 "$@" 8< '$S x "$@" > /tmp/out 2> /tmp/err; rc=$?; }
f() { python3 -c 'import json,sys
v=json.loads(open("/tmp/out").read().splitlines()[-1])
for k in sys.argv[1].split("."): v=v[int(k)] if k.isdigit() else v[k]
print(v if isinstance(v,str) else json.dumps(v))' "$1"; }
n() { python3 -c 'import json; v=json.loads(open("/tmp/out").read())["keys"]; print("none" if v is None else len(v))'; }
same() { cmp -s $F /tmp/before && echo same || echo other; }
sum() { echo "$rc $(f status) $(f reason) $(f exit_code) $(same)"; }
TODAY=$(date -u +%F)
# The file before each case: the owner's key with a comment, one with options, one that is not understood, no line end at the end.
reset() {
  rm -rf $H/.ssh; chown deploy:deploy $H; chmod 750 $H; install -d -m 700 -o deploy -g deploy $H/.ssh
  printf '# mine \xd8\xa3\n\n%s the owner\nfrom="10.0.0.1",command="echo \\"ssh-ed25519 AAAA\\"" %s\nssh-what ever\n%s' "$(pub rsa)" "$(pub b)" "$(pub e256) old" > $F
  chown deploy:deploy $F; chmod 600 $F; cp -p $F /tmp/before
}

# ── requests ──
bad() { reset; run "$1"; is "refused, nothing changed: $2" "$(sum) $(n)" "2 refused bad_input 2 same none"; }
echo '' | bad show "an empty line"
echo "$HEAD" | bad show "no end"
echo "$HEAD,\"x\":1}" | bad show "another key"
add "$(pub a)" | bad show "an add for show"
echo "$HEAD}" | bad add "a show for add"
{ echo "$HEAD}"; echo x; } | bad show "two lines"
{ printf '%s' "$HEAD"; printf '%1100s' ''; echo '}'; } | bad show "too long"
{ add "$(pub a)" | tr -d '\n'; printf '\0\n'; } | bad add "a NUL byte"
add "$(pub a)" 'a\u000assh-ed25519' | bad add "an escape in the label"
rem "SHA256:short" | bad remove "half a fingerprint"
rem "$(fp a)x" | bad remove "a fingerprint and more"
bad show "nothing on stdin" < /dev/null
for a in "" x "show x" Add; do
  # shellcheck disable=SC2086
  reset; echo "$HEAD}" | run $a; is "argument '$a': usage" "$rc $(f reason) $(f request_id)" "2 usage null"
done
reset; echo "$HEAD}" | sed s/demo/other/ | run show; is "another client" "$(sum) $(n)" "2 refused wrong_client 2 same none"
reset; echo "$HEAD}" | runuser -u other -- bash $S show > /tmp/out 2> /dev/null; rc=$?; is "not root" "$rc $(f reason)" "4 not_root"

# ── show ──
reset; echo "$HEAD}" | run show
is "show: every line but the comment and the empty one; nothing changed" "$(sum) $(n) $(f request_id)" "0 ok null 0 same 4 $ID"
is "show: the owner's key" "$(f keys.0.fingerprint) $(f keys.0.type) $(f keys.0.managed) $(f keys.0.label)" "$(fp rsa) ssh-rsa false null"
is "show: the key behind options, not the text inside them" "$(f keys.1.fingerprint) $(f keys.1.type)" "$(fp b) ssh-ed25519"
is "show: a line that is not understood" "$(f keys.2.fingerprint) $(f keys.2.type) $(f keys.2.managed)" "null null false"
is "show: one line on stdout" "$(wc -l < /tmp/out)" "1"
is "show: no comment of the file in the answer" "$(grep -c 'the owner' /tmp/out)" "0"
reset; rm $F; echo "$HEAD}" | run show; is "show: no file" "$rc $(f status) $(n)" "0 ok 0"
reset; rm -r $H/.ssh; echo "$HEAD}" | run show; is "show: no folder; none is made" "$rc $(f status) $(n) $(ls -d $H/.ssh 2> /dev/null)" "0 ok 0 "

# ── add ──
reset; add "$(pub a)" | run add
{ cat /tmp/before; printf '\n%s edtech-access:laptop:owner:%s\n' "$(pub a)" "$TODAY"; } > /tmp/want
is "add: one line at the end, the others byte for byte" "$rc $(f status) $(f reason) $(n) $(cmp -s $F /tmp/want && echo whole)" "0 added null 5 whole"
is "add: what the answer says of it" "$(f keys.4.fingerprint) $(f keys.4.label) $(f keys.4.added_by) $(f keys.4.added_on) $(f keys.4.managed)" "$(fp a) laptop owner $TODAY true"
is "add: owner and mode, nothing left behind" "$(stat -c '%U:%G %a' $F) $(ls -A $H/.ssh)" "deploy:deploy 600 authorized_keys"
is "add: syslog has the fingerprint, the label and who" "$(grep -cF "access: added $(fp a) label laptop by owner for deploy" /tmp/syslog)" "1"
cp $F /tmp/before; add "$(pub a)" other x | run add; is "add: the same key again changes nothing" "$(sum) $(n)" "0 unchanged null 0 same 5"
for o in 'command="x"' cert-authority 'from="10.0.0.1"' 'environment="A=b c"' 'no-pty,command="echo \"x\""'; do
  reset; printf '\n%s %s\n' "$o" "$(pub c)" >> $F; cp $F /tmp/before
  add "$(pub c)" | run add; is "add: the key stands only behind $o: refused" "$(sum) $(n)" "6 refused not_managed 6 same 5"
done
echo "$(pub c) plain" >> $F; cp $F /tmp/before; add "$(pub c)" | run add
is "add: behind options and on a plain line: nothing" "$(sum) $(n)" "0 unchanged null 0 same 6"
for k in e384 e521; do reset; add "$(pub $k)" | run add; is "add: $k" "$rc $(f status) $(f keys.4.fingerprint)" "0 added $(fp $k)"; done
reset; rm -r $H/.ssh; add "$(pub a)" | run add
is "add: no folder yet: made for deploy" "$rc $(f status) $(stat -c '%U %a' $H/.ssh $F | tr '\n' ' ')" "0 added deploy 700 deploy 600 "
badkey() { reset; add "$1" | run add; is "add: refused: $2" "$(sum)" "2 refused bad_key 2 same"; }
badkey "$(pub rsa)" "RSA"
badkey "ssh-ed25519 $(pub a | cut -d' ' -f2) me" "a comment"
badkey "command=/bin/sh $(pub a)" "an option"
badkey "from=10.0.0.1 $(pub a)" "from="
badkey "environment=A=b $(pub a)" "environment="
badkey " $(pub a)" "a space before it"
badkey "ssh-ed25519" "no key"
badkey "ssh-ed25519 AAAA" "a few letters"
badkey "ssh-ed25519 $(pub e256 | cut -d' ' -f2)" "the first word is not the key's type"
badkey "ecdsa-sha2-nistp256 $(pub e384 | cut -d' ' -f2)" "another curve than it says"
badkey "$(python3 -c "
import base64,struct
p=lambda b:struct.pack('>I',len(b))+b
print('ssh-ed25519',base64.b64encode(p(b'ssh-ed25519')+p(b'x'*32)+p(b'more')).decode())")" "more bytes behind it"
badkey "$(python3 -c "
import base64,struct
p=lambda b:struct.pack('>I',len(b))+b
print('ecdsa-sha2-nistp256',base64.b64encode(p(b'ecdsa-sha2-nistp256')+p(b'nistp256')+p(b'\x04'+b'\x01'*64)).decode())")" "a point that is not on the curve"
badkey "sk-ssh-ed25519@openssh.com $(pub a | cut -d' ' -f2)" "another type"
badkey "$(cat /k/a | tr '\n' ' ')" "a private key"
is "a private key is not repeated anywhere" "$(cat /tmp/out /tmp/err /tmp/syslog | grep -c 'PRIVATE KEY')" "0"
for l in "" " x" "a b" "a:b" "-x" "$(printf 'x%.0s' {1..41})" "أحمد" 'a#b'; do
  reset; add "$(pub a)" "$l" | run add; is "add: label '$l' refused" "$(sum)" "2 refused bad_label 2 same"
  reset; add "$(pub a)" x "$l" | run add; is "add: added_by '$l' refused" "$(sum)" "2 refused bad_label 2 same"
done
reset; add "$(pub panel)" | run add; is "add: the panel's own key" "$(sum) $(n)" "6 refused panel_key 6 same 4"
reset; rm $F; for i in $(seq 50); do ssh-keygen -q -t ed25519 -N '' -C '' -f /k/m$i <<< y > /dev/null; echo "$(pub m$i) edtech-access:k$i:owner:2027-01-01"; done > $F; chown deploy:deploy $F; chmod 600 $F; cp $F /tmp/before
add "$(pub a)" | run add; is "add: the 51st key from the panel" "$(sum) $(n)" "6 refused too_many 6 same 50"

# ── remove ──
reset; add "$(pub a)" | run add; add "$(pub c)" phone | run add; cp $F /tmp/two; rem "$(fp a)" | run remove
is "remove: that line only" "$rc $(f status) $(n) $(grep -vF "$(pub a)" /tmp/two | cmp - $F && echo whole)" "0 removed 5 whole"
is "remove: syslog" "$(grep -cF "access: removed $(fp a) for deploy" /tmp/syslog)" "1"
cp $F /tmp/before; rem "$(fp a)" | run remove; is "remove: again changes nothing" "$(sum) $(n)" "0 unchanged null 0 same 5"
for k in rsa b; do reset; rem "$(fp $k)" | run remove; is "remove: $k is not from the panel" "$(sum)" "6 refused not_managed 6 same"; done
reset; add "$(pub a)" | run add; echo "$(pub a) by hand" >> $F; cp $F /tmp/before; rem "$(fp a)" | run remove
is "remove: the same key also by hand: it would go on working" "$(sum)" "6 refused not_managed 6 same"
reset; add "$(pub a)" | run add; sed -i "s/edtech-access:laptop:owner:.*/edtech-access:laptop:owner/" $F; cp $F /tmp/before; rem "$(fp a)" | run remove
is "remove: a line of ours that somebody changed is not ours" "$(sum)" "6 refused not_managed 6 same"
while IFS= read -r o; do
  reset; printf '\n%s\n%s %s c"\n' "$(pub a) edtech-access:laptop:owner:2027-01-01" "$o" "$(pub a)" >> $F; cp $F /tmp/before
  rem "$(fp a)" | run remove; is "remove: the same key by hand behind $o" "$(sum)" "6 refused not_managed 6 same"
done <<'O'
command="echo a\\"z"
command="echo \"a\""
command="echo a\\\"z"
command="a
O
reset; printf '\n%s\n# %s old\n' "$(pub a) edtech-access:laptop:owner:2027-01-01" "$(pub a)" >> $F; rem "$(fp a)" | run remove
is "remove: the same key in a comment line does not hold it up" "$rc $(f status) $(grep -cF "$(pub a)" $F)" "0 removed 1"
only() { reset; printf '%s\n' "$@" > $F; cp $F /tmp/before; rem "$(fp a)" | run remove; }
A="$(pub a) edtech-access:laptop:owner:2027-01-01"
only "$A"; is "remove: the last key" "$(sum)" "6 refused last_key 6 same"
only "$A" "command=\"x\" $(pub b)" "ssh-what ever" "# $(pub c)"; is "remove: what is left opens no session for a person" "$(sum)" "6 refused last_key 6 same"
L=panel-access-0a1b2c3d-0000-4000-8000-00000000000f
only "$A" "$(pub rsa) $L" "$(pub c) $L" "$(pub e256) panel-access-x"; rem "$(fp rsa)" | run remove
is "remove: a key that the panel listed when it prepared the server, RSA" "$rc $(f status) $(cat $F | tr '\n' '|')" "0 removed $(pub c) $L|$(pub e256) panel-access-x|"
is "show: such a key has its label and nobody's name" "$(f keys.0.label) $(f keys.0.added_by) $(f keys.0.added_on) $(f keys.0.managed) $(f keys.1.managed)" "$L null null true false"
junk() { python3 -c "
import base64,struct,sys
print(sys.argv[1],base64.b64encode(b''.join(struct.pack('>I',len(p))+p for p in (sys.argv[1].encode(),b'junk'))).decode())" "$1"; }
for k in ssh-rsa sk-ssh-ed25519@openssh.com; do only "$A" "$(junk $k)"; is "remove: what is left only looks like a key ($k)" "$(sum)" "6 refused last_key 6 same"; done
only "$A" "$(pub rsa) me"; is "remove: a real RSA key is left" "$rc $(f status)" "0 removed"
for k in rsa-sha2-256 rsa-sha2-512; do
  only "$A" "$k $(pub rsa | cut -d' ' -f2) me"; is "remove: an RSA key under the name $k is left" "$rc $(f status) $(f keys.0.type)" "0 removed ssh-rsa"
  only "$(pub rsa) $L" "$k $(pub rsa | cut -d' ' -f2) me" "$(pub c)"; rem "$(fp rsa)" | run remove
  is "remove: the same RSA key also under the name $k" "$(sum)" "6 refused not_managed 6 same"
done
only "$A" "$(pub panel) $L" "$(pub c)"; rem "$(fp panel)" | run remove; is "remove: the panel's own key in this file" "$rc $(f status) $(f reason) $(n) $(grep -cF "$(pub panel)" $F)" "6 refused panel_key 2 1"
second() { reset; printf '%s\n' "$A" "$(pub c)" > $F; cp $F /tmp/before; printf '%s\n' "$1" > ${F}2; chown deploy:deploy ${F}2; chmod 600 ${F}2; cp ${F}2 /tmp/second; rem "$(fp a)" | run remove; }
second "$(pub a) x"; is "remove: the key also in authorized_keys2" "$(sum) $(cmp ${F}2 /tmp/second && echo whole)" "6 refused not_managed 6 same whole"
second "no-pty $(pub a)"; is "remove: ... there behind an option" "$(sum)" "6 refused not_managed 6 same"
sed -i 1d $F; cp $F /tmp/before; rem "$(fp a)" | run remove; is "remove: the key only in authorized_keys2" "$(sum)" "6 refused not_managed 6 same"
second "$(pub b)"; is "remove: another key in authorized_keys2" "$rc $(f status) $(cmp ${F}2 /tmp/second && echo whole)" "0 removed whole"
only "$A" "$A" "$(pub c)"; is "remove: twice in the file: both go" "$rc $(f status) $(cat $F)" "0 removed $(pub c)"

# ── files that are not to be trusted ──
echo keep > /etc/victim; chmod 644 /etc/victim
unsafe() { add "$(pub a)" | run add; is "unsafe: $1" "$rc $(f reason) $(n) $(cat /etc/victim)" "4 unsafe_file none keep"; }
reset; ln -sf /etc/victim $F; unsafe "the file is a link"
reset; rm -r $H/.ssh; mkdir /tmp/elsewhere; chown deploy /tmp/elsewhere; ln -s /tmp/elsewhere $H/.ssh; unsafe "the folder is a link"; is "nothing behind that link" "$(ls -A /tmp/elsewhere)" ""
reset; ln $F $H/second; unsafe "a second name for the file"; rm $H/second
reset; chown other $F; unsafe "another owner"
reset; chmod 620 $F; unsafe "the group may write it"
reset; chmod 770 $H/.ssh; unsafe "the group may write the folder"
reset; chmod 777 $H; unsafe "everybody may write the home"
reset; rm $F; runuser -u deploy -- mkfifo $F; unsafe "a pipe"
reset; head -c 70000 /dev/zero | tr '\0' '#' > $F; unsafe "too large"
for a in show remove; do
  req() { if [ $a = show ]; then echo "$HEAD}"; else rem "$(fp a)"; fi; }
  reset; ln -sf /etc/victim $F; req | run $a; is "unsafe: $a: the file is a link" "$rc $(f reason) $(n) $(cat /etc/victim)" "4 unsafe_file none keep"
  reset; rm -r $H/.ssh; ln -s /tmp/elsewhere $H/.ssh; req | run $a; is "unsafe: $a: the folder is a link" "$rc $(f reason) $(n) $(ls -A /tmp/elsewhere)" "4 unsafe_file none "
done
reset; ln -s /etc/victim ${F}2; rem "$(fp a)" | run remove; is "unsafe: remove: authorized_keys2 is a link" "$(sum)" "4 failed unsafe_file 4 same"
reset; ln -s /etc/victim $H/.ssh/.authorized_keys.edtech-access; echo x > $H/.ssh/.authorized_keys.edtech-access.77; add "$(pub a)" | run add
is "links and files of runs that were killed: taken away, not followed" "$rc $(f status) $(cat /etc/victim) $(ls -A $H/.ssh)" "0 added keep authorized_keys"
for a in add remove; do
  reset; echo "$A" | sed '1s/^/\n/' >> $F; chmod 755 $H/.ssh; if [ $a = add ]; then add "$(pub c)"; else rem "$(fp a)"; fi | run $a
  is "$a: the folder is closed to others again" "$rc $(stat -c %a $H/.ssh)" "0 700"
done

# ── the answer of deploy's process is not believed ──
lie() {  # a runuser that gives this answer
  printf '#!/bin/bash\nprintf "%%s\\n" "ok - 0 -" %q\n' "$1" > /usr/local/sbin/runuser; chmod 755 /usr/local/sbin/runuser
  reset; echo "$HEAD}" | run show; rm /usr/local/sbin/runuser
}
K='"fingerprint":null,"type":"ssh-rsa","label":null,"added_by":null,"added_on":null,"managed":false'
lie "[{$K}]"; is "an answer of the right form" "$rc $(f status) $(n)" "0 ok 1"
for l in "[{$K,\"more\":1}]" "[{$K,\"managed\":true}]" '[{"managed":true}]' '[{}]' '[1]' '[[]]' '{}' "{$K}" 1 '' "[{$K}" "[{$K}] x" \
  "[{${K/null/\"SHA256:x\"}}]" "[{${K/false/0}}]" "[{${K/ssh-rsa/a b}}]" "[{${K/ssh-rsa/a\\u0000}}]" "$(printf '[%.0s' {1..5000})"; do
  lie "$l"; is "an answer of another form: ${l:0:60}" "$rc $(f status) $(f reason) $(n)" "5 failed write_failed none"
done

# ── cut off ──
H=/full; F=$H/.ssh/authorized_keys; usermod -d /full deploy   # a file system of 256 KB (docker run --tmpfs)
install -d -m 700 -o deploy -g deploy $H/.ssh; chown deploy:deploy $H; chmod 750 $H
cp /tmp/before $F; chown deploy:deploy $F; chmod 600 $F; cp $F /tmp/before; cat /dev/zero > $H/fill 2> /dev/null
add "$(pub a)" | run add; is "the disk is full: the old file, whole, and nothing left behind" "$(sum) $(ls -A $H/.ssh)" "5 failed write_failed 5 same authorized_keys"
rm $H/fill; add "$(pub a)" | run add; is "the disk has room again: added" "$rc $(f status)" "0 added"
H=/home/deploy; F=$H/.ssh/authorized_keys; usermod -d $H deploy
exec 7> /run/edtech-access.lock; flock 7; reset; add "$(pub a)" | run add; is "another change is at work" "$(sum)" "3 busy busy 3 same"; exec 7>&-
reset; t0=$(date +%s%N); add "$(pub a)" | run add; took=$((($(date +%s%N) - t0) / 1000000))
wrong=""; seen_old=0; seen_new=0; killed=0
for i in $(seq 0 79); do   # spread over the whole time that one call takes, the last ones after its end
  reset; add "$(pub a)" > /tmp/req; bash $S add < /tmp/req > /tmp/cut 2> /dev/null & p=$!
  sleep "$(python3 -c "print($i * $took / 70000)")"
  pkill -KILL -u deploy; kill -KILL $p 2> /dev/null && killed=$((killed + 1)); pkill -KILL -u deploy; { wait $p; } 2> /dev/null
  if [ "$(same)" = same ]; then seen_old=$((seen_old + 1)); elif cmp -s $F /tmp/want; then seen_new=$((seen_new + 1)); else wrong+=" $i"; fi
  add "$(pub a)" | run add; [ "$rc" = 0 ] && cmp -s $F /tmp/want && [ "$(ls -A $H/.ssh)" = authorized_keys ] || wrong+=" again:$i:$rc"
done 2> /dev/null
is "killed at 80 moments of a call of $took ms: the old or the new file, and the next call finishes" "$wrong" ""
is "... and the kills did hit: both files were seen" "$([ $killed -ge 30 ] && [ $seen_old -ge 10 ] && [ $seen_new -ge 1 ] && echo yes || echo "killed $killed old $seen_old new $seen_new")" "yes"
echo "      (killed $killed; the old file $seen_old times, the new one $seen_new times)"
wrong=""; both=0; printf '%s\n' "$(cat /tmp/before)" "$(pub c) edtech-access:phone:owner:$TODAY" > /tmp/want_c; { cat /tmp/want; tail -1 /tmp/want_c; } > /tmp/want_ac
for i in $(seq 0 39); do   # only the root shell dies; deploy's process goes on while the next call is at work
  reset; add "$(pub a)" > /tmp/req; bash $S add < /tmp/req > /tmp/cut 2> /dev/null & p=$!
  sleep "$(python3 -c "print($i * $took / 40000)")"; kill -KILL $p 2> /dev/null; { wait $p; } 2> /dev/null
  add "$(pub c)" phone | run add; while pgrep -u deploy > /dev/null; do sleep 0.05; done
  if cmp -s $F /tmp/want_ac; then both=$((both + 1)); elif ! cmp -s $F /tmp/want_c; then wrong+=" $i:$rc"; fi
  [ "$rc $(ls -A $H/.ssh)" = "0 authorized_keys" ] || wrong+=" left:$i:$rc"
done 2> /dev/null
is "only the root shell killed at 40 moments, and the next call at once: its key is in, nothing is lost or left" "$wrong" ""
is "... and the first call's key was in some of them, not in all" "$([ $both -ge 1 ] && [ $both -le 39 ] && echo yes || echo $both)" "yes"
reset; for i in $(seq 1 8); do { add "$(pub m$i)" k$i | bash $S add > /tmp/par.$i 2> /dev/null; } & done; wait
is "eight at the same time: all of them are in" "$(grep -c edtech-access: $F) $(cat /tmp/par.* | grep -c '"status":"added"')" "8 8"
is "root's own file was never touched" "$(cmp /root/.ssh/authorized_keys /k/root && stat -c '%a %Y' /root/.ssh/authorized_keys)" "600 1000000000"
echo "failures: $FAILS"
[ $FAILS -eq 0 ]
INNER
IMAGE=python:3.13-slim   # docker/backend/Dockerfile.prod
docker image inspect "$IMAGE" > /dev/null 2>&1 || "$ROOT/scripts/hub-pull.sh" "$IMAGE" || exit 1
docker run --rm --init --tmpfs /full:size=256k -v "$ROOT:/repo:ro" -v "$INNER_FILE:/inner.sh:ro" -e PYTHONDONTWRITEBYTECODE=1 "$IMAGE" bash /inner.sh; rc=$?
rm -f "$INNER_FILE"
exit $rc
