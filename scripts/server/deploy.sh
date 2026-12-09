#!/usr/bin/env bash
# deploy.sh <vX.Y.Z> [--dry-run] [--below-features-floor] : deploy one release on THIS server (docs/DEPLOY_SCRIPT.md).
#
# Installed root-owned by the control plane's bootstrap (scripts/server/edtech-ops-setup.sh) and run as root,
# via sudo, by the edtech-ops forced-command user. It is the ONLY thing the control plane runs on a server.
#
# Input:  exactly one argument, the version, matching ^v[0-9]+\.[0-9]+\.[0-9]+$, optionally followed by
#         --dry-run and/or --below-features-floor (ROOT SHELL ONLY: refused when run through sudo by edtech-ops;
#         the dispatcher never passes it). Nothing else is accepted. Server-specific values come from the root-owned config file
#         /etc/edtech/deploy.conf (APP_DIR, BACKUP_DIR, HEALTH_TIMEOUT, REPORTING_AGENT) and the app's .env, never from the caller.
# Reporting agent (control-plane observability §8.1 A5): REPORTING_AGENT=on in deploy.conf adds
#         $APP_DIR/docker-compose.agent.yml to every compose command, so the agent is deployed, switched and rolled
#         back with the stack. Absent or off (the default): every command is exactly as before. Turned on and off by
#         scripts/server/observability-setup.sh, never by the control plane.
# Stdin:  the registry token, ONE line, read only when an image is missing locally. It is never written to
#         disk, never in argv, env, logs or output: `docker login --password-stdin` stores it in a throwaway
#         DOCKER_CONFIG directory in RAM (/dev/shm), removed with `docker logout` right after the pull and
#         again by the EXIT trap, whatever happens.
# Output: one JSON line per step on stdout: {"step","status","start","end","duration_ms","exit_code","output"},
#         the preflight line also "deploy_sh_sha256" and "compose_sha256" (P4), then {"step":"result",...}. The same lines are appended to $APP_DIR/.deploy/deploy-log.jsonl.
# Exit:   0 deployed / already at that version / dry-run ok   2 bad arguments   3 another deploy is running
#         4 preflight failed (incl. Docker Compose < 2.17.0, PLATFORM_VERSION set in .env, a target below the
#           features floor without --below-features-floor)
#         10 backup failed   11 images unavailable or wrong
#         12 pre-switch check failed (database/Redis not healthy, check --deploy, or the gate itself errored)
#         13 migration gate: a pending migration would break the previous release (nothing switched; also a dry-run
#            whose gate would block)
#         14 migrate failed (nothing switched)
#         15 features gate failed: this release newly gates a module that has data on this server and the signed
#            flags file does not cover it, or (features_trust) a key rotation happened on this server and the target
#            backend image lacks io.edtech.features-trust=1 (nothing changed; also a dry-run that would refuse)
#         20 failed after the switch, rolled back to the previous version, which is healthy
#         21 failed after the switch and the rollback failed or there is no previous version: a human decides
#         (130 interrupted by SIGINT/SIGTERM, or by SIGHUP before the switch: see "Interruptions" below)
# Never restores a database automatically. Safe to re-run: a version already running and healthy is a no-op.
# Interruptions: from the switch until the verification or the rollback has finished, a lost session (SIGHUP,
# SIGPIPE, closed stdout) does not stop the script: it finishes and logs to $APP_DIR/.deploy/deploy-log.jsonl.
# While that section runs, .deploy/in_progress records it; if the script is killed anyway (SIGKILL, SIGTERM, power
# loss), the next run finds the marker and first verifies that switch or rolls it back, never switching on top of it.
# After a healthy deploy, the last step removes old image tags of this server's three repositories (backend, this
# client's frontend and dashboard), keeping the current and the previous version; never other images (postgres,
# redis). A prune failure is a warning in the JSON output and never changes the exit code or rolls back.
# Features (docs/design/all-modules-behind-flags.md §5.2): when the target backend image carries the label
# io.edtech.features-gate=1, `manage.py features_gate` runs from it after the migration gate and before migrate
# (exit 15 when it refuses). After a healthy deploy of a release that gates modules, .deploy/features_floor records
# the first release that gates any; a later requested target below it is refused in preflight (exit 4) unless
# --below-features-floor is given from the root shell. deploy.sh's own rollbacks and recoveries never check the floor.
# Key trust (P-ROT.md §4.6, owner Q5): once a signed key rotation happened (/etc/edtech/features/rotated or
# /var/lib/edtech/features/rotated exists), a requested target whose backend image lacks io.edtech.features-trust=1
# is refused (step features_trust, exit 15): such a runtime never reads the rotated key. There is no override;
# deploy.sh's own rollbacks and recoveries skip it (the release that was running at the rotation could read it).
set -uo pipefail
umask 077
export LC_ALL=C PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

readonly VERSION_RE='^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$'
readonly CONF=${EDTECH_DEPLOY_CONF:-/etc/edtech/deploy.conf}   # sudo's env_reset drops this; tests set it
readonly AGENT_ENV=/etc/edtech/agent.env   # the agent's settings (docker-compose.agent.yml env_file; A4 writes the token)
readonly COMPOSE_MIN=2.17.0   # `up --wait --wait-timeout` (docs/SERVER_CONTRACT.md §1)
OUT_MAX=1500

# ── arguments ────────────────────────────────────────────────────────────────────────────────────────────────
usage() {
  printf '{"step":"arguments","status":"failed","exit_code":2,"output":"usage: deploy.sh vX.Y.Z [--dry-run] [--below-features-floor] (--below-features-floor: root shell only)"}\n'
  exit 2
}
[ $# -ge 1 ] && [ $# -le 3 ] || usage
TARGET=$1
DRY_RUN=0
BELOW_FLOOR=0
shift
for arg in "$@"; do
  case $arg in
    --dry-run) [ $DRY_RUN -eq 0 ] || usage; DRY_RUN=1 ;;
    --below-features-floor) [ $BELOW_FLOOR -eq 0 ] || usage; BELOW_FLOOR=1 ;;
    *) usage ;;
  esac
