#!/usr/bin/env bash
# edtech-ops-setup.sh: create the edtech-ops automation user on a client server (docs/EDTECH_OPS.md).
#
# Run as root by the control plane's bootstrap (never by hand on a live server without the owner's approval):
#   edtech-ops-setup.sh --pubkey /path/control-plane.pub --app-dir /opt/<app> [--backup-dir /root/backups]
#                       [--from <cidr>] [--no-reload]
# Idempotent: every file is rewritten only when its content differs; re-running changes nothing.
#
# Result:
#   /usr/local/lib/edtech/deploy.sh               root:root 0755  (copied from this folder)
#   /usr/local/lib/edtech/edtech-ops-dispatch     root:root 0755  (forced command AND login shell)
#   /usr/local/lib/edtech/report-token-install.sh root:root 0755  (copied from this folder; observability A4)
#   /usr/local/lib/edtech/features-install.sh     root:root 0755  (copied from this folder; phase-3 §3.6, P-ROT-b)
#   /usr/local/lib/edtech/features-trust-reset.sh root:root 0700  (copied from this folder; the P-ROT break-glass:
#                    ROOT SHELL ONLY, never in sudoers, never reachable through the dispatcher)
#   /etc/edtech/features                          root:root 0755  the signed flags folder (mounted read-only into
#                    django and worker); created when missing, never emptied
#   /var/lib/edtech/features/floor                root:root 0600  written ONCE, by `features-install.sh --init-floor`,
#                    on a server that never had one (folder /var/lib/edtech/features root 0700): the highest of the
#                    verified installed flags file and the suspended marker, or 0. A floor removed later is never
#                    recreated here: this script then fails at the end (docs/FEATURES_INSTALL.md, restore by hand).
#   /etc/edtech/deploy.conf                       root:root 0600  APP_DIR / BACKUP_DIR / HEALTH_TIMEOUT
#   /etc/edtech/release_signers                   root:root 0644  the pinned release key (P10, docs/DEPLOY_SCRIPT.md
#                    "Signed releases"), allowed_signers format, ONE line:
#                      edtech-release namespaces="edtech-release-v1" ssh-ed25519 <base64>
#                    written ONLY when release-signing.pub (one ssh-ed25519 public key line) is next to this script.
#                    Without that file nothing is installed (the transition: deploy.sh then accepts unsigned
#                    releases with a WARNING) and an existing pinned key is KEPT, never removed (fail closed).
#   user edtech-ops: system user, no password ('*': none can match), login shell = the dispatcher,
#                    in no extra group (never "docker", never "sudo")
#   /var/lib/edtech-ops/.ssh/authorized_keys      root:root 0644, ONE line:
#                    restrict,command="/usr/local/lib/edtech/edtech-ops-dispatch"[,from="<cidr>"] <key>
#   /etc/sudoers.d/60-edtech-ops                  root:root 0440: edtech-ops may run exactly
#                    /usr/local/lib/edtech/deploy.sh, /usr/local/lib/edtech/report-token-install.sh and
#                    /usr/local/lib/edtech/features-install.sh, each pinned by its sha256, as root, without a
#                    password (the two installers with no argument; features-install.sh also with exactly `rotate`)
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
TRUST_RESET=$LIB/features-trust-reset.sh
HOME_DIR=/var/lib/edtech-ops
SUDOERS=/etc/sudoers.d/60-edtech-ops
SSHD_DROPIN=/etc/ssh/sshd_config.d/60-edtech-ops.conf
SRC=$(cd "$(dirname "$0")" && pwd)

PUBKEY=""; APP_DIR=""; BACKUP_DIR=/root/backups; FROM=""; RELOAD=1
while [ $# -gt 0 ]; do
  case $1 in
    --pubkey) PUBKEY=$2; shift 2 ;;
    --app-dir) APP_DIR=$2; shift 2 ;;
    --backup-dir) BACKUP_DIR=$2; shift 2 ;;
    --from) FROM=$2; shift 2 ;;
    --no-reload) RELOAD=0; shift ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done
