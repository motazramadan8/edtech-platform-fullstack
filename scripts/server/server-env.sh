#!/usr/bin/env bash
# server-env.sh: prepare the production env files for one app on Ubuntu 24.04 (docs/EDTECH_OPS.md).
#
# Run as root, AFTER server-app.sh, by the control panel's "prepare a new server" (S4) over SSH or in a root shell:
#   server-env.sh --app-dir <abs> --slug <slug> --domain <fqdn> --features-key <key> \
#     --registry-host <host/path> [--seal-to <file>] [--adopt]
# The app directory must be /opt/edtech/<slug> and contain backend/. Both directories must be real,
# owned by UID 0, and writable only by their owner. The domain is the lowercase apex domain.
# --features-key is the panel's 43-character base64url Ed25519 public key. --seal-to takes a file with one
# ssh-ed25519 or age public recipient.
#   1. In a normal run, creates missing .env and backend/.env.prod as root:root 0600 with new secrets,
#      and repairs incorrect file ownership or mode. With --adopt, both files must already exist.
#   2. Checks for required keys and duplicates. With --adopt on four CPUs, appends only missing Gunicorn
#      defaults to backend/.env.prod: WORKERS=9, THREADS=1, MAX_REQUESTS=1000, MAX_REQUESTS_JITTER=100.
#   3. Checks the production Compose file when Compose v2 is available, suppressing its output.
#   4. With --seal-to, snapshots the recipient file for validation and encryption, installs age if needed,
#      and seals a deterministic tar in /root/edtech-env-<slug>.age. Its .meta sidecar records the recipient
#      line and tar SHA-256 hashes. Both files are root:root 0600. An archive is reused when both hashes match.
#      The same recipient line is fixed in /etc/edtech/seal-recipient (root:root 0644, the line as given with its
#      comment, plus one newline): the only one env-seal.sh ever seals to. Not counted in "changed".
# One run at a time (a lock in /run). Logs include key names only. Secret-bearing temporary files are private
# and cleaned up on exit. Startup removes root-owned .edtech-env.* entries older than an hour in the app
# directories. EDTECH_TEST_NPROC overrides nproc for the test suite only.
# The LAST line on stdout is always one JSON result line, also on a refusal or a failure (an EXIT trap):
#   {"step":"result","tool":"server-env","status":"ok"|"failed","exit_code":N,"changed":N,"reason":"..."|null,
#    "env":"created"|"kept"|null,"env_prod":"created"|"kept"|null,"added":[...],"kept":[...],
#    "sealed_sha256":"<hex>"|null,"nproc":N,"compose_config":"ok"|"failed"|"not_checked"|null,"sha256":"<this script>"}
# "added" lists Gunicorn keys, "kept" lists pre-existing env files by relative path.
# exit_code: 0 ok, 1 refused or failed, 2 a bad argument.
set -Eeuo pipefail
umask 077
export LC_ALL=C PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin DEBIAN_FRONTEND=noninteractive \
  NEEDRESTART_MODE=l NEEDRESTART_SUSPEND=1

APP=""; SLUG=""; DOMAIN=""; FEATURES_KEY=""; REGISTRY_HOST=""; SEAL_TO=""; ADOPT=0
REASON=""; ENV=""; ENV_PROD=""; SEALED_SHA256=""; NPROC=0; COMPOSE_CONFIG=""
changed=(); added=(); kept=(); temps=()
ENV_KEYS=(DB_NAME DB_USER DB_PASSWORD CLIENT_SLUG REGISTRY_HOST PUBLIC_API_URL CLIENT_CONFIG_FILE)
PROD_KEYS=(SECRET_KEY DEBUG ALLOWED_HOSTS CORS_ALLOWED_ORIGINS CSRF_TRUSTED_ORIGINS NUM_PROXIES
           SECURE_HSTS_SECONDS LOG_LEVEL HEALTH_TOKEN FEATURES_PUBLIC_KEY)
GUNICORN_DEFAULTS=(GUNICORN_WORKERS=9 GUNICORN_THREADS=1 GUNICORN_MAX_REQUESTS=1000 GUNICORN_MAX_REQUESTS_JITTER=100)

