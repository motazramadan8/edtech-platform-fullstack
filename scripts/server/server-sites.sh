#!/usr/bin/env bash
# server-sites.sh: configure nginx sites and TLS on an Ubuntu 24.04 VPS (docs/EDTECH_OPS.md, Prepare stage S5).
#
# Run as root, AFTER server-app.sh, by the control panel's "prepare a new server" over SSH (or in a root shell):
#   server-sites.sh --app-dir <abs> --domain <fqdn> --email <addr> --public-ip <ipv4> [--adopt] [--no-reload] [--staging]
# What it does:
#   1. checks that every IPv4 result for the apex, www, dashboard and api matches the public IP, and every
#      native IPv6 result is on a global-scope local interface. Refuses conflicting /etc/hosts overrides.
#      DNS failures make no changes. A nonlocal public IPv4 is allowed for servers behind 1:1 NAT.
#   2. renders and checks the three release templates (including the frontend and dashboard's enforcing CSP).
#      Backs up sites-available, sites-enabled and conf.d under /root, then installs the catch-all and rate limit,
#      adds missing sites and enables them. Keeps existing site files, including Certbot edits. With --adopt,
#      also keeps differing catch-all and rate-limit files and enabled symlinks. Without --adopt,
#      a differing enabled symlink must resolve inside sites-available to be replaced.
#      Removes only the stock enabled default symlink. Restores the backup on a config failure
#      before a successful nginx -t, then reloads nginx via systemctl. With --no-reload,
#      signals nginx directly if its PID is live, or skips the reload if it is stopped.
#   3. reuses the named certificate if it covers all four names and has >30 days left (>0 with --adopt).
#      If any site lacks its TLS directives, installs the reusable cert via Certbot with HTTPS redirects.
#      If the cert cannot be reused, requests one via Certbot's nginx plugin (--staging selects the
#      staging CA). Counts issuance only when the live cert.pem changes.
#      Runs the renewal dry run, reads the expiry from the live certificate, and checks nginx configuration again.
#      Issuance, installation and renewal dry-run failures are retryable. A missing Certbot or failed
#      certificate inventory is a local failure. Certificates are never removed or revoked.
# One run at a time (a lock in /run).
# The LAST line on stdout is always one JSON result line, also on a refusal or a failure (an EXIT trap):
#   {"step":"result","tool":"server-sites","status":"ok"|"failed","exit_code":N,"changed":N,"reason":"..."|null,
#    "dns":"ok"|null,"sites":["<D>","dashboard.<D>","api.<D>"]|[],"kept":[...],"added":[...],
#    "cert":"issued"|"installed"|"kept"|null,"cert_expiry":"YYYY-MM-DD"|null,"renew_dry_run":"ok"|null,
#    "reload":"done"|"skipped"|null,"sha256":"<this script>"}
# exit_code: 0 ok, 1 refused or failed, 2 a bad argument, 3 DNS not ready, 4 retryable Certbot failure.
set -euo pipefail
umask 022
export LC_ALL=C PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin DEBIAN_FRONTEND=noninteractive \
  NEEDRESTART_MODE=l NEEDRESTART_SUSPEND=1

