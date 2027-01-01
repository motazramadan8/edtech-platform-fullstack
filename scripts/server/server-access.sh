#!/usr/bin/env bash
# server-access.sh show|add|remove : people's SSH keys for the user `deploy` on this server, shown to or changed by the
# control panel (docs/EDTECH_OPS.md "access"). Installed root-owned as /usr/local/lib/edtech/server-access.sh; run over SSH
# as edtech-ops (edtech-ops-dispatch -> sudo, pinned by sha256, exactly these three arguments) or in a root shell.
#
# stdin: ONE line of compact JSON (at most 1024 bytes), the keys in this order.
#   show    {"schema":"edtech-access/1","request_id":"<uuid>","client":"<slug>"}
#   add     the same three, then "key":"<type> <base64>","label":"<whose>","added_by":"<who>"
#   remove  the same three, then "fingerprint":"SHA256:<43>"
# Only /home/deploy/.ssh/authorized_keys is ever written, never root's file and never the panel's own (user edtech-ops).
# A line of ours is `<type> <base64> edtech-access:<label>:<added_by>:<YYYY-MM-DD>`. Every other line stays byte for
# byte and is only reported (`managed` false). `<type> <base64> panel-access-<uuid>` is ours as well:
# the keys that the panel listed when it prepared the server (RSA too); they can be removed, never added here.
# Keys that can be added: ed25519 and ecdsa, without options; the key's own bytes are checked.
#
# The file is read and written by a process of `deploy`, not of root: nothing in a folder that deploy can change makes root
# write elsewhere. The new file is written beside the old one and renamed, so a cut-off run leaves the old or the new file.
#
# Output, the last line on stdout:
#   {"step":"access","action":"show"|"add"|"remove"|null,"request_id":"<uuid>"|null,"status":"ok"|"added"|"removed"|
#    "unchanged"|"refused"|"busy"|"failed","keys":[{"fingerprint":..,"type":..,"label":..,"added_by":..,"added_on":..,
#    "managed":true|false},..]|null,"reason":"<code>"|null,"exit_code":N}
# Exit: 0 ok added removed unchanged; 2 usage bad_input wrong_client bad_key bad_label; 3 busy; 4 not_root config unsafe_file;
#       5 write_failed; 6 panel_key not_managed last_key too_many.
set +ax
for v in $(compgen -e); do
  case $v in HOME | TERM | SUDO_USER | EDTECH_DEPLOY_CONF | SHELLOPTS | BASHOPTS) ;; *) unset -v "$v" ;; esac
done
for v in $(compgen -A function); do unset -f "$v"; done
set -uo pipefail
umask 077
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C

readonly CONF=${EDTECH_DEPLOY_CONF:-/etc/edtech/deploy.conf}
readonly LIB=/usr/local/lib/edtech   # not "next to this script": sudo runs a script pinned by sha256 as /dev/fd/N
readonly PERSON=deploy
readonly PANEL_KEYS=/var/lib/edtech-ops/.ssh/authorized_keys
readonly LOCK=/run/edtech-access.lock
readonly MAX=1024
ACTION=""; REQ=""; KEYS=null
js() { if [ -n "$1" ]; then printf '"%s"' "$1"; else printf 'null'; fi; }   # only for checked words: no " or \
out() {  # out <status> <reason or ""> <exit> [message]
  [ -z "${4:-}" ] || printf 'access: %s\n' "$4" >&2
  printf '{"step":"access","action":%s,"request_id":%s,"status":"%s","keys":%s,"reason":%s,"exit_code":%d}\n' \
    "$(js "$ACTION")" "$(js "$REQ")" "$1" "$KEYS" "$(js "$2")" "$3"
  exit "$3"
}

