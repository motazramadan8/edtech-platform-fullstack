"""The values behind GET /internal/stats/ (observability/views.py): app, database, jobs and business, as
aggregates only (control-plane design docs/design/observability.md §2.2 and §3).

Never in here: a name, phone, email, address, user or order id, order reference, path, query string, message
text or error message. Every string in the output is a route template, an exception class name, a queue name,
a currency code or a timestamp. Each section is computed on request of the endpoint (the reporting agent calls
it once a minute); a section that fails is null and its name is listed in `unavailable`, never the error.
"""
import re
import time
from datetime import datetime, time as dtime, timedelta, timezone as dt_timezone

from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.db import connection, transaction
from django.db.models import Count, Sum
from django.utils import timezone

from observability import metrics

SCHEMA = 'edtech-internal-stats/1'
ROUTES_TOP = 50
ERRORS_TOP = 50
LONG_QUERY_S = 30
DEADLOCK_PREFIX = 'obs:deadlocks:'
CURRENCY_RE = re.compile(r'^[A-Z]{3}$')


def _iso(dt):
    return dt.astimezone(dt_timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')


def _ms(value):
    return None if value is None else round(value, 1)


# ── app ──────────────────────────────────────────────────────────────────────
def app_stats(now=None):
    """The last complete minute (totals, errors) and the last hour (routes: top 50 by p95)."""
    now = metrics._now() if now is None else now
    last = int(now // 60) - 1
    minute = metrics.read_minutes([last])
    hour = metrics.read_minutes(list(range(last - 59, last + 1)))
    total = minute['total']

    def p(stat, q):
        value = metrics.percentile(stat['h'], q)
        return None if value is None else _ms(min(value, stat['max']))

    routes = []
    for key, stat in hour['routes'].items():
        method, route = key.split(' ', 1)
        routes.append({'route': f'{method} {route}', 'requests': stat['n'], 'p95_ms': p(stat, 95),
                       'mean_ms': _ms(stat['sum'] / stat['n']) if stat['n'] else None,
                       'max_ms': _ms(stat['max']), 'http_4xx': stat['4xx'], 'http_5xx': stat['5xx']})
    routes.sort(key=lambda r: (-(r['p95_ms'] or 0), r['route']))
    errors = [{'route': route, 'status': status, 'exception': exc, 'count': count}
              for (route, status, exc), count in minute['errors'].items()]
    errors.sort(key=lambda e: (-e['count'], e['route'], e['status']))
    return {
        'minute_start': _iso(datetime.fromtimestamp(last * 60, tz=dt_timezone.utc)),
        'rpm': total['n'],
        'p50_ms': p(total, 50), 'p95_ms': p(total, 95), 'p99_ms': p(total, 99),
        'mean_ms': _ms(total['sum'] / total['n']) if total['n'] else None,
        'http_4xx': total['4xx'], 'http_5xx': total['5xx'],
        'exceptions': sum(minute['exc'].values()),
        'active_sessions': active_sessions(),
        'routes': routes[:ROUTES_TOP],
        'errors': errors[:ERRORS_TOP],
    }


def active_sessions():
    """Refresh tokens still valid and not revoked (a signed-in browser holds one)."""
    from rest_framework_simplejwt.token_blacklist.models import OutstandingToken
    return OutstandingToken.objects.filter(expires_at__gt=timezone.now(), blacklistedtoken__isnull=True).count()


# ── database ─────────────────────────────────────────────────────────────────
def _scalar(cursor, sql, params=()):
    cursor.execute(sql, params)
    row = cursor.fetchone()
    return row[0] if row else None


def database_stats():
    from core import health
    start = time.monotonic()
    with transaction.atomic(), connection.cursor() as cursor:
        health._bounded_cursor(cursor)
        cursor.execute('SELECT 1')
        cursor.fetchone()
        out = {'connected': True, 'select1_ms': _ms((time.monotonic() - start) * 1000)}
        if connection.vendor == 'postgresql':
            out.update(_postgres(cursor))
    out['unapplied_migrations'] = len(health.pending_migrations())
    return out


def _backup_role(cursor):
    """(role or None, dedicated). A role equal to the app's own database user is never excluded."""
    role = getattr(settings, 'BACKUP_DB_ROLE', '') or ''
    if not role:
        return None, None
    current = _scalar(cursor, 'SELECT current_user')
    return (role, True) if role != current else (None, False)


def _postgres(cursor):
    out = {'connections_max': int(_scalar(cursor, 'SHOW max_connections'))}
    cursor.execute("SELECT state, count(*) FROM pg_stat_activity WHERE backend_type = 'client backend' "
                   "GROUP BY state")
    states = {state: n for state, n in cursor.fetchall()}
    out['connections_used'] = sum(states.values())
    out['active'] = states.get('active', 0)
    out['idle'] = states.get('idle', 0)

    # Backup sessions are not load: a dedicated backup role's sessions are left out of the next three numbers
    # while younger than the ceiling (matched on usename only; application_name is settable by anyone).
    role, dedicated = _backup_role(cursor)
    ceiling = int(getattr(settings, 'BACKUP_EXCLUSION_MAX_S', 6 * 3600))
    not_backup, params = '', []
    if role:
        not_backup = ' AND NOT (usename = %s AND now() - backend_start < make_interval(secs => %s))'
        params = [role, ceiling]
    out['idle_in_tx'] = _scalar(
        cursor, "SELECT count(*) FROM pg_stat_activity WHERE backend_type = 'client backend' "
                "AND state IN ('idle in transaction', 'idle in transaction (aborted)')" + not_backup, params)
    out['long_queries'] = _scalar(
        cursor, "SELECT count(*) FROM pg_stat_activity WHERE state = 'active' AND pid <> pg_backend_pid() "
                "AND now() - query_start > make_interval(secs => %s)" + not_backup, [LONG_QUERY_S, *params])
    hit, read, deadlocks = None, None, None
    cursor.execute('SELECT blks_hit, blks_read, deadlocks FROM pg_stat_database WHERE datname = current_database()')
    row = cursor.fetchone()
    if row:
        hit, read, deadlocks = row
    out['cache_hit_pct'] = round(hit * 100 / (hit + read), 2) if hit is not None and (hit + read) else None
    out['deadlocks_24h'] = _deadlocks_24h(deadlocks)
    out['size'] = _scalar(cursor, 'SELECT pg_database_size(current_database())')
    oldest = _scalar(cursor, "SELECT extract(epoch FROM max(now() - xact_start)) FROM pg_stat_activity "
                             "WHERE xact_start IS NOT NULL AND pid <> pg_backend_pid() "
                             "AND backend_type = 'client backend'" + not_backup, params)
    out['oldest_tx_s'] = int(oldest) if oldest is not None else 0
    out['locks_waiting'] = _scalar(cursor, 'SELECT count(*) FROM pg_locks WHERE NOT granted')

    # Internal only (not in the panel's edtech-report/1 yet): is the exclusion on, and how long the oldest backup
    # session has run (None = no backup session); past the ceiling it counts in the numbers above again.
    out['backup_role_dedicated'] = dedicated
    running = None
    if role:
        running = _scalar(cursor, "SELECT extract(epoch FROM max(now() - backend_start)) FROM pg_stat_activity "
                                  "WHERE backend_type = 'client backend' AND usename = %s", [role])
    out['backup_session_s'] = int(running) if running is not None else None
    out['backup_overdue'] = bool(running is not None and running >= ceiling) if role else None
    return out


def _deadlocks_24h(cumulative):
    """pg_stat_database counts deadlocks since the last stats reset; keep one reading per hour (cache, 25 h) and
    answer the growth since the oldest reading of the last 24 h. None until a first older reading exists."""
    if cumulative is None:
        return None
    hour = int(time.time() // 3600)
    cache.add(f'{DEADLOCK_PREFIX}{hour}', cumulative, 25 * 3600)
    readings = cache.get_many([f'{DEADLOCK_PREFIX}{h}' for h in range(hour - 24, hour)])
    if not readings:
        return None
    oldest = readings[min(readings, key=lambda k: int(k.rsplit(':', 1)[1]))]
    return max(cumulative - oldest, 0)


# ── jobs ─────────────────────────────────────────────────────────────────────
def _redis(url):
    import redis
    from core.health import REDIS_TIMEOUT_S
    return redis.Redis.from_url(url, socket_connect_timeout=REDIS_TIMEOUT_S, socket_timeout=REDIS_TIMEOUT_S)


def jobs_stats(now=None):
    now = metrics._now() if now is None else now
    last = int(now // 60) - 1
    out = {'queues': None, 'tasks_failed_1h': metrics.tasks_failed(list(range(last - 59, last + 1))),
           'redis_connected': None, 'redis_mem': None}
    if settings.REDIS_URL:
        client = _redis(settings.REDIS_URL)
        try:
            out['redis_mem'] = int(client.info('memory')['used_memory'])
            out['redis_connected'] = True
        except Exception:  # noqa: BLE001 - a down Redis is a value here, not an error
            out['redis_connected'] = False
        finally:
            client.close()
    broker = getattr(settings, 'CELERY_BROKER_URL', '') or ''
    if broker.startswith(('redis://', 'rediss://')):
        client = _redis(broker)
        try:
            out['queues'] = [{'name': 'celery', 'length': int(client.llen('celery'))}]
        except Exception:  # noqa: BLE001
            out['queues'] = None
        finally:
            client.close()
    return out


# ── business (decision 33: counts and sums only) ─────────────────────────────
def business_stats():
    from courses.models import AssessmentAttempt, LectureProgress
    from dashboard_api.reports_views import WATCH_EVENTS, _watch_seconds
    from interactive.models import CheckpointAttempt
    from payments.choices import ORDER_STATUS_PAID
    from payments.models import Order
    from tracking.models import BehaviorEvent, BehaviorSession

    User = get_user_model()
    now = timezone.now()
    today = timezone.localdate(now)
    start_today = timezone.make_aware(datetime.combine(today, dtime.min))

    def active_since(since):
        # Same definition as the staff Reports page (dashboard_api/reports_views.py): opened the platform, opened
        # a lecture or submitted an exam. A union of id columns, counted by the database: no id leaves it.
        def ids(qs):
            return qs.values('user_id').order_by()  # no ORDER BY inside a UNION
        sessions = ids(BehaviorSession.objects.filter(started_at__gte=since, user__user_type='STUDENT'))
        lectures = ids(LectureProgress.objects.filter(last_opened_at__gte=since, user__is_staff=False))
        exams = ids(AssessmentAttempt.objects.filter(submitted_at__gte=since, user__is_staff=False))
        return sessions.union(lectures, exams).count()

    paid = (Order.objects.filter(status=ORDER_STATUS_PAID, paid_at__gte=start_today)
            .aggregate(n=Count('id'), s=Sum('total_amount')))
    currency = str(settings.CLIENT['CURRENCY'] or '').upper()
    currency = currency if CURRENCY_RE.match(currency) else 'XXX'  # ISO 4217 "no currency"
    videos = BehaviorEvent.objects.filter(event_type__in=WATCH_EVENTS, timestamp__gte=start_today)
    return {
        'day': today.isoformat(),
        'students_total': User.objects.filter(user_type='STUDENT').count(),
        'active_7d': active_since(now - timedelta(days=7)),
        'active_30d': active_since(now - timedelta(days=30)),
        'registrations_day': User.objects.filter(user_type='STUDENT', date_joined__gte=start_today).count(),
        'orders': [{'currency': currency, 'count': paid['n'], 'amount': float(paid['s'] or 0)}],
        'watch_hours_day': round(_watch_seconds(videos) / 3600, 2),
        'exam_attempts_day': AssessmentAttempt.objects.filter(submitted_at__gte=start_today,
                                                              user__is_staff=False).count(),
        'interactive_answers_day': CheckpointAttempt.objects.filter(created_at__gte=start_today).count(),
        'daily_actions': BehaviorEvent.objects.filter(timestamp__gte=start_today).count(),
    }


def ui_stats():
    """Which screens this server shows, as the running backend uses them (after defaults and validation). The panel
    refuses `ai_speaking` unless both are on: Speaking has no screens in the previous ones."""
    from core.feature_flags import is_enabled
    return {'student_v2': is_enabled('ui_v2'), 'staff_v2': is_enabled('staff_ui_v2')}


SECTIONS = (('app', app_stats), ('database', database_stats), ('jobs', jobs_stats), ('business', business_stats),
            ('ui', ui_stats))


def collect():
    out = {'schema': SCHEMA, 'generated_at': _iso(timezone.now())}
    unavailable = []
    for name, fn in SECTIONS:
        try:
            out[name] = fn()
        except Exception:  # noqa: BLE001 - one broken section never hides the others, nor shows an error text
            out[name] = None
            unavailable.append(name)
            if name == 'database':
                out[name] = {'connected': False}
    out['unavailable'] = unavailable
    return out
