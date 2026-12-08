#!/bin/sh
# Roles: web (migrate + collectstatic + gunicorn) | worker (celery) | any other command.
#
# Gunicorn sizing (docs/GO_LIVE_CHECKLIST.md "Capacity"); every default is the value used before these knobs
# existed, so a server that sets none of them runs exactly as before:
#   GUNICORN_WORKERS              processes                                      (default 3)
#   GUNICORN_THREADS              threads per process; > 1 = gthread worker        (default 1)
#   GUNICORN_TIMEOUT              seconds before a stuck worker is restarted       (default 120)
#   GUNICORN_MAX_REQUESTS         recycle a worker after N requests, 0 = never     (default 0)
#   GUNICORN_MAX_REQUESTS_JITTER  random 0..N added, so workers never recycle together (default 0)
# Database connections: each worker thread keeps its own (CONN_MAX_AGE), so
#   GUNICORN_WORKERS x GUNICORN_THREADS + CELERY_CONCURRENCY + a few for the agent and manage.py
# must stay well below PostgreSQL's max_connections (100 by default).
set -e
int() {  # int <name> <value> : refuse anything but a plain non-negative integer
  case "$2" in ''|*[!0-9]*) echo "entrypoint: $1 must be a whole number (got '$2')" >&2; exit 2 ;; esac
}
case "$1" in
  web)
    workers=${GUNICORN_WORKERS:-3}; threads=${GUNICORN_THREADS:-1}; timeout=${GUNICORN_TIMEOUT:-120}
    max_requests=${GUNICORN_MAX_REQUESTS:-0}; jitter=${GUNICORN_MAX_REQUESTS_JITTER:-0}
    int GUNICORN_WORKERS "$workers"; int GUNICORN_THREADS "$threads"; int GUNICORN_TIMEOUT "$timeout"
    int GUNICORN_MAX_REQUESTS "$max_requests"; int GUNICORN_MAX_REQUESTS_JITTER "$jitter"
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
