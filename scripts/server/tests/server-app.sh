#!/usr/bin/env bash
# server-app.sh on a bare ubuntu:24.04 container with the repo mounted read-only. Needs Docker and Python 3.
#
#   scripts/server/tests/server-app.sh
#
# Proves: argument, checksum, key and UID refusals leave the app and deploy account untouched; install uses the
# release's actual files and requested metadata; re-runs are idempotent; adopt preserves existing data and
# appends missing keys once. Also checks account reporting, unsafe directory handling and failure reasons.
# Every invocation checks its last stdout line against the real exit code.
set -uo pipefail
ROOT=$(cd "$(dirname "$0")/../../.." && pwd)
C=edtech-app-test-$$
FAILS=0
ok() { echo "PASS  $1"; }
no() { echo "FAIL  $1"; FAILS=$((FAILS + 1)); }
cx() { docker exec "$C" bash -c "$1"; }
run() {  # run <args>: the script's stdout (stderr dropped); its exit code in $RC
  OUT=$(docker exec "$C" /repo/scripts/server/server-app.sh "$@" </dev/null 2>/dev/null); RC=$?
  printf '%s\n' "$OUT" | sed 's/^/    /'
}
last() {  # last <python expression on d, the last stdout line as JSON>; its exit_code must be the real one
  printf '%s\n' "$OUT" | tail -n 1 | python3 -c 'import json,sys; d=json.load(sys.stdin); rc=int(sys.argv[2]); sys.exit(0 if d["step"]=="result" and d["tool"]=="server-app" and d["exit_code"]==rc and d["status"]==("failed" if rc else "ok") and d["sha256"]==sys.argv[3] and eval(sys.argv[1]) else 1)' "$1" "$RC" "$SHA256"
}
check() { local name=$1; shift; if "$@"; then ok "$name"; else no "$name"; fi; }
trap 'docker rm -f "$C" > /dev/null 2>&1' EXIT

docker run -d --platform linux/amd64 --name "$C" -v "$ROOT:/repo:ro" ubuntu:24.04 sleep infinity > /dev/null || { echo "cannot start ubuntu:24.04"; exit 1; }
cx 'apt-get -qq update && DEBIAN_FRONTEND=noninteractive apt-get -qq install -y --no-install-recommends openssh-client sudo python3 > /dev/null' || exit 1
# Some Ubuntu 24.04 base images ship a default ubuntu user. Set up the free-UID fixture explicitly.
cx 'if getent passwd ubuntu >/dev/null; then userdel -r ubuntu; fi' || exit 1

# role source in /repo (also its destination under the app) and mode.
roles=(
  'compose docker-compose.prod.yml 644'
  'backup deploy/backup.sh 755'
  'offsite_backup deploy/offsite-restic.sh 755'
  'restore deploy/restore.sh 755'
  'client_config_example deploy/client-config.example.json 644'
  'nginx_site_frontend deploy/nginx/frontend.conf 644'
  'nginx_site_dashboard deploy/nginx/dashboard.conf 644'
  'nginx_site_api deploy/nginx/api.conf 644'
  'nginx_rate_limit deploy/nginx/rate-limit.conf 644'
  'nginx_default_deny deploy/nginx/00-default-deny.conf 644'
)
APP=/opt/edtech/test-app
args=(--app-dir "$APP" --slug test-app --files /tmp/files)
cx 'mkdir /tmp/files' || exit 1
names=()
for entry in "${roles[@]}"; do
  read -r role source mode <<< "$entry"
  cx "cp /repo/$source /tmp/files/$role" || exit 1
  names+=("$role")
done
SHA256=$(cx 'sha256sum /repo/scripts/server/server-app.sh | cut -d" " -f1')
cx "cd /tmp/files && sha256sum ${names[*]} > SHA256SUMS && cp -a /tmp/files /tmp/valid" || exit 1
cx 'ssh-keygen -q -t ed25519 -N "" -f /tmp/ed25519 && ssh-keygen -q -t rsa -b 2048 -N "" -f /tmp/rsa && ssh-keygen -q -t ecdsa -b 521 -N "" -f /tmp/ecdsa' || exit 1
cx 'sed "s/^/restrict /" /tmp/ed25519.pub > /tmp/options; echo garbage > /tmp/garbage' || exit 1
cx 'printf "# owner key\n\n" > /tmp/owner.pub && cat /tmp/ed25519.pub >> /tmp/owner.pub' || exit 1

