#!/bin/sh
# Roles: web (migrate + collectstatic + gunicorn) | worker (celery) | any other command.
set -e
case "$1" in
  web)
    python manage.py migrate --noinput
    python manage.py collectstatic --noinput
    exec gunicorn project.wsgi:application --bind 0.0.0.0:8000 --workers "${GUNICORN_WORKERS:-3}" \
      --timeout 120 --access-logfile - --error-logfile -
    ;;
  worker)
    exec celery -A project worker --loglevel=INFO --concurrency "${CELERY_CONCURRENCY:-2}"
    ;;
  *)
    exec "$@"
    ;;
esac
