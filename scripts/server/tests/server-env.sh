#!/usr/bin/env bash
# server-env.sh on a bare ubuntu:24.04 container, with the S3 app layout and a read-only repo mount.
#   scripts/server/tests/server-env.sh
# Checks argument handling, private env creation, idempotency, adoption on four CPUs, validation,
# and an age round trip. Docker is only used on the host, so Compose is skipped inside the container.
set -uo pipefail
umask 077
ROOT=$(cd "$(dirname "$0")/../../.." && pwd)
C=edtech-env-test-$$
APP=/opt/edtech/demo
FEATURES=ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopq
ARGS=(--app-dir "$APP" --slug demo --domain example.test --features-key "$FEATURES" --registry-host ghcr.io/edtech)
FAILS=0
ERR=$(mktemp) || exit 1
ok() { echo "PASS  $1"; }
no() { echo "FAIL  $1"; FAILS=$((FAILS + 1)); }
cx() { docker exec "$C" bash -c "$1"; }
run() {  # run <args>: capture stdout and stderr separately, without displaying either
  OUT=$(docker exec -e EDTECH_TEST_NPROC="${TEST_NPROC:-}" "$C" /repo/scripts/server/server-env.sh "$@" </dev/null 2>"$ERR")
  RC=$?
}
last() {  # last <python expression on d>; require the JSON exit code to match the process
  printf '%s\n' "$OUT" | tail -n 1 | python3 -c 'import json,sys; d=json.loads(sys.stdin.read()); sys.exit(0 if d["step"]=="result" and d["tool"]=="server-env" and d["exit_code"]==int(sys.argv[2]) and eval(sys.argv[1]) else 1)' "$1" "$RC"
}
check() { local name=$1; shift; if "$@"; then ok "$name"; else no "$name"; fi; }
trap 'rm -f "$ERR"; docker rm -f "$C" > /dev/null 2>&1' EXIT

docker run -d --platform linux/amd64 --name "$C" -v "$ROOT:/repo:ro" ubuntu:24.04 sleep infinity > /dev/null || { echo "cannot start ubuntu:24.04"; exit 1; }
cx 'apt-get -qq update && DEBIAN_FRONTEND=noninteractive apt-get -qq install -y --no-install-recommends openssl python3 age' > /dev/null || exit 1

bad() {
  local name=$1
  shift
  run "${ARGS[@]}" "$@"
  check "$name" last 'd["exit_code"]==2 and d["status"]=="failed" and d["changed"]==0'
}
bad "slug pattern" --slug Demo
bad "app directory pattern" --app-dir /srv/demo
bad "app directory and slug must match" --app-dir /opt/edtech/other
bad "domain pattern" --domain example.-test
bad "domain needs a dot" --domain example
bad "domain rejects a www prefix" --domain www.example.test
bad "features key alphabet" --features-key "${FEATURES%?}="
bad "features key length" --features-key "${FEATURES%?}"
bad "registry pattern" --registry-host https://ghcr.io/edtech
bad "flag requires a value" --domain
run "${ARGS[@]}" --bogus
check "unknown argument" last 'd["exit_code"]==2 and d["reason"]=="unknown argument"'
cx 'umask 077; age-keygen -o /root/identity 2>/dev/null && age-keygen -y /root/identity > /root/recipient && cat /root/recipient /root/recipient > /root/two-keys' || exit 1
bad "recipient file must contain one key" --seal-to /root/two-keys
bad "recipient file must exist" --seal-to /root/no-key