run --app-dir /opt/test-app --slug test-app --files /tmp/files
check "app-dir outside /opt/edtech" last 'd["exit_code"]==2 and "--app-dir" in d["reason"]'
run --app-dir "$APP" --slug other-app --files /tmp/files
check "app-dir basename and slug differ" last 'd["exit_code"]==2 and "--app-dir" in d["reason"]'
run --app-dir "$APP" --slug BAD --files /tmp/files
check "bad slug" last 'd["exit_code"]==2 and "--slug" in d["reason"]'
run --app-dir "$APP" --slug test-app --files tmp/files
check "relative files directory" last 'd["exit_code"]==2 and "--files" in d["reason"]'
run --bogus
check "unknown argument" last 'd["exit_code"]==2 and d["reason"]=="unknown argument" and d["password"] is None'

untouched() { cx '[ ! -e /opt/edtech ] && ! getent passwd deploy >/dev/null'; }
check "bad arguments change nothing" untouched

bad_files() {
  cx "rm -rf /tmp/files && cp -a /tmp/valid /tmp/files && cd /tmp/files && $2" || exit 1
  run "${args[@]}"
  check "$1" last 'd["exit_code"]==1 and d["reason"].startswith("files: ") and d["changed"]==0'
  check "$1 leaves the app and deploy untouched" untouched
}
bad_files "wrong hash" 'echo wrong >> compose'
bad_files "missing role" 'sed -i "/  compose$/d" SHA256SUMS'
bad_files "extra name" 'cp compose extra && sha256sum extra >> SHA256SUMS'
bad_files "symlink role" 'rm compose && ln -s /tmp/valid/compose compose'
bad_files "duplicate role" 'sha256sum compose >> SHA256SUMS'
bad_files "path in manifest" 'sed -i "s/  compose$/  .\/compose/" SHA256SUMS'
cx 'rm -rf /tmp/files && cp -a /tmp/valid /tmp/files' || exit 1

for key in rsa.pub options ed25519 garbage; do
  run "${args[@]}" --owner-keys "/tmp/$key"
  check "refuse owner key input $key" last 'd["exit_code"]==1 and d["reason"].startswith("owner_keys: line 1: ") and d["changed"]==0'
  check "owner key refusal $key leaves the app and deploy untouched" untouched
done
cx 'cat /tmp/ed25519.pub /tmp/garbage > /tmp/bad-second' || exit 1
run "${args[@]}" --owner-keys /tmp/bad-second
check "validate all key lines before changing anything" last 'd["exit_code"]==1 and d["reason"].startswith("owner_keys: line 2: ") and d["changed"]==0'
check "a bad second line leaves the app and deploy untouched" untouched

cx 'useradd -u 1000 occupied' || exit 1
run "${args[@]}"
check "UID 1000 already taken" last 'd["exit_code"]==1 and d["reason"]=="uid 1000 is taken by occupied"'
check "UID refusal leaves the app and deploy untouched" untouched
cx 'userdel occupied && useradd -u 1200 deploy' || exit 1
run "${args[@]}"
check "existing deploy with the wrong UID refused" last 'd["exit_code"]==1 and d["reason"]=="deploy is uid 1200, not 1000"'
cx 'userdel deploy' || exit 1

cx 'useradd -u 1000 -g users -d /home/other-deploy deploy' || exit 1
run "${args[@]}"
check "existing deploy with the wrong home refused" last 'd["exit_code"]==1 and d["reason"]=="deploy home is /home/other-deploy, not /home/deploy"'
check "home path refusal leaves the app untouched" cx '[ ! -e /opt/edtech ]'
cx 'userdel deploy' || exit 1

run "${args[@]}" --owner-keys /tmp/owner.pub
check "first run creates deploy and installs all roles plus the client config" last 'd["exit_code"]==0 and d["changed"]>0 and d["deploy_user"]=="created" and d["sudo"]=="group" and d["password"]=="locked" and d["owner_keys"]==1 and d["files"]==10 and d["media_owner"]=="1000:1000" and "compose" in d["added"] and "client-config.json" in d["added"] and d["kept"]==[]'
check "deploy account UID, GID, shell, home, locked password and sudo group" cx '
  [ "$(id -u deploy):$(id -g deploy)" = "1000:1000" ] &&
  getent passwd deploy | grep -q ":/home/deploy:/bin/bash$" &&
  passwd -S deploy | grep -q "^deploy L " &&
  id -Gn deploy | grep -qw sudo &&
  ! grep -rqs NOPASSWD /etc/sudoers.d'
check "SSH directory, file metadata and owner key" cx '
  [ "$(stat -c %u:%g:%a /home/deploy/.ssh)" = 1000:1000:700 ] &&
  [ "$(stat -c %u:%g:%a /home/deploy/.ssh/authorized_keys)" = 1000:1000:600 ] &&
  cmp -s /tmp/ed25519.pub /home/deploy/.ssh/authorized_keys'
