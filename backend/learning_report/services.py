"""The daily learning document `edtech-learning/1`: which day is sent, with which number, and what the panel has of it.

The reporting agent (reporting_agent/learning.py) asks for the days of a night (`start`), then for the document of each day
(`prepare`), signs and sends it, and tells the panel's answer (`settle`). All of it runs only when the agent asks, and the
agent asks only on a server that is told to (docs/LEARNING_DOCUMENT.md).

A number that was sent is never changed. A day is counted once, kept here and sent from there, as often as it takes; a later
revision only adds exams whose last answers a teacher has marked since. Counting a day again and sending what is different
would give away what one student changed. So every revision of a day is a part of one and the same document, and what holds
for one document (withhold.py) holds for all of them together.

The state (not sent yet: SEND_STATE) is counted once for each calendar month, over that month, and goes with its last day. What runs on from one month to the
next is withheld while it has changed by fewer than 10 (figures.month_state).

A missed night is made good by the next one, for 30 nights; the state of a month for 3.
"""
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
AGAIN_DAYS = 30              # a closed day is gone through on each of the 30 nights after its own
FIRST_DAY = date(2024, 1, 1)   # the panel takes no day before it
STATEMENT_TIMEOUT_MS = 20_000
STATE_NIGHTS = 4             # a month's state is counted on its own night, or on the 3 after it
# The state of a month is not sent yet: every document says `state: null`. Its blocks count the same students in several ways
# (by month of joining, with access, active, with recordings), and a search over every small population found withheld
# numbers that they give away together. The figures of a day do not have that. Nothing is lost: the raw rows are kept for ever.
SEND_STATE = False
FINAL = frozenset({'conflict', 'day_too_old', 'too_many_revisions'})   # nothing more is sent of this day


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


def _count_state(row, closed):
    """Counts the state of a month, with its last day, and keeps it. True when the day may go: with its state, or without one
    as it has none. A count that fails, or a server that was away, is made good for STATE_NIGHTS nights; until then the day
    waits, as its state goes with the first revision or never."""
    from courses.question_types import speaking_enabled
    if not SEND_STATE or row.state is not None or row.content is not None or not figures.has_state(row.day):
        return True
    if (closed - row.day).days >= STATE_NIGHTS:
        return True
    earlier = LearningDay.objects.filter(day__lt=row.day, state__isnull=False).order_by('day').values_list('day', 'state')
    try:
        speaking = speaking_enabled()
        with _snapshot():
            state, truncated = figures.month_state(row.day, speaking, [(day, held['state']) for day, held in earlier])
    except Exception as exc:  # noqa: BLE001 - the text of a database error may hold a value: only its class is logged
        logger.error('event=learning_state_failed day=%s error=%s', row.day, type(exc).__name__)
        return False
    LearningDay.objects.filter(pk=row.pk, state__isnull=True, content__isnull=True).update(
        state={'state': state, 'truncated': sorted(truncated)})
    row.refresh_from_db()
    return True


def _days(closed):
    joined = get_user_model().objects.filter(_students()).aggregate(first=Min('date_joined'))['first']
    if joined is None:
        return []
    first = max(closed - timedelta(days=AGAIN_DAYS), joined.astimezone(figures.TZ).date(), FIRST_DAY)
    return [first + timedelta(days=n) for n in range((closed - first).days + 1)]


def start():
    """The days to go through tonight, oldest first (the last day of a month needs the ones before it). The state of a
    month that has just ended is counted and kept here, before anything is sent: as near to its end as can be."""
    closed = today() - timedelta(days=1)
    days = _days(closed)
    if days:
        _count_state(_row(closed, closed), closed)
    return days


def _last_of_month(day):
    return (day + timedelta(days=1)).day == 1


def _before(day, closed):
    """{day: its exams sent as "<10"} of the month before `day`, its last day; None while one of them is still to be counted:
    the rest is counted once, over days that are fixed. A day that cannot be counted falls out after its 30 nights."""
    month = [d for d in _days(closed) if day.replace(day=1) <= d < day]
    fixed = dict(LearningDay.objects.filter(day__gte=day.replace(day=1), day__lt=day, content__isnull=False)
                 .values_list('day', 'small'))
    return fixed if all(d in fixed for d in month) else None


