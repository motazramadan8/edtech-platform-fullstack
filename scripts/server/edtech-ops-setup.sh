#!/usr/bin/env bash
# edtech-ops-setup.sh: create the edtech-ops automation user on a client server (docs/EDTECH_OPS.md).
#
# Run as root by the control plane's bootstrap (never by hand on a live server without the owner's approval):
#   edtech-ops-setup.sh --pubkey /path/control-plane.pub --app-dir /opt/<app> [--backup-dir /root/backups] [--stage uat|live]
#                       [--from <cidr>] [--no-reload]
# Idempotent: every file is rewritten only when its content differs; re-running changes nothing.
# Unattended: every input is a flag, nothing is ever asked. The LAST line on stdout is always one JSON result line,
# also on a refusal or a failure (an EXIT trap), for a caller over SSH such as the control panel's "prepare a new
# server" (docs/EDTECH_OPS.md "Result line"):
#   {"step":"result","tool":"edtech-ops-setup","status":"ok"|"failed","exit_code":N,"changed":N,
#    "floor":"created"|"present"|"failed"|"not_run","release_key":"pinned"|"not_pinned",
#    "app_dir":"...","backup_dir":"...","reason":"..."|null,"report_key_fingerprint":"sha256:<64 hex>"|"" (CP 14:50),
#    "sha256":{"setup":"<hex>","deploy":"<hex>"|null,"dispatch":...,"features_install":...,"report_token_install":...,
#    "panel_endpoints":...,"purge_demo":...,"set_stage":...,"video_install":...,"env_seal":...,"client_config":...,"server_access":...}}
# exit_code is the script's own exit code (0 ok, 1 refused or failed, 2 a bad argument).
#
# Result:
#   /usr/local/lib/edtech/deploy.sh               root:root 0755  (copied from this folder)
#   /usr/local/lib/edtech/edtech-ops-dispatch     root:root 0755  (forced command AND login shell)
#   /usr/local/lib/edtech/report-token-install.sh root:root 0755  (copied from this folder; observability A4)
#   /usr/local/lib/edtech/features-install.sh     root:root 0755  (copied from this folder; phase-3 §3.6, P-ROT-b)
#   /usr/local/lib/edtech/panel-endpoints.sh      root:root 0755  (copied from this folder; GAP 15: show/set the values
#                    that point at the control panel)
#   /usr/local/lib/edtech/purge-demo.sh           root:root 0755  (copied from this folder; dry-run/apply of the demo
#                    data purge before Go-Live, docs/EDTECH_OPS.md "Demo purge")
#   /usr/local/lib/edtech/set-stage.sh            root:root 0755  (copied from this folder; check/live: the server's stage
#                    at Go-Live, docs/EDTECH_OPS.md "The server's stage")
#   /usr/local/lib/edtech/features-trust-reset.sh root:root 0700  (copied from this folder; the P-ROT break-glass:
#                    ROOT SHELL ONLY, never in sudoers, never reachable through the dispatcher)
#   /usr/local/lib/edtech/video-install.sh        root:root 0755  (copied from this folder; show/set the VStream video
#                    values from the panel; its form for a person at a terminal is refused for edtech-ops, docs/VSTREAM_VIDEO.md)
#   /usr/local/lib/edtech/env-seal.sh             root:root 0755  (copied from this folder; seal: the env files sealed to
#                    the recipient fixed on this server; fixing it is root-shell-only, docs/EDTECH_OPS.md "Sealed env files")
#   /usr/local/lib/edtech/client-config.sh        root:root 0755  (copied from this folder; show/set the payment and contact
#                    details in client-config.json from the panel, docs/EDTECH_OPS.md)
#   /usr/local/lib/edtech/server-access.sh        root:root 0755  (copied from this folder; show/add/remove people's SSH keys
#                    for the user deploy from the panel, docs/EDTECH_OPS.md "access")
#   /etc/edtech/features                          root:root 0755  the signed flags folder (mounted read-only into
#                    django and worker); created when missing, never emptied
#   /var/lib/edtech/features/floor                root:root 0600  written ONCE, by `features-install.sh --init-floor`,
#                    on a server that never had one (folder /var/lib/edtech/features root 0700): the highest of the
#                    verified installed flags file and the suspended marker, or 0. A floor removed later is never
#                    recreated here: this script then fails at the end (docs/FEATURES_INSTALL.md, restore by hand).
#   /etc/edtech/deploy.conf                       root:root 0600  only setup's own keys are written (EDTECH_STAGE=uat|live
#                    only when --stage is given, else an existing line is kept; purge-demo.sh needs uat,
#                    set-stage.sh turns uat into live)
#                    (docs/SERVER_CONTRACT.md §4.3): APP_DIR and BACKUP_DIR from the arguments (BACKUP_DIR falls back
#                    to /root/backups: pass --backup-dir on every run of a server that uses another folder);
#                    HEALTH_TIMEOUT is KEPT when it is a whole number from 30 to 3600 (an operator may tune it),
#                    else written as 300 (a reset is reported). Every other line is kept as it is: REPORTING_AGENT
#                    (observability-setup.sh), unknown keys, comments; a line that is not KEY=value or a comment
#                    is kept too, and reported. A second line of one of setup's keys is dropped, and reported.
#   /etc/edtech/release_signers                   root:root 0644  the pinned release key (P10, docs/DEPLOY_SCRIPT.md
#                    "Signed releases"), allowed_signers format, ONE line:
#                      edtech-release namespaces="edtech-release-v1" ssh-ed25519 <base64>
#                    written ONLY when release-signing.pub (one ssh-ed25519 public key line) is next to this script.
#                    Without that file nothing is installed (the transition: deploy.sh then accepts unsigned
#                    releases with a WARNING) and an existing pinned key is KEPT, never removed (fail closed).
#   group edtech-report-key (gid 10931, system, no members) and
#   /etc/edtech/report-signing/                   root:edtech-report-key 0750
#   /etc/edtech/report-signing/ed25519.key        root:edtech-report-key 0640  the server's report-signing key
#                    (OpenSSH Ed25519, no passphrase), made ONCE when missing and never replaced: it signs the reporting
#                    agent's monthly reports and sales events (finance.md §2.3); mounted read-only into the agent only
#   user edtech-ops: system user, no password ('*': none can match), login shell = the dispatcher,
#                    in no extra group (never "docker", never "sudo")
#   /var/lib/edtech-ops/.ssh/authorized_keys      root:root 0644, ONE line:
#                    restrict,command="/usr/local/lib/edtech/edtech-ops-dispatch"[,from="<cidr>"] <key>
#   /etc/sudoers.d/60-edtech-ops                  root:root 0440: edtech-ops may run exactly
#                    /usr/local/lib/edtech/deploy.sh, /usr/local/lib/edtech/report-token-install.sh,
#                    /usr/local/lib/edtech/features-install.sh, /usr/local/lib/edtech/panel-endpoints.sh,
#                    /usr/local/lib/edtech/purge-demo.sh, /usr/local/lib/edtech/set-stage.sh,
#                    /usr/local/lib/edtech/video-install.sh, /usr/local/lib/edtech/env-seal.sh and
#                    /usr/local/lib/edtech/client-config.sh and server-access.sh, each pinned by its sha256, as root, without a password (the two
#                    installers with no argument; features-install.sh also with exactly `rotate`; panel-endpoints.sh
#                    with exactly `show` or `set`; purge-demo.sh with exactly `dry-run` or `apply`; set-stage.sh with
#                    exactly `check` or `live`; video-install.sh and client-config.sh with exactly `show` or `set`; env-seal.sh with exactly `seal`;
#                    server-access.sh with exactly `show`, `add` or `remove`)
#   /etc/ssh/sshd_config.d/60-edtech-ops.conf     Match User edtech-ops: publickey only, no tty, no forwarding of
#                    any kind, ForceCommand = the dispatcher. Checked with `sshd -t` and `sshd -T` (the
#                    `deploy` user and root must be unaffected) before sshd is reloaded.
# Humans keep the `deploy` user and its sudo password; nothing here touches it.
set -euo pipefail
umask 022
export LC_ALL=C PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