for dir in /opt/edtech "$APP" "$APP/backend" "$APP/deploy" "$APP/deploy/nginx"; do
  check "$dir is root-owned mode 0755" cx "[ \$(stat -c %u:%g:%a $dir) = 0:0:755 ]"
done
for dir in backend/media backend/staticfiles; do
  check "$dir is owned by 1000:1000" cx "[ \$(stat -c %u:%g:%a $APP/$dir) = 1000:1000:755 ]"
done
check "backups is root-owned mode 0700" cx "[ \$(stat -c %u:%g:%a $APP/backups) = 0:0:700 ]"
for entry in "${roles[@]}"; do
  read -r role source mode <<< "$entry"
  check "$role content and metadata" cx "cmp -s /tmp/files/$role $APP/$source && [ \$(stat -c %u:%g:%a $APP/$source) = 0:0:$mode ]"
done
check "client config content and metadata" cx "cmp -s /tmp/files/client_config_example $APP/client-config.json && [ \$(stat -c %u:%g:%a $APP/client-config.json) = 0:0:644 ]"

run "${args[@]}" --owner-keys /tmp/owner.pub
check "second run changes nothing" last 'd["exit_code"]==0 and d["changed"]==0 and d["files"]==10 and d["owner_keys"]==1 and d["deploy_user"]=="present" and d["added"]==[]'

cx "echo edited > $APP/docker-compose.prod.yml && chown root:root $APP/backend/{media,staticfiles}" || exit 1
run "${args[@]}"
check "ordinary run replaces edited compose and reports media repair" last 'd["exit_code"]==0 and d["changed"]>=3 and d["files"]==10 and d["owner_keys"] is None'
check "ordinary run repairs compose, media and staticfiles" cx "cmp -s /tmp/files/compose $APP/docker-compose.prod.yml && [ \$(stat -c %u:%g $APP/backend/media) = 1000:1000 ] && [ \$(stat -c %u:%g $APP/backend/staticfiles) = 1000:1000 ]"

cx "echo edited > $APP/docker-compose.prod.yml && echo customized > $APP/client-config.json &&
  chmod 0750 $APP/backend/media && chown root:root $APP/backend/media &&
  rm $APP/deploy/nginx/api.conf && rm -r $APP/backend/staticfiles &&
  usermod -s /bin/sh deploy && getent passwd deploy >/tmp/deploy-before &&
  sed 's/ [^ ]*$/ updated-comment/' /tmp/ed25519.pub >/tmp/adopt.pub &&
  cat /tmp/ecdsa.pub /tmp/ecdsa.pub >>/tmp/adopt.pub &&
  sed 's/^/command=\"echo owner\",restrict /' /tmp/ed25519.pub >/tmp/existing.pub &&
  cat /tmp/existing.pub >/home/deploy/.ssh/authorized_keys &&
  chmod 0710 /home/deploy/.ssh && chmod 0640 /home/deploy/.ssh/authorized_keys &&
  truncate -s -1 /home/deploy/.ssh/authorized_keys" || exit 1
run "${args[@]}" --owner-keys /tmp/adopt.pub --adopt
check "adopt keeps edited files and directory and installs missing items" last 'd["exit_code"]==0 and d["deploy_user"]=="present" and d["owner_keys"]==2 and d["files"]==9 and d["media_owner"] is None and {"compose","client-config.json","backend/media"}<=set(d["kept"]) and {"nginx_site_api","backend/staticfiles"}<=set(d["added"])'
check "adopt preserves the account, compose, client config and directory metadata" cx "
  getent passwd deploy | cmp -s /tmp/deploy-before - &&
  grep -qx edited $APP/docker-compose.prod.yml && grep -qx customized $APP/client-config.json &&
  [ \$(stat -c %u:%g:%a $APP/backend/media) = 0:0:750 ]"
check "adopt appends the missing key once and preserves the existing key line" cx '
  cat /tmp/existing.pub /tmp/ecdsa.pub | cmp -s - /home/deploy/.ssh/authorized_keys &&
  [ "$(stat -c %a /home/deploy/.ssh)" = 710 ] &&
  [ "$(stat -c %a /home/deploy/.ssh/authorized_keys)" = 640 ]'
run "${args[@]}" --owner-keys /tmp/adopt.pub --adopt
check "adopt re-run adds nothing" last 'd["exit_code"]==0 and d["changed"]==0 and d["owner_keys"]==2 and d["added"]==[]'