def _count(row, last, before):
    """(the content of the day, its exams sent as "<10", whether it is done). What `row.content` has stays as it is."""
    held = row.content

    def left(ids, lists):   # of an exam that was sent nothing is open, whatever became of it
        return bool(ids - {exam['id'] for exam in lists['exams']})
    with _snapshot():
        if held is None:
            base, found = figures.day_counts(row.day, row.tracker, last)
            small, cut = found.small, set()
        else:
            base, found = {key: held[key] for key in ('hours', 'devices')}, figures.day_exams(row.day, last)
            small, cut = row.small, set(held['cut'])
        lists, more = figures.add(held or {'exams': [], 'questions': []}, found)
        later = False
        content, waiting = {**base, **lists, 'rest': None}, left(found.waiting, lists)
        cut |= more
        if before is not None:
            rest = figures.month_rest({**before, row.day: small}, last)
            lists, more = figures.add((held or {}).get('rest') or {'exams': [], 'questions': []}, rest)
            cut |= more | ({'rest'} if left(rest.missing, lists) else set())
            later = left(rest.waiting, lists)
            content['rest'] = {**lists, 'withheld': later or 'rest' in cut}
    content['cut'] = sorted(cut)
    content['waiting'] = waiting
    return content, small, last or not (waiting or later)


def prepare(day):
    """The document of `day` without `server` (the agent knows it), or None when there is nothing to send of it now."""
    closed = today() - timedelta(days=1)
    if not max(closed - timedelta(days=AGAIN_DAYS), FIRST_DAY) <= day <= closed:
        raise BadRequest
    row = _row(day, closed)
    if row.refused_code in FINAL:
        return None
    if not _count_state(row, closed):
        return None
    if not row.done:
        before = _before(day, closed) if _last_of_month(day) else None
        if before is None and _last_of_month(day):
            return None
        content, small, done = _count(row, day == closed - timedelta(days=AGAIN_DAYS), before)
        with transaction.atomic():
            seen, row = row.revision, LearningDay.objects.select_for_update().get(pk=row.pk)
            if row.revision == seen:   # or another request was first: what it kept is sent
                if content != row.content:
                    row.revision, row.kept, row.refused_code = seen + 1, False, ''
                row.content, row.small, row.done, row.counted_at = content, small, done, timezone.now()
                row.save()
    if row.kept or row.refused_code:
        return None
    return _document(row)


def _document(row):
    content, state = row.content, (None if row.state_kept else row.state) or {'state': None, 'truncated': []}
    truncated = {*content['cut'], *state['truncated'], *(('exams', 'questions') if content['waiting'] else ())} - {'rest'}
    return {'schema': SCHEMA, 'client': settings.CLIENT['SLUG'], 'day': row.day.isoformat(), 'revision': row.revision,
            'generated_at': timezone.now().astimezone(dt_timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'), 'tz': TZ_NAME,
            'measured_by': {'tracker': 'on' if row.tracker else 'off', 'watch': row.watch}, 'truncated': sorted(truncated),
            'state': state['state'], 'counts': {key: content[key] for key in ('hours', 'devices', 'exams', 'questions')},
            'rest': content['rest']}


def settle(day, revision, outcome, *, code=''):
    """What the panel answered to that revision. `kept`: it has it. `conflict`: it has another document under the number, as
    this database was restored from a backup. Its numbers were counted another time, so nothing more is sent of the day.
    `state_twice`: it has a state of the day already. `refused`: the same content is not sent again."""
    with transaction.atomic():
        row = LearningDay.objects.select_for_update().filter(day=day, revision=revision, content__isnull=False).first()
        if row is None:
            raise BadRequest
        if outcome == 'kept':
            row.kept, row.kept_at, row.refused_code, row.state_kept = True, timezone.now(), '', True
        elif outcome == 'state_twice':
            row.state_kept = True
        elif outcome == 'conflict':
            row.refused_code, row.state_kept = 'conflict', True
        elif outcome == 'refused':
            row.refused_code = code
        else:
            raise BadRequest
        row.save()
