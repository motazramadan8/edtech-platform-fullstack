#!/usr/bin/env bash
# edtech-checker.sh: the root-run checker of a client server (control-plane design docs/design/observability.md
# §8.1 A2). Every 5 minutes (scripts/server/systemd/edtech-checker.timer) it looks at what only root can see and
# writes ONE JSON snapshot, atomically, for the non-root reporting agent (platform PR A3) to read:
#
#   containers  the platform's compose project, through the Docker socket (the only thing that touches it):
#               service name, image, digest, state, health, started at, restarts (total, last 24 h), CPU %, memory
#   docker      Docker disk use: images, volumes, build cache (bytes)
#   security    SSH auth failures (last hour), fail2ban banned count, ufw active, public listening TCP ports,
#               pending updates (all, security), reboot required
#   backups     the backup scripts' status files: last nightly / predeploy / offsite run
#   unavailable the names of the probes that could not run this time (never their output or error text)
#
# Aggregates only (design §3): counts, enums and values matched against strict patterns. Never a user name, an IP
# address, a log line or free text; a value that does not match its pattern is left out (null), never escaped.
#
# Usage: edtech-checker.sh            (as root, from the systemd unit; nothing to pass)
# Environment (all optional; the unit reads APP_DIR from /etc/edtech/deploy.conf):
#   APP_DIR                    the deploy directory; its name is the compose project (as docker compose names it)
#   EDTECH_COMPOSE_PROJECT     the compose project name, if it is not derived from APP_DIR
#   EDTECH_CHECKER_OUT         snapshot file             (default /var/lib/edtech/checker/snapshot.json, mode 0644)
#   EDTECH_CHECKER_STATE       state directory           (default /var/lib/edtech/checker/state, mode 0700)
#   EDTECH_BACKUP_STATUS_DIR   backup status files       (default /var/lib/edtech/backup-status)
#   EDTECH_REBOOT_FILE         (default /var/run/reboot-required)
#   EDTECH_APT_CHECK           (default /usr/lib/update-notifier/apt-check)
#   EDTECH_CMD_TIMEOUT         seconds per command       (default 30)
#
# Backup status file (one per kind: <dir>/nightly.status, predeploy.status, offsite.status), written by the backup
# scripts on success and on failure, key=value lines:
#   stamp=2027-03-01T02:00:00Z   ok=1|0   size=<bytes>   dump_entries=<count>
#
# Exit: 0 when the snapshot was written (even with probes unavailable), 1 when it could not be written, 2 on a bad
# setting. It changes nothing on the server except its own snapshot and state files.
set -uo pipefail
umask 022
export LC_ALL=C

OUT=${EDTECH_CHECKER_OUT:-/var/lib/edtech/checker/snapshot.json}
STATE=${EDTECH_CHECKER_STATE:-/var/lib/edtech/checker/state}
BACKUP_STATUS_DIR=${EDTECH_BACKUP_STATUS_DIR:-/var/lib/edtech/backup-status}
REBOOT_FILE=${EDTECH_REBOOT_FILE:-/var/run/reboot-required}
APT_CHECK=${EDTECH_APT_CHECK:-/usr/lib/update-notifier/apt-check}
CMD_TIMEOUT=${EDTECH_CMD_TIMEOUT:-30}

die() { echo "edtech-checker: $*" >&2; exit 2; }
for p in "$OUT" "$STATE" "$BACKUP_STATUS_DIR" "$REBOOT_FILE" "$APT_CHECK"; do
  [[ $p =~ ^/[A-Za-z0-9._/-]+$ && $p != *..* ]] || die "paths must be absolute, plain and without '..': $p"
done
[[ $CMD_TIMEOUT =~ ^[1-9][0-9]{0,2}$ ]] || die "EDTECH_CMD_TIMEOUT must be 1-999 seconds"

PROJECT=${EDTECH_COMPOSE_PROJECT:-}
if [ -z "$PROJECT" ] && [ -n "${APP_DIR:-}" ]; then
  # docker compose's default project name: the directory name, lower case, only [a-z0-9_-].
  PROJECT=$(basename -- "$APP_DIR" | tr '[:upper:]' '[:lower:]' | tr -cd 'a-z0-9_-')
fi
[ -z "$PROJECT" ] || [[ $PROJECT =~ ^[a-z0-9][a-z0-9_-]{0,63}$ ]] || die "bad compose project name"

# ── helpers ──────────────────────────────────────────────────────────────────
UNAVAILABLE=()
unavailable() { UNAVAILABLE+=("$1"); }

bounded() {  # bounded <command...>: the command with a time limit (coreutils timeout when present)
  if command -v timeout > /dev/null 2>&1; then timeout "$CMD_TIMEOUT" "$@"; else "$@"; fi
}