run "${ARGS[@]}"
check "missing app directory" last 'd["exit_code"]==1 and d["reason"]=="app dir missing: run server-app.sh first"'
cx "mkdir -p '$APP/backend' && cp /repo/docker-compose.prod.yml '$APP/'" || exit 1
run "${ARGS[@]}"
check "first run creates both files and skips Compose" last 'd["status"]=="ok" and d["exit_code"]==0 and d["env"]==d["env_prod"]=="created" and d["changed"]==2 and d["compose_config"]=="not_checked" and d["added"]==d["kept"]==[]'
SCRIPT_SHA=$(cx "sha256sum /repo/scripts/server/server-env.sh | cut -d' ' -f1")
check "result contains the script hash" last "d['sha256']=='$SCRIPT_SHA' and len(d['sha256'])==64"
check "both files are root:root 0600" cx "cd '$APP' && [[ \$(stat -c '%u:%g:%a' .env backend/.env.prod) == \$'0:0:600\\n0:0:600' ]]"
check ".env key order" cx "cd '$APP' && [[ \$(cut -d= -f1 .env | paste -sd ' ') == 'DB_NAME DB_USER DB_PASSWORD CLIENT_SLUG REGISTRY_HOST PUBLIC_API_URL CLIENT_CONFIG_FILE' ]]"
check ".env.prod key order" cx "cd '$APP' && [[ \$(cut -d= -f1 backend/.env.prod | paste -sd ' ') == 'SECRET_KEY DEBUG ALLOWED_HOSTS CORS_ALLOWED_ORIGINS CSRF_TRUSTED_ORIGINS NUM_PROXIES SECURE_HSTS_SECONDS LOG_LEVEL HEALTH_TOKEN FEATURES_PUBLIC_KEY' ]]"
check "URLs and origins use the supplied domain" cx "cd '$APP' &&
  grep -Fxq 'PUBLIC_API_URL=https://api.example.test' .env &&
  grep -Fxq 'ALLOWED_HOSTS=api.example.test' backend/.env.prod &&
  grep -Fxq 'CORS_ALLOWED_ORIGINS=https://example.test,https://www.example.test,https://dashboard.example.test' backend/.env.prod &&
  grep -Fxq 'CSRF_TRUSTED_ORIGINS=https://api.example.test,https://dashboard.example.test' backend/.env.prod"
secret_is_private() {
  local key=$1 length=$2 file=$3 value
  value=$(cx "sed -n 's/^$key=//p' '$APP/$file'") || return 1
  [[ $value =~ ^[0-9a-f]{$length}$ ]] || return 1
  if grep -Fq -f <(printf '%s\n' "$value") "$ERR" - <<< "$OUT"; then
    return 1
  else
    [ "$?" -eq 1 ]
  fi
}
check "DB_PASSWORD is 48 hex characters and private" secret_is_private DB_PASSWORD 48 .env
check "SECRET_KEY is 64 hex characters and private" secret_is_private SECRET_KEY 64 backend/.env.prod
check "HEALTH_TOKEN is 48 hex characters and private" secret_is_private HEALTH_TOKEN 48 backend/.env.prod

cx "cd '$APP' && cp -p .env /root/env-first && cp -p backend/.env.prod /root/prod-first" || exit 1
run "${ARGS[@]}"
check "second run keeps both files with zero changes" last 'd["exit_code"]==0 and d["changed"]==0 and d["env"]==d["env_prod"]=="kept" and d["kept"]==[".env","backend/.env.prod"]'
check "second run leaves bytes intact" cx "cd '$APP' && cmp -s .env /root/env-first && cmp -s backend/.env.prod /root/prod-first"

cx "cd '$APP' && sed -i 's/^DB_NAME=.*/DB_NAME=existing/' .env && cp -p .env /root/env-existing" || exit 1
run "${ARGS[@]}"
check "existing different .env is kept without --adopt" last 'd["exit_code"]==0 and d["changed"]==0 and d["env"]=="kept" and d["added"]==[]'
check "different .env is byte-identical" cx "cmp -s '$APP/.env' /root/env-existing"

CPUS=$(cx nproc) || exit 1
if [ "$CPUS" -eq 4 ]; then TEST_NPROC=2; CPUS=2; fi
run "${ARGS[@]}" --adopt
check "adopt skips tuning at nproc=$CPUS" last "d['exit_code']==0 and d['nproc']==$CPUS and d['reason']=='nproc=$CPUS: gunicorn keys not added' and d['added']==[] and d['changed']==0"
check "skipped adoption leaves both files intact" cx "cd '$APP' && cmp -s .env /root/env-existing && cmp -s backend/.env.prod /root/prod-first"