json_str() {  # a JSON string, or null when empty; control characters dropped, \ and " escaped
  [ -n "$1" ] || { printf 'null'; return; }
  printf '"%s"' "$(printf '%s' "$1" | tr -d '\000-\037\177' | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g')"
}
json_list() {
  local separator="" item
  for item in "$@"; do
    printf '%s' "$separator"
    json_str "$item"
    separator=,
  done
}
result_line() {
  local rc=$? status=ok
  trap - ERR
  set +e   # nothing in here may end the script before the result line
  if [ "${#temps[@]}" -gt 0 ]; then
    rm -rf -- "${temps[@]}" || { REASON="temporary file cleanup failed"; rc=1; }
  fi
  [ $rc -eq 0 ] || [ $rc -eq 2 ] || rc=1   # the contract: 0 ok, 1 refused or failed, 2 a bad argument
  [ $rc -eq 0 ] || status=failed
  printf '{"step":"result","tool":"server-env","status":"%s","exit_code":%d,"changed":%d,"reason":%s,"env":%s,"env_prod":%s,"added":[%s],"kept":[%s],"sealed_sha256":%s,"nproc":%d,"compose_config":%s,"sha256":%s}\n' \
    "$status" "$rc" "${#changed[@]}" "$(json_str "$REASON")" "$(json_str "$ENV")" "$(json_str "$ENV_PROD")" \
    "$(json_list "${added[@]}")" "$(json_list "${kept[@]}")" "$(json_str "$SEALED_SHA256")" "$NPROC" \
    "$(json_str "$COMPOSE_CONFIG")" "$(json_str "$(sha256sum "$0" 2>/dev/null | cut -d' ' -f1)")"
  exit $rc
}
trap result_line EXIT
trap 'REASON="an env step failed at line $LINENO"; exit 1' ERR
trap 'REASON="interrupted"; exit 1' HUP INT TERM
# Subprocess and shell diagnostics can contain input from the env files or the recipient file.
# Only die emits a diagnostic, using messages assembled from fixed strings and validated numbers or key names.
exec 8>&2 2>/dev/null
die() { echo "server-env: $*" >&8; REASON=$*; exit 1; }
bad_arg() { REASON=$1; exit 2; }

cpu_count() {  # EDTECH_TEST_NPROC is used only by the test suite.
  if [[ ${EDTECH_TEST_NPROC:-} =~ ^[1-9][0-9]{0,8}$ ]]; then
    printf '%s\n' "$EDTECH_TEST_NPROC"
  else
    nproc
  fi
}
NPROC=$(cpu_count)
while [ $# -gt 0 ]; do
  case $1 in
    --app-dir) [ $# -ge 2 ] || bad_arg "--app-dir needs a value"; APP=$2; shift 2 ;;
    --slug) [ $# -ge 2 ] || bad_arg "--slug needs a value"; SLUG=$2; shift 2 ;;
    --domain) [ $# -ge 2 ] || bad_arg "--domain needs a value"; DOMAIN=$2; shift 2 ;;
    --features-key) [ $# -ge 2 ] || bad_arg "--features-key needs a value"; FEATURES_KEY=$2; shift 2 ;;
    --registry-host) [ $# -ge 2 ] || bad_arg "--registry-host needs a value"; REGISTRY_HOST=$2; shift 2 ;;
    --seal-to) [ $# -ge 2 ] && [ -n "$2" ] || bad_arg "--seal-to needs a value"; SEAL_TO=$2; shift 2 ;;
    --adopt) ADOPT=1; shift ;;
    *) bad_arg "unknown argument" ;;
  esac
