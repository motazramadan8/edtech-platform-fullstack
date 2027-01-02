"""The figures of the daily learning document (docs/LEARNING_DOCUMENT.md): one closed Cairo day, read only.

Two kinds: the counts of the day (`day_counts`) and the state at the end of a month (`month_state`,
counted once, with the month's last day). Every number goes
through withhold.py before it is put in the answer. A "student" is the one of the daily report
(observability/stats.py `_students`): never staff, never an account made by `seed_demo`.

Nothing here writes, and no row is locked. Each query is bounded to the day or to the window that its figure needs.
"""
import re
from collections import Counter, defaultdict
from datetime import date, datetime, time, timedelta, timezone as dt_timezone
from decimal import ROUND_HALF_UP, Decimal
from types import SimpleNamespace
from typing import NamedTuple
from zoneinfo import ZoneInfo

from django.contrib.auth import get_user_model
from django.db.models import Count, Exists, OuterRef, Q, Subquery
from django.db.models.functions import ExtractHour, TruncMonth

from courses.models import AnswerReview, AssessmentAttempt, Assessment, LectureOpening, LectureProgress, StudyDay, WatchBeat
from learning_report import withhold as wh
from learning_report.withhold import HIDDEN, SMALL, Group, of_students
from observability.stats import _share, _students, recordings
from tracking.models import BehaviorEvent, BehaviorSession

TZ = ZoneInfo('Africa/Cairo')   # fixed, as in the sales totals: never the server's TIME_ZONE setting
MAX_COURSES, MAX_LECTURES, MAX_EXAMS, MAX_QUESTIONS, MAX_COHORTS = 50, 100, 200, 500, 24
CHUNK = 200
MONTHS = 12


def bounds(day):
    """[start, end) of the Cairo day; a day is 23 or 25 hours long when the clock jumps."""
    return tuple(datetime.combine(d, time.min, tzinfo=TZ).astimezone(dt_timezone.utc) for d in (day, day + timedelta(days=1)))


def hundredths(value):
    return int((Decimal(str(value or 0)) * 100).quantize(Decimal(1), rounding=ROUND_HALF_UP))


def group(users):
    """`users`: one entry for each thing counted (an attempt, a session), by whom."""
    return Group(len(users), len(set(users)))


def _chunks(items, size=CHUNK):
    items = list(items)
    return (items[i:i + size] for i in range(0, len(items), size))


# ── the hours and the devices of the day ─────────────────────────────────────
def hours(day):
    """24 numbers by the clock: the different students active in each Cairo hour, from the time of every event, beat,
    opening and submission. An hour that the clock jumps over is null; one that comes twice counts its students once."""
    start, end = bounds(day)
    who = defaultdict(set)

    def add(rows, moment):
        found = rows.annotate(_hour=ExtractHour(moment, tzinfo=TZ)).order_by().values_list('user_id', '_hour').distinct()
        for user, hour in found:
            who[hour].add(user)
    student = _students('user__')
    add(BehaviorEvent.objects.filter(student, timestamp__gte=start, timestamp__lt=end), 'timestamp')
    add(LectureOpening.objects.filter(student, opened_at__gte=start, opened_at__lt=end), 'opened_at')
    add(AssessmentAttempt.objects.filter(student, submitted_at__gte=start, submitted_at__lt=end), 'submitted_at')
    # Beats have no index on their time alone: only those who can have one that day are asked for, by the index that there is.
    watched = defaultdict(set)
    for user, lecture in (LectureProgress.objects.filter(student, last_heartbeat_at__gte=start, first_opened_at__lt=end)
                          .order_by().values_list('user_id', 'lecture_id')):
        watched[user].add(lecture)
    for users in _chunks(sorted(watched)):
        lectures = set().union(*(watched[u] for u in users))
        add(WatchBeat.objects.filter(user_id__in=users, lecture_id__in=lectures, created_at__gte=start, created_at__lt=end),
            'created_at')
    return [wh.alone(of_students(len(who[hour]))) if _exists(day, hour) else None for hour in range(24)]


def _exists(day, hour):
    local = datetime.combine(day, time(hour), tzinfo=TZ)
    return local.astimezone(dt_timezone.utc).astimezone(TZ).hour == hour