has() { command -v "$1" > /dev/null 2>&1; }

uint_or_null() {  # a non-negative integer, else null
  if [[ ${1:-} =~ ^[0-9]{1,18}$ ]]; then echo "$((10#$1))"; else echo null; fi
}


str_or_null() {  # str_or_null <value> <regex>: "value" when it matches (patterns never allow '"' or '\'), else null
  if [[ ${1:-} =~ $2 ]]; then printf '"%s"' "$1"; else echo null; fi
}

stamp_or_null() {  # ISO-8601 UTC to the second; Docker's fractional seconds are cut; Docker's zero time is null
  local s=${1:-}
  [[ $s == *.*Z ]] && s="${s%%.*}Z"
  if [[ $s =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$ && $s != 0001-* ]]; then
    printf '"%s"' "$s"
  else echo null; fi
}

to_bytes() {  # "1.5GB", "512MiB", "0B", "12.3kB" -> bytes (integer); empty when it does not parse
  awk -v v="$1" 'BEGIN {
    if (v !~ /^[0-9]+(\.[0-9]+)?[A-Za-z]*$/) exit
    n = v; sub(/[A-Za-z]+$/, "", n); u = v; sub(/^[0-9.]+/, "", u)
    m["B"]=1; m[""]=1; m["kB"]=1e3; m["KB"]=1e3; m["MB"]=1e6; m["GB"]=1e9; m["TB"]=1e12
    m["KiB"]=1024; m["MiB"]=1048576; m["GiB"]=1073741824; m["TiB"]=1099511627776
    if (!(u in m)) exit
    printf "%.0f\n", n * m[u]
  }'
}

NAME_RE='^[a-z0-9][a-z0-9_.-]{0,63}$'
IMAGE_RE='^[a-z0-9][a-z0-9._/-]{0,127}(:[A-Za-z0-9._-]{1,64})?$'
DIGEST_RE='^sha256:[0-9a-f]{64}$'
STATE_RE='^(running|exited|restarting|paused|created|dead|removing)$'
HEALTH_RE='^(healthy|unhealthy|starting|none)$'
NOW=$(date -u +%s)
TAKEN_AT=$(date -u +%Y-%m-%dT%H:%M:%SZ)

# ── containers (Docker socket) ───────────────────────────────────────────────
containers_json=null
docker_json=null
if ! has docker || [ -z "$PROJECT" ]; then
  unavailable containers; unavailable docker_disk
