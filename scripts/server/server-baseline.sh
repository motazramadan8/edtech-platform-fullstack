#!/usr/bin/env bash
# server-baseline.sh: bring a fresh Ubuntu 24.04 x86_64 server to the baseline of docs/SERVER_CONTRACT.md §1, so
# edtech-ops-setup.sh can run right after it (docs/EDTECH_OPS.md "Baseline before setup").
#
# Run as root, BEFORE edtech-ops-setup.sh, by the control panel's "prepare a new server" over SSH (or by the owner in
# a root shell):
#   server-baseline.sh [--timezone <Area/City>] [--swap <GB>] [--no-reload] [--accept-dropins]
# What it does, each step only when needed (a re-run changes nothing):
#   1. installs the contract's packages that are missing (apt, noninteractive; waits for cloud-init to finish and
#      retries `apt-get update` for up to 5 minutes while another apt holds its lock): Docker + Compose v2,
#      openssh-server, sudo, util-linux (flock), rsyslog (logger), nginx, certbot, ufw, fail2ban,
#      unattended-upgrades, restic, curl, ca-certificates, jq. Docker CE (docker-ce, docker-compose-plugin) counts as
#      Docker. Installed packages are not upgraded except as dependencies of a missing one, and apt never REMOVES a
#      package (--no-remove: a conflict fails the run, nothing removed). needrestart restarts no service.
#      Side effects of a first install, as Ubuntu ships them: nginx starts and serves its default site on :80, and
#      fail2ban starts with its [sshd] jail on (repeated failed SSH logins from one address get banned). ufw is
#      installed, NOT enabled: firewall rules stay a separate, reviewed step (they can lock the caller out).
#   2. Docker enabled and running at boot (systemd only); Compose >= 2.17.0 is required (exit 1 otherwise).
#   3. the time zone (default Africa/Cairo, owner decision 2026-12-01; systemd only).
#   4. /etc/ssh/sshd_config Includes /etc/ssh/sshd_config.d/*.conf (edtech-ops-setup.sh needs it): when missing, the
#      line is added at the top (before any Match block) and checked with `sshd -t`. The drop-ins it starts reading
#      win over the main file (sshd keeps the first value), so the effective login settings of root and deploy
#      (port, listen addresses, root login, password/key/keyboard auth, allowed/denied users and groups) are compared
#      before and after: any difference reverts the file and fails the run, unless --accept-dropins. Then sshd is
#      reloaded (only if running) unless --no-reload.
#   5. unattended-upgrades: security updates on, no automatic reboot, Docker packages held back (a daemon restart
#      restarts every container): /etc/apt/apt.conf.d/20auto-upgrades (rewritten whole) and
#      52edtech-unattended-upgrades.
#   6. --swap <GB> (1-16): a /swapfile of that size when the server has no active swap and no swap line in
#      /etc/fstab, added to /etc/fstab, and vm.swappiness=10. Without --swap nothing about swap is touched.
# One run at a time (a lock in /run).
# Never touches: users, root's or deploy's SSH settings, the firewall, nginx sites, the app folder.
# The LAST line on stdout is always one JSON result line, also on a refusal or a failure (an EXIT trap):
#   {"step":"result","tool":"server-baseline","status":"ok"|"failed","exit_code":N,"changed":N,
#    "installed":["pkg",...],"docker":"active"|"not_systemd"|null,"compose":"2.x.y"|null,
#    "ssh_include":"present"|"added"|null,"timezone":"<tz>"|null,"swap":"present"|"created"|"skipped"|null,
#    "reason":"..."|null,"sha256":"<this script>"}
# exit_code: 0 ok, 1 refused or failed, 2 a bad argument.
set -euo pipefail
umask 022
export LC_ALL=C PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin DEBIAN_FRONTEND=noninteractive \
  NEEDRESTART_MODE=l NEEDRESTART_SUSPEND=1

# one entry per requirement; "a|b": either package satisfies it, the first is installed when none is
PACKAGES=("docker.io|docker-ce" "docker-compose-v2|docker-compose-plugin" openssh-server sudo util-linux rsyslog nginx certbot python3-certbot-nginx ufw
          fail2ban unattended-upgrades restic curl ca-certificates jq tar gzip coreutils)
COMPOSE_MIN=2.17.0
SSHD_CONFIG=/etc/ssh/sshd_config
INCLUDE_LINE='Include /etc/ssh/sshd_config.d/*.conf'
UU_FILE=/etc/apt/apt.conf.d/52edtech-unattended-upgrades
AUTO_FILE=/etc/apt/apt.conf.d/20auto-upgrades

