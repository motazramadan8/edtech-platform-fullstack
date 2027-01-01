"""The daily learning document `edtech-learning/1`: which day is sent, with which number, and what the panel has of it.

The reporting agent (reporting_agent/learning.py) asks for the days of a night (`start`), then for the document of each day
(`prepare`), signs and sends it, and tells the panel's answer (`settle`). All of it runs only when the agent asks, and the
agent asks only on a server that is told to (docs/LEARNING_DOCUMENT.md).

Every night the last 31 closed days are counted again and only those that changed are sent, so a missed night is made good
by the next one, for 30 nights. Only the state of a missed day is gone: it is true for its own night alone.
"""
import hashlib
import json
import logging
from contextlib import contextmanager
from datetime import date, timedelta, timezone as dt_timezone

from django.conf import settings
from django.contrib.auth import get_user_model
from django.db import connection, transaction
from django.db.models import Min
from django.utils import timezone

from learning_report import figures
from learning_report.models import LearningDay
from observability.stats import _students

logger = logging.getLogger(__name__)
SCHEMA = 'edtech-learning/1'
TZ_NAME = 'Africa/Cairo'
AGAIN_DAYS = 30              # a closed day is counted again on each of the 30 nights after its own
FIRST_DAY = date(2024, 1, 1)   # the panel takes no day before it
MAX_REVISION = 10 ** 6
STATEMENT_TIMEOUT_MS = 20_000
FINAL = frozenset({'day_too_old', 'too_many_revisions'})   # the panel takes this day no more, whatever it says


class BadRequest(ValueError):
    pass


def today():
    return timezone.now().astimezone(figures.TZ).date()