else
  if ids=$(bounded docker ps -aq --no-trunc --filter "label=com.docker.compose.project=$PROJECT" --filter "label=com.docker.compose.oneoff=False"); then
    containers_json='[]'
    if [ -n "$ids" ]; then
      # shellcheck disable=SC2086  # one argument per container id, on purpose
      inspect=$(bounded docker inspect --format '{{.Id}}|{{index .Config.Labels "com.docker.compose.service"}}|{{.Config.Image}}|{{.Image}}|{{.State.Status}}|{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}|{{.State.StartedAt}}|{{.RestartCount}}' $ids) || inspect=""
      # shellcheck disable=SC2086
      stats=$(bounded docker stats --no-stream --no-trunc --format '{{.ID}}|{{.CPUPerc}}|{{.MemUsage}}' $ids) || stats=""
      image_ids=$(printf '%s\n' "$inspect" | cut -d'|' -f4 | sort -u | grep -E "$DIGEST_RE" || true)
      digests=""
      if [ -n "$image_ids" ]; then
        # shellcheck disable=SC2086
        digests=$(bounded docker image inspect --format '{{.Id}}|{{range .RepoDigests}}{{.}} {{end}}' $image_ids) || digests=""
      fi
      [ -n "$inspect" ] || unavailable containers
      [ -d "$STATE" ] || { mkdir -p "$STATE" && chmod 700 "$STATE"; }   # never re-mode an existing directory
      history="$STATE/restarts.tsv"
      touch "$history"
      items=()
      samples=""
      while IFS='|' read -r id service image image_id state health started restarts; do
        [[ $id =~ ^[0-9a-f]{64}$ ]] || continue
        [[ $service =~ $NAME_RE ]] || continue   # not a compose service of ours: skipped
        restarts=$(uint_or_null "$restarts")
        cpu=null; mem_used=null; mem_limit=null
        line=$(printf '%s\n' "$stats" | grep -E "^${id:0:12}" | head -n 1 || true)
        if [ -n "$line" ]; then
          IFS='|' read -r _ cpu_raw mem_raw <<< "$line"
          cpu_raw=${cpu_raw%\%}
          [[ $cpu_raw =~ ^[0-9]{1,6}(\.[0-9]{1,4})?$ ]] && cpu=$cpu_raw
          used=$(to_bytes "$(printf '%s' "${mem_raw%%/*}" | tr -d ' ')")
          limit=$(to_bytes "$(printf '%s' "${mem_raw#*/}" | tr -d ' ')")
          [ -n "$used" ] && mem_used=$used
          [ -n "$limit" ] && mem_limit=$limit
        fi
        digest=null
        if [[ $image_id =~ $DIGEST_RE ]]; then
          repo=$(printf '%s\n' "$digests" | grep -F "$image_id|" | head -n 1 | cut -d'|' -f2 | tr ' ' '\n' | grep -oE 'sha256:[0-9a-f]{64}' | head -n 1 || true)
          digest=$(str_or_null "$repo" "$DIGEST_RE")
        fi
        # Restarts in the last 24 h: the sum of the increases between the samples kept in the state file (a
        # recreated container starts again from 0, which counts as its new value).
        r24=null
        if [ "$restarts" != null ]; then
          r24=$(awk -v s="$service" -v now="$NOW" -v cur="$restarts" '
            $2 == s && $1 >= now - 86400 { if (seen && $3 > prev) sum += $3 - prev; else if (seen && $3 < prev) sum += $3; prev = $3; seen = 1 }
            END { if (!seen) { print 0; exit } if (cur > prev) sum += cur - prev; else if (cur < prev) sum += cur; print sum + 0 }' "$history" 2> /dev/null)
          r24=${r24:-null}
          samples+="$NOW $service $restarts"$'\n'
        fi
        items+=("{\"name\":\"$service\",\"image\":$(str_or_null "$image" "$IMAGE_RE"),\"image_id\":$(str_or_null "$image_id" "$DIGEST_RE"),\"digest\":$digest,\"state\":$(str_or_null "$state" "$STATE_RE"),\"health\":$(str_or_null "$health" "$HEALTH_RE"),\"started_at\":$(stamp_or_null "$started"),\"restarts\":$restarts,\"restarts_24h\":$r24,\"cpu_pct\":$cpu,\"mem_used\":$mem_used,\"mem_limit\":$mem_limit}")
      done <<< "$inspect"
      # Keep 24 h of samples; written through a temporary file and renamed (never a half-written state file).
      tmp_hist=$(mktemp "$STATE/.restarts.XXXXXX")
      { awk -v now="$NOW" 'NF == 3 && $1 >= now - 86400' "$history"; printf '%s' "$samples"; } > "$tmp_hist" &&
        mv -f -- "$tmp_hist" "$history"
      if [ ${#items[@]} -gt 0 ]; then
        containers_json="[$(IFS=,; echo "${items[*]:0:30}")]"
      fi
    fi
  else
    unavailable containers
  fi

  if df_out=$(bounded docker system df --format '{{.Type}}|{{.Size}}'); then
    images=null; volumes=null; build_cache=null
    while IFS='|' read -r type size; do
      b=$(to_bytes "$size"); [ -n "$b" ] || b=null
      case $type in
        Images) images=$b ;;
        "Local Volumes") volumes=$b ;;
        "Build Cache") build_cache=$b ;;
      esac
    done <<< "$df_out"
    docker_json="{\"images\":$images,\"volumes\":$volumes,\"build_cache\":$build_cache}"
  else
    unavailable docker_disk
  fi
fi

# ── security ─────────────────────────────────────────────────────────────────
ssh_failures=null
if has journalctl && journal=$(bounded journalctl --quiet --no-pager -o cat --since "1 hour ago" _COMM=sshd _COMM=sshd-session); then
  # Counted, never kept: no user name or address leaves this pipe.
  ssh_failures=$(printf '%s\n' "$journal" | grep -cE '^(Failed (password|publickey|keyboard-interactive)|Invalid user )' || true)
  ssh_failures=$(uint_or_null "$ssh_failures")
else
  unavailable ssh
fi

banned=null
if has fail2ban-client && f2b=$(bounded fail2ban-client status); then
  jails=$(printf '%s\n' "$f2b" | sed -n 's/.*Jail list:[[:space:]]*//p' | tr ',' ' ')
  total=0; ok=1
  for jail in $jails; do
    [[ $jail =~ ^[A-Za-z0-9_.-]{1,64}$ ]] || continue
    n=$(bounded fail2ban-client status "$jail" | sed -n 's/.*Currently banned:[[:space:]]*//p' | head -n 1)
    if [[ $n =~ ^[0-9]{1,9}$ ]]; then total=$((total + n)); else ok=0; fi
  done
  if [ "$ok" = 1 ]; then banned=$total; else unavailable fail2ban; fi
else
  unavailable fail2ban
fi

