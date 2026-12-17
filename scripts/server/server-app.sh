#!/usr/bin/env bash
# server-app.sh: prepare the deploy account and app folder on Ubuntu 24.04 for the control panel's Prepare
# stage S3 (docs/EDTECH_OPS.md "server-app.sh (Prepare stage S3)").
#
# Run as root, after the baseline, by the control panel over SSH (or by the owner in a root shell):
#   server-app.sh --app-dir <abs> --slug <slug> --files <dir> [--owner-keys <file>] [--adopt]
# What it does, each step only when needed (a re-run changes nothing):
#   1. checks the ten release roles against SHA256SUMS and validates all supplied public key lines before
#      changing the deploy account or app folder;
#   2. creates deploy with uid/gid 1000, a locked password, /bin/bash, /home/deploy and sudo group membership.
#      An existing deploy account must have uid 1000 and home /home/deploy. Its password is preserved.
#      An ordinary run adds missing sudo group membership. Sudo policy stays the owner's decision.
#   3. checks the app's install directories for root ownership and no group or world write access;
#   4. checks the deploy home's StrictModes metadata and, with --owner-keys, appends missing public keys
#      to /home/deploy/.ssh/authorized_keys. Prepares private backups and media/staticfiles owned by 1000:1000;
#   5. installs the ten release files and seeds client-config.json once. The nginx files are stored for
#      server-sites.sh to install later.
# --adopt preserves existing files and directory metadata, and still appends missing owner keys.
# It preserves existing sudo membership and refuses unsafe directories. Ordinary runs repair unsafe metadata.
# One run at a time (a lock in /run).
# The LAST line on stdout is always one JSON result line, also on a refusal or a failure (an EXIT trap):
#   {"step":"result","tool":"server-app","status":"ok"|"failed","exit_code":N,"changed":N,"reason":"..."|null,
#    "deploy_user":"created"|"present"|null,"sudo":"group"|"none"|null,"password":"locked"|"empty"|"set"|null,
#    "owner_keys":N|null,"media_owner":"1000:1000"|null,
#    "files":N|null,"kept":[...],"added":[...],"sha256":"<this script>"}
# exit_code: 0 ok, 1 refused or failed, 2 a bad argument.
set -Eeuo pipefail
exec 8>&-
umask 022
export LC_ALL=C PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

# role, destination relative to the app, and mode
readonly ROLES=(
  'compose docker-compose.prod.yml 0644'
  'backup deploy/backup.sh 0755'
  'offsite_backup deploy/offsite-restic.sh 0755'
  'restore deploy/restore.sh 0755'
  'client_config_example deploy/client-config.example.json 0644'
  'nginx_site_frontend deploy/nginx/frontend.conf 0644'
  'nginx_site_dashboard deploy/nginx/dashboard.conf 0644'
  'nginx_site_api deploy/nginx/api.conf 0644'
  'nginx_rate_limit deploy/nginx/rate-limit.conf 0644'
  'nginx_default_deny deploy/nginx/00-default-deny.conf 0644'
)

APP=""; SLUG=""; FILES_DIR=""; OWNER_KEYS_FILE=""; OWNER_KEYS_SET=0; ADOPT=0
REASON=""; changed=(); kept=(); added=(); DEPLOY_USER=""; SUDO=""; PASSWORD=""; OWNER_KEYS=null; MEDIA_OWNER=""; FILES=null
WORK=""; INSTALL_TMP=""
json_str() {  # a JSON string, or null when empty; control characters dropped, \ and " escaped
  [ -n "$1" ] || { printf 'null'; return; }
  printf '"%s"' "$(printf '%s' "$1" | tr -d '\000-\037\177' | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g')"
}
json_array() {
  local list="" item
  for item in "$@"; do list+="${list:+,}$(json_str "$item")"; done
  printf '[%s]' "$list"
}
result_line() {
  local rc=$? status=ok
  set +e   # nothing in here may end the script before the result line
  [ -z "$INSTALL_TMP" ] || rm -f -- "$INSTALL_TMP"
  [ -z "$WORK" ] || rm -rf -- "$WORK"
  [ "$rc" -eq 0 ] || [ "$rc" -eq 2 ] || rc=1   # the contract: 0 ok, 1 refused or failed, 2 a bad argument
  [ "$rc" -eq 0 ] || status=failed
  printf '{"step":"result","tool":"server-app","status":"%s","exit_code":%d,"changed":%d,"reason":%s,"deploy_user":%s,"sudo":%s,"password":%s,"owner_keys":%s,"media_owner":%s,"files":%s,"kept":%s,"added":%s,"sha256":%s}\n' \
    "$status" "$rc" "${#changed[@]}" "$(json_str "$REASON")" "$(json_str "$DEPLOY_USER")" "$(json_str "$SUDO")" \
    "$(json_str "$PASSWORD")" "$OWNER_KEYS" "$(json_str "$MEDIA_OWNER")" "$FILES" "$(json_array "${kept[@]}")" "$(json_array "${added[@]}")" \
    "$(json_str "$(sha256sum "$0" 2>/dev/null | cut -d' ' -f1)")"
  exit "$rc"
}
trap result_line EXIT
trap 'REASON=${REASON:-"an app step failed at line $LINENO"}' ERR
while [ $# -gt 0 ]; do
  case $1 in
    --app-dir) [ $# -ge 2 ] || { REASON="--app-dir needs a value"; exit 2; }; APP=$2; shift 2 ;;
    --slug) [ $# -ge 2 ] || { REASON="--slug needs a value"; exit 2; }; SLUG=$2; shift 2 ;;
    --files) [ $# -ge 2 ] || { REASON="--files needs a value"; exit 2; }; FILES_DIR=$2; shift 2 ;;
    --owner-keys) [ $# -ge 2 ] || { REASON="--owner-keys needs a value"; exit 2; }; OWNER_KEYS_FILE=$2; OWNER_KEYS_SET=1; shift 2 ;;
    --adopt) ADOPT=1; shift ;;
    *) REASON="unknown argument"; exit 2 ;;
  esac