DEVICES = {'phone': 'phone', 'tablet': 'tablet', 'laptop': 'computer'}   # the words of frontend/src/lib/deviceClass.ts


def device(word, browser):
    """The word the browser sent with the start of its session. Sessions from before it did: by the browser's name, but an
    iPad calls itself a Mac there, so a Mac is unknown."""
    if word in DEVICES:
        return DEVICES[word]
    if re.search(r'iPhone|iPod|Android.*Mobile', browser):
        return 'phone'
    if re.search(r'iPad|Tablet|Silk|Android', browser):
        return 'tablet'
    if 'Mobi' in browser:
        return 'phone'
    return 'computer' if re.search(r'Windows|X11|CrOS', browser) else 'unknown'


def devices(day):
    start, end = bounds(day)
    first = BehaviorEvent.objects.filter(session=OuterRef('pk'), event_type='session_start').order_by('id')
    who = {name: [] for name in ('phone', 'tablet', 'computer', 'unknown')}
    for user, browser, word in (BehaviorSession.objects.filter(_students('user__'), started_at__gte=start, started_at__lt=end)
                                .order_by().annotate(_word=Subquery(first.values('metadata__device')[:1]))
                                .values_list('user_id', 'user_agent', '_word')):
        who[device(word if isinstance(word, str) else None, browser)].append(user)
    return {name: wh.alone(group(users)) for name, users in who.items()}


# ── exams and questions ──────────────────────────────────────────────────────
class Exam(NamedTuple):
    """All that is sent of one exam on one day (or over its withheld days). It is made once and sent whole."""
    row: dict
    questions: list
    whole: bool     # every question of it is in `questions`
    small: bool     # fewer than 10 students
    waiting: bool   # an attempt waits for a teacher


class Tally:
    """Attempts at exams and the answers in them, added up over one day or over some withheld days."""

    def __init__(self):
        self.attempts = defaultdict(list)   # exam -> [(student, a retake?, hundredths of a percent or None: waiting)]
        self.answers = defaultdict(dict)    # exam -> question -> [(student, earned, possible)] in hundredths of a mark

    def exam(self, exam, pass_mark):
        rows, answers = self.attempts[exam], self.answers[exam]
        everyone = group([user for user, _retake, _pct in rows])
        waiting = [u for u, _retake, pct in rows if pct is None]
        if everyone.small:
            row = dict.fromkeys(('attempts', 'retakes', 'ungraded', 'with_pass_mark', 'passed', 'failed', 'score_sum'), SMALL)
            few = {'answered': SMALL, 'marks_earned': SMALL, 'marks_possible': SMALL, 'small_side': None}
            return Exam({'id': exam, 'title': None, **row}, [{'id': q, 'exam_id': exam, **few} for q in sorted(answers)],
                        True, True, bool(waiting))
        again, first = (group([u for u, retake, _pct in rows if retake is wanted]) for wanted in (True, False))
        graded = [(u, pct) for u, _retake, pct in rows if pct is not None]
        line = None if pass_mark is None else pass_mark * 100
        ends = ([u for u, pct in graded if line is not None and pct >= line],
                [u for u, pct in graded if line is not None and pct < line], waiting)
        out = wh.outcome(everyone, group(waiting), group([u for u, _pct in graded]), group(ends[0]), group(ends[1]), pass_mark,
                         union=lambda chosen: len(set().union(*(ends[i] for i in chosen))))
        # A question that is not in every attempt would tell by its `answered` how many miss it, and the schema has no word
        # for that: it is left out, and the document says so.
        everywhere = [q for q in sorted(answers) if len(answers[q]) == len(rows)]
        whole = len(everywhere) == len(answers)
        sides = [len({u for u, pct in graded if pct > 0}), len({u for u, pct in graded if pct < wh.FULL})]
        for given in answers.values():
            sides += [len({u for u, earned, _possible in given if earned > 0}),
                      len({u for u, earned, possible in given if earned < possible})]
        marks = whole and wh.marks_open(out, sides)
        questions = [{'id': q, 'exam_id': exam, 'answered': everyone.value,
                      'marks_earned': sum(earned for _u, earned, _possible in answers[q]) if marks else HIDDEN,
                      'marks_possible': sum(possible for _u, _earned, possible in answers[q]), 'small_side': None}
                     for q in everywhere]
        row = {'id': exam, 'title': None, 'attempts': everyone.value, 'retakes': wh.beside(again, (everyone, first)),
               **out._asdict(), 'score_sum': sum(pct for _u, pct in graded) if marks else HIDDEN}
        return Exam(row, questions, whole, False, bool(waiting))


