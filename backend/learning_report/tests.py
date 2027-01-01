"""The daily learning document on the backend's side: the figures, the revisions and POST /internal/learning/. Every document
made here goes through the panel's own check (reporting_agent/learning_schema.py)."""
import json
import random
from contextlib import contextmanager
from datetime import date, datetime, timedelta
from unittest import mock

from django.contrib.auth import get_user_model
from django.test import TestCase, override_settings

from core.models import DemoRecord
from core.testing import Factory
from courses.models import (
    AnswerReview, AssessmentAttempt, ContentPlacement, LectureOpening, LectureProgress, StudyDay, WatchBeat,
)
from learning_report import figures, services
from learning_report.models import LearningDay
from learning_report.withhold import HIDDEN, SMALL
from payments.models import Enrollment, Order, OrderItem
from reporting_agent import learning_schema as panel
from tracking.models import BehaviorEvent, BehaviorSession

User = get_user_model()
URL = '/internal/learning/'
SECRET = 's' * 48
DAY = date(2026, 11, 17)
SERVER = '00000000-0000-4000-8000-000000000001'


def at(day, hour=12, minute=0):
    return datetime(day.year, day.month, day.day, hour, minute, tzinfo=figures.TZ)


def students(number, joined=at(date(2026, 9, 10))):
    made = User.objects.bulk_create([User(phone_number=Factory.phone(), user_type='STUDENT', password='!') for _ in range(number)])
    User.objects.filter(pk__in=[user.pk for user in made]).update(date_joined=joined)   # auto_now_add
    return made


def answer(question, awarded=1, marks=1, manual=False):
    return {'id': question, 'type': 'MCQ', 'marks': str(marks), 'marks_awarded': '0' if manual else str(awarded),
            'is_correct': None if manual else awarded == marks}


def attempt(user, exam, when, pct=100.0, status='AUTO', final=None, answers=()):
    row = AssessmentAttempt.objects.create(user=user, assessment=exam, score_pct=pct, final_pct=final, review_status=status,
                                           answers=list(answers))
    AssessmentAttempt.objects.filter(pk=row.pk).update(submitted_at=when)
    return row


def session(user, when, browser='', word=None):
    row = BehaviorSession.objects.create(user=user, session_id=f's{BehaviorSession.objects.count()}-{user.pk}', user_agent=browser)
    BehaviorSession.objects.filter(pk=row.pk).update(started_at=when)
    BehaviorEvent.objects.create(user=user, session=row, session_key=row.session_id, event_type='session_start', timestamp=when,
                                 metadata={'device': word} if word else {})
    return row


def progress(user, course, lecture, when, **extra):
    row = LectureProgress.objects.create(user=user, course=course, lecture=lecture, last_opened_at=when, **extra)
    LectureProgress.objects.filter(pk=row.pk).update(first_opened_at=when)
    return row


def checked(document):
    """The document as the agent sends it, through the panel's check."""
    payload = panel.canonical({**document, 'server': SERVER})
    panel.parse(payload)
    return document


@contextmanager
def night(day):
    """The night after `day`."""
    with mock.patch('learning_report.services.today', return_value=day + timedelta(days=1)):
        yield