[ $# -eq 1 ] && [[ $1 =~ ^(show|add|remove)$ ]] || out refused usage 2 "usage: server-access.sh show|add|remove, the request on stdin"
ACTION=$1
[ "$(id -u)" -eq 0 ] || out refused not_root 4 "run it as root"

LINE=""; SECONDS=0
while [ ${#LINE} -le $MAX ] && [ $SECONDS -le 20 ] && IFS= read -r -t 20 -d '' -n 1 c; do   # byte by byte: a plain `read` drops a NUL in silence
  [ -n "$c" ] || out refused bad_input 2 "a NUL byte in the request"
  [ "$c" != $'\n' ] || break
  LINE+=$c
done
[ -n "$LINE" ] || out refused bad_input 2 "no request on stdin"
[ ${#LINE} -le $MAX ] || out refused bad_input 2 "the request is longer than $MAX bytes"
if IFS= read -r -t 1 -n 1 _; then out refused bad_input 2 "more than one line on stdin"; fi
LINE=${LINE%$'\r'}
T='[^"\\]*'   # a JSON text without " and \ (what it may hold is checked below)
RE='^\{"schema":"edtech-access/1","request_id":"([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})","client":"([a-z0-9]+(-[a-z0-9]+)*)"'
case $ACTION in
  show) RE+='()\}$' ;;
  add) RE+=",\"key\":\"($T)\",\"label\":\"($T)\",\"added_by\":\"($T)\"\\}\$" ;;
  remove) RE+=',"fingerprint":"(SHA256:[A-Za-z0-9+/]{43})"\}$' ;;
esac
[[ $LINE =~ $RE ]] || out refused bad_input 2 "not the request of $ACTION"
REQ=${BASH_REMATCH[1]}; CLIENT=${BASH_REMATCH[2]}; GIVEN=${BASH_REMATCH[4]}; LABEL=${BASH_REMATCH[5]:-}; BY=${BASH_REMATCH[6]:-}

def=$(awk 'index($0, "conf_get() {") == 1 { on = 1 } on { print } on && $0 == "}" { exit }' "$LIB/deploy.sh" 2> /dev/null)
[[ $def == "conf_get() {"*$'\n}' ]] && eval "$def" || out failed config 4 "$LIB/deploy.sh is missing or has no conf_get: run edtech-ops-setup.sh of one release"
APP_DIR=$(conf_get "$CONF" APP_DIR) || APP_DIR=""
[[ $APP_DIR =~ ^/[A-Za-z0-9._/-]+$ ]] && [ -f "$APP_DIR/.env" ] || out failed config 4 "no APP_DIR with an .env in $CONF"
SLUG=$(conf_get "$APP_DIR/.env" CLIENT_SLUG) || SLUG=""
[ -n "$SLUG" ] || out failed config 4 "no CLIENT_SLUG in $APP_DIR/.env"
[ "$CLIENT" = "$SLUG" ] || out refused wrong_client 2 "the request is for another client than this server's"
if [ "$ACTION" = add ]; then
  NAME='^[A-Za-z0-9][A-Za-z0-9._@-]{0,39}$'
  [[ $LABEL =~ $NAME ]] && [[ $BY =~ $NAME ]] || out refused bad_label 2 "label and added_by: 1 to 40 of A-Z a-z 0-9 . _ @ -, a letter or a digit first"
  [[ $GIVEN =~ ^(ssh-ed25519|ecdsa-sha2-nistp(256|384|521))\ [A-Za-z0-9+/]+={0,2}$ ]] || out refused bad_key 2 "only an ed25519 or ecdsa public key, without options and without a comment"
fi
for t in python3 runuser flock ssh-keygen timeout; do command -v $t > /dev/null || out failed config 4 "$t is missing on this server"; done
id -- "$PERSON" > /dev/null 2>&1 && [ "$(id -u -- "$PERSON")" != 0 ] || out failed config 4 "there is no user $PERSON on this server"
PANEL=""   # the base64 of every key of the panel's own user
if [ -e "$PANEL_KEYS" ]; then
  PANEL=$(grep -oE 'AAAA[A-Za-z0-9+/]+={0,2}' -- "$PANEL_KEYS" | tr '\n' ' ') && [ -n "$PANEL" ] || out failed config 4 "$PANEL_KEYS cannot be read"
fi

read -r -d '' WORK << 'PY' || :
import base64, datetime, hashlib, json, os, pwd, re, stat, subprocess, sys

action, given, label, by, panel = sys.argv[1:6]
TYPES = {b'ssh-ed25519': None, b'ecdsa-sha2-nistp256': 65, b'ecdsa-sha2-nistp384': 97, b'ecdsa-sha2-nistp521': 133}
NAME, TEMP, LIMIT = 'authorized_keys', '.authorized_keys.edtech-access', 65536
OURS = re.compile(rb'(ssh-ed25519|ecdsa-sha2-nistp(?:256|384|521)) ([A-Za-z0-9+/]+={0,2}) '
                  rb'edtech-access:([A-Za-z0-9][A-Za-z0-9._@-]{0,39}):([A-Za-z0-9][A-Za-z0-9._@-]{0,39}):(\d{4}-\d\d-\d\d)')
LISTED = re.compile(rb'(ssh-rsa|ssh-ed25519|ecdsa-sha2-nistp(?:256|384|521)) ([A-Za-z0-9+/]+={0,2}) '
                    rb'(panel-access-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})')
ANY = re.compile(rb'(?:^|[ \t])((?:ssh|ecdsa|sk)-[A-Za-z0-9@.-]+)[ \t]+([A-Za-z0-9+/]+={0,2})(?=[ \t]|$)')


def blob_of(text):
    try:
        blob = base64.b64decode(text, validate=True)
    except ValueError:
        return None
    return blob if base64.b64encode(blob) == text else None


def fields(blob):
    found = []
    while blob:
        size = int.from_bytes(blob[:4], 'big')
        if len(blob) < 4 + size:
            return []
        found.append(blob[4:4 + size])
        blob = blob[4 + size:]
    return found


def good(kind, blob):
    """A key of a type that we take, with the parts and lengths of that type."""
    if kind not in TYPES or blob is None:
        return False
    got = fields(blob)
    if TYPES[kind] is None:
        return len(got) == 2 and got[0] == kind and len(got[1]) == 32
    return len(got) == 3 and got[0] == kind and got[1] == kind[-8:] and len(got[2]) == TYPES[kind] and got[2][:1] == b'\x04'


def rsa(kind, blob):
    got = fields(blob) if kind == b'ssh-rsa' and blob is not None else []
    return len(got) == 3 and got[0] == kind and len(got[2]) >= 128


def token(kind, blob):
    """A key on a security key (sk-): its parts, enough to believe that it can sign in."""
    got = fields(blob) if kind in (b'sk-ssh-ed25519@openssh.com', b'sk-ecdsa-sha2-nistp256@openssh.com') else []
    return len(got) == (3 if kind[:6] == b'sk-ssh' else 4) and len(got[-2]) in (32, 65)


def finger(blob):
    return 'SHA256:' + base64.b64encode(hashlib.sha256(blob).digest()).decode().rstrip('=')


def read_line(line):
    """What sshd sees in a line: None for an empty line or a comment, else (the key for the answer, usable without limits)."""
    text = line.rstrip(b'\r\n')
    ours = OURS.fullmatch(text)
    if ours and good(ours[1], blob_of(ours[2])):
        said = {'fingerprint': finger(blob_of(ours[2])), 'type': ours[1].decode(), 'label': ours[3].decode(),
                'added_by': ours[4].decode(), 'added_on': ours[5].decode(), 'managed': True}
        return said, True
    listed = LISTED.fullmatch(text)
    if listed and (good(listed[1], blob_of(listed[2])) or rsa(listed[1], blob_of(listed[2]))):
        said = {'fingerprint': finger(blob_of(listed[2])), 'type': listed[1].decode(), 'label': listed[3].decode(),
                'added_by': None, 'added_on': None, 'managed': True}
        return said, True
    text = text.strip(b' \t')
    if not text or text.startswith(b'#'):
        return None
    said = {'fingerprint': None, 'type': None, 'label': None, 'added_by': None, 'added_on': None, 'managed': False}
    bare = re.sub(rb'"(?:\\.|[^"\\])*"', b'""', text)   # the options may hold text that looks like a key
    for found in ANY.finditer(bare):
        blob = blob_of(found[2])
        if blob and fields(blob)[:1] == [found[1]]:
            said.update(fingerprint=finger(blob), type=found[1].decode())
            plain = found.start() == 0 and any(check(found[1], blob) for check in (good, rsa, token))
            return said, plain
    return said, False


def end(status, reason, code, lines=None, who='-'):
    keys = None if lines is None else [seen[0] for seen in map(read_line, lines) if seen]
    print(status, reason or '-', code, who)
    print(json.dumps(keys, separators=(',', ':')))
    sys.exit(0)


def safe(got, kind, me):
    return kind(got.st_mode) and got.st_uid == me and not got.st_mode & 0o022


me = os.getuid()
folder = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
try:
    home = os.open(pwd.getpwuid(me).pw_dir, folder)
    top = os.fstat(home)
    if top.st_uid not in (0, me) or top.st_mode & 0o022:
        end('failed', 'unsafe_file', 4)
    try:
        ssh = os.open('.ssh', folder, dir_fd=home)
    except FileNotFoundError:
        if action != 'add':
            end('ok' if action == 'show' else 'unchanged', None, 0, [])
        os.mkdir('.ssh', 0o700, dir_fd=home)
        ssh = os.open('.ssh', folder, dir_fd=home)
    if not safe(os.fstat(ssh), stat.S_ISDIR, me):
        end('failed', 'unsafe_file', 4)
    try:
        with open(os.open(NAME, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=ssh), 'rb') as file:
            before = os.fstat(file.fileno())
            if not safe(before, stat.S_ISREG, me) or before.st_nlink != 1 or before.st_size > LIMIT:
                end('failed', 'unsafe_file', 4)
            old = file.read(LIMIT + 1)
    except FileNotFoundError:
        before, old = None, b''
except OSError:
    end('failed', 'unsafe_file', 4)
lines = [part + b'\n' for part in old.split(b'\n')]   # only \n ends a line for sshd
lines = lines[:-1] if old.endswith(b'\n') or not old else lines[:-1] + [lines[-1][:-1]]
seen = [read_line(line) for line in lines]

if action == 'show':
    end('ok', None, 0, lines)
if action == 'add':
    kind, text = given.encode().split(b' ')
    blob = blob_of(text)
    if not good(kind, blob):
        end('refused', 'bad_key', 2)
    checked = subprocess.run(['ssh-keygen', '-l', '-f', '-'], input=given.encode() + b'\n', capture_output=True, timeout=10)
    if checked.returncode or finger(blob).encode() not in checked.stdout.split():   # a point that is not on the curve, for example
        end('refused', 'bad_key', 2)
    if text.decode() in panel.split():
        end('refused', 'panel_key', 6, lines)
    who = finger(blob)
    if any(one and one[0]['fingerprint'] == who for one in seen):
        end('unchanged', None, 0, lines, who)
    if sum(1 for one in seen if one and one[0]['managed']) >= 50:
        end('refused', 'too_many', 6, lines)
    today = datetime.datetime.now(datetime.timezone.utc).date().isoformat()
    new = lines[:]
    if new and not new[-1].endswith(b'\n'):
        new[-1] += b'\n'
    new.append(f'{given} edtech-access:{label}:{by}:{today}\n'.encode())
else:
    who = given
    hits = [i for i, one in enumerate(seen) if one and one[0]['fingerprint'] == who]
    if not hits:
        end('unchanged', None, 0, lines, who)
    if not all(seen[i][0]['managed'] for i in hits):   # another line has the same key: it would go on working
        end('refused', 'not_managed', 6, lines)
    if not any(one and one[1] for i, one in enumerate(seen) if i not in hits):
        end('refused', 'last_key', 6, lines)
    new = [line for i, line in enumerate(lines) if i not in hits]

if sum(map(len, new)) > LIMIT:
    end('refused', 'too_many', 6, lines)
made = False
try:
    try:
        os.unlink(TEMP, dir_fd=ssh)   # left by a run that was killed; whoever is alive holds the lock
    except FileNotFoundError:
        pass
    fd = os.open(TEMP, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=ssh)
    made = True
    with open(fd, 'wb') as file:
        file.write(b''.join(new))
        file.flush()
        os.fsync(file.fileno())
    try:
        now = os.stat(NAME, dir_fd=ssh, follow_symlinks=False)
    except FileNotFoundError:
        now = None
    same = now is None if before is None else now is not None and \
        (now.st_ino, now.st_size, now.st_mtime_ns) == (before.st_ino, before.st_size, before.st_mtime_ns)
    if not same:   # somebody edits it by hand right now
        os.unlink(TEMP, dir_fd=ssh)
        end('busy', 'busy', 3)
    os.rename(TEMP, NAME, src_dir_fd=ssh, dst_dir_fd=ssh)
    made = False
    os.fsync(ssh)
except OSError:
    if made:
        try:
            os.unlink(TEMP, dir_fd=ssh)
        except OSError:
            pass
    end('failed', 'write_failed', 5)
end('added' if action == 'add' else 'removed', None, 0, new, who)
PY

exec 9> "$LOCK" || out failed config 4 "$LOCK cannot be opened"
flock -w 10 9 || out busy busy 3 "another change is at work"
ANSWER=$(cd / && timeout -k 5 30 runuser -u "$PERSON" -- python3 -I -c "$WORK" "$ACTION" "$GIVEN" "$LABEL" "$BY" "$PANEL" 9>&- < /dev/null 2> /dev/null)
SAID=${ANSWER%%$'\n'*}; GOT=${ANSWER#*$'\n'}
SAID_RE='^(ok|added|removed|unchanged|refused|busy|failed) ([a-z_]+|-) ([0-6]) (SHA256:[A-Za-z0-9+/]{43}|-)$'
GOT_RE='^(null|\[[]A-Za-z0-9{}:,"+/._@[-]*\])$'
[[ $SAID =~ $SAID_RE ]] || out failed write_failed 5 "no answer that can be read: call show to see the file"
status=${BASH_REMATCH[1]}; reason=${BASH_REMATCH[2]#-}; code=${BASH_REMATCH[3]}; who=${BASH_REMATCH[4]}
[[ $GOT =~ $GOT_RE ]] || out failed write_failed 5 "no answer that can be read: call show to see the file"
KEYS=$GOT
case $status in added | removed) logger -t edtech-ops -p auth.notice -- "access: $status $who${LABEL:+ label $LABEL by $BY} for $PERSON" || : ;; esac
out "$status" "$reason" "$code"
