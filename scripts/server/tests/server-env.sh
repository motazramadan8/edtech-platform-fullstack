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
SEALED=/root/edtech-env-demo.age
FEATURES=ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopq
ARGS=(--app-dir "$APP" --slug demo --domain example.test --features-key "$FEATURES" --registry-host ghcr.io/edtech)
FAILS=0
ERR=$(mktemp) || exit 1
SECRETS=()
ok() { echo "PASS  $1"; }
no() { echo "FAIL  $1"; FAILS=$((FAILS + 1)); }
cx() { docker exec "$C" bash -c "$1"; }
run() {  # run <args>: capture stdout and stderr separately, without displaying either
  OUT=$(docker exec -e EDTECH_TEST_NPROC="${TEST_NPROC:-}" "$C" /repo/scripts/server/server-env.sh "$@" </dev/null 2>"$ERR")
  RC=$?
  if [ "${#SECRETS[@]}" -gt 0 ]; then
    grep -Fq -f <(printf '%s\n' "${SECRETS[@]}") "$ERR" - <<< "$OUT"
    [ "$?" -eq 1 ] || no "run keeps generated secrets out of stdout and stderr (exit $RC)"
  fi
  if ! cx 'set -e; app_temps=$(find /opt -maxdepth 4 -name ".edtech-env.*"); root_temps=$(find /root /run -maxdepth 1 -name ".edtech-env.*"); [[ -z $app_temps && -z $root_temps ]]'; then
    no "run leaves no .edtech-env.* entries (exit $RC)"
  fi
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

run "${ARGS[@]}" --adopt
check "adopt refuses a missing .env" last 'd["exit_code"]==1 and d["changed"]==0 and d["reason"]=="adopt: .env missing (refusing to generate new secrets on a live server)"'
check "adopt creates no env files" cx "[[ ! -e '$APP/.env' && ! -e '$APP/backend/.env.prod' ]]"
cx "chmod 0777 '$APP/backend'" || exit 1
run "${ARGS[@]}"
check "world-writable backend is refused" last "d['exit_code']==1 and d['changed']==0 and d['reason']=='unsafe directory $APP/backend'"
check "unsafe directory refusal creates no env files" cx "[[ ! -e '$APP/.env' && ! -e '$APP/backend/.env.prod' ]]"
cx "chmod 0755 '$APP/backend' && mkdir '$APP/backend/.edtech-env.stale' && touch -d '2 hours ago' '$APP/backend/.edtech-env.stale' '$APP/.edtech-env.stale'" || exit 1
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
record_secret() {
  local key=$1 length=$2 file=$3 app=${4:-$APP} value
  value=$(cx "sed -n 's/^$key=//p' '$app/$file'") || return 1
  [[ $value =~ ^[0-9a-f]{$length}$ ]] || return 1
  SECRETS+=("$value")
  if grep -Fq -f <(printf '%s\n' "$value") "$ERR" - <<< "$OUT"; then
    return 1
  else
    [ "$?" -eq 1 ]
  fi
}
check "DB_PASSWORD is 48 hex characters and private" record_secret DB_PASSWORD 48 .env
check "SECRET_KEY is 64 hex characters and private" record_secret SECRET_KEY 64 backend/.env.prod
check "HEALTH_TOKEN is 48 hex characters and private" record_secret HEALTH_TOKEN 48 backend/.env.prod

cx "cd '$APP' && cp -p .env /root/env-first && cp -p backend/.env.prod /root/prod-first" || exit 1
run "${ARGS[@]}"
check "second run keeps both files with zero changes" last 'd["exit_code"]==0 and d["changed"]==0 and d["env"]==d["env_prod"]=="kept" and d["kept"]==[".env","backend/.env.prod"]'
check "second run leaves bytes intact" cx "cd '$APP' && cmp -s .env /root/env-first && cmp -s backend/.env.prod /root/prod-first"

cx "mv '$APP/backend/.env.prod' /root/prod-saved" || exit 1
run "${ARGS[@]}" --adopt
check "adopt refuses a missing backend/.env.prod" last 'd["exit_code"]==1 and d["changed"]==0 and d["reason"]=="adopt: backend/.env.prod missing (refusing to generate new secrets on a live server)"'
check "adopt leaves a missing .env.prod absent" cx "[[ ! -e '$APP/backend/.env.prod' ]] && cmp -s '$APP/.env' /root/env-first"

cx "mkdir '$APP/backend/.env.prod'" || exit 1
run "${ARGS[@]}"
check "env metadata check rejects a directory with a reason" last 'd["exit_code"]==1 and d["reason"]=="backend/.env.prod must be a regular file"'
cx "rmdir '$APP/backend/.env.prod' && mv /root/prod-saved '$APP/backend/.env.prod'" || exit 1

# Force an unexpected error inside temp creation and give its diagnostic a real secret.
cx "printf '%s\n' '#!/bin/sh' \"sed -n 's/^DB_PASSWORD=//p' '$APP/.env' >&2\" 'exit 1' > /usr/local/bin/mktemp && chmod 0755 /usr/local/bin/mktemp" || exit 1
run "${ARGS[@]}" --seal-to /root/recipient
check "unexpected function failure reports a fixed reason" last 'd["exit_code"]==1 and (d["reason"] or "").startswith("an env step failed at line ")'
cx 'rm /usr/local/bin/mktemp' || exit 1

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

seal_hash() { cx "sha256sum '$SEALED' 2>/dev/null | cut -d' ' -f1"; }
sealed_env_matches() {
  cx "
  set -euo pipefail
  cd '$APP'
  archive() { age -d -i '$1' '$SEALED'; }
  [[ \$(archive | tar -tf -) == \$'.env\\nbackend/.env.prod' ]]
  archive | tar -xOf - .env | cmp -s - .env
  archive | tar -xOf - backend/.env.prod | cmp -s - backend/.env.prod"
}

cx "cat /root/prod-first > '$APP/backend/.env.prod'" || exit 1
# a wrapper age, first on the script's PATH: while sealing, no file but the two env files may hold a secret value
cx "cat > /usr/local/bin/age <<'AGE'
#!/usr/bin/env bash
A=/opt/edtech/demo
for key in SECRET_KEY DB_PASSWORD; do
  value=\$(grep -h \"^\$key=\" \"\$A/.env\" \"\$A/backend/.env.prod\" | cut -d= -f2-)
  [ -n \"\$value\" ] || continue
  grep -rlF -- \"\$value\" \"\$A\" /root /run /tmp 2>/dev/null | grep -vxF -e \"\$A/.env\" -e \"\$A/backend/.env.prod\" -e /root/env-first -e /root/prod-first -e /root/env-existing >> /tmp/age-leak
done
exec /usr/bin/age \"\$@\"
AGE
chmod 0755 /usr/local/bin/age; rm -f /tmp/age-leak" || exit 1
run "${ARGS[@]}" --seal-to /root/recipient
check "sealing leaves no plaintext copy of a secret anywhere (checked while age runs)" cx "[ -f /tmp/age-leak ] && [ ! -s /tmp/age-leak ] || { cat /tmp/age-leak; false; }"
SEALED_SHA=$(seal_hash)
check "seal reports the archive hash" last "d['exit_code']==0 and d['sealed_sha256']=='$SEALED_SHA' and len(d['sealed_sha256'])==64"
check "archive and sidecar are root:root 0600" cx "[[ \$(stat -c '%u:%g:%a' '$SEALED' '$SEALED.meta') == \$'0:0:600\n0:0:600' ]]"
check "sealed tar contains exactly the two env files, byte-identical" sealed_env_matches /root/identity
check "sidecar contains the recipient and decrypted tar hashes in order" cx "
  set -euo pipefail
  recipient_hash=\$(sha256sum /root/recipient | cut -d' ' -f1)
  tar_hash=\$(age -d -i /root/identity '$SEALED' | sha256sum | cut -d' ' -f1)
  printf '%s\n' \"\$recipient_hash\" \"\$tar_hash\" | cmp -s - '$SEALED.meta'"

cx "touch -d '2 hours ago' '$APP/.env' '$APP/backend/.env.prod'" || exit 1
run "${ARGS[@]}" --seal-to /root/recipient
check "env mtime changes still reuse the archive" last "d['exit_code']==0 and d['changed']==0 and d['sealed_sha256']=='$SEALED_SHA'"
check "sealed bytes unchanged" test "$(seal_hash)" = "$SEALED_SHA"

cx 'age-keygen -o /root/identity-new 2>/dev/null && age-keygen -y /root/identity-new > /root/recipient-new' || exit 1
run "${ARGS[@]}" --seal-to /root/recipient-new
check "changing recipients reseals the archive" last "d['exit_code']==0 and d['changed']==1 and d['sealed_sha256']!='$SEALED_SHA'"
check "the rotated archive decrypts with the new identity" sealed_env_matches /root/identity-new
SEALED_SHA=$(seal_hash)

TEST_NPROC=4
run "${ARGS[@]}" --adopt --seal-to /root/recipient-new
check "adopting Gunicorn defaults reseals the archive" last "d['exit_code']==0 and d['changed']==2 and len(d['added'])==4 and d['sealed_sha256']!='$SEALED_SHA'"
check "the resealed archive includes the appended defaults" sealed_env_matches /root/identity-new
unset TEST_NPROC
SEALED_SHA=$(seal_hash)
cx "cp '$SEALED.meta' /root/demo-meta && mkdir -p /opt/edtech/other/backend" || exit 1
run "${ARGS[@]}" --app-dir /opt/edtech/other --slug other --seal-to /root/recipient
OTHER_SHA=$(cx "sha256sum /root/edtech-env-other.age 2>/dev/null | cut -d' ' -f1")
check "another slug gets its own archive" last "d['exit_code']==0 and d['sealed_sha256']=='$OTHER_SHA' and len(d['sealed_sha256'])==64"
check "the first slug's archive and sidecar stay intact" cx "[[ \$(sha256sum '$SEALED' | cut -d' ' -f1) == '$SEALED_SHA' ]] && cmp -s '$SEALED.meta' /root/demo-meta"
check "the second DB_PASSWORD is private" record_secret DB_PASSWORD 48 .env /opt/edtech/other
check "the second SECRET_KEY is private" record_secret SECRET_KEY 64 backend/.env.prod /opt/edtech/other
check "the second HEALTH_TOKEN is private" record_secret HEALTH_TOKEN 48 backend/.env.prod /opt/edtech/other

echo "$FAILS failure(s)"
[ "$FAILS" -eq 0 ]