class DayFigures(TestCase):
    def setUp(self):
        self.users = students(30)
        self.exam = Factory.assessment()
        self.exam.pass_mark_pct = 50
        self.exam.save()

    def test_the_bounds_of_a_day_are_cairo_s(self):
        start, end = figures.bounds(DAY)
        self.assertEqual((start.isoformat(), end.isoformat()), ('2026-11-16T22:00:00+00:00', '2026-11-17T22:00:00+00:00'))
        lengths = {(figures.bounds(d)[1] - figures.bounds(d)[0]).total_seconds() / 3600
                   for d in (date(2026, 1, 1) + timedelta(days=n) for n in range(365))}
        self.assertEqual(lengths, {23, 24, 25})

    def test_an_exam_of_the_day(self):
        for n, user in enumerate(self.users):
            attempt(user, self.exam, at(DAY), pct=80.0 if n < 18 else 33.3)
        for user in self.users[:10]:
            attempt(user, self.exam, at(DAY, 20), pct=10.0, status='REVIEWED', final=55.5)
        attempt(self.users[0], self.exam, at(DAY - timedelta(days=1), 23, 59))   # another day: and so one retake more
        attempt(self.users[1], self.exam, at(DAY + timedelta(days=1), 0))
        exams, questions, truncated, withheld = figures.day_exams(DAY)
        self.assertEqual(exams, [{'id': self.exam.pk, 'title': None, 'attempts': 40, 'retakes': 11, 'ungraded': 0,
                                  'with_pass_mark': 40, 'passed': 28, 'failed': 12,
                                  'score_sum': 18 * 8000 + 12 * 3330 + 10 * 5550}])
        self.assertEqual((questions, truncated, withheld), ([], set(), {'exams': [], 'questions': []}))

    def test_staff_and_demo_accounts_are_in_no_figure(self):
        DemoRecord.objects.create(obj=self.users[0])
        User.objects.filter(pk=self.users[1].pk).update(is_staff=True)
        for user in self.users:
            attempt(user, self.exam, at(DAY))
            session(user, at(DAY), word='phone')
        counts, *_ = figures.day_counts(DAY, True)
        self.assertEqual(counts['exams'][0]['attempts'], 28)
        self.assertEqual(counts['devices']['phone'], 28)
        self.assertEqual(counts['hours'][12], 28)
        self.assertEqual(figures.day_state(DAY, False)[0]['activity']['active_30d'], 28)
        self.assertEqual(figures.cohorts(DAY)[0]['joined'], 28)

    def test_an_exam_without_a_pass_mark(self):
        self.exam.pass_mark_pct = None
        self.exam.save()
        for user in self.users:
            attempt(user, self.exam, at(DAY), pct=70.0)
        row = figures.day_exams(DAY)[0][0]
        self.assertEqual([row[k] for k in ('with_pass_mark', 'passed', 'failed', 'score_sum')], [0, 0, 0, 30 * 7000])

    def test_few_students_with_many_attempts_are_few(self):
        for _ in range(5):
            for user in self.users[:9]:
                attempt(user, self.exam, at(DAY), answers=[answer(1)])
        exams, questions, _truncated, withheld = figures.day_exams(DAY)
        self.assertEqual({v for k, v in exams[0].items() if k not in ('id', 'title')}, {SMALL})
        self.assertEqual({v for k, v in questions[0].items() if k not in ('id', 'exam_id', 'small_side')}, {SMALL})
        self.assertEqual(withheld, {'exams': [self.exam.pk], 'questions': [[self.exam.pk, 1]]})

    def test_the_marks_of_a_question(self):
        rows = []
        for n, user in enumerate(self.users):
            rows.append(attempt(user, self.exam, at(DAY), answers=[
                answer(5, 0.5 if n < 12 else 0, 1), answer(6, 1 if n else 0), answer(7, 2, 2), answer(8, manual=True, marks=3)]))
        for row in rows[:15]:
            AnswerReview.objects.create(attempt=row, question_id=8, marks_awarded=1.5)
        _exams, questions, truncated, _withheld = figures.day_exams(DAY)
        base = {'exam_id': self.exam.pk}
        self.assertEqual(questions, [
            {'id': 5, **base, 'answered': 30, 'marks_earned': 600, 'marks_possible': 3000, 'small_side': None},
            {'id': 6, **base, 'answered': 30, 'marks_earned': HIDDEN, 'marks_possible': 3000, 'small_side': 'lost'},
            {'id': 7, **base, 'answered': 30, 'marks_earned': 6000, 'marks_possible': 6000, 'small_side': None},
            {'id': 8, **base, 'answered': 15, 'marks_earned': 2250, 'marks_possible': 4500, 'small_side': None}])
        self.assertEqual(truncated, set())

    def test_a_question_that_would_tell_how_many_wait_is_left_out(self):
        for n, user in enumerate(self.users):
            attempt(user, self.exam, at(DAY), answers=[answer(5, manual=n < 2)])
        _exams, questions, truncated, withheld = figures.day_exams(DAY)
        self.assertEqual((questions, truncated, withheld['questions']), ([], {'questions'}, [[self.exam.pk, 5]]))

    def test_broken_answers_do_no_harm(self):
        for user in self.users:
            attempt(user, self.exam, at(DAY), answers=['x', None, {'marks': 1}, {'id': 'a'}, {'id': True}, answer(3)])
        self.assertEqual([row['id'] for row in figures.day_exams(DAY)[1]], [3])

    def test_the_hours(self):
        lecture, course = Factory.lecture(), Factory.course()
        for user in self.users[:12]:
            session(user, at(DAY, 0, 5))
            LectureOpening.objects.create(user=user, course=course, lecture=lecture, opened_at=at(DAY, 0, 50))
            progress(user, course, lecture, at(DAY, 1), last_heartbeat_at=at(DAY + timedelta(days=1), 9))
            WatchBeat.objects.create(user=user, course=course, lecture=lecture, created_at=at(DAY, 23, 59), position=1)
            WatchBeat.objects.create(user=user, course=course, lecture=lecture, created_at=at(DAY + timedelta(days=1)), position=1)
        for user in self.users[:3]:
            attempt(user, self.exam, at(DAY, 15))
        self.assertEqual(figures.hours(DAY), [12] + [0] * 14 + [SMALL] + [0] * 7 + [12])

    def test_an_hour_that_does_not_exist_is_null(self):
        spring = next(d for d in (date(2026, 4, 1) + timedelta(days=n) for n in range(60))
                      if figures.bounds(d)[1] - figures.bounds(d)[0] == timedelta(hours=23))
        autumn = next(d for d in (date(2026, 10, 1) + timedelta(days=n) for n in range(60))
                      if figures.bounds(d)[1] - figures.bounds(d)[0] == timedelta(hours=25))
        self.assertEqual(figures.hours(spring).count(None), 1)
        self.assertNotIn(None, figures.hours(autumn))

    def test_the_devices(self):
        mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)'
        for browser, word, want in (
                ('', 'laptop', 'computer'), ('x', 'phone', 'phone'), (mac, 'tablet', 'tablet'), (mac, None, 'unknown'),
                ('Mozilla/5.0 (Linux; Android 14; K) Mobile Safari', None, 'phone'), ('Mozilla/5.0 (Linux; Android 14)', None, 'tablet'),
                ('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)', None, 'phone'), ('Mozilla/5.0 (X11; Linux x86_64)', None, 'computer'),
                ('Mozilla/5.0 (Windows NT 10.0)', 'fridge', 'computer'), ('', None, 'unknown')):
            self.assertEqual(figures.device(word, browser), want, (browser, word))
        for user in self.users[:12]:
            session(user, at(DAY), word='phone')
            session(user, at(DAY, 20), word='phone')
        for _ in range(4):   # many sessions of few students
            for user in self.users[:3]:
                session(user, at(DAY), word='laptop')
        self.assertEqual(figures.devices(DAY), {'phone': 24, 'tablet': 0, 'computer': SMALL, 'unknown': 0})

    def test_the_rest_of_a_month(self):
        days = [DAY + timedelta(days=n) for n in range(3)]
        for n, day in enumerate(days):
            for user in self.users[n * 6:n * 6 + 6]:
                attempt(user, self.exam, at(day), answers=[answer(5)])
        held = {day: figures.day_exams(day)[3] for day in days}
        rest, truncated = figures.month_rest(held)
        self.assertEqual((rest['exams'][0]['attempts'], rest['questions'][0]['answered'], rest['withheld'], truncated),
                         (18, 18, False, set()))
        self.assertEqual(figures.month_rest({days[0]: held[days[0]]})[0], {'exams': [], 'questions': [], 'withheld': True})
        self.assertEqual(figures.month_rest({days[0]: {}})[0], {'exams': [], 'questions': [], 'withheld': False})

    def test_a_rest_that_tells_its_days_is_left_out(self):
        for n in (0, 1):   # two days of under 10 with 18 together are 9 and 9
            for user in self.users[n * 9:n * 9 + 9]:
                attempt(user, self.exam, at(DAY + timedelta(days=n)))
        held = {day: figures.day_exams(day)[3] for day in (DAY, DAY + timedelta(days=1))}
        self.assertEqual(figures.month_rest(held)[0], {'exams': [], 'questions': [], 'withheld': True})
        other = Factory.assessment()
        days = [DAY + timedelta(days=n) for n in range(11)]
        for day, user in zip(days, self.users):   # eleven days with one each
            attempt(user, other, at(day))
        self.assertEqual(figures.month_rest({day: {'exams': [other.pk]} for day in days})[0]['withheld'], True)

    def test_the_caps(self):
        for user in self.users[:12]:
            attempt(user, self.exam, at(DAY), answers=[answer(n) for n in range(1, 8)])
        small = Factory.assessment()
        attempt(self.users[0], small, at(DAY))
        with mock.patch.object(figures, 'MAX_EXAMS', 1), mock.patch.object(figures, 'MAX_QUESTIONS', 5):
            exams, questions, truncated, _withheld = figures.day_exams(DAY)
        self.assertEqual(([e['id'] for e in exams], [q['id'] for q in questions]), ([self.exam.pk], [1, 2, 3, 4, 5]))
        self.assertEqual(truncated, {'exams', 'questions'})