done
[[ $TARGET =~ $VERSION_RE ]] && [ ${#TARGET} -le 32 ] || usage
# Root shell only: never through the automation user's sudo rule (the dispatcher never passes it either).
if [ $BELOW_FLOOR -eq 1 ] && [ "${SUDO_USER:-}" = edtech-ops ]; then usage; fi

# ── JSON step output ─────────────────────────────────────────────────────────────────────────────────────────
now_iso() { date -u +%Y-%m-%dT%H:%M:%S.%3NZ; }
now_ms() { date +%s%3N; }
REGISTRY_TOKEN=""
json_str() {  # JSON string of $1 (control characters dropped, token redacted, last OUT_MAX bytes)
  local s=$1
  [ -n "$REGISTRY_TOKEN" ] && s=${s//"$REGISTRY_TOKEN"/[redacted]}
  s=$(printf '%s' "$s" | tail -c "$OUT_MAX" | tr -d '\000-\010\013\014\016-\037\177')
  s=${s//\\/\\\\}; s=${s//\"/\\\"}; s=${s//$'\t'/\\t}; s=${s//$'\r'/}; s=${s//$'\n'/\\n}
  printf '"%s"' "$s"
}
LOG_FILE=""
SESSION_LOST=0
emit() {  # emit <json line> : the log file first, then stdout (skipped once the session is gone)
  if [ -n "$LOG_FILE" ]; then printf '%s\n' "$1" >> "$LOG_FILE" 2>/dev/null || true; fi
  if [ "$SESSION_LOST" -eq 0 ]; then printf '%s\n' "$1" 2>/dev/null || SESSION_LOST=1; fi
}
STEP_EXTRA=""   # extra JSON members for the next step line only (the preflight file hashes, P4)
step_line() {  # step_line <step> <status> <start_iso> <end_iso> <duration_ms> <exit_code> <output>
  local extra=$STEP_EXTRA; STEP_EXTRA=""
  emit "{\"step\":\"$1\",\"status\":\"$2\",\"start\":\"$3\",\"end\":\"$4\",\"duration_ms\":$5,\"exit_code\":$6,\"output\":$(json_str "$7")$extra}"
}
STEP_OUT=""
run_step() {  # run_step <name> <function> : runs the function, captures its output, emits one line, returns rc
  local name=$1 fn=$2 start start_ms rc out tmp
  start=$(now_iso); start_ms=$(now_ms)
  tmp=$(mktemp)
  "$fn" > "$tmp" 2>&1
  rc=$?
  out=$(cat "$tmp"); rm -f "$tmp"
  STEP_OUT=$out
  step_line "$name" "$([ $rc -eq 0 ] && echo ok || echo failed)" "$start" "$(now_iso)" $(( $(now_ms) - start_ms )) "$rc" "$out"
  return $rc
}
planned() { step_line "$1" planned "$(now_iso)" "$(now_iso)" 0 0 "$2"; }
PREVIOUS=""
GATE=""   # dry-run only: what the migration gate said (passed, blocked, error, or why it was not run)
FGATE=""  # dry-run only: what the features gate said (passed, refused, error, skipped, or why it was not run)
finish() {  # finish <status> <exit code> [message]
  emit "{\"step\":\"result\",\"status\":\"$1\",\"version\":\"$TARGET\",\"previous\":\"${PREVIOUS:-none}\",\"exit_code\":$2,\"dry_run\":$([ $DRY_RUN -eq 1 ] && echo true || echo false)${GATE:+,\"gate\":$(json_str "$GATE")}${FGATE:+,\"features_gate\":$(json_str "$FGATE")},\"output\":$(json_str "${3:-}")}"
  exit "$2"
}

# ── registry credentials: RAM only, always logged out ────────────────────────────────────────────────────────
DOCKER_CFG=""
LOGIN_HOST=""
registry_logout() {
  if [ -n "$DOCKER_CFG" ] && [ -d "$DOCKER_CFG" ]; then
    docker --config "$DOCKER_CFG" logout "$LOGIN_HOST" > /dev/null 2>&1
    rm -rf -- "$DOCKER_CFG"
  fi
  DOCKER_CFG=""
  REGISTRY_TOKEN=""
}
on_exit() {
  local rc=$?
  if [ -n "$DOCKER_CFG" ]; then
    local start; start=$(now_iso)
    registry_logout
    step_line registry_logout ok "$start" "$(now_iso)" 0 0 "logged out (exit trap); credential directory removed"
  fi
  exit $rc
}
trap on_exit EXIT
trap 'exit 130' INT TERM HUP
# From the switch until the verification or rollback has finished: a lost session must not stop the script.
# SIGHUP is ignored (inherited by docker compose, which a terminal hangup would also signal); SIGPIPE gets a
# handler, not SIG_IGN, so children keep the default; stdout writes then fail and emit() keeps only the log file.
enter_critical() { trap '' HUP; trap 'SESSION_LOST=1' PIPE; }

# ── configuration (root-owned file + the app's .env, parsed, never sourced) ─────────────────────────────────
conf_get() {  # conf_get <file> <key> : last KEY=value line, surrounding quotes removed
  local v
  v=$(grep -E "^$2=" "$1" 2>/dev/null | tail -n 1 | cut -d= -f2-)
  v=${v%\"}; v=${v#\"}; v=${v%\'}; v=${v#\'}
  printf '%s' "$v"
}
APP_DIR=""; BACKUP_DIR=""; HEALTH_TIMEOUT=""; STATE_DIR=""; REPORTING_AGENT=off
CLIENT_SLUG=""; REGISTRY_HOST=""; REGISTRY_USER=""; PUBLIC_API_URL=""; DB_USER=""; DB_NAME=""
IMG_BACKEND=""; IMG_FRONTEND=""; IMG_DASHBOARD=""
load_config() {
  [ -f "$CONF" ] || { echo "missing $CONF"; return 4; }
  APP_DIR=$(conf_get "$CONF" APP_DIR)
  BACKUP_DIR=$(conf_get "$CONF" BACKUP_DIR); BACKUP_DIR=${BACKUP_DIR:-/root/backups}
  HEALTH_TIMEOUT=$(conf_get "$CONF" HEALTH_TIMEOUT); HEALTH_TIMEOUT=${HEALTH_TIMEOUT:-300}
  REPORTING_AGENT=$(conf_get "$CONF" REPORTING_AGENT); REPORTING_AGENT=${REPORTING_AGENT:-off}
  [[ $REPORTING_AGENT =~ ^(on|off)$ ]] || { echo "REPORTING_AGENT invalid in $CONF (on or off)"; return 4; }
  [[ $APP_DIR =~ ^/[A-Za-z0-9._/-]+$ && $APP_DIR != *..* ]] || { echo "APP_DIR invalid in $CONF"; return 4; }
  [[ $BACKUP_DIR =~ ^/[A-Za-z0-9._/-]+$ && $BACKUP_DIR != *..* ]] || { echo "BACKUP_DIR invalid in $CONF"; return 4; }
  [[ $HEALTH_TIMEOUT =~ ^[0-9]{1,4}$ ]] || { echo "HEALTH_TIMEOUT invalid in $CONF"; return 4; }
  STATE_DIR=$APP_DIR/.deploy
  return 0
}
load_env() {
  local env=$APP_DIR/.env
  CLIENT_SLUG=$(conf_get "$env" CLIENT_SLUG)
  REGISTRY_HOST=$(conf_get "$env" REGISTRY_HOST)
  REGISTRY_USER=$(conf_get "$env" REGISTRY_USER); REGISTRY_USER=${REGISTRY_USER:-$CLIENT_SLUG}
  PUBLIC_API_URL=$(conf_get "$env" PUBLIC_API_URL)
  DB_USER=$(conf_get "$env" DB_USER); DB_NAME=$(conf_get "$env" DB_NAME)
  [[ $CLIENT_SLUG =~ ^[a-z0-9]+(-[a-z0-9]+)*$ ]] || { echo ".env: CLIENT_SLUG missing or invalid"; return 4; }
  [[ $REGISTRY_HOST =~ ^[a-z0-9.-]+(:[0-9]{1,5})?(/[a-z0-9._-]+)*$ ]] || { echo ".env: REGISTRY_HOST missing or invalid"; return 4; }
  [[ $REGISTRY_USER =~ ^[A-Za-z0-9._-]{1,64}$ ]] || { echo ".env: REGISTRY_USER invalid"; return 4; }
  [[ $DB_USER =~ ^[A-Za-z0-9_]+$ && $DB_NAME =~ ^[A-Za-z0-9_]+$ ]] || { echo ".env: DB_USER / DB_NAME missing or invalid"; return 4; }
  LOGIN_HOST=${REGISTRY_HOST%%/*}
  IMG_BACKEND=$REGISTRY_HOST/edtech-backend:$TARGET
  IMG_FRONTEND=$REGISTRY_HOST/edtech-frontend-$CLIENT_SLUG:$TARGET
  IMG_DASHBOARD=$REGISTRY_HOST/edtech-dashboard-$CLIENT_SLUG:$TARGET
  return 0
}
compose_v() {  # compose_v <version> <compose args...>
  local v=$1; shift
  if [ "$REPORTING_AGENT" = on ]; then
    PLATFORM_VERSION=$v docker compose --project-directory "$APP_DIR" -f "$APP_DIR/docker-compose.prod.yml" \
      -f "$APP_DIR/docker-compose.agent.yml" "$@"
  else
    PLATFORM_VERSION=$v docker compose --project-directory "$APP_DIR" -f "$APP_DIR/docker-compose.prod.yml" "$@"
  fi
}
read_state() { [ -f "$STATE_DIR/$1" ] && tr -cd 'v0-9.' < "$STATE_DIR/$1" || true; }
version_lt() {  # version_lt <a> <b> : true when version a sorts strictly before b (numerically, vX.Y.Z)
  [ "$1" != "$2" ] && [ "$(printf '%s\n%s\n' "${1#v}" "${2#v}" | sort -t. -k1,1n -k2,2n -k3,3n | head -n 1)" = "${1#v}" ]
}

# ── steps ────────────────────────────────────────────────────────────────────────────────────────────────────
CURRENT=""
# P4: the preflight line carries "deploy_sh_sha256" (this script, the file bash is running: the path sudo checked
# against the sudoers digest) and "compose_sha256" ($APP_DIR/docker-compose.prod.yml, the file every compose
# command uses). Each is 64 lowercase hex characters, or "" when it could not be read (a preflight that failed
# before the file was found). Set first, so a failed preflight still reports what it could hash.
sha256_of() { local h; h=$(sha256sum < "$1" 2>/dev/null) && h=${h%% *} && [[ $h =~ ^[0-9a-f]{64}$ ]] && printf '%s' "$h"; }
DEPLOY_SH_SHA256=""; COMPOSE_SHA256=""
preflight_hashes() { STEP_EXTRA=",\"deploy_sh_sha256\":\"$DEPLOY_SH_SHA256\",\"compose_sha256\":\"$COMPOSE_SHA256\""; }
step_preflight() {
  local self; self=$(readlink -f -- "${BASH_SOURCE[0]:-}" 2>/dev/null)
  [ -n "$self" ] && [ -f "$self" ] && DEPLOY_SH_SHA256=$(sha256_of "$self")
  preflight_hashes
  [ "$(id -u)" -eq 0 ] || { echo "must run as root (via sudo from edtech-ops)"; return 4; }
  load_config || return 4
  local f
  for f in docker-compose.prod.yml .env backend/.env.prod; do
    [ -f "$APP_DIR/$f" ] || { echo "missing $APP_DIR/$f"; return 4; }
  done
  COMPOSE_SHA256=$(sha256_of "$APP_DIR/docker-compose.prod.yml"); preflight_hashes
  load_env || return 4
  if [ "$REPORTING_AGENT" = on ]; then
    [ -f "$APP_DIR/docker-compose.agent.yml" ] || { echo "REPORTING_AGENT=on but $APP_DIR/docker-compose.agent.yml is missing (observability-setup.sh on)"; return 4; }
    [ -f "$AGENT_ENV" ] && [ "$(stat -c '%u %a' "$AGENT_ENV")" = "0 600" ] \
      || { echo "REPORTING_AGENT=on but $AGENT_ENV is missing or not root 0600"; return 4; }
    grep -Eq '^EDTECH_REPORT_TOKEN=[A-Za-z0-9]{12}\.[A-Za-z0-9_-]{40,64}$' "$AGENT_ENV" \
      || { echo "REPORTING_AGENT=on but no report token in $AGENT_ENV (report-token install)"; return 4; }
  fi
  local cc; cc=$(conf_get "$APP_DIR/.env" CLIENT_CONFIG_FILE); cc=${cc:-./client-config.json}
  [ -f "$APP_DIR/${cc#./}" ] || [ -f "$cc" ] || { echo "missing client config file ($cc)"; return 4; }
  command -v docker > /dev/null && docker compose version > /dev/null 2>&1 || { echo "docker compose not available"; return 4; }
  local cv; cv=$(docker compose version --short 2>/dev/null); cv=${cv#v}; cv=${cv%%[-+]*}
  [[ $cv =~ ^[0-9]+\.[0-9]+(\.[0-9]+)?$ ]] || { echo "cannot read the Docker Compose version ('$cv')"; return 4; }
  [ "$(printf '%s\n%s\n' "$COMPOSE_MIN" "$cv" | sort -V | head -n 1)" = "$COMPOSE_MIN" ] \
    || { echo "Docker Compose $cv is older than $COMPOSE_MIN (needed for up --wait-timeout)"; return 4; }
  if grep -Eq '^[[:space:]]*(export[[:space:]]+)?PLATFORM_VERSION[[:space:]]*=' "$APP_DIR/.env"; then
    echo "PLATFORM_VERSION is set in $APP_DIR/.env: remove it (deploy.sh sets it per run; docs/SERVER_CONTRACT.md §5.2)"
    return 4
  fi
  docker info > /dev/null 2>&1 || { echo "docker daemon not reachable"; return 4; }
  compose_v "$TARGET" config --quiet || { echo "compose config invalid for $TARGET"; return 4; }
  CURRENT=$(read_state current_version)
  [[ -z $CURRENT || $CURRENT =~ $VERSION_RE ]] || { echo "state file current_version is corrupt"; return 4; }
  # The features floor checks only the requested target (never deploy.sh's own rollback or recovery).
  local floor; floor=$(read_state features_floor)
  [[ -z $floor || $floor =~ $VERSION_RE ]] || { echo "state file features_floor is corrupt"; return 4; }
  if [ -n "$floor" ] && version_lt "$TARGET" "$floor"; then
    if [ $BELOW_FLOOR -eq 0 ]; then
      echo "$TARGET is below the features floor $floor: releases before $floor run every module without a signed key. Refused; the owner may override from the root shell with --below-features-floor"
      return 4
    fi
    echo "warning: $TARGET is below the features floor $floor (--below-features-floor given from the root shell)"
  fi
  echo "app=$APP_DIR client=$CLIENT_SLUG registry=$REGISTRY_HOST current=${CURRENT:-none} target=$TARGET${floor:+ features_floor=$floor}"
}

BACKUP_PATH=""
step_backup() {
  local stamp b
  stamp=$(date +%Y%m%d-%H%M%S)
  mkdir -p "$BACKUP_DIR" && chmod 700 "$BACKUP_DIR" || return 10
  b=$BACKUP_DIR/predeploy-$stamp
  [ -e "$b" ] && b=$b-$$
  mkdir "$b.partial" || return 10
  if compose_v "$TARGET" ps --status running --services 2>/dev/null | grep -qx pgdb; then
    compose_v "$TARGET" exec -T pgdb pg_dump -U "$DB_USER" -d "$DB_NAME" --format=custom --no-owner \
      < /dev/null > "$b.partial/db.dump" || { echo "pg_dump failed"; return 10; }
    [ -s "$b.partial/db.dump" ] || { echo "empty dump"; return 10; }
    local n; n=$(compose_v "$TARGET" exec -T pgdb pg_restore --list < "$b.partial/db.dump" | grep -c ';') \
      || { echo "pg_restore --list failed: dump is not readable"; return 10; }
    echo "db.dump verified: pg_restore --list $n entries"
  elif [ -n "$CURRENT" ]; then
    echo "database container is not running, but version $CURRENT is recorded: refusing without a DB backup"
    return 10
  else
    echo "no database running (first install): no dump" | tee "$b.partial/db.absent"
  fi
  if [ -d "$APP_DIR/backend/media" ]; then
    tar -C "$APP_DIR/backend" -czf "$b.partial/media.tgz" media && tar -tzf "$b.partial/media.tgz" > /dev/null \
      || { echo "media archive failed"; return 10; }
    echo "media.tgz: $(tar -tzf "$b.partial/media.tgz" | grep -vc '/$') files"
  fi
  cp -a "$APP_DIR/.env" "$b.partial/.env" && cp -a "$APP_DIR/backend/.env.prod" "$b.partial/.env.prod" \
    && cp -a "$APP_DIR/docker-compose.prod.yml" "$b.partial/" || { echo "copying env/compose failed"; return 10; }
  if [ "$REPORTING_AGENT" = on ]; then   # the agent's override file too (never agent.env: it holds the token)
    cp -a "$APP_DIR/docker-compose.agent.yml" "$b.partial/" || { echo "copying the agent compose file failed"; return 10; }
  fi
  local cc; cc=$(conf_get "$APP_DIR/.env" CLIENT_CONFIG_FILE); cc=${cc:-./client-config.json}
  if [ -f "$APP_DIR/${cc#./}" ]; then cp -a "$APP_DIR/${cc#./}" "$b.partial/client-config.json"; else cp -a "$cc" "$b.partial/client-config.json"; fi \
    || { echo "copying client config failed"; return 10; }
  printf '%s\n' "${CURRENT:-none}" > "$b.partial/previous_version"
  printf '%s\n' "$TARGET" > "$b.partial/target_version"
  chmod -R go-rwx "$b.partial" && mv "$b.partial" "$b" && printf '%s\n' "$b" > "$BACKUP_DIR/LATEST" || return 10
  BACKUP_PATH=$b
  echo "backup: $b ($(du -sh "$b" | cut -f1))"
}

images_present() { docker image inspect "$IMG_BACKEND" "$IMG_FRONTEND" "$IMG_DASHBOARD" > /dev/null 2>&1; }
step_images() {
  if images_present; then
    echo "all 3 images present locally (loaded): no registry login"
    return 0
  fi
  IFS= read -r -t 30 REGISTRY_TOKEN || true
  if ! [[ $REGISTRY_TOKEN =~ ^[A-Za-z0-9._~+/=:-]{8,4096}$ ]]; then
    REGISTRY_TOKEN=""
    echo "images missing locally and no valid registry token on stdin"
    return 11
  fi
  local shm=/dev/shm; [ -d "$shm" ] && [ -w "$shm" ] || shm=/run
  DOCKER_CFG=$(mktemp -d "$shm/edtech-deploy.XXXXXX") && chmod 700 "$DOCKER_CFG" || return 11
  if ! printf '%s' "$REGISTRY_TOKEN" | docker --config "$DOCKER_CFG" login "$LOGIN_HOST" -u "$REGISTRY_USER" --password-stdin 2>&1; then
    echo "registry login failed"; registry_logout; echo "logged out; credential directory removed"; return 11
  fi
  local img rc=0
  for img in "$IMG_BACKEND" "$IMG_FRONTEND" "$IMG_DASHBOARD"; do
    docker --config "$DOCKER_CFG" pull -q "$img" 2>&1 || { echo "pull failed: $img"; rc=11; break; }
  done
  registry_logout
  echo "logged out; credential directory removed"
  return $rc
}

step_verify_images() {
  local img v
  for img in "$IMG_BACKEND" "$IMG_FRONTEND" "$IMG_DASHBOARD"; do
    v=$(docker image inspect -f '{{ index .Config.Labels "org.opencontainers.image.version" }}' "$img" 2>/dev/null) \
      || { echo "missing image $img"; return 11; }
    [ "$v" = "$TARGET" ] || { echo "$img: label version '$v' is not $TARGET"; return 11; }
  done
  for img in "$IMG_FRONTEND" "$IMG_DASHBOARD"; do
    v=$(docker image inspect -f '{{ index .Config.Labels "io.edtech.client" }}' "$img")
    [ "$v" = "$CLIENT_SLUG" ] || { echo "$img: built for client '$v', not $CLIENT_SLUG"; return 11; }
    if [ -n "$PUBLIC_API_URL" ]; then
      v=$(docker image inspect -f '{{ index .Config.Labels "io.edtech.api-origin" }}' "$img")
      [ "$v" = "$PUBLIC_API_URL" ] || { echo "$img: API origin '$v' differs from PUBLIC_API_URL in .env"; return 11; }
    fi
  done
  docker image inspect -f '{{ .Id }} {{ index .RepoTags 0 }}' "$IMG_BACKEND" "$IMG_FRONTEND" "$IMG_DASHBOARD"
}

# The key-trust guard (P-ROT.md §4.6): a rotation happened on this server, so the target must read the trust files.
step_features_trust() {
  local d rotated=""
  for d in /etc/edtech/features /var/lib/edtech/features; do
    if [ -e "$d/rotated" ] || [ -L "$d/rotated" ]; then rotated=$d/rotated; break; fi
  done
  if [ -z "$rotated" ]; then echo "no key rotation on this server: not required"; return 0; fi
  if [ "$(docker image inspect -f '{{ index .Config.Labels "io.edtech.features-trust" }}' "$IMG_BACKEND" 2>/dev/null)" = 1 ]; then
    echo "a key rotation happened ($rotated): $IMG_BACKEND reads the trust files (io.edtech.features-trust=1)"; return 0
  fi
  echo "a key rotation happened ($rotated) and $IMG_BACKEND has no io.edtech.features-trust=1 label: that release cannot read the rotated key and would turn every feature OFF. Refused; deploy a release built with P-ROT"
  return 15
}

step_dependencies() {  # database + Redis up and healthy (no-op when already running unchanged)
  compose_v "$TARGET" up -d --no-deps --wait --wait-timeout "$HEALTH_TIMEOUT" pgdb redis < /dev/null
}

step_check_deploy() {
  compose_v "$TARGET" run --rm --no-deps -T django python manage.py check --deploy --fail-level ERROR < /dev/null
}

step_migration_gate() {
  local rc
  compose_v "$TARGET" run --rm --no-deps -T django python manage.py release_gate < /dev/null
  rc=$?
  [ $rc -eq 3 ] && return 13
  [ $rc -eq 0 ] || return 12
}

# The deploy features gate (docs/design/all-modules-behind-flags.md §5.2), from the TARGET image, read-only.
# Only for images that carry the label io.edtech.features-gate=1 (older targets, e.g. a rollback, skip it).
FGATE_FLOOR=""   # from the gate's output: the first release whose catalog gates any key (empty: none gated)
features_gate_supported() {
  [ "$(docker image inspect -f '{{ index .Config.Labels "io.edtech.features-gate" }}' "$IMG_BACKEND" 2>/dev/null)" = 1 ]
}
step_features_gate() {
  local out rc
  out=$(compose_v "$TARGET" run --rm --no-deps -T django python manage.py features_gate --current "$CURRENT" < /dev/null 2>&1)
  rc=$?
  printf '%s\n' "$out"
  FGATE_FLOOR=$(printf '%s\n' "$out" | sed -n 's/^features_floor=//p' | tail -n 1)
  [[ -z $FGATE_FLOOR || $FGATE_FLOOR =~ $VERSION_RE ]] || FGATE_FLOOR=""
  [ $rc -eq 3 ] && return 15
  [ $rc -eq 0 ] || return 12
}

step_migrate() {
  compose_v "$TARGET" run --rm --no-deps -T django python manage.py migrate --noinput < /dev/null || return 14
}

SWITCH_VERSION=""
step_switch() {
  compose_v "$SWITCH_VERSION" up -d --no-build --pull never < /dev/null
}

wait_healthy() {  # wait_healthy <version> : every container running/healthy, on the right images, health reports <version>
  local v=$1 deadline ids id line bad health
  deadline=$(( $(date +%s) + HEALTH_TIMEOUT ))
  local want_backend want_frontend want_dashboard
  want_backend=$(docker image inspect -f '{{ .Id }}' "$REGISTRY_HOST/edtech-backend:$v") || { echo "image for $v missing"; return 1; }
  want_frontend=$(docker image inspect -f '{{ .Id }}' "$REGISTRY_HOST/edtech-frontend-$CLIENT_SLUG:$v") || return 1
  want_dashboard=$(docker image inspect -f '{{ .Id }}' "$REGISTRY_HOST/edtech-dashboard-$CLIENT_SLUG:$v") || return 1
  while :; do
    bad=""
    ids=$(compose_v "$v" ps -a -q)
    for id in $ids; do
      line=$(docker inspect -f '{{ index .Config.Labels "com.docker.compose.service" }} {{ .State.Status }} {{ if .State.Health }}{{ .State.Health.Status }}{{ else }}none{{ end }} {{ .Image }}' "$id")
      set -- $line
      case $1 in
        django|worker) [ "$4" = "$want_backend" ] || bad="$bad $1:old-image" ;;
        frontend) [ "$4" = "$want_frontend" ] || bad="$bad $1:old-image" ;;
        dashboard) [ "$4" = "$want_dashboard" ] || bad="$bad $1:old-image" ;;
      esac
      [ "$2" = running ] || bad="$bad $1:$2"
      [ "$3" = healthy ] || [ "$3" = none ] || bad="$bad $1:$3"
    done
    [ -n "$ids" ] || bad="no containers"
    if [ -z "$bad" ]; then
      health=$(compose_v "$v" exec -T django python /app/healthcheck.py --show < /dev/null 2>&1)
      if printf '%s' "$health" | grep -Fq "\"status\": \"ok\"" && printf '%s' "$health" | grep -Fq "\"version\": \"$v\""; then
        echo "all containers healthy on $v; detailed health: $health"
        return 0
      fi
      bad="health: $health"
    fi
    if [ "$(date +%s)" -ge "$deadline" ]; then
      echo "not healthy after ${HEALTH_TIMEOUT}s:$bad"
      compose_v "$v" ps -a 2>&1 | tail -n 12
      return 1
    fi
    sleep 3
  done
}
VERIFY_VERSION=""
step_verify() { wait_healthy "$VERIFY_VERSION"; }

# Last step, after a healthy deploy only. Keeps the current and the previous version of this server's three
# repositories and removes their other tags, one by one. Never a global prune: other images (postgres, redis, ...)
# are never listed, so never touched. Its failure is reported, never fatal.
step_prune() {
  local keep_prev repo tag removed=0 failed=0
  keep_prev=$(read_state previous_version)
  for repo in "$REGISTRY_HOST/edtech-backend" "$REGISTRY_HOST/edtech-frontend-$CLIENT_SLUG" "$REGISTRY_HOST/edtech-dashboard-$CLIENT_SLUG"; do
    local tags
    tags=$(docker image ls --format '{{.Tag}}' "$repo") || { echo "cannot list $repo"; failed=1; continue; }
    for tag in $tags; do
      [ "$tag" = "$TARGET" ] || [ "$tag" = "$keep_prev" ] || [ "$tag" = "<none>" ] && continue
      if docker image rm "$repo:$tag" > /dev/null 2>&1; then echo "removed $repo:$tag"; removed=$((removed + 1))
      else echo "could not remove $repo:$tag"; failed=1; fi
    done
  done
  echo "kept $TARGET${keep_prev:+ and $keep_prev}; removed $removed tag(s)"
  return $failed
}

# .deploy/in_progress: an unfinished switch (target, previous, backup, phase = switch | rollback), written before
# each `up -d` and removed once the verification or rollback has a result. Only an interrupted run leaves it.
mark() {  # mark <target> <previous> <backup> <phase>
  printf 'target=%s\nprevious=%s\nbackup=%s\nphase=%s\nat=%s\n' "$1" "$2" "$3" "$4" "$(now_iso)" > "$STATE_DIR/in_progress.tmp" \
    && mv "$STATE_DIR/in_progress.tmp" "$STATE_DIR/in_progress"
}
unmark() { rm -f "$STATE_DIR/in_progress"; }

record_state() {
  mkdir -p "$STATE_DIR" && chmod 700 "$STATE_DIR"
  if [ -n "$CURRENT" ] && [ "$CURRENT" != "$TARGET" ]; then printf '%s\n' "$CURRENT" > "$STATE_DIR/previous_version"; fi
  printf '%s\n' "$TARGET" > "$STATE_DIR/current_version.tmp" && mv "$STATE_DIR/current_version.tmp" "$STATE_DIR/current_version"
}
# After a healthy deploy of a release that gates modules only (never before or during the switch, never on a
# rollback): the floor only ever rises.
record_features_floor() {
  [ -n "$FGATE_FLOOR" ] || return 0
  local old; old=$(read_state features_floor)
  if [ -z "$old" ] || version_lt "$old" "$FGATE_FLOOR"; then
    printf '%s\n' "$FGATE_FLOOR" > "$STATE_DIR/features_floor.tmp" && mv "$STATE_DIR/features_floor.tmp" "$STATE_DIR/features_floor"
  fi
}

# ── main ─────────────────────────────────────────────────────────────────────────────────────────────────────
if ! run_step preflight step_preflight; then finish aborted 4 "$STEP_OUT"; fi
if [ $DRY_RUN -eq 0 ]; then   # a dry run keeps nothing: no state directory, no log line (only a removed one-off gate container)
  mkdir -p "$STATE_DIR" && chmod 700 "$STATE_DIR" || finish aborted 4 "cannot create $STATE_DIR"
  LOG_FILE=$STATE_DIR/deploy-log.jsonl
fi
if [ -d "$STATE_DIR" ]; then
  exec 9> "$STATE_DIR/deploy.lock"
  if ! flock -n 9; then
    step_line lock failed "$(now_iso)" "$(now_iso)" 0 3 "another deploy is running"
    finish busy 3 "another deploy is running"
  fi
fi
# An unfinished switch left by an interrupted run: verify it or roll it back before anything else.
R_TARGET=""; R_PREVIOUS=""; R_BACKUP=""; R_PHASE=""
if [ -f "$STATE_DIR/in_progress" ]; then
  R_TARGET=$(conf_get "$STATE_DIR/in_progress" target); R_PREVIOUS=$(conf_get "$STATE_DIR/in_progress" previous)
  R_BACKUP=$(conf_get "$STATE_DIR/in_progress" backup); R_PHASE=$(conf_get "$STATE_DIR/in_progress" phase)
  if ! [[ $R_TARGET =~ $VERSION_RE && ( -z $R_PREVIOUS || $R_PREVIOUS =~ $VERSION_RE ) && ( -z $R_BACKUP || $R_BACKUP =~ ^/[A-Za-z0-9._/-]+$ ) && $R_PHASE =~ ^(switch|rollback)$ ]]; then
    step_line recover failed "$(now_iso)" "$(now_iso)" 0 4 "$STATE_DIR/in_progress is corrupt: a human decides"
    finish aborted 4 "state file in_progress is corrupt: a human decides"
  fi
fi
if [ -n "$R_TARGET" ] && [ $DRY_RUN -eq 0 ]; then
  enter_critical
  step_line recover ok "$(now_iso)" "$(now_iso)" 0 0 "unfinished deploy of $R_TARGET found (phase $R_PHASE, previous ${R_PREVIOUS:-none}): finishing it before $TARGET"
  PREVIOUS=$R_PREVIOUS; BACKUP_PATH=$R_BACKUP
  if [ "$R_PHASE" = switch ]; then
    VERIFY_VERSION=$R_TARGET
    if run_step recover_verify step_verify; then
      CURRENT=$(read_state current_version); TARGET_SAVED=$TARGET; TARGET=$R_TARGET; record_state; TARGET=$TARGET_SAVED
      printf '{"at":"%s","from":"%s","to":"%s","result":"deployed","recovered":true,"backup":"%s"}\n' "$(now_iso)" "${R_PREVIOUS:-none}" "$R_TARGET" "$R_BACKUP" >> "$STATE_DIR/history.jsonl"
      unmark
    elif [ -z "$R_PREVIOUS" ] || [ "$R_PREVIOUS" = "$R_TARGET" ]; then
      printf '{"at":"%s","from":"none","to":"%s","result":"failed_no_rollback","recovered":true,"backup":"%s"}\n' "$(now_iso)" "$R_TARGET" "$R_BACKUP" >> "$STATE_DIR/history.jsonl"
      unmark
      finish rollback_failed 21 "unfinished deploy of $R_TARGET is not healthy and there is no previous version: a human decides (database backup: $R_BACKUP)"
    else
      R_PHASE=rollback
    fi
  fi
  if [ "$R_PHASE" = rollback ]; then
    mark "$R_TARGET" "$R_PREVIOUS" "$R_BACKUP" rollback
    SWITCH_VERSION=$R_PREVIOUS; VERIFY_VERSION=$R_PREVIOUS
    if run_step rollback step_switch && run_step rollback_verify step_verify; then
      printf '{"at":"%s","from":"%s","to":"%s","result":"rolled_back","recovered":true,"backup":"%s"}\n' "$(now_iso)" "$R_PREVIOUS" "$R_TARGET" "$R_BACKUP" >> "$STATE_DIR/history.jsonl"
      unmark
      [ "$TARGET" = "$R_TARGET" ] && finish rolled_back 20 "$R_TARGET was interrupted after the switch and is not healthy; rolled back to $R_PREVIOUS, healthy. Database not restored (backup: $R_BACKUP)"
    else
      printf '{"at":"%s","from":"%s","to":"%s","result":"rollback_failed","recovered":true,"backup":"%s"}\n' "$(now_iso)" "$R_PREVIOUS" "$R_TARGET" "$R_BACKUP" >> "$STATE_DIR/history.jsonl"
      unmark
      finish rollback_failed 21 "rollback of the unfinished deploy of $R_TARGET to $R_PREVIOUS failed: a human decides. Database not restored (backup: $R_BACKUP)"
    fi
  fi
  CURRENT=$(read_state current_version)   # resolved: continue with the requested version
fi
PREVIOUS=$CURRENT

if [ $DRY_RUN -eq 1 ]; then
  [ -n "$R_TARGET" ] && planned recover "unfinished deploy of $R_TARGET (phase $R_PHASE): a real run first verifies it, or rolls back to ${R_PREVIOUS:-<no previous version: human decides>}, before anything else"
  if images_present; then planned images "all 3 images present locally: no registry login, no pull"
  else planned images "missing locally: would read the registry token from stdin, login to $LOGIN_HOST, pull, logout"; fi
  [ "$CURRENT" = "$TARGET" ] && planned unchanged "$TARGET is the recorded version: re-run checks health; a healthy stack is left as is"
  planned backup "verified DB dump + media + .env, .env.prod, client-config.json, compose into $BACKUP_DIR/predeploy-<stamp>"
  planned verify_images "labels: version $TARGET, client $CLIENT_SLUG${PUBLIC_API_URL:+, API origin $PUBLIC_API_URL}"
  if images_present; then
    run_step features_trust step_features_trust \
      || finish dry-run 15 "this release cannot read the rotated features key (see step features_trust); nothing changed"
  else
    planned features_trust "images not local: the real run checks io.edtech.features-trust=1 once a key rotation happened"
  fi
  planned dependencies "docker compose up -d --wait pgdb redis (no-op when already running)"
  planned check_deploy "one-off $IMG_BACKEND: manage.py check --deploy"
  # The gate itself, when it can run without changing anything: the 3 images already local (a dry-run never pulls)
  # and the database running. One-off container of the NEW image, removed right after (run --rm); release_gate only
  # reads. Not a guarantee: the real run repeats the gate right before migrating.
  if ! images_present; then
    GATE="not run: images not local"
    planned migration_gate "gate not run: images not local (a dry-run never pulls); the real run checks it before the switch"
  elif ! compose_v "$TARGET" ps --status running --services 2>/dev/null | grep -qx pgdb; then
    GATE="not run: database not running"
    planned migration_gate "gate not run: database not running (first install, or stopped); the real run checks it before the switch"
  else
    run_step migration_gate step_migration_gate; rc=$?
    case $rc in
      0) GATE=passed ;;
      13) GATE=blocked; finish dry-run 13 "the migration gate would block this deploy (see step migration_gate); nothing changed" ;;
      *) GATE=error; finish dry-run 12 "the migration gate itself failed (see step migration_gate); nothing changed" ;;
    esac
  fi
  # The features gate, under the same conditions (it reads the database and the flags file, writes nothing).
  if ! images_present; then
    FGATE="not run: images not local"
    planned features_gate "features gate not run: images not local; the real run checks it before the switch"
  elif ! features_gate_supported; then
    FGATE="skipped: target image has no features gate"
    planned features_gate "skipped: $IMG_BACKEND has no io.edtech.features-gate label (an older release)"
  elif ! compose_v "$TARGET" ps --status running --services 2>/dev/null | grep -qx pgdb; then
    FGATE="not run: database not running"
    planned features_gate "features gate not run: database not running; the real run checks it before the switch"
  else
    run_step features_gate step_features_gate; rc=$?
    case $rc in
      0) FGATE=passed ;;
      15) FGATE=refused; finish dry-run 15 "the features gate would refuse this deploy (see step features_gate); nothing changed" ;;
      *) FGATE=error; finish dry-run 12 "the features gate itself failed (see step features_gate); nothing changed" ;;
    esac
  fi
  planned migrate "one-off $IMG_BACKEND: manage.py migrate"
  planned switch "docker compose up -d with PLATFORM_VERSION=$TARGET"
  planned verify "every container healthy, detailed /api/health/ reports $TARGET (timeout ${HEALTH_TIMEOUT}s)"
  planned rollback "on failure after the switch: up -d ${CURRENT:-<no previous version: human decides>}; never a DB restore"
  planned prune "after a healthy deploy: remove old tags of the 3 repositories, keep $TARGET${CURRENT:+ and $CURRENT}; never fatal"
  finish dry-run 0 "nothing kept"
fi

if [ "$CURRENT" = "$TARGET" ]; then
  VERIFY_VERSION=$TARGET
  if run_step verify step_verify; then
    PREVIOUS=$(read_state previous_version)
    finish unchanged 0 "$TARGET already deployed and healthy"
  fi
  PREVIOUS=$(read_state previous_version)   # unhealthy at the target: redeploy it; roll back to the one before
fi

run_step backup step_backup || finish aborted 10 "$STEP_OUT"
run_step images step_images || finish aborted 11 "$STEP_OUT"
run_step verify_images step_verify_images || finish aborted 11 "$STEP_OUT"
run_step features_trust step_features_trust || finish aborted 15 "$STEP_OUT (nothing changed)"
run_step dependencies step_dependencies || finish aborted 12 "$STEP_OUT"
run_step check_deploy step_check_deploy || finish aborted 12 "$STEP_OUT"
run_step migration_gate step_migration_gate; rc=$?
[ $rc -eq 0 ] || finish aborted "$rc" "$STEP_OUT"
if features_gate_supported; then
  run_step features_gate step_features_gate; rc=$?
  [ $rc -eq 0 ] || finish aborted "$rc" "$STEP_OUT (nothing changed)"
else
  step_line features_gate skipped "$(now_iso)" "$(now_iso)" 0 0 "$IMG_BACKEND has no io.edtech.features-gate label (an older release): skipped"
fi
run_step migrate step_migrate || finish aborted 14 "$STEP_OUT (nothing switched; database backup: $BACKUP_PATH)"

SWITCH_VERSION=$TARGET; VERIFY_VERSION=$TARGET
enter_critical
mark "$TARGET" "$PREVIOUS" "$BACKUP_PATH" switch || finish aborted 4 "cannot write $STATE_DIR/in_progress (nothing switched)"
if run_step switch step_switch && run_step verify step_verify; then
  record_state
  record_features_floor
  unmark
  printf '{"at":"%s","from":"%s","to":"%s","result":"deployed","backup":"%s"}\n' "$(now_iso)" "${PREVIOUS:-none}" "$TARGET" "$BACKUP_PATH" >> "$STATE_DIR/history.jsonl"
  # Image prune: last, and never fatal. Its own step line says "warning" when it fails; the exit code stays 0.
  prune_start=$(now_iso); prune_ms=$(now_ms)
  prune_out=$(step_prune 2>&1); prune_rc=$?
  step_line prune "$([ $prune_rc -eq 0 ] && echo ok || echo warning)" "$prune_start" "$(now_iso)" $(( $(now_ms) - prune_ms )) "$prune_rc" "$prune_out"
  if [ $prune_rc -ne 0 ]; then finish deployed 0 "deployed $TARGET (backup $BACKUP_PATH); warning: image prune failed, see step prune"; fi
  finish deployed 0 "deployed $TARGET (backup $BACKUP_PATH)"
fi

# Failed after the switch: back to the previous version. Never an automatic database restore.
if [ -z "$PREVIOUS" ] || [ "$PREVIOUS" = "$TARGET" ]; then
  printf '{"at":"%s","from":"none","to":"%s","result":"failed_no_rollback","backup":"%s"}\n' "$(now_iso)" "$TARGET" "$BACKUP_PATH" >> "$STATE_DIR/history.jsonl"
  unmark
  finish rollback_failed 21 "no previous version to roll back to: a human decides (database backup: $BACKUP_PATH)"
fi
SWITCH_VERSION=$PREVIOUS; VERIFY_VERSION=$PREVIOUS
mark "$TARGET" "$PREVIOUS" "$BACKUP_PATH" rollback
if run_step rollback step_switch && run_step rollback_verify step_verify; then
  printf '{"at":"%s","from":"%s","to":"%s","result":"rolled_back","backup":"%s"}\n' "$(now_iso)" "$PREVIOUS" "$TARGET" "$BACKUP_PATH" >> "$STATE_DIR/history.jsonl"
  unmark
  finish rolled_back 20 "$TARGET failed after the switch; rolled back to $PREVIOUS, healthy. Database not restored (backup: $BACKUP_PATH)"
fi
printf '{"at":"%s","from":"%s","to":"%s","result":"rollback_failed","backup":"%s"}\n' "$(now_iso)" "$PREVIOUS" "$TARGET" "$BACKUP_PATH" >> "$STATE_DIR/history.jsonl"
unmark
finish rollback_failed 21 "rollback to $PREVIOUS failed: a human decides. Database not restored (backup: $BACKUP_PATH)"
