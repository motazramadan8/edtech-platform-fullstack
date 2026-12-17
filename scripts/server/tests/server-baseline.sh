#!/usr/bin/env bash
# server-baseline.sh on a bare ubuntu:24.04 container (no systemd: the Docker service, time zone and sshd reload are
# reported as not managed there). A few minutes (apt installs the contract's packages); needs Docker.
#
#   scripts/server/tests/server-baseline.sh
#
# Proves: a bad argument is exit 2 with a JSON last line and changes nothing; the first run installs every missing
# package and edtech-ops-setup.sh then succeeds on the same server (the panel's "prepare" is baseline + setup); a
# second run changes nothing; a missing sshd Include line is added at the top (before any Match block), backed up
# and accepted by sshd -t; a drop-in that sshd -t refuses, or one that would change root's or deploy's login settings
# (unless --accept-dropins), reverts sshd_config byte for byte (exit 1); a held package counts as installed; a
# package conflict fails the run and removes nothing (--no-remove); Docker CE counts as Docker (docker.io is not
# installed over it); another OS is refused before anything changes. Not covered here (no systemd in the
# container): the Docker service, time zone, sshd reload, cloud-init wait and swap creation.
set -uo pipefail
ROOT=$(cd "$(dirname "$0")/../../.." && pwd)
C=edtech-baseline-test-$$
FAILS=0
ok() { echo "PASS  $1"; }
no() { echo "FAIL  $1"; FAILS=$((FAILS + 1)); }
cx() { docker exec "$C" bash -c "$1"; }
run() {  # run <args>: the baseline's stdout (stderr dropped); its exit code in $RC
  OUT=$(docker exec "$C" /repo/scripts/server/server-baseline.sh "$@" 2>/dev/null); RC=$?
  printf '%s\n' "$OUT" | sed 's/^/    /'
}
last() {  # last <python expression on d, the last stdout line as JSON>; its exit_code must be the real one
  printf '%s\n' "$OUT" | tail -n 1 | python3 -c 'import json,sys; d=json.loads(sys.stdin.read()); sys.exit(0 if d["exit_code"]==int(sys.argv[2]) and eval(sys.argv[1]) else 1)' "$1" "$RC"
}
check() { local name=$1; shift; if "$@"; then ok "$name"; else no "$name"; fi; }
trap 'docker rm -f "$C" > /dev/null 2>&1' EXIT

docker run -d --platform linux/amd64 --name "$C" -v "$ROOT:/repo:ro" ubuntu:24.04 sleep infinity > /dev/null || { echo "cannot start ubuntu:24.04"; exit 1; }

run --swap 99
check "a bad argument: exit 2, failed, JSON last line with the reason" last 'd["tool"]=="server-baseline" and d["status"]=="failed" and d["exit_code"]==2 and "--swap" in d["reason"]'
check "a bad argument installs nothing" cx '! command -v docker > /dev/null && ! dpkg -s openssh-server > /dev/null 2>&1'
run --bogus
check "an unknown argument: exit 2" last 'd["exit_code"]==2 and d["reason"]=="unknown argument"'

run --no-reload
check "first run: ok, exit 0, the packages installed, Include present (Ubuntu ships it), swap skipped, not_systemd" \
  last 'd["status"]=="ok" and d["exit_code"]==0 and "docker.io" in d["installed"] and "openssh-server" in d["installed"] and d["ssh_include"]=="present" and d["swap"]=="skipped" and d["docker"]=="not_systemd" and d["timezone"] is None and len(d["sha256"])==64'
check "first run: Compose >= 2.17.0 reported" last 'tuple(int(x) for x in d["compose"].split(".")[:2]) >= (2, 17)'
check "first run: every tool setup needs is there" cx 'for t in sshd sudo visudo ssh-keygen flock docker logger; do command -v $t > /dev/null || exit 1; done'
check "first run: unattended-upgrades on, no reboot, Docker held back" \
  cx 'grep -q "Unattended-Upgrade \"1\"" /etc/apt/apt.conf.d/20auto-upgrades && grep -q "Automatic-Reboot \"false\"" /etc/apt/apt.conf.d/52edtech-unattended-upgrades && grep -q "\"docker.io\";" /etc/apt/apt.conf.d/52edtech-unattended-upgrades'