TZ_WANT=Africa/Cairo; SWAP_GB=""; RELOAD=1; ACCEPT_DROPINS=0; ORIG_SSHD=""
REASON=""; changed=(); installed=(); DOCKER=""; COMPOSE=""; SSH_INCLUDE=""; TZ_DONE=""; SWAP=""
json_str() {  # a JSON string, or null when empty; control characters dropped, \ and " escaped
  [ -n "$1" ] || { printf 'null'; return; }
  printf '"%s"' "$(printf '%s' "$1" | tr -d '\000-\037\177' | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g')"
}
result_line() {
  local rc=$? status=ok list="" p
  set +e   # nothing in here may end the script before the result line
  # an interrupted Include step: put sshd_config back as it was
  if [ -n "$ORIG_SSHD" ] && [ -f "$ORIG_SSHD" ]; then
    mv -f "$ORIG_SSHD" "$SSHD_CONFIG" || { REASON="${REASON:-a baseline step failed} (sshd_config restore FAILED: copy in $ORIG_SSHD)"; [ $rc -ne 0 ] || rc=1; }
    SSH_INCLUDE=""
  fi
  [ $rc -eq 0 ] || [ $rc -eq 2 ] || rc=1   # the contract: 0 ok, 1 refused or failed, 2 a bad argument
  [ $rc -eq 0 ] || status=failed
  for p in "${installed[@]}"; do list+="${list:+,}$(json_str "$p")"; done
  printf '{"step":"result","tool":"server-baseline","status":"%s","exit_code":%d,"changed":%d,"installed":[%s],"docker":%s,"compose":%s,"ssh_include":%s,"timezone":%s,"swap":%s,"reason":%s,"sha256":%s}\n' \
    "$status" "$rc" "${#changed[@]}" "$list" "$(json_str "$DOCKER")" "$(json_str "$COMPOSE")" \
    "$(json_str "$SSH_INCLUDE")" "$(json_str "$TZ_DONE")" "$(json_str "$SWAP")" "$(json_str "$REASON")" \
    "$(json_str "$(sha256sum "$0" 2>/dev/null | cut -d' ' -f1)")"
  exit $rc
}
trap result_line EXIT
trap 'REASON=${REASON:-"a baseline step failed at line $LINENO"}' ERR
while [ $# -gt 0 ]; do
  case $1 in
    --timezone) [ $# -ge 2 ] || { REASON="--timezone needs a value"; exit 2; }; TZ_WANT=$2; shift 2 ;;
    --swap) [ $# -ge 2 ] || { REASON="--swap needs a value"; exit 2; }; SWAP_GB=$2; shift 2 ;;
    --no-reload) RELOAD=0; shift ;;
    --accept-dropins) ACCEPT_DROPINS=1; shift ;;
    *) echo "unknown argument: $1" >&2; REASON="unknown argument"; exit 2 ;;
  esac
done
die() { echo "server-baseline: $*" >&2; REASON=$*; exit 1; }
[[ $TZ_WANT =~ ^[A-Za-z]+(/[A-Za-z0-9_+-]+){0,2}$ ]] || { REASON="--timezone must look like Area/City"; exit 2; }
[ -z "$SWAP_GB" ] || [[ $SWAP_GB =~ ^([1-9]|1[0-6])$ ]] || { REASON="--swap must be a whole number of GB from 1 to 16"; exit 2; }
[ "$(id -u)" -eq 0 ] || die "run as root"
# shellcheck disable=SC1091
os_id=$(. /etc/os-release && echo "${ID:-}:${VERSION_ID:-}")
[ "$os_id" = "ubuntu:24.04" ] || die "Ubuntu 24.04 only (this is $os_id)"
[ "$(uname -m)" = x86_64 ] || die "x86_64 only: the release images are linux/amd64 (this is $(uname -m))"
SYSTEMD=0; [ -d /run/systemd/system ] && SYSTEMD=1
exec 9> /run/edtech-baseline.lock
flock -n 9 || die "another server-baseline run is in progress"

# 1. Packages: only the missing ones; nothing removed.
is_installed() {  # "install ok installed" or "hold ok installed" (a held package is installed)
  local st; st=$(dpkg-query -W -f='${Status}' "$1" 2>/dev/null) || return 1
  [[ $st == *" ok installed" ]]
}
missing=()
for req in "${PACKAGES[@]}"; do
  found=0
  IFS='|' read -r -a alts <<< "$req"
  for p in "${alts[@]}"; do if is_installed "$p"; then found=1; break; fi; done
  [ $found -eq 1 ] || missing+=("${alts[0]}")