class StateFigures(TestCase):
    def setUp(self):
        self.users = students(40)
        self.end = figures.bounds(DAY)[1]
        self.start = figures.bounds(DAY - timedelta(days=29))[0]

    def buy(self, user, course, total=100, when=at(DAY)):
        order = Order.objects.create(user=user, status='PAID', payment_method='INSTAPAY', total_amount=total, paid_at=when)
        OrderItem.objects.create(order=order, course=course, price=total)
        row, _ = Enrollment.objects.get_or_create(user=user, course=course, defaults={'source': 'PURCHASE', 'order': order})
        Enrollment.objects.filter(pk=row.pk).update(created_at=when)

    def test_activity(self):
        course = Factory.course(price='100')
        for user in self.users[:30]:
            session(user, at(DAY - timedelta(days=29), 0))
        session(self.users[35], at(DAY - timedelta(days=30), 23))   # a day too early
        for user in self.users[10:35]:
            self.buy(user, course)
        self.buy(self.users[36], course, total=0)
        self.buy(self.users[37], course, when=at(DAY - timedelta(days=60)))
        state, _ = figures.day_state(DAY, False)
        self.assertEqual(state['activity'], {'active_30d': 30, 'with_paid_access': 26, 'active_with_paid_access': HIDDEN,
                                             'paid_30d': 25, 'active_and_paid_30d': HIDDEN})   # 5 paid without being active

    def test_paid_access_that_has_run_out(self):
        course = Factory.course(price='100')
        for user in self.users[:20]:
            self.buy(user, course)
        Enrollment.objects.filter(user__in=self.users[:5]).update(expires_at=at(DAY, 10))
        with mock.patch('core.feature_flags.is_enabled', return_value=True):
            self.assertEqual(len(figures.paying(self.start, self.end)[1]), 15)
        with mock.patch('core.feature_flags.is_enabled', return_value=False):
            self.assertEqual(len(figures.paying(self.start, self.end)[1]), 20)

    def test_the_lectures_of_a_course(self):
        course, module = Factory.course(), Factory.module()
        one, two, three, nobody = (Factory.lecture() for _ in range(4))
        ContentPlacement.objects.create(course=course, module=module, order=1)
        ContentPlacement.objects.create(parent_module=module, lecture=one, order=1)
        ContentPlacement.objects.create(parent_module=module, lecture=two, order=2)
        ContentPlacement.objects.create(course=course, lecture=three, order=2)
        ContentPlacement.objects.create(course=course, lecture=nobody, order=3)
        for n, user in enumerate(self.users):
            progress(user, course, one, at(DAY), completed_at=at(DAY, 13) if n < 20 else at(DAY + timedelta(days=1)))
            if n < 25:
                progress(user, course, two, at(DAY))
            if n < 4:
                progress(user, course, three, at(DAY))
        later = students(1)[0]
        progress(later, course, one, at(DAY + timedelta(days=1)))
        rows, truncated = figures.courses(self.end)
        self.assertEqual(rows, [{'id': course.pk, 'title': None, 'lectures': [
            {'id': one.pk, 'opened': 40, 'completed': 20, 'reached': 40}, {'id': two.pk, 'opened': 25, 'completed': 0, 'reached': 25},
            {'id': three.pk, 'opened': SMALL, 'completed': SMALL, 'reached': SMALL},
            {'id': nobody.pk, 'opened': 0, 'completed': 0, 'reached': 0}]}])
        self.assertEqual(truncated, set())
        with mock.patch.object(figures, 'MAX_LECTURES', 2):
            rows, truncated = figures.courses(self.end)
        self.assertEqual((len(rows[0]['lectures']), truncated), (2, {'lectures'}))

    def test_the_cohorts(self):
        old = students(12, joined=at(date(2026, 8, 31), 23, 30))
        students(3, joined=at(date(2026, 11, 2)))
        students(5, joined=at(DAY + timedelta(days=1)))
        students(5, joined=at(date(2024, 11, 2)))   # before the newest 24 months
        for user in old[:10]:
            session(user, at(date(2026, 9, 5)))
        for user in old:
            StudyDay.objects.create(user=user, date=DAY, seconds=60)
        StudyDay.objects.create(user=self.users[0], date=DAY, seconds=0)
        self.assertEqual(figures.cohorts(DAY), [
            {'month': '2026-08', 'joined': 12, 'active': [HIDDEN, 0, 12]}, {'month': '2026-09', 'joined': 40, 'active': [0, 0]},
            {'month': '2026-11', 'joined': SMALL, 'active': []}])

    def recording(self, user, n, share, **extra):
        from speaking.models import SpeakingAttempt
        made = SpeakingAttempt.objects.create(user=user, assessment=self.exam, question_id=self.question.pk, attempt_no=n,
                                              attempt_key=f'{user.pk}-{n}', recording_seconds=5, **{
                                                  'status': 'ready', 'result': {'scores': {'fluency': share}}, **extra})
        SpeakingAttempt.objects.filter(pk=made.pk).update(created_at=at(DAY))

    def test_speaking(self):
        from speaking.models import SpeakingConfig
        self.exam, self.question = Factory.assessment(), Factory.question('SHORT_ANSWER')
        SpeakingConfig.objects.create(question=self.question, reference_text='x', criteria_points={'fluency': 4})
        for n, user in enumerate(self.users):
            attempt(user, self.exam, at(DAY), pct=50.0, status='PENDING' if n == 0 else 'AUTO')
            if n < 25:
                self.recording(user, 1, 0.95 if n < 15 else 0.204)
            if n < 12:
                self.recording(user, 2, 0.95)
        self.recording(self.users[30], 1, 1, status='failed', result={}, error='audio_rejected_short')
        got = figures.speaking(self.start, self.end, set(u.pk for u in self.users))
        self.assertEqual(got, {
            'with_recording': {'students': 25, 'exam_attempts': 24, 'score_sum': 24 * 5000},
            'without_recording': {'students': 15, 'exam_attempts': 15, 'score_sum': 15 * 5000},
            'by_score': {'0_20': 10, '21_40': 0, '41_60': 0, '61_80': 0, '81_100': 15, 'not_scored': 0},
            'by_recordings': {'1': 13, '2_5': 12, '6_20': 0, 'over_20': 0}})
        # few with one: nothing of them is said, and the others are hidden
        from speaking.models import SpeakingAttempt
        SpeakingAttempt.objects.filter(user__in=self.users[4:]).delete()
        got = figures.speaking(self.start, self.end, set(u.pk for u in self.users))
        self.assertEqual(set(got['with_recording'].values()) | set(got['by_score'].values()), {SMALL})
        self.assertEqual(got['without_recording']['students'], HIDDEN)


