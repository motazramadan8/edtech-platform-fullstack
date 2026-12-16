#!/bin/sh
# Roles: web (migrate + collectstatic + gunicorn) | worker (celery) | any other command.
#
# Gunicorn sizing (docs/GO_LIVE_CHECKLIST.md "Capacity"). A value set in backend/.env.prod always wins; unset, the
# size is measured here at start (Supervisor 16 Dec 11:45):
#   GUNICORN_WORKERS              processes: 2 x CPUs + 1 (a container CPU quota counts), capped by memory (300 MB a worker after 1.5 GB for the
#                                 rest of the stack) and by the database (below); at least 2
#   GUNICORN_THREADS              threads per process; > 1 = gthread worker        (default 1)
#   GUNICORN_TIMEOUT              seconds before a stuck worker is restarted       (default 120)
#   GUNICORN_MAX_REQUESTS         recycle a worker after N requests, 0 = never     (default 1000)
#   GUNICORN_MAX_REQUESTS_JITTER  random 0..N added, so workers never recycle together (default 100)
#   DB_MAX_CONNECTIONS            PostgreSQL's max_connections, for the cap        (default 100)
# Database connections: each worker thread keeps its own (CONN_MAX_AGE), so the measured size keeps
#   GUNICORN_WORKERS x GUNICORN_THREADS + CELERY_CONCURRENCY + 5 (the agent, manage.py, a shell)
# under DB_MAX_CONNECTIONS. An explicit GUNICORN_WORKERS is not capped (the operator decided); the line printed at
# start shows the sizes and where they came from.
set -e
int() {  # int <name> <value> : refuse anything but a plain non-negative integer
  case "$2" in ''|*[!0-9]*) echo "entrypoint: $1 must be a whole number (got '$2')" >&2; exit 2 ;; esac
}
measured_workers() {  # measured_workers <threads> : 2 x CPUs + 1, capped by memory and database connections
  cpus=$(nproc 2>/dev/null || echo 1); int nproc "$cpus"
  # a container CPU quota (compose `cpus:`, cgroup v2 cpu.max "<quota> <period>") counts, not only the host's CPUs
  quota=$(awk '$1 != "max" && $2 > 0 { print int(($1 + $2 - 1) / $2) }' /sys/fs/cgroup/cpu.max 2>/dev/null)
  case "$quota" in ''|*[!0-9]*) ;; *) [ "$quota" -ge 1 ] && [ "$quota" -lt "$cpus" ] && cpus=$quota ;; esac
  n=$((2 * cpus + 1))
  mem_mb=$(awk '/^MemTotal:/ { print int($2 / 1024) }' /proc/meminfo 2>/dev/null)
  limit_mb=$(awk '$1 != "max" { print int($1 / 1048576) }' /sys/fs/cgroup/memory.max 2>/dev/null)
  case "$limit_mb" in ''|*[!0-9]*) ;; *) { [ -z "$mem_mb" ] || [ "$limit_mb" -lt "$mem_mb" ]; } && mem_mb=$limit_mb ;; esac
  case "$mem_mb" in ''|*[!0-9]*) ;; *)
    by_mem=$(((mem_mb - 1536) / 300)); [ "$by_mem" -lt "$n" ] && n=$by_mem ;;
  esac
  max_conn=${DB_MAX_CONNECTIONS:-100}; int DB_MAX_CONNECTIONS "$max_conn"
  celery=${CELERY_CONCURRENCY:-2}; int CELERY_CONCURRENCY "$celery"
  by_db=$(((max_conn - celery - 5 - 1) / $1)); [ "$by_db" -lt "$n" ] && n=$by_db
  [ "$n" -lt 2 ] && n=2
  echo "$n"
}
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
