#!/usr/bin/env bash
# server-harden.sh: enable the firewall and close root and password SSH logins on Ubuntu 24.04 at Prepare stage S6
# (docs/EDTECH_OPS.md "server-harden.sh (Prepare stage S6)").
#
# Run as root, LAST in the control panel's "prepare a new server" over SSH, after proving edtech-ops can log in.
# Keep that root SSH session open until the run completes. The panel removes its root key afterwards.
#   server-harden.sh [--adopt] [--no-reload]
# What it does, each step only when needed (a re-run changes nothing):
#   0. refuses before changing ufw or sshd unless deploy has a login shell and at least one valid public key in
#      /home/deploy/.ssh/authorized_keys (a regular file owned by deploy, mode 0600 or stricter), and edtech-ops exists;
#      also refuses (exit 5, "ssh_port_not_22: <ports>") when sshd listens on any port but 22, which the firewall's
#      OpenSSH rule would cut off.
#   1. ufw: requires the OpenSSH and Nginx Full profiles, sets the default policies to deny incoming and allow
#      outgoing, limits OpenSSH, allows Nginx Full, and enables ufw. --adopt preserves existing firewall rules and
#      refuses if a required application rule would replace one. --no-reload skips activation of an inactive ufw.
#   2. writes /etc/ssh/sshd_config.d/00-hardening.conf (root:root 0644) to disable root, password, and
#      keyboard-interactive SSH login. Checks syntax (sshd -t) and effective settings (sshd -T), including deploy's
#      public-key authentication, and reverts on failure. --adopt keeps an existing file and still validates it.
#      Reloads changed sshd configuration on systemd unless --no-reload.
# One run at a time (a lock in /run).
# Never touches: root's password, anyone's authorized_keys, 60-edtech-ops.conf, fail2ban.
# The LAST line on stdout is always one JSON result line, also on a refusal or a failure (an EXIT trap):
#   {"step":"result","tool":"server-harden","status":"ok"|"failed","exit_code":N,"changed":N,"reason":"..."|null,
#    "ufw":"enabled"|"kept"|null,"sshd":"hardened"|"kept"|null,"owner_keys":N|null,"reload":"done"|"skipped"|null,
#    "sha256":"<this script>"}
# exit_code: 0 ok, 1 refused or failed, 2 a bad argument, 5 lockout guard (no_owner_key, no_ops_user or
# ssh_port_not_22).
set -euo pipefail
umask 022
export LC_ALL=C PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

SSHD_CONFIG=/etc/ssh/sshd_config
HARDENING=/etc/ssh/sshd_config.d/00-hardening.conf
OWNER_FILE=/home/deploy/.ssh/authorized_keys

ADOPT=0; RELOAD=1; REASON=""; changed=(); UFW=""; SSHD=""; OWNER_KEYS=""; RELOAD_DONE=""
KEY_TMP=""; SSH_TMP=""; RESTORE_SSHD=0
json_str() {  # a JSON string, or null when empty; control characters dropped, \ and " escaped
  [ -n "$1" ] || { printf 'null'; return; }
  printf '"%s"' "$(printf '%s' "$1" | tr -d '\000-\037\177' | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g')"
}
result_line() {
  local rc=$? status=ok
  set +e   # nothing in here may end the script before the result line
  if [ "$RESTORE_SSHD" -eq 1 ]; then
    if [ -e "$SSH_TMP/previous" ] || [ -L "$SSH_TMP/previous" ]; then
      mv -fT "$SSH_TMP/previous" "$HARDENING"
    else
      rm -f "$HARDENING"
    fi
    if [ $? -ne 0 ]; then
      REASON="${REASON:-a hardening step failed} (sshd config restore FAILED: check $SSH_TMP)"
      SSH_TMP=""; rc=1
    fi
  fi
  [ -z "$KEY_TMP" ] || rm -f "$KEY_TMP"
  [ -z "$SSH_TMP" ] || rm -rf "$SSH_TMP"
  [ "$rc" -eq 0 ] || [ "$rc" -eq 2 ] || [ "$rc" -eq 5 ] || rc=1
  [ "$rc" -eq 0 ] || status=failed
  printf '{"step":"result","tool":"server-harden","status":"%s","exit_code":%d,"changed":%d,"reason":%s,"ufw":%s,"sshd":%s,"owner_keys":%s,"reload":%s,"sha256":%s}\n' \
    "$status" "$rc" "${#changed[@]}" "$(json_str "$REASON")" "$(json_str "$UFW")" "$(json_str "$SSHD")" \
    "${OWNER_KEYS:-null}" "$(json_str "$RELOAD_DONE")" "$(json_str "$(sha256sum "$0" 2>/dev/null | cut -d' ' -f1)")"
  exit "$rc"
}
trap result_line EXIT
trap 'REASON=${REASON:-"a hardening step failed at line $LINENO"}' ERR
trap 'REASON="hardening interrupted"; exit 1' HUP INT TERM
while [ $# -gt 0 ]; do
  case $1 in
    --adopt) ADOPT=1; shift ;;
    --no-reload) RELOAD=0; shift ;;
    *) echo "unknown argument: $1" >&2; REASON="unknown argument"; exit 2 ;;
  esac
