#!/usr/bin/env bash
# server-sites.sh on a bare ubuntu:24.04 container (no systemd, no live ACME calls). Needs Docker.
#
#   scripts/server/tests/server-sites.sh
#
# Proves argument and DNS refusals, nginx installation and rollback, TLS command arguments and retry codes,
# preserving operator and Certbot edits, and a re-run with no config or certificate changes.
set -uo pipefail
ROOT=$(cd "$(dirname "$0")/../../.." && pwd)
C=edtech-sites-test-$$
FAILS=0
D=school.example.test
APP=/opt/edtech/school-test
PUBLIC_IP=203.0.113.10
ARGS=(--app-dir "$APP" --domain "$D" --email admin@example.test --public-ip "$PUBLIC_IP" --no-reload)
ok() { echo "PASS  $1"; }
no() { echo "FAIL  $1"; FAILS=$((FAILS + 1)); }
cx() { docker exec "$C" bash -ec "$1"; }
run() {  # run <extra args>: the script's stdout in $OUT, exit code in $RC
  OUT=$(docker exec "$C" /repo/scripts/server/server-sites.sh "${ARGS[@]}" "$@"); RC=$?
  printf '%s\n' "$OUT" | sed 's/^/    /'
}
last() {  # last <python expression on d, the last stdout line as JSON>; its exit_code must be the real one
  printf '%s\n' "$OUT" | tail -n 1 | python3 -c '
import datetime, hashlib, json, pathlib, sys
d = json.load(sys.stdin)
rc = int(sys.argv[2])
script = pathlib.Path(sys.argv[3])
assert d["exit_code"] == rc and d["status"] == ("ok" if rc == 0 else "failed"), d
assert d["step"] == "result" and d["tool"] == "server-sites", d
assert d["sha256"] == hashlib.sha256(script.read_bytes()).hexdigest(), d
assert eval("(" + sys.argv[1] + "\n)"), d
' "$1" "$RC" "$ROOT/scripts/server/server-sites.sh"
}
check() { local name=$1; shift; if "$@"; then ok "$name"; else no "$name"; fi; }
setup() { cx "$1" || { echo "cannot prepare test case" >&2; exit 1; }; }
snapshot() { docker exec "$C" /tmp/nginx-snapshot; }
same_nginx() { local after; after=$(snapshot) && [ "$before" = "$after" ]; }
trap 'docker rm -f "$C" > /dev/null 2>&1' EXIT

docker run -d --platform linux/amd64 --name "$C" -v "$ROOT:/repo:ro" ubuntu:24.04 sleep infinity > /dev/null || { echo "cannot start ubuntu:24.04"; exit 1; }

docker exec -i "$C" bash -se <<'SETUP' || { echo "cannot install the test tools or start nginx"; exit 1; }
export DEBIAN_FRONTEND=noninteractive
apt-get -qq update
apt-get -qq install -y --no-install-recommends nginx openssl python3 iproute2 > /dev/null
nginx
# Keep DNS answers deterministic, return all matches, and avoid external lookups for missing names.
sed -i 's/^hosts:.*/hosts: files/' /etc/nsswitch.conf
printf 'multi on\n' > /etc/host.conf
cat >> /etc/hosts <<'HOSTS'
203.0.113.10 school.example.test www.school.example.test dashboard.school.example.test
HOSTS
cat > /usr/local/bin/certbot <<'CERTBOT'
#!/usr/bin/env bash
set -euo pipefail
printf '%s\n' "$*" >> /tmp/certbot.calls
args=("$@")
domain=""
for i in "${!args[@]}"; do
  if [ "${args[i]}" = --cert-name ]; then domain=${args[i+1]}; break; fi
