#!/bin/sh
# Roles: web (migrate + collectstatic + gunicorn) | worker (celery) | any other command.
#
# Gunicorn sizing (docs/GO_LIVE_CHECKLIST.md "Capacity"). A value set in backend/.env.prod always wins; unset, the
# size is measured here at start (Supervisor 16 Dec 11:45):
#   GUNICORN_WORKERS              processes: 2 x CPUs + 1 (a container CPU quota counts, cgroup v2 or v1), capped by
#                                 memory (300 MB a worker after 1.5 GB for the rest of the stack), by the database
#                                 (below) and at 12; at least 2 (with a warning when a cap was below 2)
#   GUNICORN_THREADS              threads per process; > 1 = gthread worker        (default 1)
#   GUNICORN_TIMEOUT              seconds before a stuck worker is restarted       (default 120)
#   GUNICORN_MAX_REQUESTS         recycle a worker after N requests, 0 = never     (default 1000)
#   GUNICORN_MAX_REQUESTS_JITTER  random 0..N added, so workers never recycle together (default 100)
#   DB_MAX_CONNECTIONS            PostgreSQL's max_connections, for the cap        (default 100)
# Database connections: each worker thread keeps its own (CONN_MAX_AGE), so the measured size keeps (unless the floor
# of 2 wins)
#   GUNICORN_WORKERS x GUNICORN_THREADS + CELERY_CONCURRENCY + 5 (the agent, manage.py, a shell)
# under DB_MAX_CONNECTIONS. An explicit GUNICORN_WORKERS is not capped (the operator decided); the line printed at
# start shows the sizes and where they came from.
set -e
int() {  # int <name> <value> : refuse anything but a plain non-negative integer (no leading 0: sh reads it as octal)
  case "$2" in ''|*[!0-9]*|0?*) echo "entrypoint: $1 must be a whole number (got '$2')" >&2; exit 2 ;; esac
}
read_num() {  # read_num <awk program> <file> : the program's output for a readable file, else nothing; never fails
  [ -r "$2" ] || return 0
  awk "$1" "$2" 2>/dev/null || true
}
# shellcheck disable=SC2016  # the awk programs are single-quoted on purpose
measured_workers() {  # measured_workers <threads> : 2 x CPUs + 1, capped by memory, database connections and MAX
  cpus=$(nproc 2>/dev/null || echo 1)
  case "$cpus" in ''|*[!0-9]*|0*) cpus=1 ;; esac
  # a container CPU quota counts, not only the host's CPUs: cgroup v2 cpu.max "<quota> <period>", or v1's two files
  quota=$(read_num '$1 != "max" && $2 > 0 { print int(($1 + $2 - 1) / $2) }' /sys/fs/cgroup/cpu.max)
  if [ -z "$quota" ] && [ -r /sys/fs/cgroup/cpu/cpu.cfs_quota_us ]; then
    us=$(read_num '$1 > 0 { print $1 }' /sys/fs/cgroup/cpu/cpu.cfs_quota_us)
    period=$(read_num '$1 > 0 { print $1 }' /sys/fs/cgroup/cpu/cpu.cfs_period_us)
    case "$us$period" in ''|*[!0-9]*) ;; *) if [ -n "$us" ] && [ -n "$period" ]; then
      quota=$(((us + period - 1) / period)); fi ;; esac
  fi
  case "$quota" in ''|*[!0-9]*) ;; *) if [ "$quota" -ge 1 ] && [ "$quota" -lt "$cpus" ]; then cpus=$quota; fi ;; esac
  n=$((2 * cpus + 1))
  mem_mb=$(read_num '/^MemTotal:/ { print int($2 / 1024) }' /proc/meminfo)
  limit_mb=$(read_num '$1 != "max" { print int($1 / 1048576) }' /sys/fs/cgroup/memory.max)
  [ -n "$limit_mb" ] || limit_mb=$(read_num '{ print int($1 / 1048576) }' /sys/fs/cgroup/memory/memory.limit_in_bytes)
  case "$limit_mb" in ''|*[!0-9]*) ;; *)
    if [ -z "$mem_mb" ] || [ "$limit_mb" -lt "$mem_mb" ]; then mem_mb=$limit_mb; fi ;;
  esac
  case "$mem_mb" in ''|*[!0-9]*) ;; *)
    by_mem=$(((mem_mb - 1536) / 300)); if [ "$by_mem" -lt "$n" ]; then n=$by_mem; fi ;;
  esac
  by_db=$(((max_conn - celery - 5 - 1) / $1)); if [ "$by_db" -lt "$n" ]; then n=$by_db; fi
  if [ "$n" -gt "$MAX_MEASURED" ]; then n=$MAX_MEASURED; fi
  if [ "$n" -lt 2 ]; then
    echo "entrypoint: warning: memory or database connections allow fewer than 2 workers; starting 2 anyway" >&2
    n=2
  fi
  echo "$n"
}
MAX_MEASURED=12  # a measured size never goes above this (the box also runs PostgreSQL, Redis and Celery); pin more
case "$1" in
  web)
    threads=${GUNICORN_THREADS:-1}; timeout=${GUNICORN_TIMEOUT:-120}
    max_requests=${GUNICORN_MAX_REQUESTS:-1000}; jitter=${GUNICORN_MAX_REQUESTS_JITTER:-100}
    int GUNICORN_THREADS "$threads"; int GUNICORN_TIMEOUT "$timeout"
    int GUNICORN_MAX_REQUESTS "$max_requests"; int GUNICORN_MAX_REQUESTS_JITTER "$jitter"
    [ "$threads" -ge 1 ] || { echo "entrypoint: GUNICORN_THREADS must be at least 1" >&2; exit 2; }
    if [ -n "${GUNICORN_WORKERS:-}" ]; then
      workers=$GUNICORN_WORKERS; int GUNICORN_WORKERS "$workers"; how="set"
    else
      # checked only here: a pinned size never reads them (a value the worker role accepts stays harmless)
      max_conn=${DB_MAX_CONNECTIONS:-100}; int DB_MAX_CONNECTIONS "$max_conn"
      celery=${CELERY_CONCURRENCY:-2}; int CELERY_CONCURRENCY "$celery"
      workers=$(measured_workers "$threads"); int GUNICORN_WORKERS "$workers"; how="measured"
    fi
    echo "entrypoint: gunicorn workers=$workers ($how) threads=$threads max_requests=$max_requests+0..$jitter" >&2
    python manage.py migrate --noinput
    python manage.py collectstatic --noinput
    exec gunicorn project.wsgi:application --bind 0.0.0.0:8000 --workers "$workers" --threads "$threads" \
      --timeout "$timeout" --max-requests "$max_requests" --max-requests-jitter "$jitter" \
      --access-logfile - --error-logfile -
    ;;
  worker)
    exec celery -A project worker --loglevel=INFO --concurrency "${CELERY_CONCURRENCY:-2}"
    ;;
  *)
    exec "$@"
    ;;
esac