check "first run: no swap file made without --swap" cx '[ ! -e /swapfile ]'

run --no-reload
check "second run: ok, changed 0, nothing installed (idempotent)" last 'd["status"]=="ok" and d["changed"]==0 and d["installed"]==[]'

# The panel's prepare: baseline, then setup on the same server, nothing by hand in between (except /run/sshd, which
# systemd makes on a real server).
cx 'mkdir -p /run/sshd && ssh-keygen -q -t ed25519 -N "" -f /tmp/cp_key && mkdir -p /tmp/setup && cp /repo/scripts/server/* /tmp/setup/ 2>/dev/null; rm -f /tmp/setup/release-signing.pub; true'   # the committed release key never enters a test container
SETUP=$(docker exec "$C" /tmp/setup/edtech-ops-setup.sh --pubkey /tmp/cp_key.pub --app-dir /opt/testapp --no-reload 2>&1); SRC=$?
printf '%s\n' "$SETUP" | tail -n 3 | sed 's/^/    /'
check "edtech-ops-setup.sh succeeds right after the baseline" [ $SRC -eq 0 ]

# The Include line: removed -> added at the top, backed up, sshd -t accepts it; a re-run then reports present.
cx "cp -p /etc/ssh/sshd_config /tmp/sshd_config.orig && sed -i '/^Include \/etc\/ssh\/sshd_config.d/d' /etc/ssh/sshd_config && printf '\nMatch User deploy\n    PasswordAuthentication yes\n' >> /etc/ssh/sshd_config && cp -p /etc/ssh/sshd_config /tmp/sshd_config.noinclude"
run --no-reload
check "missing Include: added, changed >= 1, ok" last 'd["status"]=="ok" and d["ssh_include"]=="added" and d["changed"]>=1'
check "missing Include: it is the first directive (before the Match block), the file before is kept" \
  cx "[ \"\$(grep -v '^#' /etc/ssh/sshd_config | grep -v '^\s*\$' | head -n 1)\" = 'Include /etc/ssh/sshd_config.d/*.conf' ] && cmp -s /etc/ssh/sshd_config.before-baseline /tmp/sshd_config.noinclude && sshd -t"
check "missing Include: setup's drop-in now applies to edtech-ops" cx 'sshd -T -C user=edtech-ops,host=x,addr=192.0.2.1 | grep -qix "forcecommand /usr/local/lib/edtech/edtech-ops-dispatch"'
run --no-reload
check "after the add: a re-run reports present, changed 0" last 'd["ssh_include"]=="present" and d["changed"]==0'

# A drop-in sshd refuses: the Include would break sshd, so sshd_config is reverted byte for byte.
cx "cp -p /tmp/sshd_config.noinclude /etc/ssh/sshd_config && echo 'NoSuchOption yes' > /etc/ssh/sshd_config.d/99-bad.conf"
run --no-reload
check "a drop-in sshd -t refuses: failed, exit 1, reason names the revert" last 'd["status"]=="failed" and d["exit_code"]==1 and "reverted" in d["reason"] and d["ssh_include"] is None'
check "a drop-in sshd -t refuses: sshd_config byte-identical to before the run" cx 'cmp -s /etc/ssh/sshd_config /tmp/sshd_config.noinclude && ! ls /etc/ssh/.sshd_config* > /dev/null 2>&1'
cx 'rm -f /etc/ssh/sshd_config.d/99-bad.conf'