done
[ "$domain" = school.example.test ]
case $1 in
  certificates)
    if [ -f /tmp/certbot.exists ]; then
      days=$(cat /tmp/certbot.exists)
      printf 'Found the following certs:\n  Certificate Name: %s\n' "$domain"
      printf '    Domains: %s www.%s dashboard.%s api.%s\n' "$domain" "$domain" "$domain" "$domain"
      printf '    Expiry Date: 2027-03-17 00:00:00+00:00 (VALID: %s days)\n' "$days"
    fi ;;
  --nginx)
    if [ -f /tmp/certbot.fail ]; then cat /tmp/certbot.fail >&2; exit 1; fi
    dir=/etc/letsencrypt/live/$domain
    mkdir -p "$dir"
    openssl req -x509 -nodes -newkey rsa:2048 -days 90 -subj "/CN=$domain" \
      -keyout "$dir/privkey.pem" -out "$dir/cert.pem" > /dev/null 2>&1
    echo 90 > /tmp/certbot.exists ;;
  renew)
    [ "$2" = --dry-run ] && [ ! -f /tmp/certbot.renewfail ] ;;
  *) exit 1 ;;
esac
CERTBOT
cat > /tmp/nginx-snapshot <<'SNAPSHOT'
#!/usr/bin/env bash
set -euo pipefail
cd /etc/nginx
find . -printf '%y %p %m %U:%G %l\n' | sort
find . -type f -print0 | sort -z | xargs -0 -r sha256sum
SNAPSHOT
chmod +x /usr/local/bin/certbot /tmp/nginx-snapshot
SETUP

run --bogus
check "unknown argument is exit 2" last 'd["exit_code"] == 2 and d["reason"] == "unknown argument"'
run --app-dir
check "a missing value is exit 2" last 'd["exit_code"] == 2 and "--app-dir" in d["reason"]'
run --app-dir /opt/edtech/ab
check "invalid app directory pattern is exit 2" last 'd["exit_code"] == 2 and "--app-dir" in d["reason"]'
for domain in "School.example.test" "one-label" "-school.example.test" "www.$D" "api.$D" "dashboard.$D"; do
  run --domain "$domain"
  check "invalid apex $domain is exit 2" last 'd["exit_code"] == 2 and "--domain" in d["reason"]'
done
run --email admin@example
check "bad email is exit 2" last 'd["exit_code"] == 2 and "--email" in d["reason"]'
for address in 203.0.0113.10 203.0.113.256 10.0.0.5 100.64.0.5 127.0.0.1 169.254.0.5 172.16.0.5 192.168.0.5 0.0.0.5; do
  run --public-ip "$address"
  check "invalid public IPv4 $address is exit 2" last 'd["exit_code"] == 2 and "--public-ip" in d["reason"]'
done
run
check "missing nginx files is exit 1" last 'd["exit_code"] == 1 and d["reason"] == "nginx files missing: run server-app.sh first"'
setup "mkdir -p '$APP/deploy/nginx' && cp /repo/deploy/nginx/{frontend,dashboard,api,rate-limit,00-default-deny}.conf '$APP/deploy/nginx/'"

before=$(snapshot) || exit 1
run
check "missing DNS record is exit 3 and names only api" last 'd["exit_code"] == 3 and d["reason"] == "dns_not_ready: api.school.example.test" and d["dns"] is None and d["sites"] == [] and d["changed"] == 0'
check "missing DNS leaves nginx and certbot untouched" same_nginx
check "missing DNS creates no backup and never calls certbot" cx '! compgen -G "/root/edtech-nginx-backup-*.tar" && [ ! -e /tmp/certbot.calls ]'
setup "printf '%s\n' '203.0.113.10 api.$D' '203.0.113.20 api.$D' >> /etc/hosts"
check "DNS fixture returns both API addresses" cx "getent ahostsv4 api.$D | awk '{print \$1}' | sort -u | diff - <(printf '%s\n' 203.0.113.10 203.0.113.20)"
run
check "a wrong IP among multiple answers is exit 3" last 'd["exit_code"] == 3 and d["reason"] == "dns_not_ready: api.school.example.test" and d["dns"] is None'
check "mismatched DNS leaves nginx untouched" same_nginx
check "mismatched DNS creates no backup and never calls certbot" cx '! compgen -G "/root/edtech-nginx-backup-*.tar" && [ ! -e /tmp/certbot.calls ]'
# Docker bind-mounts /etc/hosts, so replace its contents without renaming it.
setup "sed '/^203\.0\.113\.20 /d' /etc/hosts > /tmp/right-hosts && cat /tmp/right-hosts > /etc/hosts"