die() { echo "edtech-ops-setup: $*" >&2; exit 1; }
[ "$(id -u)" -eq 0 ] || die "run as root"
[ -n "$PUBKEY" ] && [ -f "$PUBKEY" ] || die "--pubkey <file> is required"
[[ $APP_DIR =~ ^/[A-Za-z0-9._/-]+$ && $APP_DIR != *..* ]] || die "--app-dir must be an absolute path"
[[ $BACKUP_DIR =~ ^/[A-Za-z0-9._/-]+$ && $BACKUP_DIR != *..* ]] || die "--backup-dir must be an absolute path"
[ -z "$FROM" ] || [[ $FROM =~ ^[0-9a-fA-F.:/,]+$ ]] || die "--from must be IP addresses / CIDRs"
for tool in sshd sudo visudo ssh-keygen flock docker logger; do command -v "$tool" > /dev/null || die "missing $tool"; done
[ -f "$SRC/deploy.sh" ] && [ -f "$SRC/edtech-ops-dispatch" ] && [ -f "$SRC/report-token-install.sh" ] \
  && [ -f "$SRC/features-install.sh" ] && [ -f "$SRC/features-trust-reset.sh" ] \
  || die "deploy.sh, edtech-ops-dispatch, report-token-install.sh, features-install.sh and features-trust-reset.sh must be next to this script"

changed=()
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
put "$TRUST_RESET" 0700 root:root < "$SRC/features-trust-reset.sh"   # break-glass: root only, not in sudoers
[ -d /etc/edtech/features ] || { install -d -o root -g root -m 0755 /etc/edtech/features; changed+=("/etc/edtech/features"); }
# put never on the right of a pipe: that runs it in a subshell and its changed+= is lost (PR 172). Use < <(...).
put /etc/edtech/deploy.conf 0600 root:root < <(printf 'APP_DIR=%s\nBACKUP_DIR=%s\nHEALTH_TIMEOUT=300\n' "$APP_DIR" "$BACKUP_DIR")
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

# 4. sudoers: exactly deploy.sh and the two installers, each pinned by digest, no password, no other command.
#    features-install.sh: no argument (features install) or exactly `rotate` (features rotate); never
#    --init-floor or `rotate --without-paired-file` (root shell only). features-trust-reset.sh is never listed.
digest=$(sha256sum "$DEPLOY" | cut -d' ' -f1)
token_digest=$(sha256sum "$TOKEN_INSTALL" | cut -d' ' -f1)
features_digest=$(sha256sum "$FEATURES_INSTALL" | cut -d' ' -f1)
sudo_tmp=$(mktemp)
cat > "$sudo_tmp" <<EOF
# Managed by scripts/server/edtech-ops-setup.sh (docs/EDTECH_OPS.md). Do not edit by hand.
# edtech-ops may run exactly the root-owned deploy script, the reporting-token installer and the flags-file
# installer (this content, by sha256) and nothing else. deploy.sh accepts only "vX.Y.Z [--dry-run]"; the two
# installers take no arguments (the token or the signed file comes on stdin), except features-install.sh "rotate"
# (a signed key rotation and its paired file on stdin). No password is involved anywhere.
Defaults:$USER_NAME !requiretty, env_reset, !lecture
$USER_NAME ALL=(root) NOPASSWD: sha256:$digest $DEPLOY
$USER_NAME ALL=(root) NOPASSWD: sha256:$token_digest $TOKEN_INSTALL ""
$USER_NAME ALL=(root) NOPASSWD: sha256:$features_digest $FEATURES_INSTALL ""
$USER_NAME ALL=(root) NOPASSWD: sha256:$features_digest $FEATURES_INSTALL rotate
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
if [ $RELOAD -eq 1 ] && printf '%s\n' "${changed[@]:-}" | grep -q "$SSHD_DROPIN"; then
  systemctl reload ssh 2>/dev/null || systemctl reload sshd || die "sshd reload failed (config was validated)"
fi

# 6. The features floor (phase-3 §3.6): written once, never recreated. Last, so a refusal leaves every other step done.
floor_rc=0
floor_out=$("$FEATURES_INSTALL" --init-floor < /dev/null) || floor_rc=$?
case $floor_out in *'"status":"created"'*) changed+=("/var/lib/edtech/features/floor") ;; esac

# 7. Report.
echo "edtech-ops-setup: ok; changed: ${#changed[@]}"
printf '  %s\n' "${changed[@]:-(nothing)}"
sudo -l -U "$USER_NAME" | sed -n '/may run the following/,$p'
if [ $floor_rc -ne 0 ]; then
  echo "edtech-ops-setup: FAILED: the features floor: $floor_out" >&2
  echo "  see docs/FEATURES_INSTALL.md (the floor); every other step above is done" >&2
  exit 1
fi