USER_NAME=edtech-ops
LIB=/usr/local/lib/edtech
DISPATCH=$LIB/edtech-ops-dispatch
DEPLOY=$LIB/deploy.sh
TOKEN_INSTALL=$LIB/report-token-install.sh
FEATURES_INSTALL=$LIB/features-install.sh
PANEL_ENDPOINTS=$LIB/panel-endpoints.sh
PURGE_DEMO=$LIB/purge-demo.sh
SET_STAGE=$LIB/set-stage.sh
TRUST_RESET=$LIB/features-trust-reset.sh
VIDEO_INSTALL=$LIB/video-install.sh
ENV_SEAL=$LIB/env-seal.sh
CLIENT_CONFIG=$LIB/client-config.sh
SERVER_ACCESS=$LIB/server-access.sh
HOME_DIR=/var/lib/edtech-ops
SUDOERS=/etc/sudoers.d/60-edtech-ops
SSHD_DROPIN=/etc/ssh/sshd_config.d/60-edtech-ops.conf
REPORT_KEY_DIR=/etc/edtech/report-signing
REPORT_KEY=$REPORT_KEY_DIR/ed25519.key
REPORT_KEY_GROUP=edtech-report-key
REPORT_KEY_GID=10931  # fixed: docker-compose.agent.yml group_add names it
SRC=$(cd "$(dirname "$0")" && pwd)

