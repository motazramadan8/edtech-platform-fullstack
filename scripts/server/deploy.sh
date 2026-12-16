#!/usr/bin/env bash
# deploy.sh <vX.Y.Z> [--dry-run] [--below-features-floor] [--allow-downgrade] : deploy one release on THIS server
# (docs/DEPLOY_SCRIPT.md).
#
# Installed root-owned by the control plane's bootstrap (scripts/server/edtech-ops-setup.sh) and run as root,
# via sudo, by the edtech-ops forced-command user. It is the ONLY thing the control plane runs on a server.
#
# Input:  exactly one argument, the version, matching ^v[0-9]+\.[0-9]+\.[0-9]+$, optionally followed by
#         --dry-run, --below-features-floor and/or --allow-downgrade (the last two ROOT SHELL ONLY: refused when run
#         through sudo by edtech-ops; the dispatcher never passes them). Nothing else is accepted. Server-specific values come from the root-owned config file
#         /etc/edtech/deploy.conf (APP_DIR, BACKUP_DIR, HEALTH_TIMEOUT, REPORTING_AGENT) and the app's .env, never from the caller.
# Reporting agent (control-plane observability §8.1 A5): REPORTING_AGENT=on in deploy.conf adds
#         $APP_DIR/docker-compose.agent.yml to every compose command, so the agent is deployed, switched and rolled
#         back with the stack. Absent or off (the default): every command is exactly as before. Turned on and off by
#         scripts/server/observability-setup.sh, never by the control plane.
# Stdin:  line 1, the registry token (may be empty when no pull is needed). With no release key pinned
#         (/etc/edtech/release_signers absent) that is all: it is read only when an image is missing locally.
#         With the key pinned (P10), the signed release follows, length-prefixed (docs/DEPLOY_SCRIPT.md "Stdin"):
#           <decimal byte length of release.json>\n <exactly that many bytes of release.json>
#           <decimal byte length of release.json.sig>\n <exactly that many bytes: the armored SSH signature>
#         The token is never written to disk, never in argv, env, logs or output: `docker login --password-stdin`
#         stores it in a throwaway DOCKER_CONFIG directory in RAM (/dev/shm), removed with `docker logout` right
#         after the pull and again by the EXIT trap, whatever happens.
# Signed releases (P10): with /etc/edtech/release_signers present, the requested release must come with release.json
#         signed by the pinned key (`ssh-keygen -Y verify`, identity edtech-release, namespace edtech-release-v1),
#         for exactly the requested version and listing this server's client; the 3 images are then pulled and
#         checked BY THE DIGESTS it lists. A missing, bad or mismatched signature is refused (exit 4); there is no
#         override. With the file absent (the transition, before the key is pinned) the release is deployed as
#         before, with a WARNING in the preflight output and syslog. The preflight line says which:
#         "release_signature": not_checked | not_pinned | verified | not_provided (a dry-run only) | refused.
# Downgrades (P5): a requested target older than .deploy/current_version is refused in preflight (exit 4; also as a
#         dry-run). The same version is allowed. --allow-downgrade overrides it from the root shell only (audited in
#         deploy-log.jsonl and syslog); deploy.sh's own rollbacks and recoveries never check it.
# Output: one JSON line per step on stdout: {"step","status","start","end","duration_ms","exit_code","output"},
#         the preflight line also "deploy_sh_sha256" and "compose_sha256" (P4) and "release_signature" (P10), then {"step":"result",...}. The same lines are appended to $APP_DIR/.deploy/deploy-log.jsonl.
# Exit:   0 deployed / already at that version / dry-run ok   2 bad arguments   3 another deploy is running
#         4 preflight failed (incl. Docker Compose < 2.17.0, PLATFORM_VERSION set in .env, a target below the
#           features floor without --below-features-floor, a target older than the running version without
#           --allow-downgrade, a missing/bad/mismatched signed release.json while the release key is pinned)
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
# Same version, new signed images (GAP 8b): with the release key pinned, a signed release.json for the version already
# recorded whose frontend/dashboard digests differ from the running images (a verified single-client rebuild) is not a
# no-op: the images are pulled by digest, only the changed services are recreated and health-checked, and the result is
# "updated_images" with "changed_services"; on failure they go back to the images they ran before (exit 20 / 21). A
# signed backend other than the running one is refused (exit 11, nothing changed). The dry-run reports the same plan.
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
readonly RELEASE_SIGNERS=/etc/edtech/release_signers   # allowed_signers, root 0644, from edtech-ops-setup.sh (P10)
readonly RELEASE_IDENTITY=edtech-release RELEASE_NAMESPACE=edtech-release-v1
readonly RELEASE_MAX=1048576 SIG_MAX=16384   # byte limits of the framed release.json and its signature
OUT_MAX=1500

# ── arguments ────────────────────────────────────────────────────────────────────────────────────────────────
usage() {
  printf '{"step":"arguments","status":"failed","exit_code":2,"output":"usage: deploy.sh vX.Y.Z [--dry-run] [--below-features-floor] [--allow-downgrade] (the last two: root shell only)"}\n'
  exit 2
}
[ $# -ge 1 ] && [ $# -le 4 ] || usage
TARGET=$1
DRY_RUN=0
BELOW_FLOOR=0
ALLOW_DOWNGRADE=0
shift
for arg in "$@"; do
  case $arg in
    --dry-run) [ $DRY_RUN -eq 0 ] || usage; DRY_RUN=1 ;;
    --below-features-floor) [ $BELOW_FLOOR -eq 0 ] || usage; BELOW_FLOOR=1 ;;
    --allow-downgrade) [ $ALLOW_DOWNGRADE -eq 0 ] || usage; ALLOW_DOWNGRADE=1 ;;
    *) usage ;;
  esac