class RandomSites(TestCase):
    """Made-up sites of many shapes: every document is one that the panel takes, and no number in it is a small one."""

    def small_numbers(self, document):
        found = []

        def walk(value, where):
            if isinstance(value, dict):
                for key, item in value.items():
                    if key not in ('id', 'exam_id', 'score_sum', 'marks_earned', 'marks_possible', 'revision'):
                        walk(item, f'{where}.{key}')
            elif isinstance(value, list):
                for item in value:
                    walk(item, where)
            elif type(value) is int and 0 < value < 10:
                found.append(where)
        walk(document, '$')
        return found

    def test_every_document_is_taken(self):
        from speaking.models import SpeakingAttempt, SpeakingConfig
        for seed in range(12):
            chance = random.Random(seed)
            with self.subTest(seed=seed):
                day = chance.choice((DAY, date(2026, 11, 30)))
                users = students(chance.choice((6, 12, 20, 45)), joined=at(day - timedelta(days=chance.randint(0, 200))))
                course = Factory.course(price='50')
                lectures = [Factory.lecture() for _ in range(3)]
                for n, lecture in enumerate(lectures):
                    ContentPlacement.objects.create(course=course, lecture=lecture, order=n)
                exams = [Factory.assessment() for _ in range(3)]
                type(exams[0]).objects.filter(pk=exams[0].pk).update(pass_mark_pct=60)
                question = Factory.question('SHORT_ANSWER')
                SpeakingConfig.objects.create(question=question, reference_text='x', criteria_points={'fluency': 4})
                for user in users:
                    for _ in range(chance.randint(0, 4)):
                        when = at(day - timedelta(days=chance.choice((0, 0, 0, 1, 2, 12))), chance.randint(0, 23))
                        attempt(user, chance.choice(exams), when, pct=chance.choice((0.0, 59.9, 60.0, 100.0)),
                                status=chance.choice(('AUTO', 'AUTO', 'AUTO', 'PENDING')),
                                answers=[answer(q, chance.choice((0, 1, 1)), manual=chance.random() < .1) for q in (1, 2)])
                    if chance.random() < .7:
                        session(user, at(day, chance.randint(0, 23)), word=chance.choice(('phone', 'laptop', None)))
                    for lecture in lectures[:chance.randint(0, 3)]:
                        progress(user, course, lecture, at(day, 9), completed_at=chance.choice((None, at(day, 10))))
                    if chance.random() < .5:
                        StateFigures.buy(self, user, course, when=at(day, 1))
                    for n in range(chance.choice((0, 0, 1, 3))):
                        row = SpeakingAttempt.objects.create(
                            user=user, assessment=exams[0], question_id=question.pk, attempt_no=n, attempt_key=f'{user.pk}-{n}',
                            recording_seconds=5, status='ready', result={'scores': {'fluency': chance.random()}})
                        SpeakingAttempt.objects.filter(pk=row.pk).update(created_at=at(day, 11))
                with night(day), mock.patch('courses.question_types.speaking_enabled', return_value=True), \
                        mock.patch('core.feature_entitlements.module_on', return_value=True):
                    for d in services.start():
                        document = services.prepare(d)
                        if document is not None:
                            checked(document)
                            self.assertEqual(self.small_numbers(document), [])
                            services.settle(d, document['revision'], 'kept')
                    self.assertIsNotNone(LearningDay.objects.get(day=day).kept_at)
                LearningDay.objects.all().delete()
                User.objects.filter(pk__in=[u.pk for u in users]).update(is_staff=True)   # the next site starts empty


