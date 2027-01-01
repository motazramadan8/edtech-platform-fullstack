"""The figures of the daily learning document (docs/LEARNING_DOCUMENT.md): one closed Cairo day, read only.

Two kinds: the counts of the day (`day_counts`, counted again every night for 30 nights, as a late grade or an offline
browser changes them) and the state at the end of the day (`day_state`, counted once, on its own night). Every number goes
through withhold.py before it is put in the answer. A "student" is the one of the daily report
(observability/stats.py `_students`): never staff, never an account made by `seed_demo`.

Nothing here writes, and no row is locked. Each query is bounded to the day or to the window that its figure needs.
"""
import re
from collections import Counter, defaultdict
from datetime import date, datetime, time, timedelta, timezone as dt_timezone
from decimal import ROUND_HALF_UP, Decimal
from types import SimpleNamespace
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
WINDOW_DAYS = 30                # of the state: the day and the 29 before it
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
class Tally:
    """Attempts at exams and the answers in them, added up over one day or over some withheld days."""

    def __init__(self):
        self.attempts = defaultdict(list)    # exam -> [(student, a retake?, hundredths of a percent or None: waiting)]
        self.answers = defaultdict(list)     # (exam, question) -> [(student, earned, possible)] in hundredths of a mark

    def exam_row(self, exam, pass_mark):
        rows = self.attempts[exam]
        everyone = group([user for user, _retake, _pct in rows])
        if everyone.small:
            return {'id': exam, 'title': None, **dict.fromkeys(
                ('attempts', 'retakes', 'ungraded', 'with_pass_mark', 'passed', 'failed', 'score_sum'), SMALL)}
        again, first = (group([u for u, retake, _pct in rows if retake is wanted]) for wanted in (True, False))
        waiting = [u for u, _retake, pct in rows if pct is None]
        graded = [(u, pct) for u, _retake, pct in rows if pct is not None]
        line = None if pass_mark is None else pass_mark * 100
        sides = ([u for u, pct in graded if line is not None and pct >= line],
                 [u for u, pct in graded if line is not None and pct < line], waiting)
        out = wh.outcome(everyone, group(waiting), group([u for u, _pct in graded]), group(sides[0]), group(sides[1]),
                         sum(pct for _u, pct in graded), pass_mark,
                         union=lambda chosen: len(set().union(*(sides[i] for i in chosen))))
        return {'id': exam, 'title': None, 'attempts': everyone.value, 'retakes': wh.beside(again, (everyone, first)),
                **out._asdict()}

    def question_row(self, key):
        """The row, or None when its numbers cannot be sent."""
        answers = self.answers[key]
        answered = group([u for u, _earned, _possible in answers])
        everyone = group([u for u, _retake, _pct in self.attempts[key[0]]])
        if everyone.small:
            out = wh.Answers(SMALL, SMALL, SMALL, None)
        else:
            out = wh.question(answered, self._missing(key), sum(e for _u, e, _p in answers), sum(p for _u, _e, p in answers),
                              len({u for u, e, _p in answers if e > 0}), len({u for u, e, p in answers if e < p}))
        return out and {'id': key[1], 'exam_id': key[0], **out._asdict()}

    def _missing(self, key):
        """The attempts at the exam without a marked answer to the question: waiting, or from before it was in the exam."""
        rest = Counter(u for u, _retake, _pct in self.attempts[key[0]])
        rest.subtract(u for u, _earned, _possible in self.answers[key])
        return group([u for u, n in rest.items() for _ in range(max(n, 0))])