def canonical(data):
    """The one form of the document's bytes (the panel refuses any other): keys sorted, no spaces, text not escaped."""
    return json.dumps(data, ensure_ascii=False, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()


@contextmanager
def _snapshot():
    """All figures of a day from one moment, without a lock: a read-only REPEATABLE READ transaction (PostgreSQL) with a
    limit for each statement, so a count that takes too long gives up instead of holding the database."""
    fresh = not connection.in_atomic_block and connection.vendor == 'postgresql'   # inside a wider one (a test): as it is
    with transaction.atomic():
        if fresh:
            with connection.cursor() as cursor:
                cursor.execute('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY')
                cursor.execute(f'SET LOCAL statement_timeout = {STATEMENT_TIMEOUT_MS}')
        yield


def _measured_by(day, closed):
    """(the tracker was on, what the watching is known from). `closed`: the day that closed last, whose night this is. Of an
    older day nothing says whether the tracker was on: it was when it is on now and had begun, or when it left sessions."""
    from core.feature_entitlements import module_on
    from courses.models import WatchBeat
    from tracking.models import BehaviorSession
    start, end = figures.bounds(day)
    tracker = module_on('student_tracking')
    if day != closed:
        sessions = BehaviorSession.objects.filter(_students('user__'), started_at__lt=end)
        tracker = (sessions.exists() if tracker else False) or sessions.filter(started_at__gte=start).exists()
    first = WatchBeat.objects.order_by('id').values_list('created_at', flat=True).first()
    return tracker, 'beats' if first is not None and first < end else 'events' if tracker else 'none'


def _row(day, closed):
    row = LearningDay.objects.filter(day=day).first()
    if row is None:
        tracker, watch = _measured_by(day, closed)
        row, _made = LearningDay.objects.get_or_create(day=day, defaults={'tracker': tracker, 'watch': watch})
    return row


def _count_state(row):
    """Counts the state of the day that has just closed and keeps it. A count that fails is tried again with the day's own
    document, and then the day goes without: the counts of the days do not wait for it."""
    from courses.question_types import speaking_enabled
    if row.state is not None or row.state_done:
        return
    try:
        speaking = speaking_enabled()
        with _snapshot():
            state, truncated = figures.day_state(row.day, speaking)
    except Exception as exc:  # noqa: BLE001 - the text of a database error may hold a value: only its class is logged
        logger.error('event=learning_state_failed day=%s error=%s', row.day, type(exc).__name__)
        return
    LearningDay.objects.filter(pk=row.pk, state__isnull=True, state_done=False).update(
        state={'state': state, 'truncated': sorted(truncated)})


def start():
    """The days to go through tonight, oldest first (the last day of a month needs the ones before it). The state of the day
    that has just closed is counted and kept here, before anything is sent: no other night can count it."""
    closed = today() - timedelta(days=1)
    joined = get_user_model().objects.filter(_students()).aggregate(first=Min('date_joined'))['first']
    if joined is None:
        return []
    first = max(closed - timedelta(days=AGAIN_DAYS), joined.astimezone(figures.TZ).date(), FIRST_DAY)
    if first > closed:
        return []
    _count_state(_row(closed, closed))
    return [first + timedelta(days=n) for n in range((closed - first).days + 1)]


def _last_of_month(day):
    return (day + timedelta(days=1)).day == 1


def prepare(day):
    """The document of `day` without `server` (the agent knows it), or None when the panel has all that it says, or refused
    exactly this."""
    closed = today() - timedelta(days=1)
    if not max(closed - timedelta(days=AGAIN_DAYS), FIRST_DAY) <= day <= closed:
        raise BadRequest
    row = _row(day, closed)
    if row.refused_code in FINAL:
        return None
    if day == closed:
        _count_state(row)
    with _snapshot():
        counts, truncated, withheld = figures.day_counts(day, row.tracker)
        rest = None
        if _last_of_month(day):
            sent = dict(LearningDay.objects.filter(day__gte=day.replace(day=1), day__lt=day, revision__gt=0)
                        .values_list('day', 'withheld'))
            rest, more = figures.month_rest({**sent, day: withheld})
            truncated |= more
    said = {'measured_by': {'tracker': 'on' if row.tracker else 'off', 'watch': row.watch}, 'truncated': sorted(truncated),
            'counts': counts, 'rest': rest}
    digest = hashlib.sha256(canonical(said)).hexdigest()
    now = timezone.now()
    with transaction.atomic():
        row = LearningDay.objects.select_for_update().get(pk=row.pk)
        if digest != row.content_sha256 or (row.kept and row.state is not None):
            row.revision, row.content_sha256, row.kept, row.refused_code = row.revision + 1, digest, False, ''
        row.withheld, row.counted_at = withheld, now
        row.save()
    if row.kept or row.refused_code:
        return None
    state = row.state or {'state': None, 'truncated': []}
    return {'schema': SCHEMA, 'client': settings.CLIENT['SLUG'], 'day': day.isoformat(), 'revision': row.revision,
            'generated_at': now.astimezone(dt_timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'), 'tz': TZ_NAME, **said,
            'state': state['state'], 'truncated': sorted({*said['truncated'], *state['truncated']})}


def settle(day, revision, outcome, *, code='', highest=None):
    """What the panel answered to that revision. `kept`: it has it. `conflict`: it has another document under the number (this
    database was restored from a backup): the next one goes above `highest`, without a state. `state_twice`: it has a state
    of the day already. `refused`: the same content is not sent again."""
    with transaction.atomic():
        row = LearningDay.objects.select_for_update().filter(day=day, revision=revision).first()
        if row is None:
            raise BadRequest
        if outcome == 'kept':
            row.kept, row.kept_at, row.refused_code = True, timezone.now(), ''
            if row.state is not None:
                row.state, row.state_done = None, True
        elif outcome in ('conflict', 'state_twice'):
            row.state, row.state_done = None, True
            if outcome == 'conflict':
                if type(highest) is not int or not 0 < highest < MAX_REVISION:
                    raise BadRequest
                row.revision = max(highest, revision) + 1
        elif outcome == 'refused':
            row.refused_code = code
        else:
            raise BadRequest
        row.save()
