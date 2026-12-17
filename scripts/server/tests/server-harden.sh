#!/usr/bin/env bash
# server-harden.sh on a bare ubuntu:24.04 container (no systemd). Needs Docker and NET_ADMIN for live ufw checks.
#
#   scripts/server/tests/server-harden.sh
#
# Proves: argument and lockout refusals, ufw and sshd settings, idempotence, sshd rollback, and adoption.
# Each invocation checks the last stdout line and its exit code. Tests cover both staged and live ufw changes.
set -uo pipefail
ROOT=$(cd "$(dirname "$0")/../../.." && pwd)
C=edtech-harden-test-$$
FAILS=0
ok() { echo "PASS  $1"; }
no() { echo "FAIL  $1"; FAILS=$((FAILS + 1)); }
cx() { docker exec "$C" bash -e -o pipefail -c "$1"; }
run() {  # run <args>: hardening stdout, with the exit code in $RC
  run_hardening --no-reload "$@"
}
run_hardening() {
  OUT=$(docker exec "$C" /repo/scripts/server/server-harden.sh "$@"); RC=$?
  printf '%s\n' "$OUT" | sed 's/^/    /'
}
last() {  # last <python expression on d, the last stdout line as JSON>
  printf '%s\n' "$OUT" | tail -n 1 | python3 -c 'import json,sys; d=json.load(sys.stdin); sys.exit(0 if d["step"]=="result" and d["tool"]=="server-harden" and d["exit_code"]==int(sys.argv[2]) and eval(sys.argv[1]) else 1)' "$1" "$RC"
}
check() { local name=$1; shift; if "$@"; then ok "$name"; else no "$name"; fi; }
setup() { cx "$1" || { echo "cannot prepare test fixture"; exit 1; }; }
guard() {
  run
  check "$1: exit 5" last 'd["exit_code"]==5 and d["status"]=="failed" and d["reason"]=="'"$2"'" and d["changed"]==0'
  check "$1: ufw and sshd untouched" cx 'ufw status verbose | grep -Fx "Status: inactive" &&
    sha256sum -c /tmp/ufw.before && test ! -e /etc/ssh/sshd_config.d/00-hardening.conf'
}
trap 'docker rm -f "$C" > /dev/null 2>&1' EXIT

docker run -d --platform linux/amd64 --cap-add NET_ADMIN --name "$C" -v "$ROOT:/repo:ro" ubuntu:24.04 sleep infinity > /dev/null ||
  { echo "cannot start ubuntu:24.04"; exit 1; }

run --bogus
check "unknown argument: exit 2" last 'd["exit_code"]==2 and d["status"]=="failed" and d["reason"]=="unknown argument"'

setup 'export DEBIAN_FRONTEND=noninteractive
apt-get -qq update
apt-get -qq install -y --no-install-recommends openssh-server ufw nginx sudo iproute2 > /dev/null
mkdir -p /run/sshd
useradd -m -s /bin/bash edtech-ops
ssh-keygen -q -t ed25519 -N "" -f /tmp/owner
sha256sum /etc/default/ufw /etc/ufw/{ufw.conf,user.rules,user6.rules} > /tmp/ufw.before'
guard "no deploy user" no_owner_key
setup 'useradd -m -s /bin/bash deploy; install -d -m 0700 -o deploy -g deploy /home/deploy/.ssh'
guard "no authorized_keys" no_owner_key
setup 'install -m 0600 -o deploy -g deploy /dev/null /home/deploy/.ssh/authorized_keys'
guard "empty authorized_keys" no_owner_key
setup 'printf "garbage\nanother invalid line\n" > /home/deploy/.ssh/authorized_keys'
guard "garbage authorized_keys" no_owner_key
setup 'install -m 0600 -o deploy -g deploy /tmp/owner.pub /home/deploy/owner.pub
ln -sf /home/deploy/owner.pub /home/deploy/.ssh/authorized_keys'
guard "symlinked authorized_keys" no_owner_key
setup 'rm /home/deploy/.ssh/authorized_keys; install -m 0644 /tmp/owner.pub /home/deploy/.ssh/authorized_keys'
guard "root-owned 0644 authorized_keys" no_owner_key
setup 'install -m 0644 -o deploy -g deploy /tmp/owner.pub /home/deploy/.ssh/authorized_keys'
guard "deploy-owned 0644 authorized_keys" no_owner_key
setup 'chmod 0600 /home/deploy/.ssh/authorized_keys; usermod -s /usr/sbin/nologin deploy'
guard "deploy has a nologin shell" no_owner_key
setup 'usermod -s /bin/bash deploy; userdel -r edtech-ops'
guard "no edtech-ops user" no_ops_user
setup 'useradd -m -s /bin/bash edtech-ops; printf "Port 2222\n" > /etc/ssh/sshd_config.d/00-aport.conf'
guard "sshd on port 2222" "ssh_port_not_22: 2222"
setup 'printf "ListenAddress 0.0.0.0:2222\n" > /etc/ssh/sshd_config.d/00-aport.conf'
guard "sshd ListenAddress on port 2222" "ssh_port_not_22: 22,2222"
setup 'rm /etc/ssh/sshd_config.d/00-aport.conf
/usr/sbin/sshd -o PidFile=/run/test-sshd.pid -p 2222
for _ in {1..50}; do
  if test -s /run/test-sshd.pid; then exit 0; fi
  sleep 0.1