class Revisions(TestCase):
    def setUp(self):
        self.users = students(12, joined=at(DAY - timedelta(days=2)))
        self.exam = Factory.assessment()

    def prepare(self, day=DAY):
        document = services.prepare(day)
        return document and checked(document)

    def test_the_days_of_a_night(self):
        with night(DAY):
            self.assertEqual(services.start(), [DAY - timedelta(days=2), DAY - timedelta(days=1), DAY])
        with night(DAY + timedelta(days=40)):
            days = services.start()
            self.assertEqual((len(days), days[0], days[-1]), (31, DAY + timedelta(days=10), DAY + timedelta(days=40)))
        with night(DAY - timedelta(days=3)):
            self.assertEqual(services.start(), [])
        User.objects.all().update(is_staff=True)
        with night(DAY):
            self.assertEqual(services.start(), [])

    def test_sent_once_then_only_when_it_changes(self):
        with night(DAY):
            services.start()
            first = self.prepare()
            self.assertEqual((first['revision'], first['day'], first['tz']), (1, '2026-11-17', 'Africa/Cairo'))
            self.assertIsNotNone(first['state'])
            again = self.prepare()   # no answer came: the same number with the same content
            self.assertEqual({**again, 'generated_at': 0}, {**first, 'generated_at': 0})
            services.settle(DAY, 1, 'kept')
            self.assertIsNone(services.prepare(DAY))
            services.start()   # the state is not counted a second time
            self.assertIsNone(services.prepare(DAY))
        attempt(self.users[0], self.exam, at(DAY))
        with night(DAY + timedelta(days=1)):
            services.start()
            second = self.prepare()
            self.assertEqual((second['revision'], second['state']), (2, None))
            attempt(self.users[1], Factory.assessment(), at(DAY))   # changed again before an answer came
            self.assertEqual(self.prepare()['revision'], 3)

    def test_the_state_waits_for_its_answer(self):
        with night(DAY):
            services.start()
            state = self.prepare()['state']
        with night(DAY + timedelta(days=1)):   # the panel was away the whole night
            services.start()
            self.assertEqual(self.prepare()['state'], state)

    def test_a_missed_night_has_counts_and_no_state(self):
        with night(DAY + timedelta(days=5)):
            services.start()
            document = self.prepare()
        self.assertEqual((document['revision'], document['state']), (1, None))

    def test_conflict_and_a_second_state(self):
        with night(DAY):
            services.start()
            self.prepare()
            services.settle(DAY, 1, 'conflict', highest=7)
            document = self.prepare()
            self.assertEqual((document['revision'], document['state']), (8, None))
            services.settle(DAY, 8, 'kept')
            self.assertIsNone(services.prepare(DAY))
            yesterday = DAY - timedelta(days=1)
            self.prepare(yesterday)
            LearningDay.objects.filter(day=yesterday).update(state={'state': self.state(), 'truncated': []})
            self.assertIsNotNone(self.prepare(yesterday)['state'])
            services.settle(yesterday, 1, 'state_twice')
            document = self.prepare(yesterday)
            self.assertEqual((document['revision'], document['state']), (1, None))

    def state(self):
        return figures.day_state(DAY - timedelta(days=1), False)[0]

    def test_refused_content_is_not_sent_again_until_it_changes(self):
        with night(DAY):
            services.start()
            self.prepare()
            services.settle(DAY, 1, 'refused', code='bad_number')
            self.assertIsNone(services.prepare(DAY))
            attempt(self.users[0], self.exam, at(DAY))
            self.assertEqual(self.prepare()['revision'], 2)
            services.settle(DAY, 2, 'refused', code='day_too_old')
            attempt(self.users[1], Factory.assessment(), at(DAY))
            self.assertIsNone(services.prepare(DAY))   # the day itself is closed for the panel

    def test_what_settle_does_not_take(self):
        with night(DAY):
            services.start()
            self.prepare()
            for bad in (dict(revision=2, outcome='kept'), dict(revision=1, outcome='?'), dict(revision=1, outcome='conflict'),
                        dict(revision=1, outcome='conflict', highest=10 ** 7)):
                with self.assertRaises(services.BadRequest):
                    services.settle(DAY, **bad)
            self.assertFalse(LearningDay.objects.get(day=DAY).kept)
            for day in (DAY + timedelta(days=1), DAY - timedelta(days=31), date(2023, 12, 31)):
                with self.assertRaises(services.BadRequest):
                    services.prepare(day)

    def test_a_state_that_cannot_be_counted_does_not_stop_the_counts(self):
        with night(DAY), mock.patch.object(figures, 'day_state', side_effect=RuntimeError('010000')), \
                self.assertLogs('learning_report.services', 'ERROR') as logs:
            self.assertEqual(len(services.start()), 3)
            self.assertIsNone(self.prepare()['state'])
        self.assertNotIn('010000', str(logs.output))

    def test_the_tracker_of_a_day_is_remembered(self):
        with night(DAY), mock.patch('core.feature_entitlements.module_on', return_value=True):
            services.start()
            document = self.prepare()
            self.assertEqual(document['measured_by'], {'tracker': 'on', 'watch': 'events'})
            self.assertEqual(len(document['counts']['hours']), 24)
            # nothing had been tracked by then
            self.assertEqual(self.prepare(DAY - timedelta(days=1))['measured_by'], {'tracker': 'off', 'watch': 'none'})
            services.settle(DAY, 1, 'kept')
        with night(DAY + timedelta(days=1)), mock.patch('core.feature_entitlements.module_on', return_value=False):
            services.start()
            self.assertIsNone(services.prepare(DAY))
            document = self.prepare(DAY + timedelta(days=1))
            self.assertEqual((document['measured_by']['tracker'], document['counts']['hours']), ('off', None))
            self.assertIsNone(document['counts']['devices'])

    def test_the_last_day_of_a_month_has_the_rest(self):
        end = date(2026, 11, 30)
        for n, user in enumerate(self.users):
            attempt(user, self.exam, at(end - timedelta(days=n % 2)))
        with night(end):
            for day in services.start():
                document = self.prepare(day)
                self.assertEqual(document['rest'] is not None, day == end)
        self.assertEqual(document['rest']['exams'][0]['attempts'], 12)

    def test_no_name_or_phone_leaves(self):
        course = Factory.course(title='A-title-to-find')
        lecture = Factory.lecture('A-lecture-to-find')
        ContentPlacement.objects.create(course=course, lecture=lecture, order=0)
        for user in self.users:
            progress(user, course, lecture, at(DAY))
            attempt(user, self.exam, at(DAY), answers=[{**answer(4), 'text': 'free-text-to-find'}])
        with night(DAY):
            services.start()
            text = json.dumps(self.prepare())
        self.assertIn(f'"id": {course.pk}', text)
        for word in ('to-find', self.exam.title, *(u.phone_number for u in self.users)):
            self.assertNotIn(word, text)