def read(attempts, wanted=None):
    """The queryset `attempts` added up; of them those that `wanted(exam, when)` takes (None: all)."""
    earlier = AssessmentAttempt.objects.filter(user=OuterRef('user'), assessment=OuterRef('assessment')).filter(
        Q(submitted_at__lt=OuterRef('submitted_at')) | Q(submitted_at=OuterRef('submitted_at'), id__lt=OuterRef('id')))
    rows = {row[0]: row[1:] for row in attempts.order_by().annotate(_retake=Exists(earlier)).values_list(
        'id', 'user_id', 'assessment_id', 'submitted_at', '_retake', 'review_status', 'score_pct', 'final_pct')
        if wanted is None or wanted(row[2], row[3])}
    tally = Tally()
    for user, exam, _when, retake, status, auto, final in rows.values():
        tally.attempts[exam].append((user, retake, grade(status, auto, final)))
    from courses.grading import effective_records
    for ids in _chunks(rows):   # the answers are by far the biggest part of a row: a few at a time
        reviews = defaultdict(list)
        for review in AnswerReview.objects.filter(attempt__in=ids):
            reviews[review.attempt_id].append(review)
        for pk, answers in AssessmentAttempt.objects.filter(pk__in=ids).order_by().values_list('id', 'answers').iterator():
            user, exam = rows[pk][:2]
            seen = set()
            for record in effective_records(SimpleNamespace(answers=answers if isinstance(answers, list) else []), reviews[pk]):
                question, possible = record.get('id'), hundredths(record['marks'])
                if type(question) is not int or question < 1 or possible <= 0 or question in seen or record['needs_review']:
                    continue
                seen.add(question)
                earned = max(0, min(hundredths(record['marks_awarded']), possible))
                tally.answers[exam].setdefault(question, []).append((user, earned, possible))
    return tally


def grade(status, auto, final):
    """The attempt's percentage in hundredths: the teacher's final one when there is one; None while it waits for a teacher."""
    if status == AssessmentAttempt.REVIEW_PENDING:
        return None
    reviewed = status == AssessmentAttempt.REVIEW_REVIEWED and final is not None
    return max(0, min(hundredths(final if reviewed else auto), wh.FULL))


def _pass_marks(exams):
    """As they are today: an attempt does not keep the mark it was made under."""
    return dict(Assessment.objects.filter(pk__in=exams).values_list('pk', 'pass_mark_pct'))


class Found(NamedTuple):
    """Exams that can be sent now, and what is known about the others."""
    exams: list     # of Exam
    small: list     # ids of the exams of fewer than 10 students
    waiting: set    # ids of those that are not sent yet: a teacher has still to mark one
    missing: set    # ids of those that are not sent at all (of a month's rest)


def day_exams(day, last=False):
    """An exam of 10 students or more goes when nobody waits for a mark any more, as what is sent is never changed. `last`:
    there is no later night, so it goes as it is."""
    start, end = bounds(day)
    tally = read(AssessmentAttempt.objects.filter(_students('user__'), submitted_at__gte=start, submitted_at__lt=end))
    marks = _pass_marks(tally.attempts)
    exams = [tally.exam(exam, marks.get(exam)) for exam in sorted(tally.attempts)]
    ready = [exam for exam in exams if last or exam.small or not exam.waiting]
    return Found(ready, [exam.row['id'] for exam in exams if exam.small], {exam.row['id'] for exam in exams if exam not in ready}, set())


