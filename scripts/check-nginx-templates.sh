#!/usr/bin/env bash
# Check the nginx templates in deploy/nginx/ (blocking in CI; docs/SERVER_CONTRACT.md §8). Needs Docker only.
#
#   scripts/check-nginx-templates.sh
#
# Loads the catch-all, the rate-limit zone and the three site templates together into nginx 1.24 (the version of
# Ubuntu 24.04's package on the servers) and runs `nginx -t`. Then starts it and checks behaviour through real
# requests: an unknown Host on port 80 gets the connection closed without a response (444), an unknown SNI on 443
# is refused in the TLS handshake, and a known site name still reaches its own server block; every site sends the
# enforcing Content-Security-Policy (scripts/check-nginx-csp.py for the static rules). Touches no server.
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
image=nginx:1.24.0-alpine
name=edtech-nginx-check-$$
conf=$(mktemp -d)
trap 'docker rm -f "$name" > /dev/null 2>&1 || true; rm -rf -- "$conf"' EXIT

cp "$root/deploy/nginx/00-default-deny.conf" "$root/deploy/nginx/rate-limit.conf" \
   "$root/deploy/nginx/api.conf" "$root/deploy/nginx/frontend.conf" "$root/deploy/nginx/dashboard.conf" "$conf/"
chmod 755 "$conf"; chmod 644 "$conf"/*.conf

echo "== Content-Security-Policy (static: every site server block, enforcing, no report-only left, inline-script hashes)"
python3 "$root/scripts/check-nginx-csp.py"

echo "== nginx -t ($image): catch-all + rate-limit zone + api/frontend/dashboard templates"
docker run --rm -v "$conf:/etc/nginx/conf.d:ro" "$image" nginx -t

echo "== behaviour"
docker run -d --name "$name" -v "$conf:/etc/nginx/conf.d:ro" "$image" > /dev/null
for _ in $(seq 1 20); do docker exec "$name" sh -c 'nc -z 127.0.0.1 80' 2> /dev/null && break; sleep 0.5; done
fails=0
check() {  # check <description> <command run inside the container>
  if docker exec "$name" sh -c "$2" > /dev/null 2>&1; then echo "ok    $1"; else echo "FAIL  $1"; fails=$((fails + 1)); fi
}
# curl exit 52 = "empty reply from server": nginx closed the connection without a response (return 444).
check "unknown Host on :80 -> connection closed, no response (444)" \
  'apk add -q --no-cache curl openssl > /dev/null; curl -s -o /dev/null -H "Host: unknown.example" http://127.0.0.1/; [ $? -eq 52 ]'
# The TCP connection is accepted (CONNECTED) and the handshake is refused with TLS alert 112 (unrecognized_name):
# that is ssl_reject_handshake, not a closed port.
check "unknown SNI on :443 -> TLS handshake refused (alert 112), no certificate shown" \
  'out=$(echo | openssl s_client -connect 127.0.0.1:443 -servername unknown.example 2>&1); echo "$out" | grep -q "^CONNECTED" && echo "$out" | grep -q "unrecognized name" && ! echo "$out" | grep -q "BEGIN CERTIFICATE"'
check "known site (api.example.com) still reaches its server block (proxied: 502 without a backend)" \
  '[ "$(curl -s -o /dev/null -w "%{http_code}" -H "Host: api.example.com" http://127.0.0.1/api/health/)" = 502 ]'
# /internal/ (the agent's stats endpoint, backend/observability/views.py) is never proxied to Django: nginx answers
# 404 itself (a proxied request would be 502 here, as there is no backend), whatever the spelling of the path.
for p in /internal/stats/ /internal/ /internal //internal/stats/ /%69nternal/stats/ /api/../internal/stats/ \
         /./internal/stats/ '/internal/stats/?x=1'; do
  check "api site: $p -> 404 from nginx, never proxied" \
    "[ \"\$(curl -s --path-as-is -o /dev/null -w '%{http_code}' -H 'Host: api.example.com' 'http://127.0.0.1$p')\" = 404 ]"
done
check "api site: /internal/stats/ with a secret header -> still 404 from nginx" \
  '[ "$(curl -s -o /dev/null -w "%{http_code}" -H "Host: api.example.com" -H "X-Internal-Stats-Secret: x" http://127.0.0.1/internal/stats/)" = 404 ]'
for site in example.com dashboard.example.com; do
  check "$site never proxies /internal/ to Django (its SPA container port, not :8000)" \
    "! grep -Eq 'proxy_pass[[:space:]]+http://127\\.0\\.0\\.1:8000' /etc/nginx/conf.d/$([ $site = example.com ] && echo frontend || echo dashboard).conf"
done
check "known site (example.com) still reaches its server block (not closed)" \
  'code=$(curl -s -o /dev/null -w "%{http_code}" -H "Host: example.com" http://127.0.0.1/); [ "$code" != 000 ]'
# Content-Security-Policy (docs/CONTENT_SECURITY_POLICY.md): every site sends the ENFORCING header (with the
# per-server variables expanded), even on an error response (502 here: no backend), and no report-only copy.
for host in example.com www.example.com dashboard.example.com api.example.com; do
  check "$host sends the enforcing Content-Security-Policy and no report-only copy" \
    "h=\$(curl -s -D - -o /dev/null -H 'Host: $host' http://127.0.0.1/); echo \"\$h\" | grep -qi '^content-security-policy: .*frame-ancestors' && ! echo \"\$h\" | grep -qi '^content-security-policy-report-only:'"
done
for host in example.com dashboard.example.com; do
  check "$host policy names the API origin (\$csp_api expanded)" \
    "curl -s -D - -o /dev/null -H 'Host: $host' http://127.0.0.1/ | grep -i '^content-security-policy:' | grep -q \"connect-src 'self' https://api.example.com \""
done

# ── Cloudflare real client IP (R25, deploy/nginx/rate-limit.conf) ───────────────────────────────────────────
# A probe site answers with the address nginx took as the client ($remote_addr), next to the real rate-limit file.
# The header is believed only from a Cloudflare address: from the container's own address (not Cloudflare) it is
# ignored, so a domain that is not proxied (or a direct hit on the origin) cannot spoof the rate-limit key. A copy
# that also trusts 127.0.0.1 stands in for "the request came from Cloudflare".
python3 "$root/scripts/cloudflare-ips.py" --check-format
rip=edtech-nginx-realip-check-$$
ripconf=$(mktemp -d)
trap 'docker rm -f "$name" "$spa" "$rip" "$rip-cf" > /dev/null 2>&1 || true; rm -rf -- "$conf" "$site" "$ripconf"' EXIT
mkdir -p "$ripconf/direct" "$ripconf/cf"
printf 'server { listen 80 default_server; location / { return 200 "$remote_addr"; } }\n' > "$ripconf/probe.conf"
cp "$root/deploy/nginx/rate-limit.conf" "$ripconf/direct/"; cp "$ripconf/probe.conf" "$ripconf/direct/"
cp "$root/deploy/nginx/rate-limit.conf" "$ripconf/cf/"; cp "$ripconf/probe.conf" "$ripconf/cf/"
sed -i.bak 's|^real_ip_header CF-Connecting-IP;|set_real_ip_from 127.0.0.1;\nreal_ip_header CF-Connecting-IP;|' "$ripconf/cf/rate-limit.conf"; rm -f "$ripconf/cf/rate-limit.conf.bak"
chmod -R a+rX "$ripconf"
docker run --rm -v "$ripconf/direct:/etc/nginx/conf.d:ro" "$image" nginx -t
docker run -d --name "$rip" -v "$ripconf/direct:/etc/nginx/conf.d:ro" "$image" > /dev/null
docker run -d --name "$rip-cf" -v "$ripconf/cf:/etc/nginx/conf.d:ro" "$image" > /dev/null
for c in "$rip" "$rip-cf"; do
  for _ in $(seq 1 20); do docker exec "$c" sh -c 'nc -z 127.0.0.1 80' 2> /dev/null && break; sleep 0.5; done
  docker exec "$c" sh -c 'apk add -q --no-cache curl > /dev/null'
done
rip_check() {  # rip_check <description> <container> <header or ""> <expected body>
  got=$(docker exec "$2" sh -c "curl -s ${3:+-H '$3'} http://127.0.0.1/" 2> /dev/null || true)
  if [ "$got" = "$4" ]; then echo "ok    $1"; else echo "FAIL  $1 (got '$got', want '$4')"; fails=$((fails + 1)); fi
}
rip_check "not proxied: no header -> the connection's own address" "$rip" "" 127.0.0.1
rip_check "not proxied: a forged CF-Connecting-IP from a non-Cloudflare address is ignored (no spoofing)" "$rip" "CF-Connecting-IP: 203.0.113.9" 127.0.0.1
rip_check "from a Cloudflare address: CF-Connecting-IP becomes the client address (IPv4)" "$rip-cf" "CF-Connecting-IP: 203.0.113.9" 203.0.113.9
rip_check "from a Cloudflare address: IPv6 client address" "$rip-cf" "CF-Connecting-IP: 2001:db8::7" 2001:db8::7
rip_check "from a Cloudflare address without the header: its own address (nothing breaks)" "$rip-cf" "" 127.0.0.1
rip_check "X-Forwarded-For alone is never believed" "$rip-cf" "X-Forwarded-For: 203.0.113.9" 127.0.0.1

# ── the web images' own nginx (docker/{frontend,dashboard}/nginx.spa.conf, behind the host nginx) ─────────
# Same file in both images (checked here). gzip for text assets, never for already-compressed media; hashed
# /assets/ cached for a year; index.html and the SPA fallback never cached.
cmp -s "$root/docker/frontend/nginx.spa.conf" "$root/docker/dashboard/nginx.spa.conf" \
  && echo "ok    frontend and dashboard images use the same nginx.spa.conf" \
  || { echo "FAIL  frontend and dashboard nginx.spa.conf differ"; fails=$((fails + 1)); }
spa=edtech-nginx-spa-check-$$
site=$(mktemp -d)
trap 'docker rm -f "$name" "$spa" > /dev/null 2>&1 || true; rm -rf -- "$conf" "$site"' EXIT
mkdir -p "$site/html/assets" "$site/conf"
cp "$root/docker/frontend/nginx.spa.conf" "$site/conf/default.conf"
printf '<!doctype html><title>t</title>%.0s' $(seq 1 100) > "$site/html/index.html"
printf 'console.log("x");%.0s' $(seq 1 400) > "$site/html/assets/index-abc123.js"
head -c 4096 /dev/urandom > "$site/html/assets/clip-abc123.mp4"
chmod -R a+rX "$site"
docker run -d --name "$spa" -v "$site/html:/usr/share/nginx/html:ro" -v "$site/conf:/etc/nginx/conf.d:ro" "$image" > /dev/null
for _ in $(seq 1 20); do docker exec "$spa" sh -c 'nc -z 127.0.0.1 80' 2> /dev/null && break; sleep 0.5; done
docker exec "$spa" sh -c 'apk add -q --no-cache curl > /dev/null'
spa_check() {
  if docker exec "$spa" sh -c "$2" > /dev/null 2>&1; then echo "ok    $1"; else echo "FAIL  $1"; fails=$((fails + 1)); fi
}
spa_check "spa: hashed JS is gzipped for a client that accepts it" \
  'curl -s -D - -o /dev/null -H "Accept-Encoding: gzip" http://127.0.0.1/assets/index-abc123.js | grep -qi "^content-encoding: gzip"'
spa_check "spa: not gzipped for a client that does not accept it" \
  '! curl -s -D - -o /dev/null http://127.0.0.1/assets/index-abc123.js | grep -qi "^content-encoding:"'
spa_check "spa: video is never gzipped" \
  '! curl -s -D - -o /dev/null -H "Accept-Encoding: gzip" http://127.0.0.1/assets/clip-abc123.mp4 | grep -qi "^content-encoding:"'
spa_check "spa: /assets/ cached for a year, immutable" \
  'curl -s -D - -o /dev/null http://127.0.0.1/assets/index-abc123.js | grep -qi "^cache-control: public, max-age=31536000, immutable"'
spa_check "spa: a missing asset is 404 (never index.html)" \
  '[ "$(curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1/assets/missing-000.js)" = 404 ]'
spa_check "spa: a deep link falls back to index.html, not cached" \
  'h=$(curl -s -D - -o /dev/null http://127.0.0.1/courses/12/lectures/3); echo "$h" | grep -q " 200 " && echo "$h" | grep -qi "^cache-control: no-cache"'

[ "$fails" -eq 0 ] || { echo "$fails check(s) failed" >&2; exit 1; }
echo "nginx templates: ok"