PUBKEY=""; APP_DIR=""; STAGE=""; BACKUP_DIR=/root/backups; FROM=""; RELOAD=1
REASON=""; FLOOR=not_run; REPORT_KEY_FP=""; changed=()
json_str() {  # a JSON string, or null when empty; control characters dropped, \ and " escaped
  [ -n "$1" ] || { printf 'null'; return; }
  printf '"%s"' "$(printf '%s' "$1" | tr -d '\000-\037\177' | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g')"
}
report_key_public() {  # the key's public line, or nothing. ssh-keygen refuses a private key FILE more open than
  # 0600 ("too open", root included) and the agent's group needs 0640: the key goes through a pipe instead (a pipe is
  # root's own, 0600), so no second copy of it is ever written. -P '': never a passphrase prompt.
  local pub
  pub=$(cat "$REPORT_KEY" 2> /dev/null | ssh-keygen -y -P '' -f /dev/stdin 2> /dev/null) || pub=""
  printf '%s' "$pub"
}
report_key_fingerprint() {  # sha256:<hex> of the raw 32-byte Ed25519 public key (the panel's form), or nothing
  local b64
  b64=$(report_key_public | awk '$1 == "ssh-ed25519" { print $2 }') || return 0
  [ -n "$b64" ] || return 0
  # the OpenSSH wire form is exactly 51 bytes: uint32 11, "ssh-ed25519", uint32 32, then the 32 key bytes
  [ "$(printf '%s' "$b64" | base64 -d 2> /dev/null | wc -c)" -eq 51 ] || return 0
  printf 'sha256:%s' "$(printf '%s' "$b64" | base64 -d | tail -c 32 | sha256sum | cut -d' ' -f1)"
}
file_sha() { if [ -f "$1" ]; then json_str "$(sha256sum "$1" | cut -d' ' -f1)"; else printf 'null'; fi; }
result_line() {
  local rc=$? status=ok key=not_pinned
  [ $rc -eq 0 ] || status=failed
  [ -s /etc/edtech/release_signers ] && key=pinned
  printf '{"step":"result","tool":"edtech-ops-setup","status":"%s","exit_code":%d,"changed":%d,"floor":"%s","release_key":"%s","app_dir":%s,"backup_dir":%s,"reason":%s,"report_key_fingerprint":%s,"sha256":{"setup":%s,"deploy":%s,"dispatch":%s,"features_install":%s,"report_token_install":%s,"panel_endpoints":%s,"purge_demo":%s,"set_stage":%s,"video_install":%s,"env_seal":%s,"client_config":%s,"server_access":%s}}\n' \
    "$status" "$rc" "${#changed[@]}" "$FLOOR" "$key" "$(json_str "$APP_DIR")" "$(json_str "$BACKUP_DIR")" \
    "$(json_str "$REASON")" "$(printf '"%s"' "$REPORT_KEY_FP")" "$(file_sha "$0")" "$(file_sha /usr/local/lib/edtech/deploy.sh)" \
    "$(file_sha /usr/local/lib/edtech/edtech-ops-dispatch)" "$(file_sha /usr/local/lib/edtech/features-install.sh)" \
    "$(file_sha /usr/local/lib/edtech/report-token-install.sh)" "$(file_sha /usr/local/lib/edtech/panel-endpoints.sh)" \
    "$(file_sha /usr/local/lib/edtech/purge-demo.sh)" "$(file_sha /usr/local/lib/edtech/set-stage.sh)" \
    "$(file_sha /usr/local/lib/edtech/video-install.sh)" "$(file_sha /usr/local/lib/edtech/env-seal.sh)" \
    "$(file_sha /usr/local/lib/edtech/client-config.sh)" "$(file_sha /usr/local/lib/edtech/server-access.sh)"
  exit $rc
}
trap result_line EXIT
# an unexpected failure under set -e (a step that is not a `die`) still names itself; no command text (it could
# carry a value)
trap 'REASON=${REASON:-"a setup step failed at line $LINENO"}' ERR
while [ $# -gt 0 ]; do
  case $1 in
    --pubkey) PUBKEY=$2; shift 2 ;;
    --app-dir) APP_DIR=$2; shift 2 ;;
    --backup-dir) BACKUP_DIR=$2; shift 2 ;;
    --stage) STAGE=$2; shift 2 ;;
    --from) FROM=$2; shift 2 ;;
    --no-reload) RELOAD=0; shift ;;
    *) echo "unknown argument: $1" >&2; REASON="unknown argument"; exit 2 ;;
  esac
done
die() { echo "edtech-ops-setup: $*" >&2; REASON=$*; exit 1; }
[ "$(id -u)" -eq 0 ] || die "run as root"
[ -n "$PUBKEY" ] && [ -f "$PUBKEY" ] || die "--pubkey <file> is required"
[[ $APP_DIR =~ ^/[A-Za-z0-9._/-]+$ && $APP_DIR != *..* ]] || die "--app-dir must be an absolute path"
[[ $BACKUP_DIR =~ ^/[A-Za-z0-9._/-]+$ && $BACKUP_DIR != *..* ]] || die "--backup-dir must be an absolute path"
[ -z "$STAGE" ] || [[ $STAGE =~ ^(uat|live)$ ]] || die "--stage must be uat or live"
[ -z "$FROM" ] || [[ $FROM =~ ^[0-9a-fA-F.:/,]+$ ]] || die "--from must be IP addresses / CIDRs"
for tool in sshd sudo visudo ssh-keygen flock docker logger base64 getent groupadd; do command -v "$tool" > /dev/null || die "missing $tool"; done
[ -f "$SRC/deploy.sh" ] && [ -f "$SRC/edtech-ops-dispatch" ] && [ -f "$SRC/report-token-install.sh" ] \
  && [ -f "$SRC/features-install.sh" ] && [ -f "$SRC/features-trust-reset.sh" ] && [ -f "$SRC/panel-endpoints.sh" ] && [ -f "$SRC/purge-demo.sh" ] \
  && [ -f "$SRC/set-stage.sh" ] && [ -f "$SRC/video-install.sh" ] && [ -f "$SRC/env-seal.sh" ] \
  && [ -f "$SRC/client-config.sh" ] && [ -f "$SRC/server-access.sh" ] \
  || die "deploy.sh, edtech-ops-dispatch, report-token-install.sh, features-install.sh, features-trust-reset.sh, panel-endpoints.sh, purge-demo.sh, set-stage.sh, video-install.sh, env-seal.sh, client-config.sh and server-access.sh must be next to this script"