APP=""; DOMAIN=""; EMAIL=""; PUBLIC_IP=""; ADOPT=0; RELOAD=1; STAGING=()
NGINX=/etc/nginx
FAIL_CODE=1; REASON=""; DNS=""; CERT=""; CERT_EXPIRY=""; RENEW_DRY_RUN=""; RELOAD_DONE=""
changed=(); sites=(); kept=(); added=(); created=()
WORK=""; TEMP=""; BACKUP=""; RESTORE=0
json_str() {  # a JSON string, or null when empty; control characters dropped, \ and " escaped
  [ -n "$1" ] || { printf 'null'; return; }
  printf '"%s"' "$(printf '%s' "$1" | tr -d '\000-\037\177' | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g')"
}
json_list() {
  local list="" p
  for p in "$@"; do list+="${list:+,}$(json_str "$p")"; done
  printf '%s' "$list"
}
result_line() {
  local rc=$? status=ok
  set +e   # nothing in here may end the script before the result line
  if [ -n "$TEMP" ]; then rm -f -- "$TEMP"; fi
  if [ -n "$WORK" ]; then rm -rf -- "$WORK"; fi
  if [ "$RESTORE" -eq 1 ]; then
    if rm -f -- "${created[@]}" && tar -xpf "$BACKUP" -C "$NGINX"; then
      changed=(); kept=(); added=()
      if [ "$REASON" = "nginx -t failed" ]; then REASON="nginx -t failed (restored)"; fi
    else
      REASON="${REASON:-a sites step failed} (restore FAILED: backup at $BACKUP)"
    fi
  fi
  if [ $rc -ne 0 ]; then rc=$FAIL_CODE; status=failed; fi
  printf '{"step":"result","tool":"server-sites","status":"%s","exit_code":%d,"changed":%d,"reason":%s,"dns":%s,"sites":[%s],"kept":[%s],"added":[%s],"cert":%s,"cert_expiry":%s,"renew_dry_run":%s,"reload":%s,"sha256":%s}\n' \
    "$status" "$rc" "${#changed[@]}" "$(json_str "$REASON")" "$(json_str "$DNS")" \
    "$(json_list "${sites[@]}")" "$(json_list "${kept[@]}")" "$(json_list "${added[@]}")" "$(json_str "$CERT")" \
    "$(json_str "$CERT_EXPIRY")" "$(json_str "$RENEW_DRY_RUN")" "$(json_str "$RELOAD_DONE")" \
    "$(json_str "$(sha256sum "$0" 2>/dev/null | cut -d' ' -f1)")"
  exit $rc
}
trap result_line EXIT
trap 'REASON=${REASON:-"a sites step failed at line $LINENO"}' ERR
die() { echo "server-sites: $*" >&2; REASON=$*; exit 1; }
bad_arg() { REASON=$*; FAIL_CODE=2; exit 2; }
dns_not_ready() { REASON="dns_not_ready: $*"; FAIL_CODE=3; exit 3; }
while [ $# -gt 0 ]; do
  case $1 in
    --app-dir|--domain|--email|--public-ip)
      [ $# -ge 2 ] || bad_arg "$1 needs a value"
      case $1 in
        --app-dir) APP=$2 ;;
        --domain) DOMAIN=$2 ;;
        --email) EMAIL=$2 ;;
        --public-ip) PUBLIC_IP=$2 ;;
      esac
      shift 2 ;;
    --adopt) ADOPT=1; shift ;;
    --no-reload) RELOAD=0; shift ;;
    --staging) STAGING=(--staging); shift ;;
    *) echo "unknown argument: $1" >&2; bad_arg "unknown argument" ;;
  esac
done