TEST_NPROC=4
run "${ARGS[@]}" --adopt
check "four CPUs allow all four Gunicorn defaults" last 'd["exit_code"]==0 and d["nproc"]==4 and d["changed"]==1 and d["added"]==["GUNICORN_WORKERS","GUNICORN_THREADS","GUNICORN_MAX_REQUESTS","GUNICORN_MAX_REQUESTS_JITTER"]'
check "adopt appends defaults to the original bytes" cx "cd '$APP' && { cat /root/prod-first; printf '%s\n' GUNICORN_WORKERS=9 GUNICORN_THREADS=1 GUNICORN_MAX_REQUESTS=1000 GUNICORN_MAX_REQUESTS_JITTER=100; } | cmp -s - backend/.env.prod"

cx "cd '$APP' && cat /root/prod-first > backend/.env.prod && printf '%s' GUNICORN_THREADS=2 >> backend/.env.prod" || exit 1
run "${ARGS[@]}" --adopt
check "adopt preserves an existing Gunicorn setting" last 'd["exit_code"]==0 and d["added"]==["GUNICORN_WORKERS","GUNICORN_MAX_REQUESTS","GUNICORN_MAX_REQUESTS_JITTER"]'
check "existing line kept and only the missing defaults appended" cx "cd '$APP' && { cat /root/prod-first; printf '%s\n' GUNICORN_THREADS=2 GUNICORN_WORKERS=9 GUNICORN_MAX_REQUESTS=1000 GUNICORN_MAX_REQUESTS_JITTER=100; } | cmp -s - backend/.env.prod"
unset TEST_NPROC

cx "chmod 0644 '$APP/.env'" || exit 1
run "${ARGS[@]}" --adopt
check "adopt refuses unsafe permissions" last 'd["exit_code"]==1 and d["changed"]==0'
run "${ARGS[@]}"
check "normal run fixes metadata on a kept file" last 'd["exit_code"]==0 and d["changed"]==1 and d["env"]=="kept"'
check "metadata repair keeps the contents" cx "cd '$APP' && [[ \$(stat -c '%u:%g:%a' .env) == 0:0:600 ]] && cmp -s .env /root/env-existing"

cx "cd '$APP' && printf '%s\n' DB_USER=duplicate >> .env" || exit 1
run "${ARGS[@]}"
check "duplicate key fails validation" last 'd["exit_code"]==1 and d["reason"]=="duplicate keys"'
cx "cd '$APP' && sed -i '/^DB_USER=/d' .env" || exit 1
run "${ARGS[@]}"
check "missing key fails validation" last 'd["exit_code"]==1 and d["reason"]=="missing keys: DB_USER"'
cx "cat /root/env-existing > '$APP/.env'" || exit 1

run "${ARGS[@]}" --seal-to /root/recipient
SEALED_SHA=$(cx "sha256sum /root/edtech-env-sealed.age 2>/dev/null | cut -d' ' -f1")
check "seal reports the archive hash" last "d['exit_code']==0 and d['sealed_sha256']=='$SEALED_SHA' and len(d['sealed_sha256'])==64"
check "sealed file is root:root 0600" cx "[[ \$(stat -c '%u:%g:%a' /root/edtech-env-sealed.age) == 0:0:600 ]]"
check "sealed tar contains exactly the two env files, byte-identical" cx "
  set -euo pipefail
  cd '$APP'
  archive() { age -d -i /root/identity /root/edtech-env-sealed.age; }
  [[ \$(archive | tar -tf -) == \$'.env\\nbackend/.env.prod' ]]
  archive | tar -xOf - .env | cmp -s - .env
  archive | tar -xOf - backend/.env.prod | cmp -s - backend/.env.prod"
run "${ARGS[@]}" --seal-to /root/recipient
check "second seal request reuses the archive" last "d['exit_code']==0 and d['changed']==0 and d['sealed_sha256']=='$SEALED_SHA'"
check "sealed bytes unchanged" cx "[[ \$(sha256sum /root/edtech-env-sealed.age | cut -d' ' -f1) == '$SEALED_SHA' ]]"

echo "$FAILS failure(s)"
[ "$FAILS" -eq 0 ]
