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
from django.db.models import Count, Q, Sum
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
def _students(path=''):
    """The one meaning of "student" in these figures: a student account that is not staff and not made by `seed_demo`.
    A suspended student still counts (what they did happened); a deleted account is gone with its rows.
    `path`: the way to the user from the rows being counted, e.g. 'user__'."""
    from django.contrib.contenttypes.models import ContentType
    from core.models import DemoRecord
    demo = (DemoRecord.objects.filter(content_type=ContentType.objects.get_for_model(get_user_model()))
            .order_by().values('object_id'))
    return Q(**{f'{path}user_type': 'STUDENT', f'{path}is_staff': False}) & ~Q(**{f'{path}pk__in': demo})


def speaking_stats(now, start_today):
    """AI Speaking use, None while the module is off. A recording the service refused (no minutes left, unusable audio) is
    not use; the refusals for minutes are counted on their own. `minutes_day` is what the service charged for a
    reviewed recording, and the audio's length until its result is in."""
    from courses.question_types import speaking_enabled
    if not speaking_enabled():
        return None
    from speaking.models import STATUS_READY, MinutesRefusal, SpeakingAttempt, SpeakingConfig
    from speaking.services import total_points
    today, days30 = Q(created_at__gte=start_today), Q(created_at__gte=now - timedelta(days=30))
    month = Q(created_at__gte=start_today - timedelta(days=timezone.localdate(now).day - 1))
    used = (SpeakingAttempt.objects.filter(_students('user__')).order_by()
            .exclude(error='minutes_used_up').exclude(error__startswith='audio_rejected'))
    n = used.aggregate(total=Count('user', distinct=True), day=Count('user', distinct=True, filter=today),
                       days30=Count('user', distinct=True, filter=days30), month=Count('user', distinct=True, filter=month),
                       attempts=Count('id', filter=today),
                       seconds=Sum('recording_seconds', filter=today))
    # The average of the AI's own scores, each as a share of its question's points (a teacher's change is not in it).
    ready = list(used.filter(today, status=STATUS_READY).values_list('question_id', 'result__points'))
    full = {c.question_id: total_points(c.criteria_points)
            for c in SpeakingConfig.objects.filter(question_id__in={q for q, _ in ready})}
    scores = [total_points(points) / full[q] * 100 for q, points in ready if points and full.get(q)]
    return {
        'students_day': n['day'], 'students_30d': n['days30'], 'students_month': n['month'], 'students_total': n['total'],
        'attempts_day': n['attempts'], 'minutes_day': round((n['seconds'] or 0) / 60, 2),
        'refused_no_minutes_day': MinutesRefusal.objects.filter(_students('user__'), today).count(),
        'refused_service_day': None,   # not recorded yet: an upload that failed because the service was down leaves no row
        'score_avg_day': round(float(sum(scores) / len(scores)), 1) if scores else None,
    }


def _speaking_or_none(now, start_today):
    """A failure here must not take the other business figures with it."""
    try:
        with transaction.atomic():
            return speaking_stats(now, start_today)
    except Exception:  # noqa: BLE001 - None = could not be read; the error text is never shown
        return None


def business_stats():
    from courses.models import AssessmentAttempt, Course, LectureProgress
    from dashboard_api.reports_views import WATCH_EVENTS, _watch_seconds
    from interactive.models import CheckpointAttempt
    from payments.access import valid_enrollments
    from payments.choices import ENROLLMENT_SOURCE_PURCHASE, ORDER_STATUS_PAID
    from payments.models import Order
    from tracking.models import BehaviorEvent, BehaviorSession

    User = get_user_model()
    now = timezone.now()
    today = timezone.localdate(now)
    start_today = timezone.make_aware(datetime.combine(today, dtime.min))

    student = _students('user__')

    def active_since(since):
        # Same definition as the staff Reports page (dashboard_api/reports_views.py): opened the platform, opened
        # a lecture or submitted an exam. A union of id columns, counted by the database: no id leaves it.
        def ids(qs):
            return qs.values('user_id').order_by()  # no ORDER BY inside a UNION
        sessions = ids(BehaviorSession.objects.filter(student, started_at__gte=since))
        lectures = ids(LectureProgress.objects.filter(student, last_opened_at__gte=since))
        exams = ids(AssessmentAttempt.objects.filter(student, submitted_at__gte=since))
        return sessions.union(lectures, exams).count()

    paid = (Order.objects.filter(status=ORDER_STATUS_PAID, paid_at__gte=start_today)
            .aggregate(n=Count('id'), s=Sum('total_amount')))
    currency = str(settings.CLIENT['CURRENCY'] or '').upper()
    currency = currency if CURRENCY_RE.match(currency) else 'XXX'  # ISO 4217 "no currency"
    videos = BehaviorEvent.objects.filter(event_type__in=WATCH_EVENTS, timestamp__gte=start_today)
    enrolled = valid_enrollments().filter(student).order_by()
    submissions = AssessmentAttempt.objects.filter(student, submitted_at__gte=start_today).count()
    return {
        'day': today.isoformat(),
        'students_total': User.objects.filter(_students()).count(),
        'active_1d': active_since(now - timedelta(days=1)),
        'active_7d': active_since(now - timedelta(days=7)),
        'active_30d': active_since(now - timedelta(days=30)),
        'registrations_day': User.objects.filter(_students(), date_joined__gte=start_today).count(),
        'orders': [{'currency': currency, 'count': paid['n'], 'amount': float(paid['s'] or 0)}],
        'watch_hours_day': round(_watch_seconds(videos) / 3600, 2),
        'exam_attempts_day': submissions,
        'exam_submissions_day': submissions,   # the same figure: `exam_attempts_day` always counted submissions
        'interactive_answers_day': CheckpointAttempt.objects.filter(created_at__gte=start_today).count(),
        'daily_actions': BehaviorEvent.objects.filter(timestamp__gte=start_today).count(),
        # A bought course whose access has not ended, paid with more than zero and not reversed. Free and staff-granted
        # courses are in `enrollments_total` only.
        'paying_students': (enrolled.filter(source=ENROLLMENT_SOURCE_PURCHASE, order__status=ORDER_STATUS_PAID,
                                            order__total_amount__gt=0).aggregate(n=Count('user', distinct=True))['n']),
        'enrollments_total': enrolled.count(),
        'enrollments_day': enrolled.filter(created_at__gte=start_today).count(),
        'courses_published': Course.objects.filter(is_active=True).count(),
        # One per student and lecture: played (the player's heartbeat, not only opened), and newly completed.
        'lectures_watched_day': LectureProgress.objects.filter(student, last_heartbeat_at__gte=start_today).count(),
        'lecture_completions_day': LectureProgress.objects.filter(student, completed_at__gte=start_today).count(),
        # `title` stays None until it is decided that a course's name may leave the server.
        'courses': [{'id': c['course'], 'title': None, 'enrolled': c['n']} for c in
                    enrolled.values('course').annotate(n=Count('id')).order_by('-n', 'course')[:20]],
        # Orders made today, by how they are to be paid and where they stand now.
        'orders_by': [{'gateway': o['payment_method'].lower(), 'status': o['status'].lower(), 'currency': currency,
                       'count': o['n'], 'amount': float(o['s'] or 0)}
                      for o in Order.objects.filter(student, created_at__gte=start_today).values('payment_method', 'status')
                      .annotate(n=Count('id'), s=Sum('total_amount')).order_by('payment_method', 'status')[:60]],
        'speaking': _speaking_or_none(now, start_today),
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