def read(attempts, into, wants_exam=None, wants_question=None):
    """Adds the queryset `attempts` up in the tally `into`: the attempts that `wants_exam(exam, when)` takes (None: all), and
    of their answers those that `wants_question(question)` takes (None: none is read)."""
    earlier = AssessmentAttempt.objects.filter(user=OuterRef('user'), assessment=OuterRef('assessment')).filter(
        Q(submitted_at__lt=OuterRef('submitted_at')) | Q(submitted_at=OuterRef('submitted_at'), id__lt=OuterRef('id')))
    rows = {row[0]: row[1:] for row in attempts.order_by().annotate(_retake=Exists(earlier)).values_list(
        'id', 'user_id', 'assessment_id', 'submitted_at', '_retake', 'review_status', 'score_pct', 'final_pct')}
    with_answers = []
    for pk, (user, exam, when, retake, status, auto, final) in rows.items():
        if wants_exam is None or wants_exam(exam, when):
            into.attempts[exam].append((user, retake, grade(status, auto, final)))
            if wants_question is not None:
                with_answers.append(pk)
    from courses.grading import effective_records
    for ids in _chunks(with_answers):   # the answers are by far the biggest part of a row: a few at a time
        reviews = defaultdict(list)
        for review in AnswerReview.objects.filter(attempt__in=ids):
            reviews[review.attempt_id].append(review)
        for pk, answers in AssessmentAttempt.objects.filter(pk__in=ids).order_by().values_list('id', 'answers').iterator():
            user, exam = rows[pk][:2]
            for record in effective_records(SimpleNamespace(answers=answers if isinstance(answers, list) else []), reviews[pk]):
                question, possible = record.get('id'), hundredths(record['marks'])
                if type(question) is not int or question < 1 or possible <= 0 or not wants_question(question):
                    continue
                if not record['needs_review']:
                    earned = max(0, min(hundredths(record['marks_awarded']), possible))
                    into.answers[exam, question].append((user, earned, possible))


def grade(status, auto, final):
    """The attempt's percentage in hundredths: the teacher's final one when there is one; None while it waits for a teacher."""
    if status == AssessmentAttempt.REVIEW_PENDING:
        return None
    reviewed = status == AssessmentAttempt.REVIEW_REVIEWED and final is not None
    return max(0, min(hundredths(final if reviewed else auto), wh.FULL))


def _pass_marks(exams):
    """As they are today: an attempt does not keep the mark it was made under."""
    return dict(Assessment.objects.filter(pk__in=exams).values_list('pk', 'pass_mark_pct'))


def _capped(rows, cap, size):
    """(the `cap` biggest rows, was anything cut?)"""
    rows = sorted(rows, key=lambda row: (-size(row), row['exam_id'] if 'exam_id' in row else 0, row['id']))
    return rows[:cap], len(rows) > cap


def day_exams(day):
    """(exam rows, question rows, the names of the lists that are not whole, what was withheld)"""
    start, end = bounds(day)
    tally = Tally()
    read(AssessmentAttempt.objects.filter(_students('user__'), submitted_at__gte=start, submitted_at__lt=end), tally,
         wants_question=lambda question: True)
    marks = _pass_marks(tally.attempts)
    exams = [tally.exam_row(exam, marks.get(exam)) for exam in tally.attempts]
    questions, withheld = [], {'exams': sorted(row['id'] for row in exams if row['attempts'] in (SMALL,)), 'questions': []}
    truncated = set()
    for key in tally.answers:
        row = tally.question_row(key)
        if row is None:
            truncated.add('questions')   # the schema has no word for it: the row is left out, and the document says so
        else:
            questions.append(row)
        if row is None or row['answered'] in (SMALL,):
            withheld['questions'].append(list(key))
    withheld['questions'].sort()
    return _lists(tally, exams, questions, truncated) + (withheld,)


def _lists(tally, exams, questions, truncated):
    exams, cut = _capped(exams, MAX_EXAMS, lambda row: len(tally.attempts[row['id']]))
    truncated |= {'exams'} if cut else set()
    questions, cut = _capped(questions, MAX_QUESTIONS, lambda row: len(tally.answers[row['exam_id'], row['id']]))
    truncated |= {'questions'} if cut else set()
    return (sorted(exams, key=lambda row: row['id']), sorted(questions, key=lambda row: (row['exam_id'], row['id'])), truncated)