done
exit 1'
guard "running sshd on port 2222" "ssh_port_not_22: 22,2222"
setup 'kill "$(cat /run/test-sshd.pid)"
printf "Match User deploy\n    PasswordAuthentication yes\n    AuthenticationMethods publickey,password\n" > /etc/ssh/sshd_config.d/99-bad.conf'
guard "deploy needs password after publickey" "deploy_cannot_login: AuthenticationMethods has no publickey-only option"
setup 'printf "AllowUsers root edtech-ops\n" > /etc/ssh/sshd_config.d/99-bad.conf'
guard "AllowUsers excludes deploy" "deploy_cannot_login: AllowUsers excludes deploy"
setup 'usermod -aG sudo deploy
printf "DenyGroups sudo\n" > /etc/ssh/sshd_config.d/99-bad.conf'
guard "DenyGroups matches deploy" "deploy_cannot_login: DenyGroups matches deploy"
setup 'printf "Match Address 127.0.0.0/8\n    PubkeyAuthentication yes\nMatch User deploy\n    PubkeyAuthentication no\n" > /etc/ssh/sshd_config.d/99-bad.conf'
guard "loopback exception cannot mask disabled deploy publickey" "deploy_cannot_login: PubkeyAuthentication is not yes"
setup 'rm /etc/ssh/sshd_config.d/99-bad.conf
ssh-keygen -q -t dsa -N "" -f /tmp/dsa
cat /tmp/dsa.pub > /home/deploy/.ssh/authorized_keys'
guard "only a DSA key" no_owner_key
setup '{ printf "command=\"/bin/true\" "; cat /tmp/owner.pub; } > /home/deploy/.ssh/authorized_keys'
guard "only a forced-command key" no_owner_key
setup '{ printf "no-agent-forwarding,command=\"echo a,b\" "; cat /tmp/owner.pub; } > /home/deploy/.ssh/authorized_keys'
guard "only a forced-command key with a quoted comma" no_owner_key
setup 'cat /tmp/owner.pub > /home/deploy/.ssh/authorized_keys
printf "PubkeyAcceptedAlgorithms rsa-sha2-512\n" > /etc/ssh/sshd_config.d/99-bad.conf'
guard "owner key algorithm disabled" no_owner_key
setup 'rm /etc/ssh/sshd_config.d/99-bad.conf; chmod 0777 /home/deploy/.ssh'
guard "writable .ssh directory" no_owner_key
setup 'chmod 0700 /home/deploy/.ssh
printf "# owner key below\n" > /home/deploy/.ssh/authorized_keys
printf "no-agent-forwarding " >> /home/deploy/.ssh/authorized_keys
cat /tmp/owner.pub >> /home/deploy/.ssh/authorized_keys
printf "%s\n" "PermitRootLogin no" "PasswordAuthentication no" "KbdInteractiveAuthentication no" > /tmp/hardening.want'