def month_rest(withheld, last=False):
    """The withheld days of a month added up, sent with its last day. `withheld`: {day: the exams of it that were sent as
    `"<10"`}, of every day of the month that is sent: these days never change.

    An exam comes back when at least two of its days were withheld and 10 different students stand behind them, and not when
    the total tells the days (`_tells`). Its questions come over the same days, never over others: the difference would be
    about the days between."""
    days = defaultdict(set)
    for day, exams in withheld.items():
        for exam in exams:
            days[exam].add(day)
    several = {exam: found for exam, found in days.items() if len(found) > 1}
    missing = set(days) - set(several)
    if not several:
        return Found([], [], set(), missing)
    tally = read(AssessmentAttempt.objects.filter(
        _students('user__'), assessment__in=several, submitted_at__gte=bounds(min(withheld))[0],
        submitted_at__lt=bounds(max(withheld))[1]), lambda exam, when: when.astimezone(TZ).date() in several[exam])
    marks = _pass_marks(several)
    ready, waiting = [], set()
    for exam, found in sorted(several.items()):
        rows = tally.attempts[exam]
        made = tally.exam(exam, marks.get(exam)) if rows else None
        if made is None or made.small or _tells(found, len(rows), sum(not retake for _user, retake, _pct in rows)):
            missing.add(exam)
        elif made.waiting and not last:
            waiting.add(exam)
        else:
            ready.append(made)
    return Found(ready, [], waiting, missing)


def _tells(days, total, firsts):
    """Two days of under 10 students with 18 first attempts are 9 and 9; twelve such days with 12 attempts are 1 each."""
    return firsts >= (wh.MINIMUM - 1) * len(days) or total <= len(days)


def add(held, found):
    """Puts the exams of `found` that are not in `held` ({'exams', 'questions'}, as sent) beside those that are; a row that
    was sent is left as it is. -> (the two lists, the names of those that are not whole)"""
    exams, questions = list(held['exams']), list(held['questions'])
    have, cut = {row['id'] for row in exams}, set()
    for exam in sorted(found.exams, key=lambda e: (e.small, -e.row['attempts'] if not e.small else 0, e.row['id'])):
        if exam.row['id'] in have:
            continue
        if len(exams) >= MAX_EXAMS:
            cut |= {'exams', 'questions'}
            break
        exams.append(exam.row)
        room = MAX_QUESTIONS - len(questions)
        questions += exam.questions[:room]
        if not exam.whole or len(exam.questions) > room:
            cut.add('questions')
    return {'exams': sorted(exams, key=lambda row: row['id']),
            'questions': sorted(questions, key=lambda row: (row['exam_id'], row['id']))}, cut


def day_counts(day, tracker, last=False):
    """(hours and devices, the exams of the day)"""
    return {'hours': hours(day) if tracker else None, 'devices': devices(day) if tracker else None}, day_exams(day, last)


# ── the state at the end of the month ──────────────────────────────────────────
def _users(rows):
    return set(rows.order_by().values_list('user_id', flat=True).distinct())


def active(start, end):
    """Opened the platform or a lecture, or handed in an exam: as `active_30d` of the daily report. A day of study is that
    too, and counts for the months of joining, so it counts here."""
    student = _students('user__')
    days = {'date__gte': start.astimezone(TZ).date(), 'date__lt': end.astimezone(TZ).date()}
    return (_users(StudyDay.objects.filter(student, seconds__gt=0, **days))
            | _users(BehaviorSession.objects.filter(student, started_at__gte=start, started_at__lt=end))
            | _users(AssessmentAttempt.objects.filter(student, submitted_at__gte=start, submitted_at__lt=end))
            | _users(LectureOpening.objects.filter(student, opened_at__gte=start, opened_at__lt=end))
            | _users(LectureProgress.objects.filter(student).filter(   # openings from before each one was kept
                Q(last_opened_at__gte=start, last_opened_at__lt=end) | Q(first_opened_at__gte=start, first_opened_at__lt=end))))


def paying(start, end):
    """(students who paid something from `start` to `end`, students whose access to a course they paid for runs at `end`)"""
    from core.feature_flags import is_enabled
    from payments.choices import ORDER_STATUS_PAID
    from payments.models import Enrollment, Order, OrderItem
    student = _students('user__')
    paid = Order.objects.filter(student, status=ORDER_STATUS_PAID, total_amount__gt=0, paid_at__lt=end)
    bought = OrderItem.objects.filter(order__user=OuterRef('user'), course=OuterRef('course'), order__status=ORDER_STATUS_PAID,
                                      order__total_amount__gt=0)
    running = Enrollment.objects.filter(student, Exists(bought), created_at__lt=end)
    if is_enabled('course_access_duration'):   # the rule of payments/access.py valid_enrollments, at the end of the day
        running = running.filter(Q(expires_at__isnull=True) | Q(expires_at__gt=end))
    return _users(paid.filter(paid_at__gte=start)), _users(running)