@override_settings(INTERNAL_STATS_SECRET=SECRET)
class Endpoint(TestCase):
    def post(self, data, **extra):
        body = data if isinstance(data, str) else json.dumps(data)
        return self.client.post(URL, body, content_type='application/json', **{'HTTP_X_INTERNAL_STATS_SECRET': SECRET, **extra})

    def test_closed_as_the_other_internal_paths(self):
        for extra in ({'HTTP_X_INTERNAL_STATS_SECRET': 'nope'}, {'HTTP_X_INTERNAL_STATS_SECRET': ''}, {'HTTP_X_FORWARDED_FOR': '1.1.1.1'}):
            self.assertEqual(self.post({'step': 'start'}, **extra).status_code, 404, extra)
        with override_settings(INTERNAL_STATS_SECRET=''):
            self.assertEqual(self.post({'step': 'start'}, HTTP_X_INTERNAL_STATS_SECRET='').status_code, 404)
        self.assertEqual(self.client.get(URL, HTTP_X_INTERNAL_STATS_SECRET=SECRET).status_code, 405)

    def test_a_night(self):
        students(12, joined=at(DAY))
        with night(DAY):
            self.assertEqual(self.post({'step': 'start'}).json(), {'days': ['2026-11-17']})
            got = self.post({'step': 'day', 'day': '2026-11-17'})
            checked(got.json()['document'])
            self.assertIn('no-store', got['Cache-Control'])
            self.assertEqual(self.post({'step': 'result', 'day': '2026-11-17', 'revision': 1, 'outcome': 'kept'}).json(), {})
            self.assertEqual(self.post({'step': 'day', 'day': '2026-11-17'}).json(), {'document': None})

    def test_bad_requests(self):
        for body in ('', '[]', '{}', '7', {'step': 'day'}, {'step': 'day', 'day': 5}, {'step': 'day', 'day': 'x'},
                     {'step': 'day', 'day': '2023-01-01'}, {'step': 'what', 'day': '2026-11-17'},
                     {'step': 'result', 'day': '2026-11-17', 'revision': '1', 'outcome': 'kept'},
                     {'step': 'result', 'day': '2026-11-17', 'revision': 1, 'outcome': 'refused', 'code': 'Some text'},
                     {'step': 'result', 'day': '2026-11-17', 'revision': 1, 'outcome': 'kept'}):
            self.assertEqual(self.post(body).status_code, 400, body)

    def test_a_failed_count_is_a_code(self):
        with mock.patch.object(services, 'start', side_effect=RuntimeError('01000000001')), \
                self.assertLogs('learning_report.views', 'ERROR') as logs:
            got = self.post({'step': 'start'})
        self.assertEqual((got.status_code, got.json()), (503, {'code': 'count_failed'}))
        self.assertIn('RuntimeError', logs.output[0])
        self.assertNotIn('01000000001', logs.output[0])

    def test_the_agent_and_this_end_together(self):
        """The real sender, this endpoint and a made-up panel: a night, its repetition, and a missed night."""
        import gzip
        import tempfile

        from reporting_agent import learning, sales
        from reporting_agent.tests_learning import FakePanel
        from reporting_agent.tests_sales import Clock, make_key, unb64
        users = students(12, joined=at(DAY - timedelta(days=1)))

        class Backend(learning.Backend):
            def _ask(_self, **body):
                got = self.post(body)
                return got.json() if got.status_code == 200 else None

        with tempfile.TemporaryDirectory() as folder:
            panel_end, clock = FakePanel(), Clock()
            sender = learning.LearningSender(
                server=SERVER, signer=sales.Signer(make_key(folder)), backend=Backend('http://x/', '', ''), panel=panel_end,
                key_state=sales.SalesState(folder), state=learning.LearningState(folder), clock=clock)

            def run(day):
                panel_end.bodies.clear()
                clock.t = at(day + timedelta(days=1), 1).timestamp()
                with night(day):
                    for _ in range(50):
                        if sender.tick() == learning.IDLE_MAX_S:
                            break
                documents = [json.loads(unb64(json.loads(gzip.decompress(b))['payload'])) for b in panel_end.bodies]
                return [(d['day'], d['revision'], d['state'] is not None) for d in documents]
            self.assertEqual(run(DAY), [('2026-11-16', 1, False), ('2026-11-17', 1, True)])
            attempt(users[0], Factory.assessment(), at(DAY))   # seen later; the night after it is missed
            self.assertEqual(run(DAY + timedelta(days=2)),
                             [('2026-11-17', 2, False), ('2026-11-18', 1, False), ('2026-11-19', 1, True)])


class CanonicalTests(TestCase):
    def test_the_same_bytes_as_the_agent_s(self):
        data = {'b': [1, None, 'ي"'], 'a': {'z': False, 'c': '<10'}}
        self.assertEqual(services.canonical(data), panel.canonical(data))
