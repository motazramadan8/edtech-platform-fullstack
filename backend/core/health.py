"""GET /api/health/: is this backend able to serve? (docs/TESTING_AND_DEPLOYMENT_GUIDE.md §4)

Checks: database (SELECT 1), Redis (PING), no unapplied migrations. Read-only, each one bounded by a short
timeout, so a broken dependency answers 503 within a few seconds instead of hanging.

Who sees what:
  * everyone: {"status": "ok"} (200) or {"status": "error"} (503), nothing else;
  * details (each check, version, pending migration names) only for
      - a request made from inside the container itself: REMOTE_ADDR is loopback AND the request carries no
        X-Forwarded-For / X-Real-IP (the Docker healthcheck, `docker compose exec django ...`), or
      - a request with header `X-Health-Token` equal to the HEALTH_TOKEN env var (constant-time compare).
    Addresses of the Docker network are NOT trusted: the host Nginx reaches gunicorn through the published
    port, so every public request arrives from the Docker gateway (a private 172.x address). Trusting the
    Docker network would show details to the internet. Loopback inside the container is only reachable from
    the container itself.

The detailed answer also carries `features` (core.feature_entitlements.health_block, control-plane phase-3 §3.6 (2)):
{valid, version, expires_at, suspended, trusted_fingerprint, trust_source} (the key the runtime actually trusts,
core/feature_trust.py), plus `envelope` (the installed file's text, at most
64 KiB) only for a request with a valid X-Health-Token. It is how the control plane confirms a delivered flags file
and reads the installed file for a hold release. It is not a check: it never changes the status code. The public
answer never has it.
"""
import hmac
import ipaddress
import logging
import time

from django.conf import settings
from django.db import connection, transaction
from django.db.migrations.executor import MigrationExecutor

logger = logging.getLogger('security')

DB_STATEMENT_TIMEOUT_MS = 2000
REDIS_TIMEOUT_S = 1.0
TOKEN_HEADER = 'HTTP_X_HEALTH_TOKEN'


def _timed(fn):
    start = time.monotonic()
    try:
        result = fn() or {}
        result.setdefault('ok', True)
    except Exception as exc:  # noqa: BLE001 - any failure of a dependency is "not ok"
        result = {'ok': False, 'error': f'{type(exc).__name__}: {exc}'[:300]}
    result['ms'] = round((time.monotonic() - start) * 1000)
    return result


def _bounded_cursor(cursor):
    """PostgreSQL: cap this transaction's statements (SET LOCAL ends with the transaction; nothing is written)."""
    if connection.vendor == 'postgresql':
        cursor.execute(f"SET LOCAL statement_timeout = {DB_STATEMENT_TIMEOUT_MS}")


def check_database():
    # Connecting is bounded by DATABASES OPTIONS connect_timeout (settings.py).
    with transaction.atomic(), connection.cursor() as cursor:
        _bounded_cursor(cursor)
        cursor.execute('SELECT 1')
        cursor.fetchone()


def check_redis():
    if not settings.REDIS_URL:
        return {'ok': True, 'detail': 'not configured'}
    import redis
    client = redis.Redis.from_url(settings.REDIS_URL, socket_connect_timeout=REDIS_TIMEOUT_S,
                                  socket_timeout=REDIS_TIMEOUT_S)
    try:
        client.ping()
    finally:
        client.close()


def pending_migrations():
    """Names of migrations on disk that the database has not applied (same plan as `migrate --check`)."""
    with transaction.atomic(), connection.cursor() as cursor:
        _bounded_cursor(cursor)
        executor = MigrationExecutor(connection)
        plan = executor.migration_plan(executor.loader.graph.leaf_nodes())
    return [f'{m.app_label}.{m.name}' for m, _backwards in plan]


def check_migrations():
    pending = pending_migrations()
    return {'ok': not pending, 'pending': pending}


CHECKS = {'database': check_database, 'redis': check_redis, 'migrations': check_migrations}


def run_checks():
    results = {}
    for name, fn in CHECKS.items():
        # Migrations need the database: skip (and fail) instead of waiting on it a second time.
        if name == 'migrations' and not results.get('database', {}).get('ok', True):
            results[name] = {'ok': False, 'error': 'skipped: database unavailable', 'ms': 0}
            continue
        results[name] = _timed(fn)
    return results


def is_internal(request):
    meta = request.META
    if meta.get('HTTP_X_FORWARDED_FOR') or meta.get('HTTP_X_REAL_IP'):
        return False  # came through a proxy (the host Nginx always sets these)
    try:
        return ipaddress.ip_address(meta.get('REMOTE_ADDR', '')).is_loopback
    except ValueError:
        return False


def token_ok(request):
    expected = settings.HEALTH_TOKEN
    given = request.META.get(TOKEN_HEADER)
    if not expected or given is None:
        return False
    if hmac.compare_digest(given.encode(), expected.encode()):
        return True
    logger.warning('event=health_token_rejected ip=%s',
                   request.META.get('HTTP_X_REAL_IP') or request.META.get('REMOTE_ADDR'))
    return False