done
if [ ${#missing[@]} -gt 0 ]; then
  echo "installing: ${missing[*]}"
  if [ $SYSTEMD -eq 1 ] && command -v cloud-init > /dev/null; then
    timeout 600 cloud-init status --wait > /dev/null 2>&1 || true   # first boot: cloud-init may still run apt
  fi
  APT=(-o DPkg::Lock::Timeout=300 -o Acquire::Retries=3)
  # apt-get update does not wait for another apt's lists lock: retry it for up to 5 minutes
  ok=0
  for i in $(seq 1 20); do
    if apt-get "${APT[@]}" -qq update; then ok=1; break; fi
    [ "$i" -eq 20 ] || { echo "apt-get update attempt $i failed; retrying in 15 s" >&2; sleep 15; }
  done
  [ $ok -eq 1 ] || die "apt-get update failed for 5 minutes"
  ok=0
  for i in 1 2 3; do
    # --no-remove: never remove a package to resolve a conflict (e.g. Docker CE's containerd.io)
    if apt-get "${APT[@]}" -qq install -y --no-install-recommends --no-remove \
         -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold "${missing[@]}" > /dev/null; then
      ok=1; break
    fi
    [ "$i" -eq 3 ] || { echo "apt attempt $i failed; retrying in 15 s" >&2; sleep 15; }
  done
  [ $ok -eq 1 ] || die "apt-get could not install (nothing was removed): ${missing[*]}"
  installed=("${missing[@]}"); changed+=("packages")
fi
for tool in sshd sudo visudo ssh-keygen flock docker logger; do command -v "$tool" > /dev/null || die "missing $tool after the install"; done

# 2. Docker at boot, Compose new enough.
if [ $SYSTEMD -eq 1 ]; then
  if ! systemctl is-enabled --quiet docker || ! systemctl is-active --quiet docker; then
    systemctl enable --now docker > /dev/null 2>&1 || die "systemctl enable --now docker failed"
    changed+=("docker service")
  fi
  DOCKER=active
else
  DOCKER=not_systemd; echo "no systemd: the Docker service is not managed here"
fi
COMPOSE=$(docker compose version --short 2>/dev/null) || die "docker compose (v2 plugin) does not run"
COMPOSE=${COMPOSE#v}
[ "$(printf '%s\n%s\n' "$COMPOSE_MIN" "${COMPOSE%%[-+]*}" | sort -V | head -n 1)" = "$COMPOSE_MIN" ] \
  || die "Docker Compose $COMPOSE is older than $COMPOSE_MIN"

# 3. Time zone.
if [ $SYSTEMD -eq 1 ]; then
  [ -e "/usr/share/zoneinfo/$TZ_WANT" ] || die "unknown time zone $TZ_WANT"
  if [ "$(timedatectl show -p Timezone --value)" != "$TZ_WANT" ]; then
    timedatectl set-timezone "$TZ_WANT"; changed+=("timezone")
  fi
  TZ_DONE=$TZ_WANT
  [ "$(timedatectl show -p NTPSynchronized --value)" = yes ] || echo "WARNING: the clock is not NTP-synchronised yet (timedatectl)"
else
  echo "no systemd: the time zone is not set here"
fi

# 4. sshd Includes its drop-in folder (edtech-ops-setup.sh refuses without it).
[ -f "$SSHD_CONFIG" ] || die "$SSHD_CONFIG is missing"
install -d -o root -g root -m 0755 /etc/ssh/sshd_config.d
if grep -Eq '^\s*Include\s+/etc/ssh/sshd_config\.d/\*\.conf' "$SSHD_CONFIG"; then
  SSH_INCLUDE=present
else
  backup="$SSHD_CONFIG.before-baseline"
  [ -e "$backup" ] || cp -p "$SSHD_CONFIG" "$backup"
  mkdir -p /run/sshd
  # the login settings that matter for root and deploy, before and after (a drop-in now read wins over the main file)
  logins() {
    local u
    for u in root deploy; do
      sshd -T -C "user=$u,host=check.invalid,addr=192.0.2.1" 2>/dev/null \
        | grep -Ei '^(port|listenaddress|permitrootlogin|passwordauthentication|pubkeyauthentication|kbdinteractiveauthentication|authenticationmethods|authorizedkeysfile|authorizedkeyscommand|allowusers|allowgroups|denyusers|denygroups) ' \
        | sed "s/^/$u: /" | sort
    done
  }
  before_logins=$(logins)
  tmp=$(mktemp /etc/ssh/.sshd_config.XXXXXX)
  { printf '%s\n' "# added by server-baseline.sh (the edtech-ops drop-in needs it); the file before: $backup" "$INCLUDE_LINE"
    cat "$SSHD_CONFIG"; } > "$tmp"
  chmod --reference="$SSHD_CONFIG" "$tmp"; chown --reference="$SSHD_CONFIG" "$tmp"
  o=$(mktemp /etc/ssh/.sshd_config.orig.XXXXXX)
  cp -p "$SSHD_CONFIG" "$o" || { rm -f "$o" "$tmp"; die "could not copy $SSHD_CONFIG"; }
  ORIG_SSHD=$o   # set only once the copy is complete: the EXIT trap restores from it
  mv -f "$tmp" "$SSHD_CONFIG"
  if ! sshd -t; then mv -f "$ORIG_SSHD" "$SSHD_CONFIG"; ORIG_SSHD=""; die "sshd -t failed with the Include line; $SSHD_CONFIG reverted"; fi
  if [ $ACCEPT_DROPINS -eq 0 ] && [ "$(logins)" != "$before_logins" ]; then
    echo "the drop-ins would change these effective login settings (before / after):"
    diff <(printf '%s\n' "$before_logins") <(logins) | sed 's/^/  /' || true
    mv -f "$ORIG_SSHD" "$SSHD_CONFIG"; ORIG_SSHD=""
    die "the Include line would change root's or deploy's SSH login settings; $SSHD_CONFIG reverted (check the drop-ins, then re-run with --accept-dropins)"
  fi
  rm -f "$ORIG_SSHD"; ORIG_SSHD=""
  SSH_INCLUDE=added; changed+=("$SSHD_CONFIG")
  echo "sshd now reads these drop-ins (check them: they now apply):"
  ls -1 /etc/ssh/sshd_config.d/*.conf 2>/dev/null | sed 's/^/  /' || echo "  (none)"
  if [ $RELOAD -eq 1 ] && [ $SYSTEMD -eq 1 ]; then
    systemctl try-reload-or-restart ssh.service || die "sshd reload failed (config was validated)"
  fi
fi

put() {  # put <dest> : stdin -> dest (root 0644), only when the content differs
  local dest=$1 tmp
  tmp=$(mktemp "$(dirname "$dest")/.edtech-baseline.XXXXXX"); cat > "$tmp"; chmod 0644 "$tmp"
  if [ -f "$dest" ] && cmp -s "$tmp" "$dest"; then rm -f "$tmp"; else mv -f "$tmp" "$dest"; changed+=("$dest"); fi
}

# 5. unattended-upgrades: on, no reboot, Docker held back (SERVER_CONTRACT §1).
put "$AUTO_FILE" <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
EOF
put "$UU_FILE" <<'EOF'
// Managed by scripts/server/server-baseline.sh (docs/SERVER_CONTRACT.md §1). Do not edit by hand.
// Docker upgrades restart every container: they belong in a planned window, not overnight.
Unattended-Upgrade::Automatic-Reboot "false";
Unattended-Upgrade::Package-Blacklist {
    "docker.io";
    "docker-ce";
    "containerd";
    "docker-compose";
};
EOF

# 6. Swap, only when asked and only when the server has none.
if [ -z "$SWAP_GB" ]; then
  SWAP=skipped
elif [ -n "$(swapon --noheadings --show=NAME 2>/dev/null)" ] || awk '$1 !~ /^#/ && $3 == "swap" { f = 1 } END { exit !f }' /etc/fstab; then
  SWAP=present   # active swap, or a swap line in fstab (an inactive one is the owner's to check)
else
  [ ! -e /swapfile ] || die "/swapfile exists but is not in use: check it by hand"
  avail_kb=$(df -Pk / | awk 'NR == 2 { print $4 }')
  [ "$avail_kb" -gt $(( (SWAP_GB + 10) * 1024 * 1024 )) ] || die "not enough free disk for a ${SWAP_GB} GB swap file (10 GB kept free)"
  fallocate -l "${SWAP_GB}G" /swapfile && chmod 600 /swapfile && mkswap /swapfile > /dev/null \
    || { rm -f /swapfile; die "could not create /swapfile"; }
  # fstab first (a newline added when the last line has none), so a later run never finds an unlisted active swap
  cp -p /etc/fstab /etc/fstab.before-baseline
  [ -z "$(tail -c 1 /etc/fstab)" ] || echo >> /etc/fstab
  printf '/swapfile none swap sw 0 0\n' >> /etc/fstab
  swapon /swapfile || { cp -p /etc/fstab.before-baseline /etc/fstab; rm -f /swapfile; die "swapon /swapfile failed (fstab restored)"; }
  SWAP=created; changed+=("/swapfile")
fi
if [ "$SWAP" != skipped ]; then
  put /etc/sysctl.d/99-swappiness.conf <<< 'vm.swappiness=10'
  [ "$(cat /proc/sys/vm/swappiness 2>/dev/null)" = 10 ] || sysctl -q -w vm.swappiness=10 || echo "WARNING: could not set vm.swappiness now (applies at the next boot)"
fi

echo "server-baseline: ok; changed: ${#changed[@]}"
printf '  %s\n' "${changed[@]:-(nothing)}"