def activity(active_users, paid, access, column, earlier=()):
    """(the block, `floor`). `column`: the students active in the month by month of joining, as sent; `active_30d` is their
    total, so it is sent only beside all of them. Where it is withheld, a part of it may say no more about it than the column
    does: `floor` is the sum that the column shows, and None where the total is sent. `earlier`: the `activity` of the earlier
    states (the students with access run on)."""
    total = of_students(len(active_users))
    floor = None if total.small or wh.total_open(total.value, column) else sum(n for n in column if type(n) is int)

    def both(other):
        part = of_students(len(active_users & other))
        wholes = [(of_students(len(other)), of_students(len(other) - part.value))]
        if floor is None:
            wholes.append((total, of_students(total.value - part.value)))
        return _under(wh.beside(part, *wholes), floor)
    running = {'with_paid_access': wh.alone(of_students(len(access)))}
    return {'active_30d': wh.alone(total) if floor is None else HIDDEN, 'active_with_paid_access': both(access),
            'paid_30d': wh.alone(of_students(len(paid))), 'active_and_paid_30d': both(paid),
            **(running if wh.still_open(running, earlier) else {'with_paid_access': HIDDEN})}, floor


def _under(part, floor):
    return HIDDEN if floor is not None and type(part) is int and part > floor else part


def _lecture_order(nodes, seen):
    for node in nodes:
        if node['kind'] == 'lecture' and node['obj'].pk not in seen:   # placed twice in the course: at its first place
            seen.append(node['obj'].pk)
        _lecture_order(node['children'], seen)
    return seen


def courses(end, earlier=()):
    """(rows, the names of the lists that are not whole): the courses most students opened something of, by today's order.
    `earlier`: the `courses` of the earlier states. These numbers run on: see `_moved`."""
    from courses import tree
    opened = LectureProgress.objects.filter(_students('user__'), first_opened_at__lt=end).order_by()
    biggest = list(opened.filter(course__is_active=True).values_list('course_id').annotate(n=Count('user', distinct=True))
                   .order_by('-n', 'course_id').values_list('course_id', flat=True)[:MAX_COURSES + 1])
    truncated = {'courses'} if len(biggest) > MAX_COURSES else set()
    sent = defaultdict(list)   # (course, lecture) -> its numbers in each earlier state
    for state in earlier:
        for row in state:
            for lecture in row['lectures']:
                sent[row['id'], lecture['id']].append(_running(lecture, row['lectures'][0]))
    rows = []
    for course in sorted(biggest[:MAX_COURSES]):
        order = _lecture_order(tree.load_tree(course=course, include_assessments=False), [])
        if len(order) > MAX_LECTURES:
            truncated.add('lectures')
            order = order[:MAX_LECTURES]
        if not order:
            continue
        started = Exists(LectureProgress.objects.filter(user=OuterRef('user'), course=course, lecture=order[0],
                                                        first_opened_at__lt=end))
        found = {row['lecture_id']: row for row in opened.filter(course=course, lecture__in=order).values('lecture_id')
                 .annotate(opened=Count('id'), completed=Count('id', filter=Q(completed_at__lt=end)),
                           reached=Count('id', filter=started))}
        nobody = {'opened': 0, 'completed': 0, 'reached': 0}
        first = found.get(order[0], nobody)['opened']
        made = [_lecture(pk, found.get(pk, nobody), first) for pk in order]
        start = _moved(made[0], made[0], sent[course, order[0]])
        rows.append({'id': course, 'title': None, 'lectures': [
            start, *(_moved(row, start, sent[course, row['id']]) for row in made[1:])]})
    return rows, truncated