setup "sed 's/add_header Content-Security-Policy /add_header Content-Security-Policy-Report-Only /' '$APP/deploy/nginx/frontend.conf' > /tmp/report-only && cp /tmp/report-only '$APP/deploy/nginx/frontend.conf'"
run
check "report-only frontend CSP fails rendering before installation" last 'd["exit_code"] == 1 and d["reason"] == "render failed: frontend.conf"'
check "render failure leaves nginx untouched" same_nginx
setup "cp /repo/deploy/nginx/frontend.conf '$APP/deploy/nginx/frontend.conf'"

# This passes nginx -t alone and conflicts only after S5 adds the managed rate limit.
setup 'echo '\''limit_req_zone $binary_remote_addr zone=lms_api_v2:10m rate=20r/s;'\'' > /etc/nginx/conf.d/conflict.conf && nginx -t'
before=$(snapshot) || exit 1
run
check "failed nginx -t restores the backup" last 'd["exit_code"] == 1 and d["reason"] == "nginx -t failed (restored)" and d["changed"] == 0 and d["sites"] == []'
check "rollback restores files, modes, owners and symlinks" same_nginx
check "rollback backup is root-owned 0600 and certbot was never called" \
  cx '[ "$(stat -c "%a:%u:%g" /root/edtech-nginx-backup-*.tar)" = 600:0:0 ] && [ ! -e /tmp/certbot.calls ]'
setup 'rm /etc/nginx/conf.d/conflict.conf'

run --staging
check "first run installs sites, reloads nginx and issues a cert" last '
d["exit_code"] == 0 and d["dns"] == "ok" and d["cert"] == "issued" and d["renew_dry_run"] == "ok"
and d["reload"] == "done" and d["sites"] == ["school.example.test", "dashboard.school.example.test", "api.school.example.test"]
and 89 <= (datetime.date.fromisoformat(d["cert_expiry"]) - datetime.datetime.now(datetime.timezone.utc).date()).days <= 90
'
check "sites have no placeholders, and frontend and dashboard have one enforcing CSP each" cx "
  cd /etc/nginx/sites-available
  test -f '$D'
  test -f 'dashboard.$D'
  test -f 'api.$D'
  if grep -F -e example.com -e /opt/lms '$D' 'dashboard.$D' 'api.$D'; then exit 1; fi
  test \"\$(grep -c '^[[:blank:]]*add_header Content-Security-Policy \"' '$D')\" = 1
  test \"\$(grep -c '^[[:blank:]]*add_header Content-Security-Policy \"' 'dashboard.$D')\" = 1
"
check "sites are enabled, the stock symlink is gone, and nginx accepts the configs" cx "
  cd /etc/nginx
  for name in 00-default-deny '$D' 'dashboard.$D' 'api.$D'; do
    test \"\$(readlink \"sites-enabled/\$name\")\" = \"/etc/nginx/sites-available/\$name\"
    test \"\$(stat -c '%a:%u:%g' \"sites-available/\$name\")\" = 644:0:0
  done
  test ! -L sites-enabled/default
  cmp -s conf.d/lms-rate-limit.conf /repo/deploy/nginx/rate-limit.conf
  test \"\$(stat -c '%a:%u:%g' conf.d/lms-rate-limit.conf)\" = 644:0:0
  nginx -t
"
check "certbot requested redirects, staging and all four names, then tested renewal" cx "
  grep -Fx -- '--nginx -n --agree-tos -m admin@example.test --no-eff-email --redirect --cert-name $D -d $D -d www.$D -d dashboard.$D -d api.$D --staging' /tmp/certbot.calls
  grep -Fx -- 'renew --dry-run --cert-name $D' /tmp/certbot.calls
  test \"\$(grep -c '^--nginx ' /tmp/certbot.calls)\" = 1
"