def month_rest(withheld):
    """The withheld days of a month added up, sent with its last day. `withheld`: {day: what day_exams withheld}, of every
    day of the month that is sent. -> (the `rest` block, the names of the lists that are not whole)

    An exam comes back when at least two of its days were withheld and 10 different students stand behind them, and not when the
    total tells the days (`_tells`)."""
    exam_days, question_days = defaultdict(set), defaultdict(set)
    for day, names in withheld.items():
        for exam in names.get('exams', ()):
            exam_days[exam].add(day)
        for exam, question in names.get('questions', ()):
            question_days[exam, question].add(day)
    missing = any(len(days) < 2 for days in (*exam_days.values(), *question_days.values()))
    exam_days = {exam: days for exam, days in exam_days.items() if len(days) > 1}
    question_days = {key: days for key, days in question_days.items() if len(days) > 1}
    exams, questions = [], []
    if not exam_days and not question_days:
        return {'exams': [], 'questions': [], 'withheld': missing}, set()

    def local(when):
        return when.astimezone(TZ).date()
    student = _students('user__')
    first, last = min(withheld), max(withheld)
    when = {'submitted_at__gte': bounds(first)[0], 'submitted_at__lt': bounds(last)[1]}
    whole = Tally()
    if exam_days:
        read(AssessmentAttempt.objects.filter(student, assessment__in=exam_days, **when), whole,
             lambda exam, at: local(at) in exam_days[exam])
        marks = _pass_marks(exam_days)
        for exam, days in exam_days.items():
            rows = whole.attempts[exam]
            firsts = sum(not retake for _user, retake, _pct in rows)
            row = exam in whole.attempts and whole.exam_row(exam, marks.get(exam))
            if not row or row['attempts'] in (SMALL,) or _tells(days, len(rows), firsts):
                missing = True
            else:
                exams.append(row)
    sizes = Tally()
    # The days of a question are its own (one may wait for marks on a day when the exam has enough students), so each set of
    # days is added up by itself.
    by_days = defaultdict(set)
    for (exam, question), days in question_days.items():
        by_days[exam, frozenset(days)].add(question)
    for (exam, days), wanted in by_days.items():
        part = Tally()
        read(AssessmentAttempt.objects.filter(student, assessment=exam, **when), part,
             lambda _exam, at, days=days: local(at) in days, wanted.__contains__)
        for question in wanted:
            key = exam, question
            row = part.question_row(key) if part.answers[key] else None
            if row is None or row['answered'] in (SMALL,) or _tells(days, len(part.answers[key]), len(part.answers[key])):
                missing = True
            else:
                questions.append(row)
                sizes.answers[key] = part.answers[key]
    sizes.attempts = whole.attempts
    exams, questions, truncated = _lists(sizes, exams, questions, set())
    return {'exams': exams, 'questions': questions, 'withheld': missing}, truncated


def _tells(days, total, firsts):
    """Two days of under 10 students with 18 first attempts are 9 and 9; twelve such days with 12 attempts are 1 each."""
    return firsts == (wh.MINIMUM - 1) * len(days) or total <= len(days)


def day_counts(day, tracker):
    """(the `counts` block, the names of the lists that are not whole, what was withheld)"""
    exams, questions, truncated, withheld = day_exams(day)
    counts = {'hours': hours(day) if tracker else None, 'devices': devices(day) if tracker else None,
              'exams': exams, 'questions': questions}
    return counts, truncated, withheld


# ── the state at the end of the day ──────────────────────────────────────────
def _users(rows):
    return set(rows.order_by().values_list('user_id', flat=True).distinct())