def _moved(row, first, earlier):   # `first`: the course's first lecture, as it is sent
    """A lecture's numbers as they can be sent after those of `earlier` months: what has changed by 1 to 9 since one of them is
    withheld. That is a part when it is the part or what the part leaves, as `beside` would do, and all when it is the whole.
    A withheld part always says `HIDDEN`: with `SMALL` for some of them, the others would say "not few" and a later month tell
    the number."""
    now = _running(row, first)

    def still(*names):
        return wh.still_open({name: now[name] for name in names}, earlier)
    if not still('opened'):
        return {'id': row['id'], **dict.fromkeys(('opened', 'completed', 'reached'), HIDDEN)}
    given = type(row['reached']) is int and first['opened'] not in (HIDDEN,)   # never a word about a withheld first lecture
    reached = row['reached'] if given and still('reached', 'skipped', 'not_reached') else HIDDEN
    if row['opened'] in (SMALL,):
        return {**row, 'reached': reached}
    return {**row, 'completed': row['completed'] if type(row['completed']) is int and still('completed', 'begun') else HIDDEN,
            'reached': reached}


def _running(row, first):
    """What a reader has of a lecture: its numbers, and what is between them."""
    def less(whole, part):
        return whole - part if type(whole) is int and type(part) is int else None
    return {**{name: row[name] for name in ('opened', 'completed', 'reached')}, 'begun': less(row['opened'], row['completed']),
            'skipped': less(row['opened'], row['reached']), 'not_reached': less(first['opened'], row['reached'])}


def _lecture(pk, row, first):
    whole, done, reached = (of_students(row[name]) for name in ('opened', 'completed', 'reached'))
    first = of_students(first)
    return {'id': pk, 'opened': wh.alone(whole),
            'completed': wh.beside(done, (whole, of_students(whole.value - done.value))),
            'reached': wh.beside(reached, *((w, of_students(w.value - reached.value)) for w in (whole, first)))}


def _number(month):
    return month.year * MONTHS + month.month - 1