done
[[ $SLUG =~ ^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$ ]] || bad_arg "invalid --slug"
[ "$APP" = "/opt/edtech/$SLUG" ] || bad_arg "invalid --app-dir"
label='[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?'
[[ ${#DOMAIN} -le 253 && $DOMAIN =~ ^$label(\.$label)+$ && $DOMAIN != www.* && $DOMAIN != api.* && $DOMAIN != dashboard.* ]] \
  || bad_arg "invalid --domain"
[[ $FEATURES_KEY =~ ^[A-Za-z0-9_-]{43}$ ]] || bad_arg "invalid --features-key"
[[ ${#REGISTRY_HOST} -le 200 && $REGISTRY_HOST =~ ^[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:[0-9]{1,5})?(/[a-z0-9._-]+)*$ ]] \
  || bad_arg "invalid --registry-host"

validate_recipient() {
  local file=$1 bytes line
  local -a recipients=()
  [ -f "$file" ] && mapfile -tn 2 recipients < "$file" && [ "${#recipients[@]}" -eq 1 ] || return 1
  line=${recipients[0]}
  bytes=$(stat -c %s -- "$file") || return 1
  # mapfile drops NUL bytes. Permit only the bytes in the line and an optional final newline.
  if [ "$bytes" -ne "${#line}" ]; then
    [ "$bytes" -eq "$((${#line} + 1))" ] && [ "$(wc -l < "$file")" -eq 1 ] || return 1
  fi
  if [[ $line =~ ^age1[0-9a-z]{58}$ ]]; then return 0; fi
  [[ $line =~ ^ssh-ed25519[[:blank:]]+[A-Za-z0-9+/]+={0,2}([[:blank:]][[:print:][:blank:]]*)?$ ]] \
    && ssh-keygen -l -f "$file" > /dev/null
}
make_temp() {
  tmp=$(mktemp -d -- "$1/.edtech-env.XXXXXX")
  temps+=("$tmp")
  chown 0:0 -- "$tmp"
  chmod u=rwx,go=,a-s -- "$tmp"
}
check_directory() {
  local path=$1 owner mode
  [[ ! -L $path ]] || die "unsafe directory $path"
  [ -d "$path" ] || return 0
  owner=$(stat -c %u -- "$path")
  mode=$(stat -c %a -- "$path")
  [[ $owner == 0 ]] && (( (8#$mode & 022) == 0 )) || die "unsafe directory $path"
}

[ "$(id -u)" -eq 0 ] || die "run as root"

RECIPIENT=""
if [ -n "$SEAL_TO" ]; then
  make_temp /run
  RECIPIENT=$tmp/recipient
  if ! { [ -f "$SEAL_TO" ] && cat -- "$SEAL_TO" > "$RECIPIENT" &&
    validate_recipient "$RECIPIENT"; }; then
    bad_arg "invalid --seal-to: expected one ssh-ed25519 or age recipient"
  fi
fi
[[ -d $APP && -d $APP/backend ]] || die "app dir missing: run server-app.sh first"
check_directory "$APP"
check_directory "$APP/backend"
if [ "$ADOPT" -eq 1 ]; then
  for relative in .env backend/.env.prod; do
    [[ -e $APP/$relative || -L $APP/$relative ]] ||
      die "adopt: $relative missing (refusing to generate new secrets on a live server)"
  done
fi
exec 9>> /run/edtech-env.lock
flock -n 9 || die "another server-env run is in progress"
find "$APP" "$APP/backend" -mindepth 1 -maxdepth 1 -name '.edtech-env.*' -uid 0 \
  ! -newermt '1 hour ago' -exec rm -rf -- {} +

write_env() {
  local password
  password=$(openssl rand -hex 24) || die "could not generate DB_PASSWORD"
  printf '%s\n' "DB_NAME=lms" "DB_USER=lms" "DB_PASSWORD=$password" "CLIENT_SLUG=$SLUG" \
    "REGISTRY_HOST=$REGISTRY_HOST" "PUBLIC_API_URL=https://api.$DOMAIN" "CLIENT_CONFIG_FILE=./client-config.json"
}
write_prod() {
  local secret token
  secret=$(openssl rand -hex 32) || die "could not generate SECRET_KEY"
  token=$(openssl rand -hex 24) || die "could not generate HEALTH_TOKEN"
  printf '%s\n' "SECRET_KEY=$secret" "DEBUG=False" "ALLOWED_HOSTS=api.$DOMAIN" \
    "CORS_ALLOWED_ORIGINS=https://$DOMAIN,https://www.$DOMAIN,https://dashboard.$DOMAIN" \
    "CSRF_TRUSTED_ORIGINS=https://api.$DOMAIN,https://dashboard.$DOMAIN" \
    "NUM_PROXIES=1" "SECURE_HSTS_SECONDS=0" "LOG_LEVEL=INFO" "HEALTH_TOKEN=$token" "FEATURES_PUBLIC_KEY=$FEATURES_KEY"
}
create_env() {
  local relative=$1 writer=$2 result=$3 file=$APP/$1 tmp
  if [[ ! -e $file && ! -L $file ]]; then
    [ "$ADOPT" -eq 0 ] || die "adopt: $relative missing (refusing to generate new secrets on a live server)"
    make_temp "${file%/*}"
    "$writer" > "$tmp/env"
    if ln -T -- "$tmp/env" "$file"; then
      changed+=("$relative")
      printf -v "$result" created
      return
    fi
    [[ -e $file || -L $file ]] || die "could not create $relative"
  fi
  kept+=("$relative")
  printf -v "$result" kept
}
check_metadata() {
  local relative=$1 file=$APP/$1 metadata
  [[ -f $file && ! -L $file ]] || die "$relative must be a regular file"
  metadata=$(stat -c '%u:%g:%a' -- "$file")
  if [ "$metadata" != 0:0:600 ]; then
    [ "$ADOPT" -eq 0 ] || die "$relative must be root:root 0600"
    chmod 600 -- "$file"
    chown 0:0 -- "$file"
    changed+=("$relative permissions")
  fi
}
read_keys() {
  awk '
    {
      line = $0
      sub(/^[[:blank:]]*/, "", line)
      sub(/^export[[:blank:]]+/, "", line)
      if (match(line, /^[[:alnum:]_.-]+[[:blank:]]*[=:]/)) {
        key = substr(line, 1, RLENGTH)
        sub(/[[:blank:]]*[=:]$/, "", key)
        if (++seen[key] > 1) duplicate = 1
        print key
      }
    }
    END { if (duplicate) exit 1 }
  ' "$1"
}
has_key() { [[ $1 == *$'\n'"$2"$'\n'* ]]; }
check_required() {
  local names=$1 key
  shift
  for key in "$@"; do
    if ! has_key "$names" "$key"; then missing+=("$key"); fi
  done
}
adopt_prod() {
  local file=$APP/backend/.env.prod tmp assignment key
  local -a additions=() keys=()
  if [ "$NPROC" -ne 4 ]; then
    REASON="nproc=$NPROC: gunicorn keys not added"
    return
  fi
  for assignment in "${GUNICORN_DEFAULTS[@]}"; do
    key=${assignment%%=*}
    if ! has_key "$prod_names" "$key"; then
      additions+=("$assignment")
      keys+=("$key")
    fi
  done
  [ "${#additions[@]}" -gt 0 ] || return 0

  make_temp "$APP/backend"
  cat -- "$file" > "$tmp/env"
  # Preserve the original bytes, with a line separator before the first addition if needed.
  if [ "$(tail -c 1 -- "$tmp/env" | wc -l)" -eq 0 ]; then printf '\n' >> "$tmp/env"; fi
  printf '%s\n' "${additions[@]}" >> "$tmp/env"
  mv -fT -- "$tmp/env" "$file"
  added=("${keys[@]}")
  changed+=("backend/.env.prod Gunicorn defaults")
}
log_keys() {
  local relative=$1 names=$2 key
  shift 2
  printf '%s:' "$relative"
  for key in "$@"; do
    if has_key "$names" "$key"; then printf ' %s' "$key"; fi
  done
  printf '\n'
}

create_env .env write_env ENV
create_env backend/.env.prod write_prod ENV_PROD
check_metadata .env
check_metadata backend/.env.prod
env_names=$(read_keys "$APP/.env") || die "duplicate keys"
prod_names=$(read_keys "$APP/backend/.env.prod") || die "duplicate keys"
env_names=$'\n'"${env_names}"$'\n'
prod_names=$'\n'"${prod_names}"$'\n'
missing=()
check_required "$env_names" "${ENV_KEYS[@]}"
check_required "$prod_names" "${PROD_KEYS[@]}"
[ "${#missing[@]}" -eq 0 ] || die "missing keys: ${missing[*]}"
if [ "$ADOPT" -eq 1 ]; then adopt_prod; fi
if [ "${#added[@]}" -gt 0 ]; then
  check_metadata backend/.env.prod
  prod_names=$(read_keys "$APP/backend/.env.prod") || die "duplicate keys"
  prod_names=$'\n'"${prod_names}"$'\n'
  check_required "$prod_names" "${PROD_KEYS[@]}" "${added[@]}"
  [ "${#missing[@]}" -eq 0 ] || die "missing keys: ${missing[*]}"
fi
gunicorn_keys=()
for assignment in "${GUNICORN_DEFAULTS[@]}"; do gunicorn_keys+=("${assignment%%=*}"); done
log_keys .env "$env_names" "${ENV_KEYS[@]}"
log_keys backend/.env.prod "$prod_names" "${PROD_KEYS[@]}" "${gunicorn_keys[@]}"

COMPOSE_CONFIG=not_checked
if command -v docker > /dev/null && compose_version=$(docker compose version --short 8>&- 9>&-) \
  && [[ $compose_version =~ ^v?2\. ]]; then
  COMPOSE_CONFIG=failed
  (cd "$APP" && PLATFORM_VERSION=v0.0.0 docker compose -f docker-compose.prod.yml config --quiet 8>&- 9>&-) > /dev/null \
    || die "compose config failed"
  COMPOSE_CONFIG=ok
fi

seal_env() {
  local archive=/root/edtech-env-$SLUG.age meta file tmp recipient_hash tar_hash
  local -a apt_options=(-o DPkg::Lock::Timeout=300 -o Acquire::Retries=3)
  meta=$archive.meta
  for file in "$archive" "$meta"; do
    if [[ -L $file || ( -e $file && ! -f $file ) ]]; then
      die "sealed archive and sidecar must be regular files"
    fi
    if [ -e "$file" ] && [ "$(stat -c '%u:%g:%a' -- "$file")" != 0:0:600 ]; then
      die "sealed archive and sidecar must be root:root 0600"
    fi
  done

  # Never a plaintext copy on disk: the deterministic tar is only ever a stream, hashed here and piped into age below.
  env_tar() {
    tar --sort=name --owner=0 --group=0 --numeric-owner --mtime=@0 \
      -C "$APP" -cf - -- .env backend/.env.prod 8>&- 9>&-
  }
  recipient_hash=$(printf '%s\n' "$(< "$RECIPIENT")" | sha256sum | cut -d' ' -f1)
  tar_hash=$(env_tar | sha256sum | cut -d' ' -f1)

  if [[ ! -f $archive || ! -f $meta ]] || ! cmp -s -- <(printf '%s\n' "$recipient_hash" "$tar_hash") "$meta"; then
    if ! command -v age > /dev/null; then
      apt-get "${apt_options[@]}" -qq update > /dev/null 8>&- 9>&- &&
        apt-get "${apt_options[@]}" -qq install -y --no-install-recommends --no-remove age > /dev/null 8>&- 9>&- ||
        die "could not install age"
      changed+=("age")
    fi
    make_temp /root
    env_tar | age -R "$RECIPIENT" > "$tmp/archive.age" 8>&- 9>&- || die "could not seal env files"
    # the files are fixed under the lock; prove the sealed stream is the one hashed
    [ "$(env_tar | sha256sum | cut -d' ' -f1)" = "$tar_hash" ] || die "env files changed while sealing"
    printf '%s\n' "$recipient_hash" "$tar_hash" > "$tmp/meta"
    # A partial publish must force the next run to reseal.
    rm -f -- "$meta"
    mv -fT -- "$tmp/archive.age" "$archive"
    changed+=("sealed archive")
    mv -fT -- "$tmp/meta" "$meta"
  fi
  SEALED_SHA256=$(sha256sum -- "$archive" | cut -d' ' -f1)
  fix_recipient
}
fix_recipient() {  # for env-seal.sh: whoever this server's env files are sealed to is decided here, by root
  local fixed=/etc/edtech/seal-recipient
  [ -d /etc/edtech ] || install -d -o root -g root -m 0755 /etc/edtech || die "could not create /etc/edtech"
  make_temp /etc/edtech
  printf '%s\n' "$(< "$RECIPIENT")" > "$tmp/recipient" && chmod 0644 "$tmp/recipient" \
    && mv -fT -- "$tmp/recipient" "$fixed" || die "could not fix the recipient for env-seal.sh"
}
if [ -n "$RECIPIENT" ]; then seal_env; fi