done
die() { echo "server-app: $*" >&2; REASON=$*; exit 1; }
slug_re='[a-z0-9][a-z0-9-]{1,38}[a-z0-9]'
[[ $SLUG =~ ^$slug_re$ ]] || { REASON="--slug must be 3 to 40 lowercase letters, digits or hyphens, with alphanumeric ends"; exit 2; }
[[ $APP =~ ^/opt/edtech/$slug_re$ && ${APP##*/} == "$SLUG" ]] || { REASON="--app-dir must be /opt/edtech/<slug> and match --slug"; exit 2; }
[[ $FILES_DIR == /* && -d $FILES_DIR ]] || { REASON="--files must be an existing absolute directory"; exit 2; }
if [ "$OWNER_KEYS_SET" -eq 1 ] && [ ! -f "$OWNER_KEYS_FILE" ]; then
  REASON="--owner-keys must be an existing file"; exit 2
fi
[ "$(id -u)" -eq 0 ] || die "run as root"
exec 9> /run/edtech-app.lock
flock -n 9 || die "another server-app run is in progress"

# 1. Check the manifest and a private copy of the exact bytes to be installed.
WORK=$(mktemp -d /tmp/edtech-app.XXXXXX)
declare -A expected=() seen=()
for entry in "${ROLES[@]}"; do
  read -r role dest mode <<< "$entry"
  expected[$role]=1
done
[ -f "$FILES_DIR/SHA256SUMS" ] && [ ! -L "$FILES_DIR/SHA256SUMS" ] || die "files: SHA256SUMS must be a regular file"
cp -- "$FILES_DIR/SHA256SUMS" "$WORK/SHA256SUMS" || die "files: could not read SHA256SUMS"
cmp -s "$WORK/SHA256SUMS" <(tr -d '\000' < "$WORK/SHA256SUMS") || die "files: invalid SHA256SUMS entry"
sum_re='^[a-fA-F0-9]{64} [ *]([a-z_]+)$'
while IFS= read -r line || [ -n "$line" ]; do
  [[ $line =~ $sum_re ]] || die "files: invalid SHA256SUMS entry"
  role=${BASH_REMATCH[1]}
  [ "${expected[$role]:-}" ] || die "files: unexpected role $role"
  [ -z "${seen[$role]:-}" ] || die "files: duplicate role $role"
  seen[$role]=1
done < "$WORK/SHA256SUMS"
for entry in "${ROLES[@]}"; do
  read -r role dest mode <<< "$entry"
  [ "${seen[$role]:-}" ] || die "files: missing role $role in SHA256SUMS"
  [ -f "$FILES_DIR/$role" ] && [ ! -L "$FILES_DIR/$role" ] || die "files: $role must be a regular file"
  cp -- "$FILES_DIR/$role" "$WORK/$role" || die "files: could not read $role"
done
(cd "$WORK" && sha256sum --check --strict --status SHA256SUMS) || die "files: checksum verification failed"

# Keep SSH operations on open file descriptors so root never follows links in deploy's writable home.
deploy_ssh() {
  python3 - "$WORK" "$ADOPT" "$@" 9>&- <<'PY'
import errno
import os
import re
import stat
import subprocess
import sys
import tempfile
from pathlib import Path

work, adopt, source, *deploy_ids = sys.argv[1:]
work = Path(work)
dir_flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
key_types = {
    b"ssh-ed25519": (b"ED25519", 256),
    b"ecdsa-sha2-nistp256": (b"ECDSA", 256),
    b"ecdsa-sha2-nistp384": (b"ECDSA", 384),
    b"ecdsa-sha2-nistp521": (b"ECDSA", 521),
    b"ssh-rsa": (b"RSA", 3072),
}
key_options = re.compile(rb'(?:[^ \t"\\]|\\.|"(?:[^"\\]|\\.)*")+[ \t]+')

def key_identity(line):
    fields = line.split(None, 2)
    if len(fields) < 2 or fields[0] not in key_types or not line.startswith(fields[0]):
        raise ValueError("expected a supported public key at the start of the line")
    if re.search(rb"[\x00-\x08\x0a-\x1f\x7f]", line):
        raise ValueError("unexpected control character")
    if not re.fullmatch(rb"[A-Za-z0-9+/]+={0,2}", fields[1]):
        raise ValueError("invalid public key encoding")
    with tempfile.NamedTemporaryFile(dir=work) as key:
        key.write(line + b"\n")
        key.flush()
        result = subprocess.run(
            ["ssh-keygen", "-l", "-f", key.name], capture_output=True, check=False
        )
    if result.returncode:
        raise ValueError("invalid public key")
    bits, *_, algorithm = result.stdout.split()
    expected_algorithm, expected_bits = key_types[fields[0]]
    if algorithm != b"(" + expected_algorithm + b")" or not bits.isdigit():
        raise ValueError("key type does not match")
    if fields[0] == b"ssh-rsa":
        if int(bits) < expected_bits:
            raise ValueError("RSA key must be at least 3072 bits")
    elif int(bits) != expected_bits:
        raise ValueError("key size does not match")
    return tuple(fields[:2])

def installed_identity(line):
    line = line.lstrip()
    if not line or line.startswith(b"#"):
        raise ValueError("not a key line")
    if line.split(None, 1)[0] not in key_types:
        options = key_options.match(line)
        if options:
            line = line[options.end():]
    return key_identity(line)

def validate():
    with open(source, "rb") as keys, (work / "owner-keys").open("wb") as validated:
        for number, line in enumerate(keys, 1):
            line = line.rstrip(b"\r\n")
            if not line.strip() or line.lstrip().startswith(b"#"):
                continue
            try:
                key_identity(line)
            except ValueError as error:
                raise ValueError(f"owner_keys: line {number}: {error}") from None
            validated.write(line + b"\n")

def set_metadata(fd, mode, created):
    if adopt == "1" and not created:
        return False
    uid, gid = map(int, deploy_ids)
    metadata = os.fstat(fd)
    ownership_differs = (metadata.st_uid, metadata.st_gid) != (uid, gid)
    if ownership_differs:
        os.fchown(fd, uid, gid)
    mode_differs = stat.S_IMODE(metadata.st_mode) != mode
    if mode_differs:
        os.fchmod(fd, mode)
    return created or ownership_differs or mode_differs

def prepare_home():
    parent = os.open("/home", dir_flags)
    try:
        try:
            os.mkdir("deploy", 0o750, dir_fd=parent)
            created = True
        except FileExistsError:
            created = False
        home = os.open("deploy", dir_flags, dir_fd=parent)
    finally:
        os.close(parent)
    if created:
        return home, set_metadata(home, 0o750, True)

    uid, gid = map(int, deploy_ids)
    metadata = os.fstat(home)
    mode = stat.S_IMODE(metadata.st_mode)
    # StrictModes: owned by deploy or root, not group/world-writable; a root-owned home must still let deploy in
    # (sshd reads authorized_keys as the user)
    deploy_can_enter = metadata.st_uid == uid or (
        metadata.st_uid == 0 and (mode & 0o001 or (metadata.st_gid == gid and mode & 0o010)))
    if deploy_can_enter and not mode & 0o022:
        return home, False
    if adopt == "1":
        raise ValueError("unsafe /home/deploy (StrictModes)")
    os.fchown(home, uid, gid)
    os.fchmod(home, mode & ~0o022)
    return home, True

def install_keys(home):
    try:
        os.mkdir(".ssh", 0o700, dir_fd=home)
        created_dir = True
    except FileExistsError:
        created_dir = False
    ssh = os.open(".ssh", dir_flags, dir_fd=home)
    directory_changed = set_metadata(ssh, 0o700, created_dir)

    flags = os.O_RDWR | os.O_APPEND | os.O_NOFOLLOW | os.O_NONBLOCK
    try:
        fd = os.open("authorized_keys", flags | os.O_CREAT | os.O_EXCL, 0o600, dir_fd=ssh)
        created_file = True
    except FileExistsError:
        fd = os.open("authorized_keys", flags, dir_fd=ssh)
        created_file = False
    os.close(ssh)
    metadata = os.fstat(fd)
    if not stat.S_ISREG(metadata.st_mode) or metadata.st_nlink != 1:
        raise ValueError("owner_keys: authorized_keys must be a regular file with one link")

    with os.fdopen(fd, "a+b") as authorized:
        authorized.seek(0)
        contents = authorized.read()
        present = set()
        count = 0
        for line in contents.splitlines():
            try:
                present.add(installed_identity(line))
            except ValueError:
                continue
            count += 1
        missing = []
        for line in (work / "owner-keys").read_bytes().splitlines():
            identity = tuple(line.split(None, 2)[:2])
            if identity not in present:
                missing.append(line + b"\n")
                present.add(identity)
        file_changed = set_metadata(authorized.fileno(), 0o600, created_file)
        if missing:
            if contents and not contents.endswith(b"\n"):
                authorized.write(b"\n")
            authorized.writelines(missing)
        return count + len(missing), int(directory_changed), int(file_changed or bool(missing))

error_prefix = "owner_keys: "
try:
    if deploy_ids:
        error_prefix = "deploy home: "
        home, home_changed = prepare_home()
        try:
            error_prefix = "owner_keys: "
            count, ssh_changed, keys_changed = install_keys(home) if source else ("null", 0, 0)
        finally:
            os.close(home)
        print(count, int(home_changed), ssh_changed, keys_changed)
    else:
        validate()
except ValueError as error:
    print(error)
    sys.exit(1)
except OSError as error:
    if error_prefix == "deploy home: " and error.errno in (errno.ENOTDIR, errno.ELOOP):
        print("unsafe /home/deploy (StrictModes)")
    else:
        print(error_prefix + (error.strerror or "could not process the file"))
    sys.exit(1)
PY
}

command -v python3 >/dev/null || die "python3 is required to check /home/deploy"
if [ "$OWNER_KEYS_SET" -eq 1 ]; then
  command -v ssh-keygen >/dev/null || die "owner_keys: ssh-keygen is required"
  key_result=$(deploy_ssh "$OWNER_KEYS_FILE") || die "${key_result:-owner_keys: validation failed}"
fi

# 2. The deploy account. Only a newly created account gets its password locked.
if deploy_entry=$(getent passwd deploy); then
  IFS=: read -r _ _ uid _ _ deploy_home _ <<< "$deploy_entry"
  [ "$uid" = 1000 ] || die "deploy is uid $uid, not 1000"
  [ "$deploy_home" = /home/deploy ] || die "deploy home is $deploy_home, not /home/deploy"
  DEPLOY_USER=present
else
  if occupied=$(getent passwd 1000); then die "uid 1000 is taken by ${occupied%%:*}"; fi
  getent group sudo >/dev/null || die "sudo group is missing"
  if deploy_group=$(getent group deploy); then
    IFS=: read -r _ _ gid _ <<< "$deploy_group"
    [ "$gid" = 1000 ] || die "deploy group is gid $gid, not 1000"
  else
    if occupied=$(getent group 1000); then die "gid 1000 is taken by ${occupied%%:*}"; fi
    groupadd -g 1000 deploy 9>&- || die "could not create deploy group"
    changed+=(deploy_group)
  fi
  useradd -u 1000 -g 1000 -G sudo -s /bin/bash -d /home/deploy -m deploy 9>&- || die "could not create deploy"
  changed+=(deploy_user)
  DEPLOY_USER=created
  passwd -l deploy 9>&- >/dev/null || die "could not lock deploy's password"
fi

if password_info=$(passwd -S deploy 9>&- 2>/dev/null); then
  read -r _ password_status _ <<< "$password_info"
  case $password_status in
    L) PASSWORD=locked ;;
    NP) PASSWORD=empty ;;
    P) PASSWORD="set" ;;
  esac
fi
deploy_groups=$(id -nG deploy)
SUDO=none
if [[ " $deploy_groups " != *" sudo "* ]] && [ "$DEPLOY_USER" = present ] && [ "$ADOPT" -eq 0 ]; then
  usermod -aG sudo deploy 9>&- || die "could not add deploy to sudo"
  changed+=(deploy_sudo)
  deploy_groups=$(id -nG deploy)
fi
if [[ " $deploy_groups " == *" sudo "* ]]; then SUDO=group; fi

# 3. Secure all install directories before publishing any files.
ensure_dir() {
  local path=$1 owner=$2 mode=$3 label=${4:-} require_root=${5:-0} metadata uid gid permissions
  [ ! -L "$path" ] || die "$path must be a directory, not a symlink"
  if [ -d "$path" ]; then
    if [ "$ADOPT" -eq 1 ] && [ "$require_root" -eq 0 ]; then
      kept+=("$label")
      return
    fi
    metadata=$(stat -c '%u:%g:%a' -- "$path")
    IFS=: read -r uid gid permissions <<< "$metadata"
    if [ "$ADOPT" -eq 1 ]; then
      if [ "$uid" != 0 ] || (( (8#$permissions & 022) != 0 )); then
        die "unsafe directory $path: owner/mode"
      fi
      [ -z "$label" ] || kept+=("$label")
    elif [ "$uid:$gid:${permissions: -3}" != "$owner:$mode" ]; then
      chown "$owner" -- "$path"
      chmod "$mode" -- "$path"
      changed+=("$path")
    fi
  else
    [ ! -e "$path" ] || die "$path must be a directory"
    install -d -o "${owner%:*}" -g "${owner#*:}" -m "$mode" -- "$path" 9>&-
    changed+=("$path")
    [ -z "$label" ] || added+=("$label")
  fi
}
ensure_dir /opt/edtech 0:0 755 "" 1
ensure_dir "$APP" 0:0 755 "" 1
ensure_dir "$APP/backend" 0:0 755 backend 1
ensure_dir "$APP/deploy" 0:0 755 deploy 1
ensure_dir "$APP/deploy/nginx" 0:0 755 deploy/nginx 1

# 4. Check the deploy home, append missing owner keys and prepare app storage.
key_gid=$(id -g deploy)
key_result=$(deploy_ssh "$OWNER_KEYS_FILE" 1000 "$key_gid") || die "${key_result:-could not prepare /home/deploy}"
read -r OWNER_KEYS home_changed ssh_changed keys_changed <<< "$key_result"
[ "$home_changed" = 0 ] || changed+=(/home/deploy)
[ "$ssh_changed" = 0 ] || changed+=(.ssh)
[ "$keys_changed" = 0 ] || changed+=(authorized_keys)

ensure_dir "$APP/backups" 0:0 700 backups
ensure_dir "$APP/backend/media" 1000:1000 755 backend/media
ensure_dir "$APP/backend/staticfiles" 1000:1000 755 backend/staticfiles
if [ "$(stat -c '%u:%g' -- "$APP/backend/media")" = 1000:1000 ]; then MEDIA_OWNER=1000:1000; fi

# 5. Publish role files with a rename from the same directory.
put() {
  local source=$1 target=$2 mode=$3 move=$4
  INSTALL_TMP=$(mktemp "${target%/*}/.edtech-app.XXXXXX")
  install -o root -g root -m "$mode" -- "$source" "$INSTALL_TMP" 9>&-
  mv "$move" -T -- "$INSTALL_TMP" "$target"
  [ ! -e "$INSTALL_TMP" ] || die "$target appeared during installation; re-run"
  INSTALL_TMP=""
  changed+=("$target")
}
FILES=0
for entry in "${ROLES[@]}"; do
  read -r role dest mode <<< "$entry"
  target=$APP/$dest
  identical=0
  if [ -f "$target" ] && [ ! -L "$target" ] && cmp -s "$WORK/$role" "$target"; then identical=1; fi
  if [ -e "$target" ] || [ -L "$target" ]; then
    if [ "$ADOPT" -eq 1 ]; then
      kept+=("$role")
      [ "$identical" -eq 1 ] || continue
    elif [ "$identical" -eq 0 ] || [ "$(stat -c '%u:%g:%a' -- "$target")" != "0:0:${mode#0}" ]; then
      put "$WORK/$role" "$target" "$mode" -f
    fi
  else
    put "$WORK/$role" "$target" "$mode" -n
    added+=("$role")
  fi
  FILES=$((FILES + 1))
done
if [ -e "$APP/client-config.json" ] || [ -L "$APP/client-config.json" ]; then
  kept+=(client-config.json)
else
  put "$WORK/client_config_example" "$APP/client-config.json" 0644 -n
  added+=(client-config.json)
fi

echo "server-app: ok; changed: ${#changed[@]}"
printf '  %s\n' "${changed[@]:-(nothing)}"