def cohorts(day, active_users, earlier=None):
    """By Cairo month of joining, the newest 24: the students, and how many were active in each calendar month since.
    `active_users`: those of the month of `day`. `earlier`: (the month, the `cohorts`) of the newest earlier state: what it said
    is said again and not counted again, so only the months after it are new."""
    _start, end = bounds(day)
    now = _number(day)
    oldest = now - MAX_COHORTS + 1
    since = bounds(date(oldest // MONTHS, oldest % MONTHS + 1, 1))[0]
    joined = {}
    for user, when in get_user_model().objects.filter(_students(), date_joined__gte=since, date_joined__lt=end).values_list(
            'pk', 'date_joined'):
        joined[user] = _number(when.astimezone(TZ))
    months = defaultdict(set)   # user -> the months they were active in

    def add(rows, moment, **when):
        rows = rows.filter(_students('user__'), **when).order_by()
        zone = {} if moment == 'date' else {'tzinfo': TZ}
        for user, month in rows.annotate(_month=TruncMonth(moment, **zone)).values_list('user_id', '_month').distinct():
            if user in joined:
                months[user].add(_number(month))
    for model, moment in ((BehaviorSession, 'started_at'), (AssessmentAttempt, 'submitted_at'), (LectureOpening, 'opened_at'),
                          (LectureProgress, 'first_opened_at'), (LectureProgress, 'last_opened_at')):
        add(model.objects.all(), moment, **{f'{moment}__gte': since, f'{moment}__lt': end})
    add(StudyDay.objects.filter(seconds__gt=0), 'date', date__gte=since.astimezone(TZ).date(), date__lte=day)

    for user in joined:   # the month that ends: the very students of `active_30d`
        (months[user].add if user in active_users else months[user].discard)(now)

    size, seen = Counter(joined.values()), defaultdict(Counter)
    for user, active_in in months.items():
        seen[joined[user]].update(active_in)
    known, held = earlier or (oldest - 1, [])
    held = {row['month']: row for row in held}
    rows = []
    for month in range(oldest, now + 1):
        name = f'{month // MONTHS:04d}-{month % MONTHS + 1:02d}'
        row = held.get(name)
        if row is None:
            if month <= known or not size[month]:   # an earlier state said that nobody joined then
                continue
            row = {'month': name, 'joined': wh.alone(of_students(size[month])), 'active': []}
        whole = of_students(row['joined'] if type(row['joined']) is int else max(1, min(size[month], wh.MINIMUM - 1)))
        new = range(month + 1 + len(row['active']), now + 1)
        rows.append({**row, 'active': row['active'] + [_active_of(whole, seen[month][later]) for later in new]})
    return rows


def _active_of(whole, number):
    """`whole` may have been counted earlier: an account that changed since can make the part the bigger one."""
    if number > whole.value:
        return HIDDEN if not whole.small else SMALL
    return wh.beside(of_students(number), (whole, of_students(whole.value - number)))


SCORE_BANDS = ((20, '0_20'), (40, '21_40'), (60, '41_60'), (80, '61_80'), (100, '81_100'))
RECORDING_BANDS = ((1, '1'), (5, '2_5'), (20, '6_20'), (10 ** 9, 'over_20'))


def _sides(recorded, others, floor):
    """The students with and without a recording. Where their total is withheld (`floor`: see `activity`) nothing here depends
    on it: the first is sent for its own size and the second never."""
    sizes = [of_students(recorded), of_students(others)]
    if floor is not None:
        return [HIDDEN if sizes[0].small else _under(recorded, floor), HIDDEN]
    return wh.split(sizes) if recorded + others >= wh.MINIMUM else [wh.alone(size) for size in sizes]


def speaking(start, end, active_users, floor=None):
    """AI Speaking of the month: the students with a recording, beside the active ones without: together they are
    `active_30d`. `floor`: see `activity`.

    Their exam attempts are never given. They are made of the attempts of the days: every attempt at an exam with a spoken
    question is by a student with a recording, so what the days do not show of them would be a withheld day."""
    from speaking.models import STATUS_READY, SpeakingConfig
    weights = {c.question_id: c.criteria_points for c in SpeakingConfig.objects.all()}
    taken, scores = Counter(), defaultdict(list)
    for user, question, status, got in recordings().filter(created_at__gte=start, created_at__lt=end).values_list(
            'user_id', 'question_id', 'status', 'result__scores'):
        if user not in active_users:   # the two sides are `active_30d`, no one else
            continue
        taken[user] += 1
        share = _share(got, weights.get(question)) if status == STATUS_READY else None
        if share is not None:
            scores[user].append(share)
    words = _sides(len(taken), len(active_users) - len(taken), floor)

    def block(word):
        rest = word if word in (0, SMALL) else HIDDEN
        return {'students': word, 'exam_attempts': rest, 'score_sum': rest}

    def bands(names, found):
        """`found`: a band's name for each student with a recording."""
        if words[0] in (SMALL, HIDDEN):
            return dict.fromkeys(names, words[0])
        sizes = Counter(found)
        return dict(zip(names, wh.split([of_students(sizes[name]) for name in names])))

    def score_band(user):
        if not scores[user]:
            return 'not_scored'
        average = (Decimal(str(sum(scores[user]) / len(scores[user]))) * 100).quantize(Decimal(1), rounding=ROUND_HALF_UP)
        return _band(SCORE_BANDS, average)
    return {'with_recording': block(words[0]), 'without_recording': block(words[1]),
            'by_score': bands([name for _top, name in SCORE_BANDS] + ['not_scored'], [score_band(user) for user in taken]),
            'by_recordings': bands([name for _top, name in RECORDING_BANDS],
                                   [_band(RECORDING_BANDS, n) for n in taken.values()])}


def _band(bands, value):
    return next(name for top, name in bands if value <= top)


def has_state(day):
    """A state is counted over one calendar month and sent with its last day: one time for each month, so that no two of them
    share a day. Two that did would give away the days between by their difference."""
    return (day + timedelta(days=1)).day == 1


def month_state(day, speaking_on, earlier=()):
    """(the `state` block of the month that ends with `day`, the names of the lists that are not whole). `earlier`: [(last day,
    state)] of the months before it that have one, oldest first. In the schema's names `30d` is that month."""
    end = bounds(day)[1]
    start = bounds(day.replace(day=1))[0]
    active_users = active(start, end)
    states = [state for _day, state in earlier]
    rows, truncated = courses(end, [state['courses'] for state in states])
    joined = cohorts(day, active_users, (_number(earlier[-1][0]), states[-1]['cohorts']) if earlier else None)
    numbers, floor = activity(active_users, *paying(start, end), [row['active'][-1] for row in joined if row['active']],
                                [state['activity'] for state in states])
    return {'activity': numbers, 'courses': rows, 'cohorts': joined,
            'speaking': speaking(start, end, active_users, floor) if speaking_on else None}, truncated