setup 'mv /etc/ufw/applications.d/nginx /tmp/nginx.ufw'
run
check "missing nginx profile: exit 1 before firewall or sshd changes" last 'd["exit_code"]==1 and d["reason"]=="ufw profile missing: Nginx Full" and d["changed"]==0'
check "firewall still inactive" cx 'ufw status verbose | grep -Fx "Status: inactive"'
setup 'mv /tmp/nginx.ufw /etc/ufw/applications.d/nginx
ufw default allow incoming
ufw default deny outgoing'

run
check "first run: forwarding-restricted owner key counts, hardening installed, ufw staged" last 'd["status"]=="ok" and d["exit_code"]==0 and d["owner_keys"]==1 and d["sshd"]=="hardened" and d["reload"]=="skipped" and d["ufw"]=="enabled" and len(d["sha256"])==64'
check "no-reload leaves ufw inactive" cx 'ufw status verbose | grep -Fx "Status: inactive"'
check "hardening file contents and metadata" cx 'cmp /tmp/hardening.want /etc/ssh/sshd_config.d/00-hardening.conf &&
  test "$(stat -c "%u:%g:%a" /etc/ssh/sshd_config.d/00-hardening.conf)" = 0:0:644'
check "effective sshd settings" cx 'sshd -T > /tmp/sshd.out
  grep -Fx "permitrootlogin no" /tmp/sshd.out
  grep -Fx "passwordauthentication no" /tmp/sshd.out
  grep -Fx "kbdinteractiveauthentication no" /tmp/sshd.out
  sshd -T -C user=deploy,host=check.invalid,addr=192.0.2.1 | grep -Fx "pubkeyauthentication yes"'
run
check "inactive rerun: changed 0" last 'd["exit_code"]==0 and d["changed"]==0 and d["sshd"]=="kept" and d["ufw"]=="kept"'
# a session forward (ssh -X / -R) listens on loopback only: it must not trip the port guard
setup '/usr/sbin/sshd -o PidFile=/run/test-sshd-lo.pid -o ListenAddress=127.0.0.1:6010
for _ in {1..50}; do test -s /run/test-sshd-lo.pid && exit 0; sleep 0.1; done; exit 1'
run
check "a loopback-only sshd listener (a session forward) is not refused" last 'd["exit_code"]==0 and d["changed"]==0'
setup 'kill "$(cat /run/test-sshd-lo.pid)"'

setup 'ufw --force reset
rm /etc/ssh/sshd_config.d/00-hardening.conf
ufw status | grep -Fx "Status: inactive"'
run_hardening
check "default run activates inactive ufw and skips sshd reload without systemd" last 'd["exit_code"]==0 and d["ufw"]=="enabled" and d["sshd"]=="hardened" and d["reload"]=="skipped"'
check "live firewall has both defaults and both app rules" cx 'ufw status verbose | tee /tmp/ufw.status
  grep -Fx "Status: active" /tmp/ufw.status
  grep -E "^Default: deny \(incoming\), allow \(outgoing\)" /tmp/ufw.status
  grep -E "^(22/tcp \(OpenSSH\)|OpenSSH) +LIMIT IN +Anywhere *$" /tmp/ufw.status
  grep -E "^(80,443/tcp \(Nginx Full\)|Nginx Full) +ALLOW IN +Anywhere *$" /tmp/ufw.status'
run
check "active rerun: changed 0, ufw kept, sshd kept" last 'd["exit_code"]==0 and d["changed"]==0 and d["ufw"]=="kept" and d["sshd"]=="kept"'
setup 'ufw default allow incoming'
run
check "policy-only change reports ufw enabled" last 'd["exit_code"]==0 and d["changed"]==1 and d["ufw"]=="enabled" and d["sshd"]=="kept"'

setup 'cd /etc/ssh/sshd_config.d; rm 00-hardening.conf; echo "PasswordAuthentication yes" > 00-aaa.conf'
run
check "earlier drop-in: exit 1 with source" last 'd["exit_code"]==1 and d["reason"]=="sshd still allows password authentication: /etc/ssh/sshd_config.d/00-aaa.conf"'
check "new hardening drop-in reverted" cx 'test ! -e /etc/ssh/sshd_config.d/00-hardening.conf'
setup 'rm /etc/ssh/sshd_config.d/00-aaa.conf
printf "%s\n" "Match User root Address 192.0.2.0/24" "    PermitRootLogin yes" > /etc/ssh/sshd_config.d/99-bad.conf'
run
check "root login enabled by Match: exit 1" last 'd["exit_code"]==1 and d["reason"]=="sshd still allows root login: /etc/ssh/sshd_config.d/99-bad.conf"'
check "new hardening drop-in reverted after root Match failure" cx 'test ! -e /etc/ssh/sshd_config.d/00-hardening.conf'