[[ $APP =~ ^/opt/edtech/[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$ ]] || bad_arg "--app-dir must be /opt/edtech/<slug>"
label='[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?'
[[ ${#DOMAIN} -le 253 && $DOMAIN =~ ^$label(\.$label)+$ && $DOMAIN != www.* && $DOMAIN != api.* && $DOMAIN != dashboard.* ]] \
  || bad_arg "--domain must be a lowercase apex FQDN"
email_pattern='^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$'
[[ ${#EMAIL} -le 254 && $EMAIL =~ $email_pattern ]] || bad_arg "--email must be a plain address"
octet='(0|[1-9][0-9]{0,2})'
[[ $PUBLIC_IP =~ ^$octet\.$octet\.$octet\.$octet$ ]] || bad_arg "--public-ip must be a dotted public IPv4"
IFS=. read -r a b c d <<< "$PUBLIC_IP"
(( a <= 255 && b <= 255 && c <= 255 && d <= 255 )) || bad_arg "--public-ip must be a dotted public IPv4"
if (( a == 0 || a == 10 || a == 127 || (a == 172 && b >= 16 && b <= 31) ||
      (a == 192 && b == 168) || (a == 169 && b == 254) || (a == 100 && b >= 64 && b <= 127) ||
      (a == 198 && (b == 18 || b == 19)) || a >= 224 )); then
  bad_arg "--public-ip must be a dotted public IPv4"
fi
[ "$(id -u)" -eq 0 ] || die "run as root"

source_dir=$APP/deploy/nginx
templates=(frontend.conf dashboard.conf api.conf)
site_names=("$DOMAIN" "dashboard.$DOMAIN" "api.$DOMAIN")
[ -d "$source_dir" ] || die "nginx files missing: run server-app.sh first"
for template in "${templates[@]}" 00-default-deny.conf rate-limit.conf; do
  [ -f "$source_dir/$template" ] || die "nginx files missing: run server-app.sh first"
done

# 1. DNS: check every name before the lock or any writes.
names=("$DOMAIN" "www.$DOMAIN" "dashboard.$DOMAIN" "api.$DOMAIN")
failed=""
for name in "${names[@]}"; do
  if ! addresses=$(getent ahostsv4 "$name") ||
     ! awk -v ip="$PUBLIC_IP" '$1 != ip { wrong = 1 } END { exit (!NR || wrong) }' <<< "$addresses"; then
    failed+="${failed:+,}$name"
  fi
done
if [ -z "$failed" ]; then
  for name in "${names[@]}"; do
    # Disable AI_ADDRCONFIG so IPv4-only hosts can detect stray AAAA records.
    addresses=$(getent -A ahostsv6 "$name") || [ "$?" -eq 2 ] || die "IPv6 lookup failed: $name"
    ipv6=$(awk 'NF && tolower($1) !~ /^::ffff:/ && !seen[$1]++ { print $1 }' <<< "$addresses")
    while read -r address; do
      [ -n "$address" ] || continue
      local_match=$(ip -6 -o addr show scope global to "$address/128") || die "could not check local IPv6 addresses"
      if [ -z "$local_match" ]; then
        failed+="${failed:+,}$name"
        break
      fi
    done <<< "$ipv6"
  done
  if [ -n "$failed" ]; then dns_not_ready "$failed (AAAA not on this server)"; fi
fi
hosts_conflict=$(awk -v ip="$PUBLIC_IP" -v names="${names[*]}" '
  BEGIN { count = split(names, names_list); for (i = 1; i <= count; i++) managed[names_list[i]] = 1 }
  { sub(/#.*/, "") }
  $1 != ip {
    for (i = 2; i <= NF; i++) {
      name = tolower($i)
      sub(/\.$/, "", name)
      if (name in managed) { print name " to " $1; exit }
    }
  }
' /etc/hosts)
if [ -n "$hosts_conflict" ]; then dns_not_ready "/etc/hosts maps $hosts_conflict"; fi
if [ -n "$failed" ]; then dns_not_ready "$failed"; fi
DNS=ok
command -v certbot >/dev/null || die "certbot missing"
if ! ip -4 -o addr show | awk -v ip="$PUBLIC_IP" '{ split($4, addr, "/"); if (addr[1] == ip) found = 1 } END { exit !found }'; then
  echo "WARNING: $PUBLIC_IP is not on a local interface (the server may be behind 1:1 NAT)" >&2
fi
exec 9> /run/edtech-sites.lock
flock -n 9 || die "another server-sites run is in progress"

# 2. Render all three sites before changing any nginx files.
WORK=$(mktemp -d)
for i in "${!templates[@]}"; do
  template=${templates[i]}
  rendered=$WORK/$template
  sed -e "s/example\.com/$DOMAIN/g" -e "s#/opt/lms#$APP#g" "$source_dir/$template" > "$rendered" \
    || die "render failed: $template"
  sed -e 's/example\.com/edtech-render-check.invalid/g' -e "s#/opt/lms#$APP#g" "$source_dir/$template" > "$WORK/render-check" \
    || die "render failed: $template"
  if grep -Fq -e example.com -e /opt/lms "$WORK/render-check"; then die "render failed: $template"; fi
  if [ "$template" != api.conf ] &&
     ! awk '/^[[:blank:]]*add_header[[:blank:]]+Content-Security-Policy[[:blank:]]+"/ { n++ } END { exit (n != 1) }' "$rendered"; then
    die "render failed: $template"
  fi
done

TEMP=$(mktemp /root/.edtech-nginx-backup.XXXXXX)
tar -cf "$TEMP" -C "$NGINX" sites-available sites-enabled conf.d
BACKUP=/root/edtech-nginx-backup-$(date -u +%Y%m%dT%H%M%S.%NZ).tar
mv -fT "$TEMP" "$BACKUP"
TEMP=""
RESTORE=1

put() {  # put <source> <dest> <site|shared>; existing sites are always kept
  local source=$1 dest=$2 kind=$3 name=${2##*/}
  if [ -e "$dest" ] || [ -L "$dest" ]; then
    if [ -f "$dest" ] && cmp -s "$source" "$dest"; then
      kept+=("$name")
      return
    fi
    if [ "$kind" = site ] || [ "$ADOPT" -eq 1 ]; then
      echo "server-sites: $dest differs from the template; kept" >&2
      kept+=("$name")
      return
    fi
  else
    created+=("$dest")
  fi
  TEMP=$(mktemp "${dest%/*}/.edtech-sites.XXXXXX")
  install -m 0644 -o root -g root "$source" "$TEMP"
  mv -fT "$TEMP" "$dest"
  TEMP=""
  changed+=("$dest")
  added+=("$name")
}

enable_site() {
  local name=$1 target=$NGINX/sites-available/$1 link=$NGINX/sites-enabled/$1 resolved expected
  if [ -L "$link" ]; then
    resolved=$(readlink -m -- "$link")
    expected=$(readlink -m -- "$target")
    if [ "$resolved" = "$expected" ]; then return; fi
    if [ "$ADOPT" -eq 1 ]; then
      echo "server-sites: $link points to $resolved; kept" >&2
      kept+=("$name")
      return
    fi
    [[ $resolved == "$NGINX/sites-available/"* ]] || die "sites-enabled/$name points outside sites-available"
  elif [ -e "$link" ]; then
    die "cannot enable $name: $link exists and is not a symlink"
  else
    created+=("$link")
  fi
  TEMP=$(mktemp "${link%/*}/.edtech-sites.XXXXXX")
  ln -sfn "$target" "$TEMP"
  mv -fT "$TEMP" "$link"
  TEMP=""
  changed+=("$link")
}

put "$source_dir/00-default-deny.conf" "$NGINX/sites-available/00-default-deny" shared
enable_site 00-default-deny
default=$NGINX/sites-enabled/default
if [ -L "$default" ] && [ "$(readlink "$default")" = "$NGINX/sites-available/default" ]; then
  rm -f "$default"
  changed+=("$default")
fi
put "$source_dir/rate-limit.conf" "$NGINX/conf.d/lms-rate-limit.conf" shared
for i in "${!site_names[@]}"; do
  put "$WORK/${templates[i]}" "$NGINX/sites-available/${site_names[i]}" site
  enable_site "${site_names[i]}"
done
nginx -t || die "nginx -t failed"
RESTORE=0
# a run that changed no nginx file keeps no backup (re-runs would otherwise pile them up in /root)
if [ "${#changed[@]}" -eq 0 ]; then rm -f -- "$BACKUP"; BACKUP=""; fi
sites=("${site_names[@]}")

if [ "$RELOAD" -eq 1 ]; then
  systemctl reload nginx || die "nginx reload failed (config was validated)"
  RELOAD_DONE="done"
else
  RELOAD_DONE=skipped
  if [ -r /run/nginx.pid ] && read -r pid < /run/nginx.pid &&
     [[ $pid =~ ^[1-9][0-9]*$ ]] && kill -0 "$pid" 2>/dev/null &&
     [ "$(cat "/proc/$pid/comm" 2>/dev/null)" = nginx ]; then
    RELOAD_DONE=""
    nginx -s reload || die "nginx reload failed (config was validated)"
    RELOAD_DONE="done"
  fi
fi

# 3. Certificates: the named lineage must cover all four names.
acme_retry() {
  local output=$1 reason=${2:-}
  printf '%s\n' "$output" | tail -n 20 >&2
  if [ -z "$reason" ]; then
    case $output in
      *"too many certificates"*|*"rateLimited"*) reason=rate_limited ;;
      *"Connection"*|*"Timeout"*|*"DNS problem"*) reason=network ;;
      *) reason=certbot_failed ;;
    esac
  fi
  REASON="acme_retry: $reason"
  FAIL_CODE=4
  exit 4
}

if ! inventory=$(certbot certificates --cert-name "$DOMAIN" 2>&1); then
  printf '%s\n' "$inventory" | tail -n 20 >&2
  die "certbot certificates failed"
fi
cert_dir=/etc/letsencrypt/live/$DOMAIN
min_days=30
if [ "$ADOPT" -eq 1 ]; then min_days=0; fi
if awk -v domain="$DOMAIN" -v min_days="$min_days" '
  /^[[:space:]]*Certificate Name:/ { covered = 0 }
  /^[[:space:]]*Domains:/ {
    apex = web = dashboard = api = 0
    for (i = 2; i <= NF; i++) {
      if ($i == domain) apex = 1
      if ($i == "www." domain) web = 1
      if ($i == "dashboard." domain) dashboard = 1
      if ($i == "api." domain) api = 1
    }
    covered = apex && web && dashboard && api
  }
  covered && /^[[:space:]]*Expiry Date:/ && /\(VALID: [0-9]+ days?\)/ {
    days = substr($0, index($0, "(VALID: ") + 8)
    if (days + 0 > min_days) valid = 1
  }
  END { exit !valid }
' <<< "$inventory"; then
  # every site must serve the named certificate over 443 (certbot adds these lines; "# managed by Certbot" comments
  # land in later fields); a listen of 443, 0.0.0.0:443 or [::]:443 counts
  sites_serve_cert() {
    local name
    for name in "${site_names[@]}"; do
      awk -v chain="$cert_dir/fullchain.pem" '
        $1 == "listen" && $2 ~ /(^|:)443(;|$)/ { https = 1 }
        $1 == "ssl_certificate" {
          sub(/;$/, "", $2)
          if ($2 == chain || $2 == "\"" chain "\"") cert = 1
        }
        END { exit !(https && cert) }
      ' "$NGINX/sites-available/$name" || return 1
    done
  }
  if ! sites_serve_cert; then
    output=$(certbot install --nginx -n --cert-name "$DOMAIN" --redirect 2>&1) || acme_retry "$output" install_failed
    # certbot can exit 0 without touching a site: check again, so a re-run is not an endless reinstall
    sites_serve_cert || acme_retry "" install_incomplete
    CERT=installed
    changed+=("certificate installation $DOMAIN")
  fi
  CERT=${CERT:-kept}
else
  before_cert=""
  if [ -e "$cert_dir/cert.pem" ]; then
    before_cert=$(sha256sum < "$cert_dir/cert.pem") || die "could not read live certificate"
  fi
  domain_args=()
  for name in "${names[@]}"; do domain_args+=(-d "$name"); done
  output=$(certbot --nginx -n --agree-tos -m "$EMAIL" --no-eff-email --redirect --cert-name "$DOMAIN" \
    "${domain_args[@]}" "${STAGING[@]}" 2>&1) || acme_retry "$output"
  after_cert=$(sha256sum < "$cert_dir/cert.pem") || die "could not read live certificate"
  if [ "$before_cert" = "$after_cert" ]; then
    CERT=kept
  else
    CERT=issued
    changed+=("certificate $DOMAIN")
  fi
fi

output=$(certbot renew --dry-run --cert-name "$DOMAIN" 2>&1) || acme_retry "$output" renew_dry_run
RENEW_DRY_RUN=ok
expiry=$(openssl x509 -enddate -noout -in "$cert_dir/cert.pem") || die "could not read certificate expiry"
[[ $expiry == notAfter=?* ]] || die "could not read certificate expiry"
CERT_EXPIRY=$(date -u -d "${expiry#notAfter=}" +%F) || die "could not read certificate expiry"
nginx -t || die "nginx -t failed after certbot"

echo "server-sites: ok; changed: ${#changed[@]}"
printf '  %s\n' "${changed[@]:-(nothing)}"