ufw_active=null
if has ufw && ufw_out=$(bounded ufw status); then
  case $(printf '%s\n' "$ufw_out" | head -n 1) in
    "Status: active") ufw_active=true ;;
    "Status: inactive") ufw_active=false ;;
    *) unavailable ufw ;;
  esac
else
  unavailable ufw
fi

ports_json=null
if has ss && ss_out=$(bounded ss -H -ltn); then
  # Local address is column 4 ("0.0.0.0:22", "[::]:443", "*:80", "127.0.0.1:8000", "127.0.0.53%lo:53").
  ports=$(printf '%s\n' "$ss_out" | awk '
    NF >= 4 { a = $4; p = a; sub(/.*:/, "", p); h = a; sub(/:[^:]*$/, "", h)
              if (h ~ /^127\./ || h == "[::1]" || h == "::1" || h ~ /%lo$/ || h ~ /^\[::ffff:127\./) next
              if (p ~ /^[0-9]+$/ && p + 0 >= 1 && p + 0 <= 65535) print p + 0 }' | sort -n -u | head -n 32 | paste -sd, -)
  ports_json="[${ports}]"
else
  unavailable ports
fi

updates=null; security_updates=null
if [ -x "$APT_CHECK" ] && apt=$(bounded "$APT_CHECK" 2>&1 > /dev/null) && [[ $apt =~ ^([0-9]{1,6})\;([0-9]{1,6})$ ]]; then
  updates=${BASH_REMATCH[1]}; security_updates=${BASH_REMATCH[2]}
elif has apt-get && sim=$(bounded apt-get -s -o Debug::NoLocking=1 dist-upgrade 2> /dev/null); then
  updates=$(printf '%s\n' "$sim" | grep -c '^Inst ' || true)
  security_updates=$(printf '%s\n' "$sim" | grep '^Inst ' | grep -c -- '-security' || true)
else
  unavailable updates
fi
reboot_required=$([ -e "$REBOOT_FILE" ] && echo true || echo false)

security_json="{\"ssh_auth_failures_1h\":$ssh_failures,\"fail2ban_banned\":$banned,\"ufw_active\":$ufw_active,\"public_ports\":$ports_json,\"updates\":$(uint_or_null "$updates"),\"security_updates\":$(uint_or_null "$security_updates"),\"reboot_required\":$reboot_required}"

# ── backups (status files written by the backup scripts) ─────────────────────
backups=()
if [ -d "$BACKUP_STATUS_DIR" ]; then
  for kind in nightly predeploy offsite; do
    f="$BACKUP_STATUS_DIR/$kind.status"
    [ -f "$f" ] || continue
    stamp=""; ok=""; size=""; entries=""
    while IFS='=' read -r key value; do
      case $key in
        stamp) stamp=$value ;;
        ok) ok=$value ;;
        size) size=$value ;;
        dump_entries) entries=$value ;;
      esac
    done < <(head -n 20 -- "$f")
    s=$(stamp_or_null "$stamp")
    case $ok in 1|true) okj=true ;; 0|false) okj=false ;; *) okj=null ;; esac
    if [ "$s" = null ] || [ "$okj" = null ]; then unavailable "backup_$kind"; continue; fi
    backups+=("{\"kind\":\"$kind\",\"stamp\":$s,\"ok\":$okj,\"size\":$(uint_or_null "$size"),\"dump_entries\":$(uint_or_null "$entries")}")
  done
  backups_json="[$(IFS=,; echo "${backups[*]:-}")]"
else
  backups_json=null
  unavailable backups
fi

# ── write the snapshot atomically ────────────────────────────────────────────
unavailable_json="[]"
if [ ${#UNAVAILABLE[@]} -gt 0 ]; then
  unavailable_json="[$(printf '"%s",' "${UNAVAILABLE[@]}" | sed 's/,$//')]"
fi
snapshot="{\"schema\":\"edtech-checker/1\",\"taken_at\":\"$TAKEN_AT\",\"containers\":$containers_json,\"docker\":$docker_json,\"security\":$security_json,\"backups\":$backups_json,\"unavailable\":$unavailable_json}"

out_dir=$(dirname -- "$OUT")
if [ ! -d "$out_dir" ] && ! { mkdir -p -- "$out_dir" && chmod 755 "$out_dir"; }; then
  echo "edtech-checker: cannot create $out_dir" >&2; exit 1
fi
tmp=$(mktemp "$out_dir/.snapshot.XXXXXX") || { echo "edtech-checker: cannot write in $out_dir" >&2; exit 1; }
trap 'rm -f -- "$tmp"' EXIT
if printf '%s\n' "$snapshot" > "$tmp" && chmod 644 "$tmp" && mv -f -- "$tmp" "$OUT"; then
  trap - EXIT
  exit 0
fi
echo "edtech-checker: could not write $OUT" >&2
exit 1