put() {  # put <dest> <mode> <owner:group> : stdin -> dest, only when the content or mode differs
  local dest=$1 mode=$2 owner=$3 tmp
  tmp=$(mktemp "$(dirname "$dest")/.edtech-setup.XXXXXX")
  cat > "$tmp"
  chmod "$mode" "$tmp"; chown "$owner" "$tmp"
  if [ -f "$dest" ] && cmp -s "$tmp" "$dest" && [ "$(stat -c '%a %U:%G' "$dest")" = "$(stat -c '%a %U:%G' "$tmp")" ]; then
    rm -f "$tmp"
  else
    mv -f "$tmp" "$dest"; changed+=("$dest")
  fi
}

# 1. Programs, root-owned and not writable by edtech-ops.
install -d -o root -g root -m 0755 "$LIB" /etc/edtech
put "$DEPLOY" 0755 root:root < "$SRC/deploy.sh"
put "$DISPATCH" 0755 root:root < "$SRC/edtech-ops-dispatch"
put "$TOKEN_INSTALL" 0755 root:root < "$SRC/report-token-install.sh"
put "$FEATURES_INSTALL" 0755 root:root < "$SRC/features-install.sh"
put "$PANEL_ENDPOINTS" 0755 root:root < "$SRC/panel-endpoints.sh"
put "$PURGE_DEMO" 0755 root:root < "$SRC/purge-demo.sh"
put "$SET_STAGE" 0755 root:root < "$SRC/set-stage.sh"
put "$TRUST_RESET" 0700 root:root < "$SRC/features-trust-reset.sh"   # break-glass: root only, not in sudoers
put "$VIDEO_INSTALL" 0755 root:root < "$SRC/video-install.sh"
put "$ENV_SEAL" 0755 root:root < "$SRC/env-seal.sh"
put "$CLIENT_CONFIG" 0755 root:root < "$SRC/client-config.sh"
put "$SERVER_ACCESS" 0755 root:root < "$SRC/server-access.sh"
[ -d /etc/edtech/features ] || { install -d -o root -g root -m 0755 /etc/edtech/features; changed+=("/etc/edtech/features"); }
# deploy.conf: setup owns APP_DIR and BACKUP_DIR (its arguments) and only fills HEALTH_TIMEOUT; every other line is
# kept as it is (REPORTING_AGENT belongs to observability-setup.sh). docs/SERVER_CONTRACT.md §4.3 has the rules.
CONF=/etc/edtech/deploy.conf
HT_DEFAULT=300 HT_MIN=30 HT_MAX=3600
ht=$HT_DEFAULT
if [ -f "$CONF" ] && grep -q '^HEALTH_TIMEOUT=' "$CONF"; then
  # The value deploy.sh reads: the last HEALTH_TIMEOUT= line, surrounding quotes removed (its conf_get).
  old_ht=$(grep '^HEALTH_TIMEOUT=' "$CONF" | tail -n 1 | cut -d= -f2-)
  old_ht=${old_ht%\"}; old_ht=${old_ht#\"}; old_ht=${old_ht%\'}; old_ht=${old_ht#\'}
  if [[ $old_ht =~ ^[1-9][0-9]{0,3}$ ]] && [ "$old_ht" -ge $HT_MIN ] && [ "$old_ht" -le $HT_MAX ]; then
    ht=$old_ht
  else
    echo "deploy.conf: HEALTH_TIMEOUT is not a whole number of seconds from $HT_MIN to $HT_MAX: reset to $HT_DEFAULT"
  fi
fi
conf_new=""; seen=" "; n=0
if [ -f "$CONF" ]; then
  while IFS= read -r line || [ -n "$line" ]; do
    n=$((n + 1))
    case $line in
      APP_DIR=*|BACKUP_DIR=*|HEALTH_TIMEOUT=*|EDTECH_STAGE=*)   # setup's keys: one line each, at the first one's place
        k=${line%%=*}
        if [[ $seen == *" $k "* ]]; then echo "deploy.conf: line $n: a second $k line, dropped"; continue; fi
        seen="$seen$k "
        case $k in APP_DIR) line="APP_DIR=$APP_DIR" ;; BACKUP_DIR) line="BACKUP_DIR=$BACKUP_DIR" ;; EDTECH_STAGE) [ -z "$STAGE" ] || line="EDTECH_STAGE=$STAGE" ;; *) line="HEALTH_TIMEOUT=$ht" ;; esac ;;
      *) [[ $line =~ ^([A-Za-z_][A-Za-z0-9_]*=|[[:space:]]*#|[[:space:]]*$) ]] \
           || echo "deploy.conf: line $n is not KEY=value or a comment: kept as it is (no script reads it)" ;;
    esac
    conf_new+="$line"$'\n'
  done < "$CONF"
fi
[[ $seen == *" APP_DIR "* ]] || conf_new+="APP_DIR=$APP_DIR"$'\n'
[[ $seen == *" BACKUP_DIR "* ]] || conf_new+="BACKUP_DIR=$BACKUP_DIR"$'\n'
[[ $seen == *" HEALTH_TIMEOUT "* ]] || conf_new+="HEALTH_TIMEOUT=$ht"$'\n'
# EDTECH_STAGE (uat|live) is written only when --stage is given; an existing line is otherwise kept. Unset = not UAT.
[[ $seen == *" EDTECH_STAGE "* || -z "$STAGE" ]] || conf_new+="EDTECH_STAGE=$STAGE"$'\n'
# put never on the right of a pipe: that runs it in a subshell and its changed+= is lost (PR 172). Use < <(...).
put "$CONF" 0600 root:root < <(printf '%s' "$conf_new")
# The release key (P10): pinned from the repo's scripts/server/release-signing.pub when it exists. A rotation is a new
# file in the repo and a re-run here. Its absence never removes a pinned key: removing one is a root decision.
RELEASE_PUB=$SRC/release-signing.pub
if [ -f "$RELEASE_PUB" ]; then
  rkey=$(grep -v -e '^\s*#' -e '^\s*$' "$RELEASE_PUB")
  [ "$(printf '%s\n' "$rkey" | wc -l)" -eq 1 ] && [[ $rkey =~ ^ssh-ed25519\ [A-Za-z0-9+/=]+(\ [^\"]*)?$ ]] \
    || die "release-signing.pub must hold exactly one ssh-ed25519 public key line"
  ssh-keygen -l -f "$RELEASE_PUB" > /dev/null || die "ssh-keygen cannot read release-signing.pub"
  read -r rtype rb64 _ <<< "$rkey"
  new_fp=$(ssh-keygen -l -f "$RELEASE_PUB" | cut -d' ' -f2)
  old_fp=""
  if [ -f /etc/edtech/release_signers ]; then
    # pipefail: a pinned file ssh-keygen cannot read fails the pipeline, so old_fp is never empty here
    old_fp=$(awk '{ print $3, $4 }' /etc/edtech/release_signers | ssh-keygen -l -f - 2>/dev/null | cut -d' ' -f2) || old_fp=unreadable
  fi
  put /etc/edtech/release_signers 0644 root:root < <(printf 'edtech-release namespaces="edtech-release-v1" %s %s\n' "$rtype" "$rb64")
  if [ -n "$old_fp" ] && [ "$old_fp" != "$new_fp" ]; then
    echo "!!! REPLACED pinned release key $old_fp -> $new_fp"
    echo "!!! Compare $new_fp with the fingerprint stored in Bitwarden ('edtech release signing key') before trusting it."
    echo "!!! If they differ, this server now trusts a key that is not the owner's: restore the old key and stop."
  fi
  echo "release key pinned: /etc/edtech/release_signers ($new_fp)"
elif [ -e /etc/edtech/release_signers ]; then
  echo "no release-signing.pub next to this script: the release key already pinned in /etc/edtech/release_signers is kept"
else
  echo "no release-signing.pub next to this script: no release key pinned (deploy.sh accepts unsigned releases, with a WARNING)"
fi

# The report-signing key (finance.md §2.3; owner 16 Dec 14:15b: the installer route). Made ONCE: an existing key is
# never regenerated, replaced or removed here (a new key = the panel's "pending, trust it" step again). Readable only by
# root and the group edtech-report-key (gid REPORT_KEY_GID, fixed: docker-compose.agent.yml gives exactly that gid to
# the agent container, which mounts the folder read-only; no host user is in the group). The fingerprint goes into
# the result line ("report_key_fingerprint", the panel's own form: sha256 of the raw 32-byte public key), so the
# panel's "prepare" can trust this server's key without a person copying it.
if getent group "$REPORT_KEY_GROUP" > /dev/null; then
  [ "$(getent group "$REPORT_KEY_GROUP" | cut -d: -f3)" = "$REPORT_KEY_GID" ] \
    || die "group $REPORT_KEY_GROUP exists with a gid other than $REPORT_KEY_GID: fix it by hand"
elif getent group "$REPORT_KEY_GID" > /dev/null; then
  die "gid $REPORT_KEY_GID is taken by group $(getent group "$REPORT_KEY_GID" | cut -d: -f1): fix it by hand"
else
  groupadd --system --gid "$REPORT_KEY_GID" "$REPORT_KEY_GROUP"; changed+=("group $REPORT_KEY_GROUP")
fi
[ -n "$(getent group "$REPORT_KEY_GROUP" | cut -d: -f4)" ] && die "group $REPORT_KEY_GROUP must have no members"
[ -n "$(getent passwd | awk -F: -v g="$REPORT_KEY_GID" '$4 == g { print $1 }')" ] \
  && die "a user has gid $REPORT_KEY_GID ($REPORT_KEY_GROUP) as its primary group: fix it by hand"
if [ ! -d "$REPORT_KEY_DIR" ] || [ -L "$REPORT_KEY_DIR" ]; then
  [ -L "$REPORT_KEY_DIR" ] && die "$REPORT_KEY_DIR is a symlink: fix it by hand"
  install -d -o root -g "$REPORT_KEY_GROUP" -m 0750 "$REPORT_KEY_DIR"; changed+=("$REPORT_KEY_DIR")
elif [ "$(stat -c '%U:%G %a' "$REPORT_KEY_DIR")" != "root:$REPORT_KEY_GROUP 750" ]; then
  chown root:"$REPORT_KEY_GROUP" "$REPORT_KEY_DIR"; chmod 0750 "$REPORT_KEY_DIR"; changed+=("$REPORT_KEY_DIR")
fi
if [ -L "$REPORT_KEY" ]; then
  die "$REPORT_KEY is a symlink: fix it by hand"
elif [ -e "$REPORT_KEY" ]; then
  # Kept as it is, whatever it holds: only checked. A key we cannot read is reported, never replaced.
  existing_pub=$(report_key_public)""
  [[ $existing_pub == "ssh-ed25519 "* ]] \
    || die "$REPORT_KEY is not a readable Ed25519 key: it is never replaced here (restore it by hand, or remove it to make a new one and trust that in the panel)"
else
  tmp_key=$(mktemp "$REPORT_KEY_DIR/.new.XXXXXX")
  rm -f "$tmp_key"  # ssh-keygen refuses to overwrite
  if ! ssh-keygen -q -t ed25519 -N '' -C edtech-report -f "$tmp_key" > /dev/null; then
    rm -f "$tmp_key" "$tmp_key.pub"; die "ssh-keygen could not make the report-signing key"
  fi
  rm -f "$tmp_key.pub"
  chown root:"$REPORT_KEY_GROUP" "$tmp_key"; chmod 0640 "$tmp_key"
  # ln, not mv: it never replaces a key another setup run put there meanwhile (that one wins; ours is dropped)
  if ln "$tmp_key" "$REPORT_KEY" 2> /dev/null; then changed+=("$REPORT_KEY"); fi
  rm -f "$tmp_key"
fi
if [ "$(stat -c '%U:%G %a' "$REPORT_KEY")" != "root:$REPORT_KEY_GROUP 640" ]; then
  chown root:"$REPORT_KEY_GROUP" "$REPORT_KEY"; chmod 0640 "$REPORT_KEY"; changed+=("$REPORT_KEY (owner/mode)")
fi
REPORT_KEY_FP=$(report_key_fingerprint)
[[ $REPORT_KEY_FP =~ ^sha256:[0-9a-f]{64}$ ]] || die "could not read the report-signing key's fingerprint"
echo "report-signing key: $REPORT_KEY ($REPORT_KEY_FP)"

# 2. The user: no password, the dispatcher as its shell, no extra groups.
if ! id "$USER_NAME" > /dev/null 2>&1; then
  useradd --system --user-group --home-dir "$HOME_DIR" --no-create-home --shell "$DISPATCH" \
    --comment "EdTech control plane, forced command deploy only" "$USER_NAME"
  changed+=("user $USER_NAME")
fi
[ "$(getent passwd "$USER_NAME" | cut -d: -f7)" = "$DISPATCH" ] || { usermod --shell "$DISPATCH" "$USER_NAME"; changed+=("shell"); }
[ "$(getent shadow "$USER_NAME" | cut -d: -f2)" = "*" ] || { usermod --password '*' "$USER_NAME"; changed+=("password *"); }
primary=$(id -gn "$USER_NAME")
for g in $(id -Gn "$USER_NAME"); do
  [ "$g" = "$primary" ] || { gpasswd -d "$USER_NAME" "$g" > /dev/null; changed+=("removed from group $g"); }
done

# 3. authorized_keys: root-owned (the user cannot change it), one restricted key.
key=$(grep -v -e '^\s*#' -e '^\s*$' "$PUBKEY")
[ "$(printf '%s\n' "$key" | wc -l)" -eq 1 ] || die "--pubkey must contain exactly one key"
[[ $key =~ ^(ssh-ed25519|ecdsa-sha2-nistp(256|384|521)|ssh-rsa)\ [A-Za-z0-9+/=]+(\ [^\"]*)?$ ]] || die "not a public key line"
ssh-keygen -l -f "$PUBKEY" > /dev/null || die "ssh-keygen cannot read the key"
opts="restrict,command=\"$DISPATCH\""
[ -z "$FROM" ] || opts="$opts,from=\"$FROM\""
install -d -o root -g root -m 0755 "$HOME_DIR" "$HOME_DIR/.ssh"
put "$HOME_DIR/.ssh/authorized_keys" 0644 root:root < <(printf '%s %s\n' "$opts" "$key")   # (not a pipe: see deploy.conf)

# 4. sudoers: exactly deploy.sh, the two installers, panel-endpoints.sh, purge-demo.sh, set-stage.sh, video-install.sh, env-seal.sh, client-config.sh and server-access.sh, each pinned by digest, no password, no other command.
#    features-install.sh: no argument (features install) or exactly `rotate` (features rotate); never
#    --init-floor or `rotate --without-paired-file` (root shell only). features-trust-reset.sh is
#    never listed.
#    panel-endpoints.sh: exactly `show` or `set` (the values come on stdin).
#    purge-demo.sh: exactly `dry-run` or `apply` (the request comes on stdin).
#    set-stage.sh: exactly `check` or `live` (the request comes on stdin); never back to uat.
#    video-install.sh: exactly `show` or `set` (the request, secrets included, comes on stdin); its other forms refuse edtech-ops.
#    env-seal.sh: exactly `seal` (the request comes on stdin and cannot name a recipient); never --set-recipient.
#    client-config.sh: exactly `show` or `set` (the request comes on stdin).
#    server-access.sh: exactly `show`, `add` or `remove` (the request comes on stdin).
digest=$(sha256sum "$DEPLOY" | cut -d' ' -f1)
token_digest=$(sha256sum "$TOKEN_INSTALL" | cut -d' ' -f1)
features_digest=$(sha256sum "$FEATURES_INSTALL" | cut -d' ' -f1)
endpoints_digest=$(sha256sum "$PANEL_ENDPOINTS" | cut -d' ' -f1)
purge_digest=$(sha256sum "$PURGE_DEMO" | cut -d' ' -f1)
stage_digest=$(sha256sum "$SET_STAGE" | cut -d' ' -f1)
video_digest=$(sha256sum "$VIDEO_INSTALL" | cut -d' ' -f1)
seal_digest=$(sha256sum "$ENV_SEAL" | cut -d' ' -f1)
config_digest=$(sha256sum "$CLIENT_CONFIG" | cut -d' ' -f1)
access_digest=$(sha256sum "$SERVER_ACCESS" | cut -d' ' -f1)
sudo_tmp=$(mktemp)
cat > "$sudo_tmp" <<EOF
# Managed by scripts/server/edtech-ops-setup.sh (docs/EDTECH_OPS.md). Do not edit by hand.
# edtech-ops may run exactly the root-owned deploy script, the reporting-token installer, the flags-file
# installer, the panel-endpoints script, the purge-demo script, the set-stage script, the
# video-install script, the env-seal script, the client-config script and the server-access script (this content, by sha256) and nothing else. deploy.sh accepts only "vX.Y.Z [--dry-run]"; the two
# installers take no arguments (the token or the signed file comes on stdin), except features-install.sh "rotate"
# (a signed key rotation and its paired file on stdin), and panel-endpoints.sh exactly "show" or "set" (its values
# on stdin), purge-demo.sh exactly "dry-run" or "apply", set-stage.sh exactly "check" or "live",
# video-install.sh and client-config.sh exactly "show" or "set", env-seal.sh exactly "seal", and server-access.sh exactly "show", "add" or "remove" (their request on stdin). No password is involved anywhere.
Defaults:$USER_NAME !requiretty, env_reset, !lecture
$USER_NAME ALL=(root) NOPASSWD: sha256:$digest $DEPLOY
$USER_NAME ALL=(root) NOPASSWD: sha256:$token_digest $TOKEN_INSTALL ""
$USER_NAME ALL=(root) NOPASSWD: sha256:$features_digest $FEATURES_INSTALL ""
$USER_NAME ALL=(root) NOPASSWD: sha256:$features_digest $FEATURES_INSTALL rotate
$USER_NAME ALL=(root) NOPASSWD: sha256:$endpoints_digest $PANEL_ENDPOINTS show
$USER_NAME ALL=(root) NOPASSWD: sha256:$endpoints_digest $PANEL_ENDPOINTS set
$USER_NAME ALL=(root) NOPASSWD: sha256:$purge_digest $PURGE_DEMO dry-run
$USER_NAME ALL=(root) NOPASSWD: sha256:$purge_digest $PURGE_DEMO apply
$USER_NAME ALL=(root) NOPASSWD: sha256:$stage_digest $SET_STAGE check
$USER_NAME ALL=(root) NOPASSWD: sha256:$stage_digest $SET_STAGE live
$USER_NAME ALL=(root) NOPASSWD: sha256:$video_digest $VIDEO_INSTALL show
$USER_NAME ALL=(root) NOPASSWD: sha256:$video_digest $VIDEO_INSTALL set
$USER_NAME ALL=(root) NOPASSWD: sha256:$seal_digest $ENV_SEAL seal
$USER_NAME ALL=(root) NOPASSWD: sha256:$config_digest $CLIENT_CONFIG show
$USER_NAME ALL=(root) NOPASSWD: sha256:$config_digest $CLIENT_CONFIG set
$USER_NAME ALL=(root) NOPASSWD: sha256:$access_digest $SERVER_ACCESS show
$USER_NAME ALL=(root) NOPASSWD: sha256:$access_digest $SERVER_ACCESS add
$USER_NAME ALL=(root) NOPASSWD: sha256:$access_digest $SERVER_ACCESS remove
EOF
visudo -cqf "$sudo_tmp" || { rm -f "$sudo_tmp"; die "generated sudoers file is invalid"; }
put "$SUDOERS" 0440 root:root < "$sudo_tmp"; rm -f "$sudo_tmp"
visudo -cq || die "sudoers configuration invalid after install"

# 5. sshd: a Match block for edtech-ops only, verified not to leak into other users.
grep -Eq '^\s*Include\s+/etc/ssh/sshd_config\.d/\*\.conf' /etc/ssh/sshd_config \
  || die "/etc/ssh/sshd_config does not Include /etc/ssh/sshd_config.d/*.conf; add the Match block by hand"
before_deploy=$(sshd -T -C user=deploy,host=check.invalid,addr=192.0.2.1 2>/dev/null | sort || true)
before_root=$(sshd -T -C user=root,host=check.invalid,addr=192.0.2.1 2>/dev/null | sort || true)
old_dropin=""; [ -f "$SSHD_DROPIN" ] && old_dropin=$(cat "$SSHD_DROPIN")
put "$SSHD_DROPIN" 0644 root:root <<EOF
# Managed by scripts/server/edtech-ops-setup.sh (docs/EDTECH_OPS.md). Do not edit by hand.
Match User $USER_NAME
    AuthenticationMethods publickey
    PasswordAuthentication no
    KbdInteractiveAuthentication no
    PermitTTY no
    AllowTcpForwarding no
    AllowStreamLocalForwarding no
    AllowAgentForwarding no
    X11Forwarding no
    PermitTunnel no
    GatewayPorts no
    PermitUserRC no
    ForceCommand $DISPATCH
Match all
EOF
restore_dropin() { if [ -n "$old_dropin" ]; then printf '%s\n' "$old_dropin" > "$SSHD_DROPIN"; else rm -f "$SSHD_DROPIN"; fi; }
sshd -t || { restore_dropin; die "sshd -t failed; drop-in reverted"; }
eff=$(sshd -T -C user=$USER_NAME,host=check.invalid,addr=192.0.2.1)
for want in "forcecommand $DISPATCH" "permittty no" "allowtcpforwarding no" "allowagentforwarding no" \
            "x11forwarding no" "permittunnel no" "authenticationmethods publickey"; do
  grep -qix "$want" <<< "$eff" || { restore_dropin; die "sshd -T for $USER_NAME lacks '$want'; drop-in reverted"; }
done
[ "$(sshd -T -C user=deploy,host=check.invalid,addr=192.0.2.1 | sort)" = "$before_deploy" ] \
  && [ "$(sshd -T -C user=root,host=check.invalid,addr=192.0.2.1 | sort)" = "$before_root" ] \
  || { restore_dropin; die "the drop-in changed the effective sshd settings of deploy or root; reverted"; }
dropin_changed=0   # a loop, not `printf | grep -q`: under pipefail grep's early exit can fail printf (SIGPIPE)
for c in "${changed[@]}"; do [ "$c" != "$SSHD_DROPIN" ] || dropin_changed=1; done
if [ $RELOAD -eq 1 ] && [ $dropin_changed -eq 1 ]; then
  systemctl reload ssh 2>/dev/null || systemctl reload sshd || die "sshd reload failed (config was validated)"
fi

# 6. The features floor (phase-3 §3.6): written once, never recreated. Last, so a refusal leaves every other step done.
floor_rc=0
floor_out=$("$FEATURES_INSTALL" --init-floor < /dev/null) || floor_rc=$?
case $floor_out in *'"status":"created"'*) changed+=("/var/lib/edtech/features/floor"); FLOOR=created ;; esac
if [ $floor_rc -ne 0 ]; then FLOOR=failed; elif [ $FLOOR != created ]; then FLOOR=present; fi

# 7. Report.
echo "edtech-ops-setup: ok; changed: ${#changed[@]}"
printf '  %s\n' "${changed[@]:-(nothing)}"
sudo -l -U "$USER_NAME" | sed -n '/may run the following/,$p'
if [ $floor_rc -ne 0 ]; then
  echo "edtech-ops-setup: FAILED: the features floor: $floor_out" >&2
  echo "  see docs/FEATURES_INSTALL.md (the floor); every other step above is done" >&2
  REASON="the features floor: $floor_out"
  exit 1
fi