def active(start, end):
    """Opened the platform or a lecture, or handed in an exam: as `active_30d` of the daily report."""
    student = _students('user__')
    return (_users(BehaviorSession.objects.filter(student, started_at__gte=start, started_at__lt=end))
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


def activity(active_users, paid, access):
    def both(one, other):
        part = of_students(len(one & other))
        return wh.beside(part, *((of_students(len(s)), of_students(len(s) - part.value)) for s in (one, other)))
    return {'active_30d': wh.alone(of_students(len(active_users))), 'with_paid_access': wh.alone(of_students(len(access))),
            'active_with_paid_access': both(active_users, access), 'paid_30d': wh.alone(of_students(len(paid))),
            'active_and_paid_30d': both(active_users, paid)}


def _lecture_order(nodes, seen):
    for node in nodes:
        if node['kind'] == 'lecture' and node['obj'].pk not in seen:   # placed twice in the course: at its first place
            seen.append(node['obj'].pk)
        _lecture_order(node['children'], seen)
    return seen


def courses(end):
    """(rows, the names of the lists that are not whole): the courses most students opened something of, by today's order."""
    from courses import tree
    opened = LectureProgress.objects.filter(_students('user__'), first_opened_at__lt=end).order_by()
    biggest = list(opened.filter(course__is_active=True).values_list('course_id').annotate(n=Count('user', distinct=True))
                   .order_by('-n', 'course_id').values_list('course_id', flat=True)[:MAX_COURSES + 1])
    truncated = {'courses'} if len(biggest) > MAX_COURSES else set()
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
        rows.append({'id': course, 'title': None,
                     'lectures': [_lecture(pk, found.get(pk, nobody), first) for pk in order]})
    return rows, truncated


def _lecture(pk, row, first):
    whole, done, reached = (of_students(row[name]) for name in ('opened', 'completed', 'reached'))
    first = of_students(first)
    return {'id': pk, 'opened': wh.alone(whole),
            'completed': wh.beside(done, (whole, of_students(whole.value - done.value))),
            'reached': wh.beside(reached, *((w, of_students(w.value - reached.value)) for w in (whole, first)))}


def _number(month):
    return month.year * MONTHS + month.month - 1


def cohorts(day):
    """By Cairo month of joining, the newest 24: the students, and how many were active in each calendar month since."""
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

    size, seen = Counter(joined.values()), defaultdict(Counter)
    for user, active_in in months.items():
        seen[joined[user]].update(active_in)
    rows = []
    for month in sorted(size):
        whole = of_students(size[month])
        rows.append({'month': f'{month // MONTHS:04d}-{month % MONTHS + 1:02d}', 'joined': wh.alone(whole), 'active': [
            wh.beside(of_students(seen[month][later]), (whole, of_students(whole.value - seen[month][later])))
            for later in range(month + 1, now + 1)]})
    return rows


SCORE_BANDS = ((20, '0_20'), (40, '21_40'), (60, '41_60'), (80, '61_80'), (100, '81_100'))
RECORDING_BANDS = ((1, '1'), (5, '2_5'), (20, '6_20'), (10 ** 9, 'over_20'))


def speaking(start, end, active_users):
    """AI Speaking of the last 30 days: the students with a recording, beside the active ones without."""
    from speaking.models import STATUS_READY, SpeakingConfig
    weights = {c.question_id: c.criteria_points for c in SpeakingConfig.objects.all()}
    taken, scores = Counter(), defaultdict(list)
    for user, question, status, got in recordings().filter(created_at__gte=start, created_at__lt=end).values_list(
            'user_id', 'question_id', 'status', 'result__scores'):
        taken[user] += 1
        share = _share(got, weights.get(question)) if status == STATUS_READY else None
        if share is not None:
            scores[user].append(share)
    graded = defaultdict(list)
    for user, *result in AssessmentAttempt.objects.filter(
            _students('user__'), submitted_at__gte=start, submitted_at__lt=end).order_by().values_list(
            'user_id', 'review_status', 'score_pct', 'final_pct'):
        pct = grade(*result)
        if pct is not None:
            graded[user].append(pct)
    sides = set(taken), active_users - set(taken)
    sizes = [of_students(len(side)) for side in sides]
    total = sum(size.value for size in sizes)   # nearly `active_30d`, which is sent: two parts of a known whole
    words = wh.split(sizes) if total >= wh.MINIMUM else [wh.alone(size) for size in sizes]

    def block(word, users):
        made = [user for user in users for _pct in graded.get(user, ())]
        if word in (SMALL,) or (word in (HIDDEN,) and total <= wh.TINY):
            return dict.fromkeys(('students', 'exam_attempts', 'score_sum'), word)
        attempts = wh.alone(group(made))
        return {'students': word, 'exam_attempts': attempts,
                'score_sum': SMALL if attempts in (SMALL,) else sum(pct for user in users for pct in graded.get(user, ()))}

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
    return {'with_recording': block(words[0], sides[0]), 'without_recording': block(words[1], sides[1]),
            'by_score': bands([name for _top, name in SCORE_BANDS] + ['not_scored'], [score_band(user) for user in taken]),
            'by_recordings': bands([name for _top, name in RECORDING_BANDS],
                                   [_band(RECORDING_BANDS, n) for n in taken.values()])}


def _band(bands, value):
    return next(name for top, name in bands if value <= top)


def day_state(day, speaking_on):
    """(the `state` block, the names of the lists that are not whole)"""
    end = bounds(day)[1]
    start = bounds(day - timedelta(days=WINDOW_DAYS - 1))[0]
    active_users = active(start, end)
    rows, truncated = courses(end)
    return {'activity': activity(active_users, *paying(start, end)), 'courses': rows, 'cohorts': cohorts(day),
            'speaking': speaking(start, end, active_users) if speaking_on else None}, truncated