# A drop-in that would change a login setting (cloud-init's PasswordAuthentication no): refused unless accepted.
cx "cp -p /tmp/sshd_config.noinclude /etc/ssh/sshd_config && printf 'PasswordAuthentication no\n' > /etc/ssh/sshd_config.d/50-cloud-init.conf"
run --no-reload
check "a drop-in that changes deploy's password login: failed, exit 1, reverted, --accept-dropins named" last 'd["status"]=="failed" and d["exit_code"]==1 and "--accept-dropins" in d["reason"]'
check "a drop-in that changes a login setting: sshd_config byte-identical" cx 'cmp -s /etc/ssh/sshd_config /tmp/sshd_config.noinclude && ! ls /etc/ssh/.sshd_config* > /dev/null 2>&1'
run --no-reload --accept-dropins
check "--accept-dropins: the Include line is added" last 'd["status"]=="ok" and d["ssh_include"]=="added"'
cx 'rm -f /etc/ssh/sshd_config.d/50-cloud-init.conf && cp -p /tmp/sshd_config.orig /etc/ssh/sshd_config'

# A held package is installed (apt-mark hold): a re-run changes nothing.
cx 'apt-mark hold jq > /dev/null'
run --no-reload
check "a held package counts as installed: changed 0" last 'd["status"]=="ok" and d["changed"]==0 and d["installed"]==[]'
cx 'apt-mark unhold jq > /dev/null'

dummy() {  # dummy <name> <control lines> [docker]: build and install a fake package
  cx "rm -rf /tmp/dd && mkdir -p /tmp/dd/DEBIAN && printf 'Package: $1\nVersion: 1.0\nArchitecture: all\nMaintainer: test <t@example.invalid>\nDescription: test\n$2' > /tmp/dd/DEBIAN/control && if [ '${3:-}' = docker ]; then mkdir -p /tmp/dd/usr/bin && printf '#!/bin/sh\necho 2.30.0\n' > /tmp/dd/usr/bin/docker && chmod 755 /tmp/dd/usr/bin/docker; fi && dpkg-deb -b /tmp/dd /tmp/dd.deb > /dev/null && dpkg -i /tmp/dd.deb > /dev/null"
}
# A missing package that conflicts with an installed one: apt must not remove it.
cx 'dpkg -r jq > /dev/null 2>&1'
dummy edtech-conflict 'Conflicts: jq\n'
run --no-reload
check "a conflict: failed, exit 1, 'nothing was removed'" last 'd["status"]=="failed" and d["exit_code"]==1 and "nothing was removed" in d["reason"]'
check "a conflict: the installed package is still installed, jq not" cx 'dpkg -s edtech-conflict > /dev/null 2>&1 && ! dpkg -s jq > /dev/null 2>&1'
cx 'dpkg -r edtech-conflict > /dev/null'
run --no-reload
check "conflict gone: jq installed again" last 'd["status"]=="ok" and d["installed"]==["jq"]'

# Another OS: refused before any step.
cx "cp /etc/os-release /tmp/os-release && sed -i 's/^VERSION_ID=.*/VERSION_ID=\"22.04\"/' /etc/os-release && rm -f /etc/apt/apt.conf.d/20auto-upgrades"
run --no-reload
check "Ubuntu 22.04: refused (exit 1), nothing written" last 'd["status"]=="failed" and d["exit_code"]==1 and "24.04" in d["reason"]'
check "Ubuntu 22.04: 20auto-upgrades not recreated" cx '[ ! -e /etc/apt/apt.conf.d/20auto-upgrades ]'
cx 'cp /tmp/os-release /etc/os-release'

# Docker CE (here a fake docker-ce with a docker that reports Compose 2.30.0) satisfies Docker: docker.io is not
# installed over it (on a real server that would remove docker-ce/containerd.io and stop every container).
cx 'dpkg -r --force-depends docker.io > /dev/null 2>&1'
dummy docker-ce '' docker
run --no-reload
check "Docker CE present: ok, nothing installed, docker.io not installed over it" \
  last 'd["status"]=="ok" and d["installed"]==[] and d["compose"]=="2.30.0"'
check "Docker CE present: docker-ce still installed, docker.io not (only its config files, from the removal above)" \
  cx "dpkg-query -W -f='\${Status}' docker-ce | grep -q ' ok installed' && ! dpkg-query -W -f='\${Status}' docker.io | grep -q ' ok installed'"

echo
if [ $FAILS -eq 0 ]; then echo "server-baseline: all checks passed"; else echo "server-baseline: $FAILS check(s) FAILED"; exit 1; fi