before=$(snapshot) || exit 1
backups_before=$(cx 'ls /root/edtech-nginx-backup-*.tar 2>/dev/null | wc -l')
run
check "re-run that changes nothing leaves no new backup" cx "test \"\$(ls /root/edtech-nginx-backup-*.tar 2>/dev/null | wc -l)\" = $backups_before"
check "re-run keeps all configs and the cert, changed 0" last '
d["exit_code"] == 0 and d["changed"] == 0 and d["cert"] == "kept" and d["added"] == []
and set(d["kept"]) == {"00-default-deny", "lms-rate-limit.conf", *d["sites"]}'
check "re-run leaves nginx byte-identical and never reissues" same_nginx
check "only one issuance across both runs" cx 'test "$(grep -c "^--nginx " /tmp/certbot.calls)" = 1'

setup "echo '# Certbot edit' >> '/etc/nginx/sites-available/$D' && cp '/etc/nginx/sites-available/$D' /tmp/edited-site
  printf 'server { listen 80; server_name custom.example.test; return 200; }\n' > /etc/nginx/sites-enabled/default
  cp /etc/nginx/sites-enabled/default /tmp/custom-default
  echo '# custom rate limit' >> /etc/nginx/conf.d/lms-rate-limit.conf
  cp /etc/nginx/conf.d/lms-rate-limit.conf /tmp/custom-limit
  echo 30 > /tmp/certbot.exists"
run --adopt
check "adopt keeps differing configs and a certificate with 30 days left" last '
d["exit_code"] == 0 and d["cert"] == "kept" and d["changed"] == 0 and "lms-rate-limit.conf" in d["kept"]'
check "adopt preserves edits byte for byte" cx "
  cmp -s '/etc/nginx/sites-available/$D' /tmp/edited-site
  cmp -s /etc/nginx/conf.d/lms-rate-limit.conf /tmp/custom-limit
  cmp -s /etc/nginx/sites-enabled/default /tmp/custom-default
"
run
check "normal mode replaces the differing rate limit and reissues at 30 days" last '
d["exit_code"] == 0 and d["cert"] == "issued" and d["added"] == ["lms-rate-limit.conf"] and d["changed"] == 2'
check "normal mode preserves the edited site and the real-file default" cx "
  cmp -s '/etc/nginx/sites-available/$D' /tmp/edited-site
  cmp -s /etc/nginx/sites-enabled/default /tmp/custom-default
  cmp -s /etc/nginx/conf.d/lms-rate-limit.conf /repo/deploy/nginx/rate-limit.conf
"

setup "rm '/etc/nginx/sites-enabled/api.$D' && nginx -s quit
  for attempt in {1..50}; do
    if [ ! -e /run/nginx.pid ]; then exit 0; fi
    sleep 0.1
  done
  exit 1"
run
check "recreates a missing symlink and skips reload when nginx is stopped" last '
d["exit_code"] == 0 and d["changed"] == 1 and d["reload"] == "skipped"'
check "missing api symlink was restored" cx "test \"\$(readlink /etc/nginx/sites-enabled/api.$D)\" = /etc/nginx/sites-available/api.$D"

setup "rm /tmp/certbot.exists && echo 'too many certificates' > /tmp/certbot.fail"
run
check "certbot rate limit is retryable" last 'd["exit_code"] == 4 and d["reason"] == "acme_retry: rate_limited" and d["cert"] is None'
setup "echo 'Timeout during connect' > /tmp/certbot.fail"
run
check "certbot timeout is retryable" last 'd["exit_code"] == 4 and d["reason"] == "acme_retry: network"'
setup "echo 'some other error' > /tmp/certbot.fail"
run
check "unclassified certbot failure is retryable" last 'd["exit_code"] == 4 and d["reason"] == "acme_retry: certbot_failed"'
setup 'rm /tmp/certbot.fail && echo 90 > /tmp/certbot.exists && touch /tmp/certbot.renewfail'
run
check "dry-run failure is retryable" last 'd["exit_code"] == 4 and d["reason"] == "acme_retry: renew_dry_run" and d["cert"] == "kept" and d["renew_dry_run"] is None'

echo
if [ $FAILS -eq 0 ]; then echo "server-sites: all checks passed"; else echo "server-sites: $FAILS check(s) FAILED"; exit 1; fi