cx 'gpasswd -d deploy sudo && echo "deploy:fixture-password" | chpasswd && getent shadow deploy >/tmp/shadow-before' || exit 1
run "${args[@]}" --adopt
check "adopt reports deploy outside sudo and a set password" last 'd["exit_code"]==0 and d["changed"]==0 and d["sudo"]=="none" and d["password"]=="set"'
check "adopt leaves deploy outside sudo" cx 'groups=$(id -nG deploy) && ! grep -qw sudo <<< "$groups"'
run "${args[@]}"
check "ordinary run reports adding deploy to sudo" last 'd["exit_code"]==0 and d["changed"]>=1 and d["sudo"]=="group" and d["password"]=="set"'
check "ordinary run adds sudo membership and preserves the password" cx 'id -nG deploy | grep -qw sudo && getent shadow deploy | cmp -s /tmp/shadow-before -'

cx 'groupadd -g 1200 deploy-primary && usermod -g deploy-primary deploy &&
  chgrp deploy /home/deploy/.ssh/authorized_keys && chown root:root /home/deploy && chmod 0777 /home/deploy' || exit 1
run "${args[@]}" --adopt
check "adopt refuses an unsafe deploy home even without owner keys" last 'd["exit_code"]==1 and d["reason"]=="unsafe /home/deploy (StrictModes)" and d["changed"]==0'
check "adopt preserves unsafe home metadata" cx '[ "$(stat -c %u:%g:%a /home/deploy)" = 0:0:777 ]'
run "${args[@]}"
check "ordinary run records the home repair" last 'd["exit_code"]==0 and d["changed"]==1'
check "ordinary run repairs the home using the primary gid" cx '[ "$(stat -c %u:%g:%a /home/deploy)" = 1000:1200:755 ]'
cx 'chown root:root /home/deploy && chmod 0750 /home/deploy' || exit 1
run "${args[@]}" --adopt
check "adopt refuses a root-owned 0750 home deploy cannot enter" last 'd["exit_code"]==1 and d["reason"]=="unsafe /home/deploy (StrictModes)"'
run "${args[@]}"
check "ordinary run hands a root-owned 0750 home back to deploy" cx '[ "$(stat -c %u /home/deploy)" = 1000 ]'
run "${args[@]}" --owner-keys /tmp/adopt.pub
check "ordinary run repairs the key file metadata" last 'd["exit_code"]==0 and d["changed"]>=1 and d["owner_keys"]==2'
check "owner keys use the primary gid" cx '[ "$(stat -c %u:%g:%a /home/deploy/.ssh/authorized_keys)" = 1000:1200:600 ]'

cx "chown -R 1000 $APP/deploy && chmod g+w $APP/deploy &&
  echo custom > $APP/deploy/backup.sh && rm $APP/deploy/nginx/api.conf $APP/docker-compose.prod.yml" || exit 1
run "${args[@]}" --adopt
check "adopt refuses an unsafe app parent" last 'd["exit_code"]==1 and d["reason"]=="unsafe directory /opt/edtech/test-app/deploy: owner/mode" and d["changed"]==0'
check "adopt preserves the existing role and installs no missing role" cx "
  grep -qx custom $APP/deploy/backup.sh && [ ! -e $APP/deploy/nginx/api.conf ] && [ ! -e $APP/docker-compose.prod.yml ]"
run "${args[@]}"
check "ordinary run repairs unsafe app parents and installs the roles" last 'd["exit_code"]==0 and d["changed"]>=2 and d["files"]==10'
check "deploy and nginx are root-owned mode 0755 again" cx "
  [ \$(stat -c %u:%a $APP/deploy) = 0:755 ] && [ \$(stat -c %u:%a $APP/deploy/nginx) = 0:755 ] &&
  cmp -s /tmp/files/backup $APP/deploy/backup.sh && cmp -s /tmp/files/nginx_site_api $APP/deploy/nginx/api.conf"

cx "chmod 2755 $APP/deploy" || exit 1
run "${args[@]}"
check "setgid on a correctly configured directory causes no repeat change" last 'd["exit_code"]==0 and d["changed"]==0'

cx "rm $APP/deploy/backup.sh && mkdir $APP/deploy/backup.sh" || exit 1
run "${args[@]}"
check "a role install failure inside put has a fixed reason" last 'd["exit_code"]==1 and d["reason"].startswith("an app step failed at line ") and d["reason"].split()[-1].isdigit()'

echo
if [ "$FAILS" -eq 0 ]; then echo "server-app: all checks passed"; else echo "server-app: $FAILS check(s) FAILED"; exit 1; fi