done
die() { echo "server-harden: $*" >&2; REASON=$*; exit 1; }
refuse() { echo "server-harden: $1" >&2; REASON=$1; exit 5; }
[ "$(id -u)" -eq 0 ] || die "run as root"
exec 9> /run/edtech-harden.lock
flock -n 9 || die "another server-harden run is in progress"

# 0. Check the owner's SSH key and both login accounts before touching the server configuration.
deploy_entry=$(getent passwd deploy) || refuse no_owner_key
IFS=: read -r _ _ deploy_uid _ _ _ deploy_shell <<< "$deploy_entry"
case ${deploy_shell##*/} in ''|nologin|false) refuse no_owner_key ;; esac
[ -x "$deploy_shell" ] || refuse no_owner_key
[ -f "$OWNER_FILE" ] && [ ! -L "$OWNER_FILE" ] || refuse no_owner_key
owner_meta=$(stat -c '%u %a' "$OWNER_FILE") || refuse no_owner_key
read -r owner_uid owner_mode <<< "$owner_meta"
[ "$owner_uid" = "$deploy_uid" ] && (( (8#$owner_mode & ~0600) == 0 )) || refuse no_owner_key
command -v ssh-keygen > /dev/null || die "missing ssh-keygen"
KEY_TMP=$(mktemp /run/edtech-owner-key.XXXXXX)
OWNER_KEYS=0
while IFS= read -r key || [ -n "$key" ]; do
  printf '%s\n' "$key" > "$KEY_TMP"
  if ssh-keygen -l -f "$KEY_TMP" > /dev/null 2>&1; then
    OWNER_KEYS=$((OWNER_KEYS + 1))
  fi
done < "$OWNER_FILE"
rm -f "$KEY_TMP"; KEY_TMP=""
[ "$OWNER_KEYS" -gt 0 ] || refuse no_owner_key
getent passwd edtech-ops > /dev/null || refuse no_ops_user
# The firewall opens only the OpenSSH profile (22/tcp): an sshd listening on any other port would be cut off.
command -v sshd > /dev/null || die "missing sshd"
[ -d /run/sshd ] || mkdir -p /run/sshd
sshd -t || die "sshd -t refuses the current configuration (nothing changed)"
ssh_ports=$(sshd -T 2>/dev/null | awk '$1 == "port" {print $2}' | sort -u | paste -sd, -) || ssh_ports=""
[ "$ssh_ports" = 22 ] || refuse "ssh_port_not_22: ${ssh_ports:-unknown}"

# 1. Check both profiles before making any firewall changes.
command -v ufw > /dev/null || die "missing ufw"
for profile in OpenSSH 'Nginx Full'; do
  ufw app info "$profile" > /dev/null 2>&1 || die "ufw profile missing: $profile"
done
ufw_status=$(ufw status verbose) || die "ufw status failed"
ufw_added=$(ufw show added) || die "ufw show added failed"

# UFW can replace a rule when only its action differs. An insert preview skips
# matching rules, so use it to detect conflicts before appending in adopt mode.
check_adopt_rule() {
  local preview
  [ "$ADOPT" -eq 1 ] || return 0
  preview=$(ufw --dry-run insert 1 "$1" "$2") || die "ufw could not check $2"
  if [[ $preview == *"Skipping inserting existing rule"* ]]; then
    die "ufw existing rule conflicts with $1 $2 (adopt: existing rule kept)"
  fi
}
want_ssh=1; want_nginx=1
if grep -Fxq 'ufw limit OpenSSH' <<< "$ufw_added" ||
   grep -Eq '^OpenSSH[[:blank:]]+LIMIT IN[[:blank:]]+Anywhere[[:blank:]]*$' <<< "$ufw_status"; then
  want_ssh=0
fi
if grep -Fxq "ufw allow 'Nginx Full'" <<< "$ufw_added" ||
   grep -Eq '^Nginx Full[[:blank:]]+ALLOW IN[[:blank:]]+Anywhere[[:blank:]]*$' <<< "$ufw_status"; then
  want_nginx=0
fi
[ "$want_ssh" -eq 0 ] || check_adopt_rule limit OpenSSH
[ "$want_nginx" -eq 0 ] || check_adopt_rule allow 'Nginx Full'

# An inactive ufw omits the default policies from status. Read its defaults file
# without sourcing it so the same checks work before activation.
if grep -Fxq 'Status: active' <<< "$ufw_status"; then
  incoming='^Default: deny \(incoming\),'
  outgoing='^Default: .*allow \(outgoing\),'
  policies=$ufw_status
else
  incoming='^DEFAULT_INPUT_POLICY="?DROP"?([[:blank:]]*(#.*)?)$'
  outgoing='^DEFAULT_OUTPUT_POLICY="?ACCEPT"?([[:blank:]]*(#.*)?)$'
  policies=$(cat /etc/default/ufw)
fi
if ! grep -Eq "$incoming" <<< "$policies"; then
  ufw default deny incoming; changed+=("ufw incoming policy")
fi
if ! grep -Eq "$outgoing" <<< "$policies"; then
  ufw default allow outgoing; changed+=("ufw outgoing policy")
fi
if [ "$want_ssh" -eq 1 ]; then
  ufw limit OpenSSH; changed+=("ufw OpenSSH")
fi
if [ "$want_nginx" -eq 1 ]; then
  ufw allow 'Nginx Full'; changed+=("ufw Nginx Full")
fi
if ! grep -Fxq 'Status: active' <<< "$ufw_status" && [ "$RELOAD" -eq 1 ]; then
  ufw --force enable
  changed+=("ufw activation")
  ufw_status=$(ufw status verbose) || die "ufw status failed after enable"
  grep -Fxq 'Status: active' <<< "$ufw_status" || die "ufw still inactive after enable"
fi
if grep -Fxq 'Status: active' <<< "$ufw_status"; then
  UFW=kept
  [ "${#changed[@]}" -eq 0 ] || UFW=enabled
fi

# 2. Stage the drop-in on the same filesystem and keep a rollback copy until validation and reload succeed.
[ -d /run/sshd ] || mkdir -p /run/sshd
[ -d /etc/ssh/sshd_config.d ] || install -d -o root -g root -m 0755 /etc/ssh/sshd_config.d
hardening=$(printf '%s\n' 'PermitRootLogin no' 'PasswordAuthentication no' 'KbdInteractiveAuthentication no')
adopted=0
if [ "$ADOPT" -eq 1 ] && { [ -e "$HARDENING" ] || [ -L "$HARDENING" ]; }; then
  adopted=1
elif ! { [ -f "$HARDENING" ] && [ ! -L "$HARDENING" ] &&
         cmp -s "$HARDENING" <(printf '%s\n' "$hardening") &&
         [ "$(stat -c '%u:%g:%a' "$HARDENING")" = 0:0:644 ]; }; then
  [ ! -d "$HARDENING" ] || [ -L "$HARDENING" ] || die "$HARDENING is a directory"
  before_global=$(sshd -T 2>/dev/null) || before_global=""
  SSH_TMP=$(mktemp -d /etc/ssh/sshd_config.d/.edtech-harden.XXXXXX)
  printf '%s\n' "$hardening" > "$SSH_TMP/new"
  chown root:root "$SSH_TMP/new"; chmod 0644 "$SSH_TMP/new"
  if [ -e "$HARDENING" ] || [ -L "$HARDENING" ]; then
    cp -a "$HARDENING" "$SSH_TMP/previous"
  fi
  RESTORE_SSHD=1
  mv -fT "$SSH_TMP/new" "$HARDENING"
fi
sshd -t || die "sshd -t refused the hardening"
effective=$(sshd -T) || die "could not read effective sshd settings"
root_effective=$(sshd -T -C user=root,host=x,addr=127.0.0.1) || die "could not read effective sshd settings for root"
deploy_effective=$(sshd -T -C user=deploy,host=x,addr=127.0.0.1) || die "deploy could not log in"

check_disabled() {  # check_disabled <keyword> <reason label> <effective settings>
  local setting=$1 label=$2 config=$3 source
  grep -Fxq "$setting no" <<< "$config" && return 0
  if [ "$adopted" -eq 1 ]; then
    die "sshd still allows $label (adopt: existing config kept)"
  fi
  source=$(grep -EHi "^[[:blank:]]*${setting}[[:blank:]]+[^[:blank:]#]+" \
    /etc/ssh/sshd_config.d/*.conf "$SSHD_CONFIG" 2>/dev/null |
    grep -Eiv "^[^:]+:[[:blank:]]*${setting}[[:blank:]]+no([[:blank:]#]|$)" |
    cut -d: -f1 | sed -n '1p') || true
  die "sshd still allows $label${source:+: $source}"
}

check_disabled permitrootlogin 'root login' "$effective"
check_disabled permitrootlogin 'root login' "$root_effective"
for config in "$effective" "$root_effective" "$deploy_effective"; do
  check_disabled passwordauthentication 'password authentication' "$config"
  check_disabled kbdinteractiveauthentication 'keyboard-interactive authentication' "$config"
done
grep -Fxq 'pubkeyauthentication yes' <<< "$deploy_effective" || die "deploy could not log in"

RELOAD_DONE=skipped
SSHD=kept
if [ "$RESTORE_SSHD" -eq 1 ]; then
  if [ -n "$before_global" ]; then
    login_settings='^(permitrootlogin|passwordauthentication|kbdinteractiveauthentication) '
    diff -u --label 'sshd settings before' --label 'sshd settings after' \
      <(grep -E "$login_settings" <<< "$before_global") <(grep -E "$login_settings" <<< "$effective") || true
  fi
  if [ "$RELOAD" -eq 1 ] && [ -d /run/systemd/system ]; then
    systemctl reload ssh || systemctl reload sshd || die "sshd reload failed"
    RELOAD_DONE="done"
  fi
  RESTORE_SSHD=0
  SSHD=hardened; changed+=("$HARDENING")
fi

echo "server-harden: ok; changed: ${#changed[@]}"
printf '  %s\n' "${changed[@]:-(nothing)}"