done
[[ $TARGET =~ $VERSION_RE ]] && [ ${#TARGET} -le 32 ] || usage
# Root shell only: never through the automation user's sudo rule (the dispatcher never passes them either).
if [ $((BELOW_FLOOR + ALLOW_DOWNGRADE)) -gt 0 ] && [ "${SUDO_USER:-}" = edtech-ops ]; then usage; fi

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
FRESH=false  # "fresh" on every result line: true only when preflight passed and found nothing ever deployed (fresh_server)
CHANGED_JSON=""   # same-version image update only: "changed_services" on the result line, a JSON array
GATE=""   # dry-run only: what the migration gate said (passed, blocked, error, or why it was not run)
FGATE=""  # dry-run only: what the features gate said (passed, refused, error, skipped, or why it was not run)
finish() {  # finish <status> <exit code> [message]
  emit "{\"step\":\"result\",\"status\":\"$1\",\"version\":\"$TARGET\",\"previous\":\"${PREVIOUS:-none}\",\"exit_code\":$2,\"dry_run\":$([ $DRY_RUN -eq 1 ] && echo true || echo false),\"fresh\":$FRESH${CHANGED_JSON:+,\"changed_services\":$CHANGED_JSON}${GATE:+,\"gate\":$(json_str "$GATE")}${FGATE:+,\"features_gate\":$(json_str "$FGATE")},\"output\":$(json_str "${3:-}")}"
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
RDIR=""   # the framed release.json and its signature, in RAM, removed after the check and by the EXIT trap
on_exit() {
  local rc=$?
  if [ -n "$RDIR" ]; then rm -rf -- "$RDIR"; fi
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

# ── signed release.json (P10; docs/DEPLOY_SCRIPT.md "Signed releases") ──────────────────────────────────────
OVERRIDES=""      # root-shell overrides actually used (audited: an `override` line in deploy-log.jsonl and syslog)
SIGNED=0          # 1 once a signed release.json for this target and client is verified: images by digest
STDIN_READ=0      # 1 once preflight read the token line (the frame), so step_images does not read stdin again
DIG_BACKEND=""; DIG_FRONTEND=""; DIG_DASHBOARD=""
REF_BACKEND=""; REF_FRONTEND=""; REF_DASHBOARD=""
set_token() {  # set_token <line> : the registry token, only when it looks like one (else empty: never redacted)
  if [[ $1 =~ ^[A-Za-z0-9._~+/=:-]{8,4096}$ ]]; then REGISTRY_TOKEN=$1; else REGISTRY_TOKEN=""; fi
}
read_part() {  # read_part <what> <max> <file> : a length line, then exactly that many bytes into <file>
  local what=$1 max=$2 file=$3 len got
  # At most 9 characters: a longer line (a mis-framed token, say) is never read whole, and is never echoed: the
  # message reports only how many characters the line had.
  if ! IFS= read -r -n 9 -t 30 len; then
    [ -z "$len" ] && return 1
    echo "malformed stdin: the $what length line is not terminated by a newline"; return 2
  fi
  if ! [[ $len =~ ^[1-9][0-9]{0,6}$ ]] || [ "$len" -gt "$max" ]; then
    echo "malformed stdin: the $what length line must be a decimal byte count from 1 to $max (no sign, no leading zero, no space, no CR); got a line of ${#len}$([ ${#len} -ge 9 ] && echo ' or more') characters"
    return 2
  fi
  timeout 30 head -c "$len" > "$file" || true
  got=$(stat -c %s "$file" 2>/dev/null || echo 0)
  [ "$got" = "$len" ] || { echo "malformed stdin: $what announced $len bytes, stdin ended after $got"; return 2; }
}
read_frame() {  # stdin: token line, release.json part, signature part. 0 read, 1 no release.json at all, 2 malformed
  local line rc
  STDIN_READ=1
  [ -t 0 ] && return 1   # a terminal (root shell typing): nothing is piped
  if ! IFS= read -r -n 4100 -t 30 line; then set_token "$line"; return 1; fi
  set_token "$line"
  read_part release.json "$RELEASE_MAX" "$RDIR/release.json"; rc=$?
  [ $rc -eq 0 ] || return $rc
  read_part release.json.sig "$SIG_MAX" "$RDIR/release.json.sig"; rc=$?
  if [ $rc -eq 1 ]; then echo "no signature: stdin ended after release.json (the signature part is missing)"; return 2; fi
  [ $rc -eq 0 ] || return $rc
  head -n 1 "$RDIR/release.json.sig" | grep -qx -- '-----BEGIN SSH SIGNATURE-----' \
    && grep -qx -- '-----END SSH SIGNATURE-----' "$RDIR/release.json.sig" \
    || { echo "malformed stdin: the signature part is not an armored SSH signature (-----BEGIN SSH SIGNATURE----- ... -----END SSH SIGNATURE-----)"; return 2; }
}
# release_flatten <file> : one "path<TAB>raw value" line per scalar of a JSON document (strings keep their quotes;
# object keys joined with ".", array items as [i]); exit 1 when it is not one well-formed JSON value. Only ever run on
# a release.json whose signature was verified (it was written by the release workflow's scripts/release.py).
release_flatten() {
  awk '
  function ws() { while (pos <= n && index(" \t\r\n", substr(s, pos, 1)) > 0) pos++ }
  function str(   start, c) {
    start = pos; pos++
    while (pos <= n) {
      c = substr(s, pos, 1)
      if (c == "\\") { pos += 2; continue }
      pos++
      if (c == "\"") return substr(s, start, pos - start)
    }
    bad = 1; return ""
  }
  function val(path,   c, k, i, start) {
    if (bad) return
    ws(); c = substr(s, pos, 1)
    if (c == "{") {
      pos++; ws()
      if (substr(s, pos, 1) == "}") { pos++; return }
      while (!bad) {
        ws(); if (substr(s, pos, 1) != "\"") { bad = 1; return }
        k = str(); k = substr(k, 2, length(k) - 2)
        ws(); if (substr(s, pos, 1) != ":") { bad = 1; return }
        pos++
        val(path == "" ? k : path "." k)
        ws(); c = substr(s, pos, 1); pos++
        if (c == "}") return
        if (c != ",") { bad = 1; return }
      }
      return
    }
    if (c == "[") {
      pos++; ws(); i = 0
      if (substr(s, pos, 1) == "]") { pos++; return }
      while (!bad) {
        val(path "[" i "]"); i++
        ws(); c = substr(s, pos, 1); pos++
        if (c == "]") return
        if (c != ",") { bad = 1; return }
      }
      return
    }
    if (c == "\"") { k = str(); if (!bad) print path "\t" k; return }
    start = pos
    while (pos <= n && index(",]} \t\r\n", substr(s, pos, 1)) == 0) pos++
    if (pos == start) { bad = 1; return }
    print path "\t" substr(s, start, pos - start)
  }
  { s = s $0 "\n" }
  END { n = length(s); pos = 1; bad = 0; val(""); ws(); if (bad || pos <= n) exit 1 }
  ' "$1"
}
release_get() {  # release_get <path> : its raw value, only when exactly one line has that path
  awk -F '\t' -v k="$1" '$1 == k { v = $2; c++ } END { if (c != 1) exit 1; print v }' "$RDIR/flat"
}
release_check() {  # end of preflight: 0 = go on (verified, not pinned, or a dry-run without the file), 4 = refused
  local out rc v shm=/dev/shm
  if [ ! -e "$RELEASE_SIGNERS" ] && [ ! -L "$RELEASE_SIGNERS" ]; then
    RELEASE_SIGNATURE=not_pinned
    echo "WARNING: unsigned release (no release key pinned: $RELEASE_SIGNERS is absent); images are checked by their labels only"
    logger -t edtech-deploy -p auth.warning -- "WARNING: unsigned release $TARGET (no release key pinned)" 2>/dev/null || true
    return 0
  fi
  RELEASE_SIGNATURE=refused
  if [ -L "$RELEASE_SIGNERS" ] || [ ! -f "$RELEASE_SIGNERS" ] || [ "$(stat -c %u "$RELEASE_SIGNERS")" != 0 ] \
     || [ $(( 8#$(stat -c %a "$RELEASE_SIGNERS") & 8#022 )) -ne 0 ]; then
    echo "$RELEASE_SIGNERS exists but is not a root-owned regular file without group/other write: refused (re-run edtech-ops-setup.sh)"
    return 4
  fi
  command -v ssh-keygen > /dev/null || { echo "ssh-keygen not available: cannot verify the signed release.json"; return 4; }
  [ -d "$shm" ] && [ -w "$shm" ] || shm=/run
  RDIR=$(mktemp -d "$shm/edtech-release.XXXXXX") || { echo "cannot create a temporary directory"; return 4; }
  read_frame; rc=$?
  if [ $rc -eq 1 ]; then
    if [ $DRY_RUN -eq 1 ]; then
      RELEASE_SIGNATURE=not_provided
      echo "release key pinned: no signed release.json on stdin for this dry-run; the real run refuses without one"
      return 0
    fi
    echo "release key pinned ($RELEASE_SIGNERS) and no signed release.json on stdin (only the registry token line, or nothing): refused. stdin must carry the token line, then the length-prefixed release.json and release.json.sig (docs/DEPLOY_SCRIPT.md \"Stdin\")"
    return 4
  fi
  [ $rc -eq 0 ] || { echo "refused: stdin must carry the token line, then the length-prefixed release.json and release.json.sig"; return 4; }
  if ! out=$(ssh-keygen -Y verify -f "$RELEASE_SIGNERS" -I "$RELEASE_IDENTITY" -n "$RELEASE_NAMESPACE" \
               -s "$RDIR/release.json.sig" < "$RDIR/release.json" 2>&1); then
    echo "release.json signature NOT valid for identity $RELEASE_IDENTITY, namespace $RELEASE_NAMESPACE and the pinned key: refused ($out)"
    return 4
  fi
  echo "$out"
  release_flatten "$RDIR/release.json" > "$RDIR/flat" || { echo "release.json is signed but not well-formed JSON: refused"; return 4; }
  v=$(release_get schema); [ "$v" = 1 ] || { echo "release.json schema is '$v', not 1: refused"; return 4; }
  v=$(release_get version); [ "$v" = "\"$TARGET\"" ] || { echo "release.json is for version ${v:-<none>}, not the requested $TARGET: refused"; return 4; }
  v=$(release_get stable); [ "$v" = true ] || { echo "release.json is not a stable release: refused"; return 4; }
  release_get "images.clients.$CLIENT_SLUG.frontend.digest" > /dev/null \
    || { echo "release.json does not list this server's client '$CLIENT_SLUG' (images.clients): refused"; return 4; }
  local app key name dig
  for app in backend frontend dashboard; do
    if [ $app = backend ]; then key=images.backend; name=edtech-backend
    else key=images.clients.$CLIENT_SLUG.$app; name=edtech-$app-$CLIENT_SLUG; fi
    dig=$(release_get "$key.digest"); dig=${dig#\"}; dig=${dig%\"}
    [[ $dig =~ ^sha256:[0-9a-f]{64}$ ]] || { echo "release.json: $key.digest is not sha256:<64 hex>: refused"; return 4; }
    v=$(release_get "$key.image"); v=${v#\"}; v=${v%\"}
    [ "${v##*/}" = "$name" ] || { echo "release.json: $key.image '$v' is not a $name repository: refused"; return 4; }
    case $app in
      backend) DIG_BACKEND=$dig; REF_BACKEND=$REGISTRY_HOST/$name@$dig ;;
      frontend) DIG_FRONTEND=$dig; REF_FRONTEND=$REGISTRY_HOST/$name@$dig ;;
      dashboard) DIG_DASHBOARD=$dig; REF_DASHBOARD=$REGISTRY_HOST/$name@$dig ;;
    esac
  done
  rm -rf -- "$RDIR"; RDIR=""
  SIGNED=1; RELEASE_SIGNATURE=verified
  echo "signed release.json verified: version $TARGET, client $CLIENT_SLUG listed; images by digest: backend $DIG_BACKEND, frontend $DIG_FRONTEND, dashboard $DIG_DASHBOARD"
}
image_id() { docker image inspect -f '{{ .Id }}' "$1" 2>/dev/null; }
digests_local() { [ -n "$(image_id "$REF_BACKEND")" ] && [ -n "$(image_id "$REF_FRONTEND")" ] && [ -n "$(image_id "$REF_DASHBOARD")" ]; }
digests_tagged() {  # the target's 3 version tags point at the signed digests (verify_images tags them)
  [ "$(image_id "$REF_BACKEND")" = "$(image_id "$IMG_BACKEND")" ] && [ "$(image_id "$REF_FRONTEND")" = "$(image_id "$IMG_FRONTEND")" ] \
    && [ "$(image_id "$REF_DASHBOARD")" = "$(image_id "$IMG_DASHBOARD")" ]
}

# ── steps ────────────────────────────────────────────────────────────────────────────────────────────────────
CURRENT=""
# P4: the preflight line carries "deploy_sh_sha256" (this script, the file bash is running: the path sudo checked
# against the sudoers digest) and "compose_sha256" ($APP_DIR/docker-compose.prod.yml, the file every compose
# command uses). Each is 64 lowercase hex characters, or "" when it could not be read (a preflight that failed
# before the file was found). Set first, so a failed preflight still reports what it could hash.
sha256_of() { local h; h=$(sha256sum < "$1" 2>/dev/null) && h=${h%% *} && [[ $h =~ ^[0-9a-f]{64}$ ]] && printf '%s' "$h"; }
DEPLOY_SH_SHA256=""; COMPOSE_SHA256=""
# P10: "release_signature" on the preflight line: not_checked (preflight stopped before it), not_pinned (no release key
# on this server: unsigned, WARNING), verified, not_provided (a dry-run with no signed release.json on stdin while the
# key is pinned; the real run refuses), refused (the key is pinned and the signed release is missing, bad or wrong).
RELEASE_SIGNATURE=not_checked
preflight_hashes() { STEP_EXTRA=",\"deploy_sh_sha256\":\"$DEPLOY_SH_SHA256\",\"compose_sha256\":\"$COMPOSE_SHA256\",\"release_signature\":\"$RELEASE_SIGNATURE\""; }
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
  # read_state keeps only v, digits and dots: a non-empty file with none of them reads as "" (no release). Corrupt too.
  if [ -z "$CURRENT" ] && [ -s "$STATE_DIR/current_version" ]; then echo "state file current_version is corrupt"; return 4; fi
  # The features floor checks only the requested target (never deploy.sh's own rollback or recovery).
  local floor; floor=$(read_state features_floor)
  [[ -z $floor || $floor =~ $VERSION_RE ]] || { echo "state file features_floor is corrupt"; return 4; }
  # Same as current_version: a non-empty file that strips to "" is corrupt, not "no floor" (it would lift the guard).
  if [ -z "$floor" ] && [ -s "$STATE_DIR/features_floor" ]; then echo "state file features_floor is corrupt"; return 4; fi
  if [ -n "$floor" ] && version_lt "$TARGET" "$floor"; then
    if [ $BELOW_FLOOR -eq 0 ]; then
      echo "$TARGET is below the features floor $floor: releases before $floor run every module without a signed key. Refused; the owner may override from the root shell with --below-features-floor"
      return 4
    fi
    echo "warning: $TARGET is below the features floor $floor (--below-features-floor given from the root shell)"
    OVERRIDES="${OVERRIDES:+$OVERRIDES; }--below-features-floor: $TARGET is below the features floor $floor"
  fi
  # P5: never older than the running version (also stops the replay of an older signed release.json). The same
  # version is allowed (a re-run). deploy.sh's own rollback and recovery never pass here.
  if [ -n "$CURRENT" ] && version_lt "$TARGET" "$CURRENT"; then
    if [ $ALLOW_DOWNGRADE -eq 0 ]; then
      echo "$TARGET is older than the running version $CURRENT (.deploy/current_version): a downgrade is refused. Deploy $CURRENT or a newer release; the owner may override from the root shell with --allow-downgrade"
      return 4
    fi
    echo "warning: $TARGET is older than the running version $CURRENT (--allow-downgrade given from the root shell)"
    OVERRIDES="${OVERRIDES:+$OVERRIDES; }--allow-downgrade: $TARGET is older than the running version $CURRENT"
  fi
  release_check; local rc=$?
  preflight_hashes
  [ $rc -eq 0 ] || return 4
  fresh_server && FRESH=true
  echo "app=$APP_DIR client=$CLIENT_SLUG registry=$REGISTRY_HOST current=${CURRENT:-none} target=$TARGET${floor:+ features_floor=$floor} release_signature=$RELEASE_SIGNATURE fresh=$FRESH"
}

# "fresh" (docs/DEPLOY_SCRIPT.md, "fresh on the result line"; the control panel's fresh-server signal): nothing was
# ever deployed here. Read-only, in preflight, before a real run writes any state. True only when ALL hold: no
# .deploy/current_version, no .deploy/in_progress, no .deploy/history.jsonl line (every finished or failed switch
# writes one), and no container (running, stopped or created) of this compose project. `previous` is not this signal.
fresh_server() {
  [ ! -e "$STATE_DIR/current_version" ] && [ ! -e "$STATE_DIR/in_progress" ] || return 1
  ! grep -q '[^[:space:]]' "$STATE_DIR/history.jsonl" 2>/dev/null || return 1
  local ids; ids=$(compose_v "$TARGET" ps -a -q 2>/dev/null) || return 1
  [ -z "$ids" ]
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

# images_present: the target's images are ready to run. Signed (P10): the 3 signed digests are local AND the version
# tags point at them; unsigned: the 3 version tags exist.
images_present() {
  if [ $SIGNED -eq 1 ]; then digests_local && digests_tagged
  else docker image inspect "$IMG_BACKEND" "$IMG_FRONTEND" "$IMG_DASHBOARD" > /dev/null 2>&1; fi
}
step_images() {
  if [ $SIGNED -eq 1 ] && digests_local; then
    echo "all 3 images present locally by their signed digests: no registry login"
    return 0
  fi
  if [ $SIGNED -eq 0 ] && images_present; then
    echo "all 3 images present locally (loaded): no registry login"
    return 0
  fi
  if [ $STDIN_READ -eq 0 ]; then
    local line=""
    IFS= read -r -n 4100 -t 30 line || true
    set_token "$line"
  fi
  if [ -z "$REGISTRY_TOKEN" ]; then
    echo "images missing locally and no valid registry token on stdin"
    return 11
  fi
  local shm=/dev/shm; [ -d "$shm" ] && [ -w "$shm" ] || shm=/run
  DOCKER_CFG=$(mktemp -d "$shm/edtech-deploy.XXXXXX") && chmod 700 "$DOCKER_CFG" || return 11
  if ! printf '%s' "$REGISTRY_TOKEN" | docker --config "$DOCKER_CFG" login "$LOGIN_HOST" -u "$REGISTRY_USER" --password-stdin 2>&1; then
    echo "registry login failed"; registry_logout; echo "logged out; credential directory removed"; return 11
  fi
  local img rc=0 imgs=("$IMG_BACKEND" "$IMG_FRONTEND" "$IMG_DASHBOARD")
  [ $SIGNED -eq 1 ] && imgs=("$REF_BACKEND" "$REF_FRONTEND" "$REF_DASHBOARD")   # by digest: never the tag
  for img in "${imgs[@]}"; do
    docker --config "$DOCKER_CFG" pull -q "$img" 2>&1 || { echo "pull failed: $img"; rc=11; break; }
  done
  registry_logout
  echo "logged out; credential directory removed"
  return $rc
}

# Signed (P10): the labels are read from the images BY DIGEST, and only then are the version tags (which compose, the
# health check and the prune use) pointed at exactly those images; a tag pulled or loaded earlier is replaced.
step_verify_images() {
  local img v b=$IMG_BACKEND f=$IMG_FRONTEND d=$IMG_DASHBOARD
  [ $SIGNED -eq 1 ] && { b=$REF_BACKEND; f=$REF_FRONTEND; d=$REF_DASHBOARD; }
  for img in "$b" "$f" "$d"; do
    v=$(docker image inspect -f '{{ index .Config.Labels "org.opencontainers.image.version" }}' "$img" 2>/dev/null) \
      || { echo "missing image $img"; return 11; }
    [ "$v" = "$TARGET" ] || { echo "$img: label version '$v' is not $TARGET"; return 11; }
  done
  for img in "$f" "$d"; do
    v=$(docker image inspect -f '{{ index .Config.Labels "io.edtech.client" }}' "$img")
    [ "$v" = "$CLIENT_SLUG" ] || { echo "$img: built for client '$v', not $CLIENT_SLUG"; return 11; }
    if [ -n "$PUBLIC_API_URL" ]; then
      v=$(docker image inspect -f '{{ index .Config.Labels "io.edtech.api-origin" }}' "$img")
      [ "$v" = "$PUBLIC_API_URL" ] || { echo "$img: API origin '$v' differs from PUBLIC_API_URL in .env"; return 11; }
    fi
  done
  if [ $SIGNED -eq 1 ]; then
    local pair ref tag
    for pair in "$b $IMG_BACKEND" "$f $IMG_FRONTEND" "$d $IMG_DASHBOARD"; do
      ref=${pair% *}; tag=${pair#* }
      docker tag "$ref" "$tag" || { echo "cannot tag $ref as $tag"; return 11; }
      [ -n "$(image_id "$ref")" ] && [ "$(image_id "$ref")" = "$(image_id "$tag")" ] || { echo "$tag does not point at $ref"; return 11; }
      echo "$tag -> $ref (signed digest)"
    done
  fi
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
  local rb=$REGISTRY_HOST/edtech-backend:$v rf=$REGISTRY_HOST/edtech-frontend-$CLIENT_SLUG:$v rd=$REGISTRY_HOST/edtech-dashboard-$CLIENT_SLUG:$v
  if [ $SIGNED -eq 1 ] && [ "$v" = "$TARGET" ]; then rb=$REF_BACKEND; rf=$REF_FRONTEND; rd=$REF_DASHBOARD; fi   # the signed images
  if [ -n "$WANT_IDS" ]; then   # the same-version image update: the images running before it (or restored)
    read -r want_backend want_frontend want_dashboard <<< "$WANT_IDS"
  else
    want_backend=$(docker image inspect -f '{{ .Id }}' "$rb") || { echo "image for $v missing"; return 1; }
    want_frontend=$(docker image inspect -f '{{ .Id }}' "$rf") || return 1
    want_dashboard=$(docker image inspect -f '{{ .Id }}' "$rd") || return 1
  fi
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
WANT_IDS=""   # "<backend> <frontend> <dashboard>" image IDs wait_healthy expects instead of the version's images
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

# ── same version, new signed images (GAP 8b; docs/DEPLOY_SCRIPT.md "Same version, new signed images") ─────────
# A signed release.json for the version already recorded may list other frontend/dashboard digests than the images
# running: a verified single-client rebuild the owner accepted. Signed runs only (SIGNED=1): the digests are the
# reference. The backend never changes this way (a release's backend is fixed by its version): refused if it differs.
RUN_BACKEND=""; RUN_FRONTEND=""; RUN_DASHBOARD=""   # image IDs of the running containers
CHANGED=""          # frontend and/or dashboard: their running image is not the signed one (space-separated)
BACKEND_SIGNED=""   # same | differs | not_local : the signed backend image against the running one
svc_image() {  # svc_image <service> : the image ID of the service's running containers ("" when none, or mixed)
  local ids id img out=""
  ids=$(compose_v "$TARGET" ps -q "$1" 2>/dev/null) || return 0
  for id in $ids; do
    img=$(docker inspect -f '{{ .Image }}' "$id" 2>/dev/null) || return 0
    if [ -n "$out" ] && [ "$out" != "$img" ]; then return 0; fi
    out=$img
  done
  printf '%s' "$out"
}
drift_classify() {  # from the local images (never a pull): BACKEND_SIGNED and CHANGED
  local id; id=$(image_id "$REF_BACKEND")
  if [ -z "$id" ]; then BACKEND_SIGNED=not_local; elif [ "$id" = "$RUN_BACKEND" ]; then BACKEND_SIGNED=same; else BACKEND_SIGNED=differs; fi
  CHANGED=""
  [ "$(image_id "$REF_FRONTEND")" = "$RUN_FRONTEND" ] || CHANGED=frontend
  [ "$(image_id "$REF_DASHBOARD")" = "$RUN_DASHBOARD" ] || CHANGED="${CHANGED:+$CHANGED }dashboard"
}
signed_tags_ok() {  # signed_tags_ok <before what> : the version tags still point at the signed digests (P10)
  [ $SIGNED -eq 0 ] || digests_tagged \
    || finish aborted 11 "the $TARGET tags no longer point at the signed digests before $1: refused (nothing switched)"
}
changed_json() { local s out=""; for s in $CHANGED; do out="${out:+$out,}\"$s\""; done; printf '[%s]' "$out"; }
# image_drift: every app service runs (django and worker on one image), and the signed images are not all of them.
# A stack that is not running whole is not this case: the normal re-deploy of the version repairs it.
image_drift() {
  local w
  RUN_BACKEND=$(svc_image django); w=$(svc_image worker)
  RUN_FRONTEND=$(svc_image frontend); RUN_DASHBOARD=$(svc_image dashboard)
  [ -n "$RUN_BACKEND" ] && [ "$w" = "$RUN_BACKEND" ] && [ -n "$RUN_FRONTEND" ] && [ -n "$RUN_DASHBOARD" ] || return 1
  drift_classify
  [ "$BACKEND_SIGNED" != same ] || [ -n "$CHANGED" ]
}
step_same_version_check() {  # after the pull: the backend must be the running one; says what changes
  drift_classify
  if [ "$BACKEND_SIGNED" != same ]; then
    echo "the signed release.json for $TARGET lists backend $DIG_BACKEND, not the backend image running ($RUN_BACKEND): a release of the same version may change only the frontend and dashboard images. Refused"
    return 11
  fi
  echo "backend unchanged ($RUN_BACKEND); frontend: $RUN_FRONTEND -> $(image_id "$REF_FRONTEND"); dashboard: $RUN_DASHBOARD -> $(image_id "$REF_DASHBOARD"); recreate: ${CHANGED:-nothing}"
}
step_update_images() {  # $CHANGED only, on the version tags verify_images pointed at the signed digests
  # shellcheck disable=SC2086  # one word per service, on purpose
  compose_v "$TARGET" up -d --no-deps --no-build --pull never $CHANGED < /dev/null
}
OLD_FRONTEND=""; OLD_DASHBOARD=""
step_restore_images() {  # the version tags back on the images that ran before, then those services recreated again
  docker tag "$OLD_FRONTEND" "$IMG_FRONTEND" && docker tag "$OLD_DASHBOARD" "$IMG_DASHBOARD" \
    || { echo "cannot point the $TARGET tags back at the previous images"; return 1; }
  # shellcheck disable=SC2086
  compose_v "$TARGET" up -d --no-deps --no-build --pull never $CHANGED < /dev/null
}
same_version_history() {  # same_version_history <result>
  printf '{"at":"%s","from":"%s","to":"%s","result":"%s","services":%s,"backup":""}\n' "$(now_iso)" "$TARGET" "$TARGET" "$1" "$(changed_json)" >> "$STATE_DIR/history.jsonl"
}
same_version_update() {  # the real run, after the running stack was found healthy; always finishes
  run_step images step_images || finish aborted 11 "$STEP_OUT"
  run_step same_version_check step_same_version_check || finish aborted 11 "$STEP_OUT (nothing changed)"
  run_step verify_images step_verify_images || finish aborted 11 "$STEP_OUT"
  if [ -z "$CHANGED" ]; then
    finish unchanged 0 "$TARGET already deployed and healthy; its running images are the signed ones"
  fi
  CHANGED_JSON=$(changed_json)
  OLD_FRONTEND=$RUN_FRONTEND; OLD_DASHBOARD=$RUN_DASHBOARD
  enter_critical
  signed_tags_ok "the switch"
  VERIFY_VERSION=$TARGET; WANT_IDS=""
  if run_step update_images step_update_images && run_step verify step_verify; then
    same_version_history updated_images
    finish updated_images 0 "updated $CHANGED of $TARGET to the signed images (backend, database and state unchanged)"
  fi
  WANT_IDS="$RUN_BACKEND $OLD_FRONTEND $OLD_DASHBOARD"
  if run_step rollback step_restore_images && run_step rollback_verify step_verify; then
    same_version_history rolled_back
    finish rolled_back 20 "the new $CHANGED images of $TARGET failed; back on the images that ran before, healthy. Nothing else changed"
  fi
  same_version_history rollback_failed
  finish rollback_failed 21 "the new $CHANGED images of $TARGET failed and restoring the previous images failed: a human decides"
}

# ── main ─────────────────────────────────────────────────────────────────────────────────────────────────────
if ! run_step preflight step_preflight; then finish aborted 4 "$STEP_OUT"; fi
if [ $DRY_RUN -eq 0 ]; then   # a dry run keeps nothing: no state directory, no log line (only a removed one-off gate container)
  mkdir -p "$STATE_DIR" && chmod 700 "$STATE_DIR" || finish aborted 4 "cannot create $STATE_DIR"
  LOG_FILE=$STATE_DIR/deploy-log.jsonl
fi
# Root-shell overrides that were needed (--below-features-floor, --allow-downgrade): one `override` line, written to
# deploy-log.jsonl (a real run) and stdout, and to syslog. Never possible through edtech-ops (argument check above).
if [ -n "$OVERRIDES" ]; then
  step_line override warning "$(now_iso)" "$(now_iso)" 0 0 "root-shell override by ${SUDO_USER:-root} (uid $(id -u)$([ $DRY_RUN -eq 1 ] && echo ', dry-run')): $OVERRIDES"
  logger -t edtech-deploy -p auth.warning -- "root-shell override for $TARGET$([ $DRY_RUN -eq 1 ] && echo ' (dry-run)'): $OVERRIDES" 2>/dev/null || true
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
  # P5 again: the recovery may have recorded a version newer than the requested target (preflight compared the target
  # with the version recorded before the recovery).
  if [ -n "$CURRENT" ] && version_lt "$TARGET" "$CURRENT"; then
    if [ $ALLOW_DOWNGRADE -eq 0 ]; then
      step_line downgrade failed "$(now_iso)" "$(now_iso)" 0 4 "after finishing the interrupted deploy of $R_TARGET, $TARGET is older than the running version $CURRENT: a downgrade is refused"
      PREVIOUS=$CURRENT
      finish aborted 4 "$TARGET is older than the running version $CURRENT (recorded by the recovery of $R_TARGET): a downgrade is refused; nothing else changed"
    fi
    step_line override warning "$(now_iso)" "$(now_iso)" 0 0 "root-shell override by ${SUDO_USER:-root} (uid $(id -u)): --allow-downgrade: $TARGET is older than the running version $CURRENT (after the recovery of $R_TARGET)"
    logger -t edtech-deploy -p auth.warning -- "root-shell override for $TARGET: --allow-downgrade after the recovery of $R_TARGET" 2>/dev/null || true
  fi
fi
# Contract (docs/DEPLOY_SCRIPT.md, "previous on the result line"): PREVIOUS is set here, after preflight, the lock and
# the recovery and before the dry-run branch, so a dry-run's result line with exit_code 0 carries current_version, or
# "none" when there is none. "none" is NOT the fresh-server signal ("fresh" is). Runs that stop earlier print "none".
PREVIOUS=$CURRENT

if [ $DRY_RUN -eq 1 ]; then
  [ -n "$R_TARGET" ] && planned recover "unfinished deploy of $R_TARGET (phase $R_PHASE): a real run first verifies it, or rolls back to ${R_PREVIOUS:-<no previous version: human decides>}, before anything else"
  if [ $SIGNED -eq 1 ]; then
    if images_present; then planned images "all 3 images present locally by their signed digests: no registry login, no pull"
    elif digests_local; then planned images "all 3 signed digests present locally: no registry login; verify_images points the $TARGET tags at them"
    else planned images "not all present by their signed digests: would login to $LOGIN_HOST with the token line, pull by digest, logout"; fi
  elif images_present; then planned images "all 3 images present locally: no registry login, no pull"
  else planned images "missing locally: would read the registry token from stdin, login to $LOGIN_HOST, pull, logout"; fi
  [ "$RELEASE_SIGNATURE" = not_provided ] && planned release_signature "release key pinned: the real run needs the signed release.json on stdin and refuses without it"
  if [ "$CURRENT" = "$TARGET" ] && [ $SIGNED -eq 1 ] && image_drift; then   # same version, new signed images
    CHANGED_JSON=$(changed_json)
    if [ "$BACKEND_SIGNED" = differs ]; then
      step_line same_version_check failed "$(now_iso)" "$(now_iso)" 0 11 "the signed release.json for $TARGET lists backend $DIG_BACKEND, not the backend image running: a release of the same version may change only the frontend and dashboard images"
      finish dry-run 11 "the real run would refuse this release (see step same_version_check); nothing changed"
    fi
    planned verify "first, the running $TARGET stack must be healthy (else the normal re-deploy of $TARGET runs instead)"
    planned same_version_check "$([ "$BACKEND_SIGNED" = not_local ] && echo 'the signed backend is not local: after the pull, the real run refuses it unless it is the running backend' || echo 'the signed backend is the running one')"
    planned verify_images "labels: version $TARGET, client $CLIENT_SLUG${PUBLIC_API_URL:+, API origin $PUBLIC_API_URL}; then the version tags point at the signed digests"
    planned update_images "same version $TARGET, new signed images: recreate only ${CHANGED:-<nothing: the signed images are the running ones>}; no backup, no migration, backend untouched"
    planned verify "every container healthy on the signed images, detailed /api/health/ reports $TARGET (timeout ${HEALTH_TIMEOUT}s)"
    planned rollback "on failure: the version tags back on the images that ran before, ${CHANGED:-nothing} recreated again"
    finish dry-run 0 "nothing kept"
  fi
  [ "$CURRENT" = "$TARGET" ] && planned unchanged "$TARGET is the recorded version: re-run checks health; a healthy stack is left as is"
  planned verify_images "labels: version $TARGET, client $CLIENT_SLUG${PUBLIC_API_URL:+, API origin $PUBLIC_API_URL}$([ $SIGNED -eq 1 ] && echo '; read from the signed digests, then the version tags point at them')"
  if images_present; then
    run_step features_trust step_features_trust \
      || finish dry-run 15 "this release cannot read the rotated features key (see step features_trust); nothing changed"
  else
    planned features_trust "images not local: the real run checks io.edtech.features-trust=1 once a key rotation happened"
  fi
  planned backup "verified DB dump + media + .env, .env.prod, client-config.json, compose into $BACKUP_DIR/predeploy-<stamp>"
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
  PREVIOUS=$(read_state previous_version)   # unhealthy at the target: redeploy it; roll back to the one before
  if [ $SIGNED -eq 1 ] && image_drift; then   # same version, new signed images: only if the running stack is healthy
    WANT_IDS="$RUN_BACKEND $RUN_FRONTEND $RUN_DASHBOARD"
    if run_step verify step_verify; then WANT_IDS=""; same_version_update; fi
    WANT_IDS=""
  elif run_step verify step_verify; then
    finish unchanged 0 "$TARGET already deployed and healthy"
  fi
fi

# The backup comes after the steps that only fetch and check the target's images (they never touch the running stack,
# the database or the files it saves): a refused or unavailable release (11, 15) leaves no extra predeploy backup that
# would push an older one out of retention (deploy-day rehearsal, 16 Dec). It stays before `dependencies`, the first
# step that can recreate a container (pgdb/redis). Exception: a redeploy of the running version (an unhealthy stack at
# TARGET) keeps the backup FIRST, because verify_images re-points the running version's tags; a backup refused after it
# (e.g. pgdb down: exit 10) would leave them moved, and exit 10 promises "unchanged".
if [ "$CURRENT" = "$TARGET" ]; then run_step backup step_backup || finish aborted 10 "$STEP_OUT"; fi
run_step images step_images || finish aborted 11 "$STEP_OUT"
run_step verify_images step_verify_images || finish aborted 11 "$STEP_OUT"
run_step features_trust step_features_trust || finish aborted 15 "$STEP_OUT (nothing changed)"
if [ "$CURRENT" != "$TARGET" ]; then run_step backup step_backup || finish aborted 10 "$STEP_OUT"; fi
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
signed_tags_ok migrate
run_step migrate step_migrate || finish aborted 14 "$STEP_OUT (nothing switched; database backup: $BACKUP_PATH)"

SWITCH_VERSION=$TARGET; VERIFY_VERSION=$TARGET
enter_critical
signed_tags_ok "the switch"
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