setup 'cd /etc/ssh/sshd_config.d
echo "InvalidDirective yes" > 99-bad.conf
echo "# previous owner file" > 00-hardening.conf
cp -p 00-hardening.conf /tmp/previous-hardening'
run
check "invalid drop-in: exit 1 before any change" last 'd["exit_code"]==1 and d["reason"]=="sshd -t refuses the current configuration (nothing changed)" and d["changed"]==0'
check "previous hardening file restored" cx 'cmp /tmp/previous-hardening /etc/ssh/sshd_config.d/00-hardening.conf'

setup 'cd /etc/ssh/sshd_config.d
printf "AllowUsers root edtech-ops\n" > 99-bad.conf
printf "AllowUsers dep*@*\n" > 00-hardening.conf
cp -p 00-hardening.conf /tmp/previous-hardening'
run
check "staging that removes deploy from AllowUsers: exit 1" last 'd["exit_code"]==1 and d["reason"]=="deploy_cannot_login: AllowUsers excludes deploy"'
check "previous allowlist restored" cx 'cmp /tmp/previous-hardening /etc/ssh/sshd_config.d/00-hardening.conf'

setup 'cd /etc/ssh/sshd_config.d; rm 99-bad.conf
cp /tmp/hardening.want 00-hardening.conf
echo "# owner comment" >> 00-hardening.conf
cp 00-hardening.conf /tmp/adopted-hardening
ufw allow 8080/tcp'
run --adopt
check "adopt: valid existing hardening and ufw kept" last 'd["exit_code"]==0 and d["changed"]==0 and d["sshd"]=="kept" and d["ufw"]=="kept"'
check "adopt: owner file byte-for-byte and extra firewall rule kept" cx 'cmp /tmp/adopted-hardening /etc/ssh/sshd_config.d/00-hardening.conf &&
  ufw status verbose | grep -E "^8080/tcp +ALLOW IN +Anywhere *$"'
setup 'ufw delete allow "Nginx Full"'
run --adopt
check "adopt: adds a missing rule to an active firewall" last 'd["exit_code"]==0 and d["changed"]==1 and d["ufw"]=="enabled" and d["sshd"]=="kept"'
check "adopt: both the added and existing rules are present" cx 'ufw status verbose > /tmp/ufw.status
  grep -E "^(80,443/tcp \(Nginx Full\)|Nginx Full) +ALLOW IN +Anywhere *$" /tmp/ufw.status
  grep -E "^8080/tcp +ALLOW IN +Anywhere *$" /tmp/ufw.status'
setup 'ufw allow OpenSSH
sha256sum /etc/ufw/user.rules /etc/ufw/user6.rules > /tmp/adopted.ufw'
run --adopt
check "adopt: conflicting firewall rule refused" last 'd["exit_code"]==1 and d["reason"]=="ufw existing rule conflicts with limit OpenSSH (adopt: existing rule kept)"'
check "adopt: conflicting firewall rule preserved" cx 'sha256sum -c /tmp/adopted.ufw'
setup 'ufw limit OpenSSH'
setup 'sed -i "s/PasswordAuthentication no/PasswordAuthentication yes/" /etc/ssh/sshd_config.d/00-hardening.conf
cp /etc/ssh/sshd_config.d/00-hardening.conf /tmp/adopted-hardening'
run --adopt
check "adopt: unsafe existing hardening refused" last 'd["exit_code"]==1 and d["reason"]=="sshd still allows password authentication (adopt: existing config kept)"'
check "adopt: unsafe owner file still kept byte-for-byte" cx 'cmp /tmp/adopted-hardening /etc/ssh/sshd_config.d/00-hardening.conf'

[ "$FAILS" -eq 0 ] || { echo "$FAILS check(s) failed"; exit 1; }
echo "All server hardening checks passed"
