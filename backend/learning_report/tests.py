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

SHIPPED_STATE = services.SEND_STATE
_state_on = mock.patch.object(services, 'SEND_STATE', True)   # the tests of the state are about the day it is switched on


def setUpModule():
    _state_on.start()


def tearDownModule():
    _state_on.stop()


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
        found = figures.day_exams(DAY)
        self.assertEqual([exam.row for exam in found.exams], [{'id': self.exam.pk, 'title': None, 'attempts': 40, 'retakes': 11, 'ungraded': 0,
                                  'with_pass_mark': 40, 'passed': 28, 'failed': 12,
                                  'score_sum': 18 * 8000 + 12 * 3330 + 10 * 5550}])
        self.assertEqual((found.exams[0].questions, found.small, found.waiting), ([], [], set()))

    def test_staff_and_demo_accounts_are_in_no_figure(self):
        DemoRecord.objects.create(obj=self.users[0])
        User.objects.filter(pk=self.users[1].pk).update(is_staff=True)
        for user in self.users:
            attempt(user, self.exam, at(DAY))
            session(user, at(DAY), word='phone')
        counts, found = figures.day_counts(DAY, True)
        self.assertEqual(found.exams[0].row['attempts'], 28)
        self.assertEqual(counts['devices']['phone'], 28)
        self.assertEqual(counts['hours'][12], 28)
        self.assertEqual(figures.month_state(DAY, False)[0]['activity']['active_30d'], 28)
        self.assertEqual(figures.cohorts(DAY, set())[0]['joined'], 28)

    def test_an_exam_without_a_pass_mark(self):
        self.exam.pass_mark_pct = None
        self.exam.save()
        for user in self.users:
            attempt(user, self.exam, at(DAY), pct=70.0)
        row = figures.day_exams(DAY).exams[0].row
        self.assertEqual([row[k] for k in ('with_pass_mark', 'passed', 'failed', 'score_sum')], [0, 0, 0, 30 * 7000])

    def test_few_students_with_many_attempts_are_few(self):
        for _ in range(5):
            for user in self.users[:9]:
                attempt(user, self.exam, at(DAY), answers=[answer(1)])
        found = figures.day_exams(DAY)
        row, (question,) = found.exams[0].row, found.exams[0].questions
        self.assertEqual({v for k, v in row.items() if k not in ('id', 'title')}, {SMALL})
        self.assertEqual({v for k, v in question.items() if k not in ('id', 'exam_id', 'small_side')}, {SMALL})
        self.assertEqual(found.small, [self.exam.pk])

    def test_the_marks_of_an_exam(self):
        for n, user in enumerate(self.users):
            attempt(user, self.exam, at(DAY), pct=75.0 if n < 12 else 50.0, answers=[
                answer(5, 0.5 if n < 12 else 0, 1), answer(6, 1 if n < 15 else 0), answer(7, 2, 2)])
        (exam,) = figures.day_exams(DAY).exams
        base = {'exam_id': self.exam.pk, 'answered': 30, 'small_side': None}
        self.assertEqual(exam.questions, [
            {'id': 5, **base, 'marks_earned': 600, 'marks_possible': 3000},
            {'id': 6, **base, 'marks_earned': 1500, 'marks_possible': 3000},
            {'id': 7, **base, 'marks_earned': 6000, 'marks_possible': 6000}])
        self.assertEqual(exam.row['score_sum'], 12 * 7500 + 18 * 5000)

    def marks(self, exam):
        return {exam.row['score_sum'], *(row['marks_earned'] for row in exam.questions)}

    def test_one_question_with_a_small_side_withholds_every_mark(self):
        for n, user in enumerate(self.users):
            attempt(user, self.exam, at(DAY), pct=50.0, answers=[answer(5, n < 15), answer(6, 1 if n else 0)])
        self.assertEqual(self.marks(figures.day_exams(DAY).exams[0]), {HIDDEN})

    def test_a_withheld_number_of_passed_withholds_every_mark(self):
        """QA's case: one question of 100 marks, pass mark 40. 28,999,000 of 30 students is one 0, and so one who failed."""
        type(self.exam).objects.filter(pk=self.exam.pk).update(pass_mark_pct=40)
        for n, user in enumerate(self.users):
            mark = 0 if n == 0 else 99.99 if n < 11 else 100
            attempt(user, self.exam, at(DAY), pct=mark, answers=[answer(1, mark, 100)])
        (exam,) = figures.day_exams(DAY).exams
        self.assertEqual((exam.row['failed'], self.marks(exam)), (SMALL, {HIDDEN}))

    def test_a_question_that_some_attempts_miss_is_left_out(self):
        for n, user in enumerate(self.users):
            attempt(user, self.exam, at(DAY), answers=[answer(4), *([answer(5)] if n > 1 else [])])
        found = figures.day_exams(DAY)
        self.assertEqual(([row['id'] for row in found.exams[0].questions], found.exams[0].whole), ([4], False))
        self.assertEqual(self.marks(found.exams[0]), {HIDDEN})
        self.assertEqual(figures.add({'exams': [], 'questions': []}, found)[1], {'questions'})

    def test_an_exam_that_waits_for_a_teacher_comes_later(self):
        for n, user in enumerate(self.users):
            attempt(user, self.exam, at(DAY), status='PENDING' if n < 12 else 'AUTO', answers=[answer(5, manual=n < 12)])
        found = figures.day_exams(DAY)
        self.assertEqual((found.exams, found.waiting), ([], {self.exam.pk}))
        (exam,) = figures.day_exams(DAY, last=True).exams   # no later night: as it is
        self.assertEqual((exam.row['ungraded'], exam.row['passed'], exam.questions, exam.row['score_sum']), (12, 18, [], HIDDEN))

    def test_broken_answers_do_no_harm(self):
        for user in self.users:
            attempt(user, self.exam, at(DAY), answers=['x', None, {'marks': 1}, {'id': 'a'}, {'id': True}, answer(3), answer(3)])
        self.assertEqual([(row['id'], row['answered']) for row in figures.day_exams(DAY).exams[0].questions], [(3, 30)])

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
        held = {day: figures.day_exams(day).small for day in days}
        rest = figures.month_rest(held)
        self.assertEqual((rest.exams[0].row['attempts'], rest.exams[0].questions[0]['answered'], rest.missing), (18, 18, set()))
        self.assertEqual(figures.month_rest({days[0]: held[days[0]]}), ([], [], set(), {self.exam.pk}))
        self.assertEqual(figures.month_rest({days[0]: []}), ([], [], set(), set()))

    def test_a_rest_that_tells_its_days_is_left_out(self):
        for n in (0, 1):   # two days of under 10 with 18 together are 9 and 9
            for user in self.users[n * 9:n * 9 + 9]:
                attempt(user, self.exam, at(DAY + timedelta(days=n)))
        held = {day: figures.day_exams(day).small for day in (DAY, DAY + timedelta(days=1))}
        self.assertEqual(figures.month_rest(held), ([], [], set(), {self.exam.pk}))
        other = Factory.assessment()
        days = [DAY + timedelta(days=n) for n in range(11)]
        for day, user in zip(days, self.users):   # eleven days with one each
            attempt(user, other, at(day))
        self.assertEqual(figures.month_rest({day: [other.pk] for day in days}).missing, {other.pk})

    def test_the_caps(self):
        for user in self.users[:12]:
            attempt(user, self.exam, at(DAY), answers=[answer(n) for n in range(1, 8)])
        small = Factory.assessment()
        attempt(self.users[0], small, at(DAY))
        with mock.patch.object(figures, 'MAX_EXAMS', 1), mock.patch.object(figures, 'MAX_QUESTIONS', 5):
            lists, cut = figures.add({'exams': [], 'questions': []}, figures.day_exams(DAY))
        self.assertEqual(([e['id'] for e in lists['exams']], [q['id'] for q in lists['questions']]),
                         ([self.exam.pk], [1, 2, 3, 4, 5]))
        self.assertEqual(cut, {'exams', 'questions'})


class StateFigures(TestCase):
    def setUp(self):
        self.users = students(40)
        self.end = figures.bounds(DAY)[1]
        self.start = figures.bounds(DAY.replace(day=1))[0]

    def buy(self, user, course, total=100, when=at(DAY)):
        order = Order.objects.create(user=user, status='PAID', payment_method='INSTAPAY', total_amount=total, paid_at=when)
        OrderItem.objects.create(order=order, course=course, price=total)
        row, _ = Enrollment.objects.get_or_create(user=user, course=course, defaults={'source': 'PURCHASE', 'order': order})
        Enrollment.objects.filter(pk=row.pk).update(created_at=when)

    def test_activity(self):
        course = Factory.course(price='100')
        for user in self.users[:30]:
            session(user, at(DAY.replace(day=1), 0))
        session(self.users[35], at(date(2026, 10, 31), 23))   # a day too early
        for user in self.users[10:35]:
            self.buy(user, course)
        self.buy(self.users[36], course, total=0)
        self.buy(self.users[37], course, when=at(DAY - timedelta(days=60)))
        state, _ = figures.month_state(DAY, False)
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
            {'id': three.pk, 'opened': SMALL, 'completed': SMALL, 'reached': HIDDEN},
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
        self.assertEqual(figures.cohorts(DAY, figures.active(self.start, self.end)), [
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
        everybody = {u.pk for u in self.users}
        got = figures.speaking(self.start, self.end, everybody)
        self.assertEqual(got, {
            'with_recording': {'students': 25, 'exam_attempts': HIDDEN, 'score_sum': HIDDEN},
            'without_recording': {'students': 15, 'exam_attempts': HIDDEN, 'score_sum': HIDDEN},
            'by_score': {'0_20': 10, '21_40': 0, '41_60': 0, '61_80': 0, '81_100': 15, 'not_scored': 0},
            'by_recordings': {'1': 13, '2_5': 12, '6_20': 0, 'over_20': 0}})
        # a recording without any activity is in neither: the two sides are `active_30d`
        fewer = figures.speaking(self.start, self.end, everybody - {u.pk for u in self.users[:2]})
        self.assertEqual((fewer['with_recording']['students'], fewer['without_recording']['students']), (23, 15))
        # where the total is withheld, the two do not give it
        for floor, want in ((25, 25), (24, HIDDEN)):   # nor that there are more than the months of joining show
            got = figures.speaking(self.start, self.end, everybody, floor)
            self.assertEqual((got['with_recording']['students'], got['without_recording']['students']), (want, HIDDEN))
        # few with one: nothing of them is said, and the others are hidden
        from speaking.models import SpeakingAttempt
        SpeakingAttempt.objects.filter(user__in=self.users[4:]).delete()
        got = figures.speaking(self.start, self.end, everybody)
        self.assertEqual(set(got['with_recording'].values()) | set(got['by_score'].values()), {SMALL})
        self.assertEqual(got['without_recording']['students'], HIDDEN)

    def month_end(self, day, speaking=True):
        """The state that is sent with the last day of a month."""
        with night(day), mock.patch('courses.question_types.speaking_enabled', return_value=speaking):
            services.start()
            for d in services.start():
                document = services.prepare(d)
                if document is not None:
                    checked(document)
                    self.assertEqual(document['state'] is not None, d == day)
                    services.settle(d, document['revision'], 'kept')
        return document['state']

    def test_no_two_states_give_a_day_by_their_difference(self):
        """QA's case: 25 students with a recording and 15 without did an exam on the 16th, 5 of the 25 again on the 17th. The
        states of two nights gave 25 and 123,000, then 30 and 154,500."""
        self.exam, self.question = Factory.assessment(), Factory.question('SHORT_ANSWER')
        for user in self.users[:25]:
            self.recording(user, 1, 1)
        for user in self.users:
            attempt(user, self.exam, at(date(2026, 11, 16)), pct=49.2)
        for user in self.users[:5]:
            attempt(user, self.exam, at(DAY), pct=63.0)
        with mock.patch('courses.question_types.speaking_enabled', return_value=True):
            for day in (date(2026, 11, 16), DAY):
                with night(day):
                    services.start()
                    self.assertIsNone(checked(services.prepare(day))['state'])
        state = self.month_end(date(2026, 11, 30))
        self.assertEqual(state['speaking']['with_recording'], {'students': 25, 'exam_attempts': HIDDEN, 'score_sum': HIDDEN})

    def test_the_active_students_are_those_of_the_month(self):
        """QA's case: 12 of 23 active on the 29th, one of the others only on 31 October: 13 in 30 days beside 12 of the month."""
        User.objects.filter(pk__in=[u.pk for u in self.users[23:]]).update(is_staff=True)
        for user in self.users[:12]:
            session(user, at(date(2026, 11, 29)))
        session(self.users[12], at(date(2026, 10, 31)))
        with night(date(2026, 11, 29)):
            services.start()
            self.assertIsNone(services.prepare(date(2026, 11, 29))['state'])
        state = self.month_end(date(2026, 11, 30))
        self.assertEqual((state['activity']['active_30d'], state['cohorts'][0]['active']), (12, [SMALL, 12]))

    def test_the_total_is_not_sent_beside_a_withheld_month_of_joining(self):
        few = students(12, joined=at(date(2026, 10, 2)))
        for user in [*self.users[:20], *few[:3]]:
            session(user, at(date(2026, 11, 5)))
        state = self.month_end(date(2026, 11, 30))
        self.assertEqual([row['active'][-1] for row in state['cohorts']], [20, HIDDEN])
        self.assertEqual(state['activity']['active_30d'], HIDDEN)
        self.assertEqual(state['speaking']['without_recording']['students'], HIDDEN)

    def test_a_month_says_again_what_the_one_before_said(self):
        """Accounts and old activity change; the months that were sent stay, and only the new one is counted."""
        for user in self.users[:20]:
            session(user, at(date(2026, 10, 5)))
            session(user, at(date(2026, 11, 5)))
        first = self.month_end(date(2026, 11, 30))
        self.users[0].delete()
        User.objects.filter(pk=self.users[1].pk).update(is_staff=True)
        students(3, joined=at(date(2026, 10, 7)))   # made students only now
        for user in self.users[2:25]:
            session(user, at(date(2026, 12, 5)))
        second = self.month_end(date(2026, 12, 31))
        self.assertEqual(second['cohorts'], [{**first['cohorts'][0], 'active': [*first['cohorts'][0]['active'], 23]}])

    def test_a_running_number_is_withheld_until_ten_have_come(self):
        course, lecture, free = Factory.course(price='100'), Factory.lecture(), Factory.lecture()
        for n, item in enumerate((lecture, free)):
            ContentPlacement.objects.create(course=course, lecture=item, order=n)
        sent = []
        for end, some in ((date(2026, 10, 31), self.users[:20]), (date(2026, 11, 30), self.users[20:23]),
                          (date(2026, 12, 31), self.users[23:30])):
            for user in some:
                progress(user, course, lecture, at(end))
                self.buy(user, course, when=at(end))
            state = self.month_end(end, speaking=False)
            sent.append((state['courses'][0]['lectures'][0]['opened'], state['activity']['with_paid_access']))
        self.assertEqual(sent, [(20, 20), (HIDDEN, HIDDEN), (30, 30)])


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

    def test_the_states_of_four_months(self):
        """One state after the other: what runs on never moves by 1 to 9, and what was said of a month stays."""
        ends = [date(2026, 9, 30), date(2026, 10, 31), date(2026, 11, 30), date(2026, 12, 31)]
        shown = moved = 0
        for seed in range(8):
            chance = random.Random(seed)
            LearningDay.objects.all().delete()
            User.objects.update(is_staff=True)
            course, lectures, users, states = Factory.course(price='50'), [Factory.lecture() for _ in range(3)], [], []
            for n, lecture in enumerate(lectures):
                ContentPlacement.objects.create(course=course, lecture=lecture, order=n)
            for end in ends:
                users += students(chance.choice((0, 3, 14, 30)) if states else 30, joined=at(end.replace(day=2)))
                for user in users:
                    if chance.random() < .6:
                        session(user, at(end.replace(day=chance.randint(3, 28))))
                    for lecture in lectures:
                        row = LectureProgress.objects.filter(user=user, lecture=lecture)
                        if not row.exists() and chance.random() < chance.choice((.1, .5)):
                            progress(user, course, lecture, at(end, 9))
                        elif chance.random() < .2:
                            row.filter(completed_at=None).update(completed_at=at(end, 10))
                    if chance.random() < .2 and not user.orders.exists():
                        StateFigures.buy(self, user, course, when=at(end, 1))
                if states and chance.random() < .5:   # an account goes
                    User.objects.filter(pk=users.pop(0).pk).update(is_staff=True)
                with night(end), mock.patch('courses.question_types.speaking_enabled', return_value=False):
                    for day in services.start():
                        document = services.prepare(day)
                        if document is not None:
                            self.assertEqual(self.small_numbers(checked(document)), [])
                            services.settle(day, document['revision'], 'kept')
                states.append(document['state'])
            for i, now in enumerate(states):
                for then in states[:i]:
                    with self.subTest(seed=seed, month=i):
                        old = {row['month']: row for row in then['cohorts']}
                        for row in now['cohorts']:
                            if row['month'] in old:
                                before = old[row['month']]
                                self.assertEqual((row['joined'], row['active'][:len(before['active'])]),
                                                 (before['joined'], before['active']))
                        pairs = [(now['activity']['with_paid_access'], then['activity']['with_paid_access'])]
                        for new, was in zip(now['courses'], then['courses']):
                            for one, two in zip(new['lectures'], was['lectures']):
                                a, b = figures._running(one, new['lectures'][0]), figures._running(two, was['lectures'][0])
                                pairs += [(a[name], b[name]) for name in a]
                        for one, two in pairs:
                            if type(one) is int and type(two) is int:
                                shown, moved = shown + 1, moved + (one != two)
                                self.assertFalse(0 < abs(one - two) < 10, (one, two))
        self.assertGreater(min(shown, moved), 20)   # the test does see numbers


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

    def test_counted_once_and_never_changed(self):
        """QA's case: a mark changed after the day was sent, 240,000 to 241,125, is the mark of one student."""
        everybody = [attempt(user, self.exam, at(DAY), pct=80.0) for user in self.users]
        with night(DAY):
            services.start()
            first = self.prepare()
            self.assertEqual((first['revision'], first['day'], first['tz']), (1, '2026-11-17', 'Africa/Cairo'))
            again = self.prepare()   # no answer came: the same number with the same content
            self.assertEqual({**again, 'generated_at': 0}, {**first, 'generated_at': 0})
        AssessmentAttempt.objects.filter(pk=everybody[0].pk).update(final_pct=91.25, review_status='REVIEWED')
        attempt(self.users[0], self.exam, at(DAY))
        session(self.users[0], at(DAY))
        with night(DAY + timedelta(days=1)):
            services.start()
            again = self.prepare()
            self.assertEqual({**again, 'generated_at': 0}, {**first, 'generated_at': 0})
            services.settle(DAY, 1, 'kept')
            self.assertIsNone(services.prepare(DAY))

    def test_a_later_revision_only_adds_exams_that_are_marked_now(self):
        written = Factory.assessment()
        for user in self.users:
            attempt(user, self.exam, at(DAY), pct=80.0)
        rows = [attempt(user, written, at(DAY), status='PENDING') for user in self.users]
        with night(DAY):
            first = self.prepare()
            self.assertEqual(([e['id'] for e in first['counts']['exams']], first['truncated']), ([self.exam.pk], ['exams', 'questions']))
            services.settle(DAY, 1, 'kept')
        mine = AssessmentAttempt.objects.filter(pk__in=[row.pk for row in rows])
        mine.filter(pk__gt=rows[0].pk).update(review_status='REVIEWED', final_pct=60)
        AssessmentAttempt.objects.filter(assessment=self.exam, user=self.users[0]).update(final_pct=10, review_status='REVIEWED')
        with night(DAY + timedelta(days=1)):
            self.assertIsNone(services.prepare(DAY))   # one still waits
        mine.update(review_status='REVIEWED', final_pct=60)
        with night(DAY + timedelta(days=2)):
            second = self.prepare()
            self.assertEqual((second['revision'], second['state'], second['truncated']), (2, None, []))
            self.assertEqual(second['counts']['exams'][0], first['counts']['exams'][0])
            self.assertEqual(second['counts']['exams'][1]['score_sum'], 12 * 6000)
            services.settle(DAY, 2, 'kept')
        self.assertTrue(LearningDay.objects.get(day=DAY).done)

    def test_an_exam_that_is_never_marked_goes_on_the_last_night(self):
        for user in self.users:
            attempt(user, self.exam, at(DAY), status='PENDING')
        with night(DAY + timedelta(days=29)):
            self.assertEqual(self.prepare()['counts']['exams'], [])
        with night(DAY + timedelta(days=30)):
            document = self.prepare()
            self.assertEqual((document['revision'], document['counts']['exams'][0]['ungraded'], document['truncated']), (2, 12, []))
            self.assertTrue(LearningDay.objects.get(day=DAY).done)

    def test_whatever_changes_all_revisions_are_one_document(self):
        """Random nights: marks, regrades, new attempts, deleted students, pass marks. What was said of an exam stays."""
        end = date(2026, 11, 30)
        for seed in range(8):
            chance = random.Random(seed)
            LearningDay.objects.all().delete()
            AssessmentAttempt.objects.all().delete()
            users = students(40, joined=at(date(2026, 11, 20)))
            exams = [Factory.assessment() for _ in range(5)]
            days = [end - timedelta(days=n) for n in range(5)]
            for _ in range(200):
                attempt(chance.choice(users), chance.choice(exams), at(chance.choice(days)), pct=chance.choice((20.0, 70.0)),
                        status=chance.choice(('AUTO', 'AUTO', 'PENDING')), answers=[answer(1, chance.random() < .5)])
            said = {}
            for n in range(0, 34, chance.choice((1, 2, 5))):
                with night(end + timedelta(days=n)), mock.patch.object(
                        figures, 'day_counts', side_effect=figures.day_counts if chance.random() < .7 else RuntimeError):
                    for day in days[::-1]:
                        try:
                            document = self.prepare(day)
                        except (RuntimeError, services.BadRequest):
                            continue
                        if document is None:
                            continue
                        for block in ('counts', 'rest'):
                            for name in ('exams', 'questions'):
                                for row in (document[block] or {name: []})[name]:
                                    key = day, block, name, row['id'], row.get('exam_id')
                                    self.assertEqual(said.setdefault(key, row), row)
                        self.assertEqual(said.setdefault((day, 'devices'), document['counts']['devices']), document['counts']['devices'])
                        if chance.random() < .6:
                            services.settle(day, document['revision'], 'kept')
                for row in chance.sample(list(AssessmentAttempt.objects.all()), 30):
                    AssessmentAttempt.objects.filter(pk=row.pk).update(review_status='REVIEWED', final_pct=chance.randint(0, 100))
                attempt(chance.choice(users), chance.choice(exams), at(chance.choice(days)))
                AssessmentAttempt.objects.filter(user=chance.choice(users)).delete()
                type(exams[0]).objects.filter(pk=chance.choice(exams).pk).update(pass_mark_pct=chance.choice((None, 30, 60)))
            self.assertTrue(said)

    def test_after_a_conflict_the_day_is_closed(self):
        """A restored database counts the day another time: sent above the other one, the two would tell what changed."""
        with night(DAY):
            services.start()
            self.prepare()
            services.settle(DAY, 1, 'conflict')
            attempt(self.users[0], self.exam, at(DAY))
            self.assertIsNone(services.prepare(DAY))

    def test_refused_content_is_not_sent_again_until_something_is_added(self):
        row = [attempt(user, self.exam, at(DAY), status='PENDING') for user in self.users][0]
        with night(DAY):
            self.prepare()
            services.settle(DAY, 1, 'refused', code='bad_number')
            self.assertIsNone(services.prepare(DAY))
            AssessmentAttempt.objects.filter(assessment=row.assessment).update(review_status='AUTO')
            self.assertEqual(self.prepare()['revision'], 2)
            services.settle(DAY, 2, 'refused', code='day_too_old')
            self.assertIsNone(services.prepare(DAY))

    def test_what_settle_does_not_take(self):
        with night(DAY):
            services.start()
            self.prepare()
            for bad in (dict(revision=2, outcome='kept'), dict(revision=1, outcome='?')):
                with self.assertRaises(services.BadRequest):
                    services.settle(DAY, **bad)
            self.assertFalse(LearningDay.objects.get(day=DAY).kept)
            for day in (DAY + timedelta(days=1), DAY - timedelta(days=31), date(2023, 12, 31)):
                with self.assertRaises(services.BadRequest):
                    services.prepare(day)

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

    def test_the_rest_waits_for_every_day_of_its_month(self):
        """QA's case: the count of 29 November fails once. A rest of 12 without it, then one of 15, would say 3."""
        users = students(15, joined=at(date(2026, 11, 27)))
        end = date(2026, 11, 30)
        for day, some in ((27, users[:6]), (28, users[6:12]), (29, users[12:])):
            for user in some:
                attempt(user, self.exam, at(date(2026, 11, day)), pct=20.0 if day == 29 else 90.0)
        real = figures.day_counts
        sent = []
        with night(end):
            days = services.start()
            with mock.patch.object(figures, 'day_counts', side_effect=lambda day, *more: real(day, *more)
                                   if day.day != 29 else self.fail('the count fails')):
                for day in days[:-1]:
                    try:
                        self.prepare(day)
                    except AssertionError:
                        pass
                self.assertIsNone(services.prepare(end))   # not yet
            self.prepare(date(2026, 11, 29))
            sent.append(self.prepare(end))
        for n in range(1, 32):
            with night(end + timedelta(days=n)):
                document = services.prepare(end) if n <= 30 else None
                sent += [document] if document else []
        self.assertEqual({(d['revision'], d['rest']['exams'][0]['attempts']) for d in sent}, {(1, 15)})

    def test_a_day_that_never_counts_falls_out_of_the_rest(self):
        end = date(2026, 11, 30)
        with night(end + timedelta(days=28)):
            self.assertIsNone(services.prepare(end))
            services.prepare(date(2026, 11, 28))
            self.assertIsNone(services.prepare(end))   # the 29th is missing
        with night(end + timedelta(days=30)):   # the last night of the 30th: the 29th can go no more
            self.assertIsNotNone(self.prepare(end)['rest'])

    def test_no_name_or_phone_leaves(self):
        course = Factory.course(title='A-title-to-find')
        lecture = Factory.lecture('A-lecture-to-find')
        ContentPlacement.objects.create(course=course, lecture=lecture, order=0)
        for user in self.users:
            progress(user, course, lecture, at(DAY))
            attempt(user, self.exam, at(DAY), answers=[{**answer(4), 'text': 'free-text-to-find'}])
        documents = []
        with night(date(2026, 11, 30)):   # the days and the state of the month
            for day in services.start():
                documents.append(self.prepare(day))
        self.assertEqual([row['id'] for row in documents[-1]['state']['courses']], [course.pk])
        text = json.dumps(documents)
        for word in ('to-find', self.exam.title, *(u.phone_number for u in self.users)):
            self.assertNotIn(word, text)


class StateOfAMonth(TestCase):
    """When the state is counted and with what it goes."""
    END = date(2026, 12, 31)

    def setUp(self):
        self.users = students(12, joined=at(self.END))   # so the last day of the month is the only one to send

    def prepare(self):
        document = services.prepare(self.END)
        return document and checked(document)

    def broken(self):
        return mock.patch.object(figures, 'month_state', side_effect=RuntimeError('010000'))

    def test_only_the_last_day_of_a_month_has_one(self):
        days = [date(2028, 1, 1) + timedelta(days=n) for n in range(366)]
        self.assertEqual([d.day for d in days if figures.has_state(d)], [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31])

    def test_it_waits_for_its_answer_and_goes_once(self):
        with night(self.END):
            services.start()
            first = self.prepare()
            self.assertEqual(first['state']['activity']['active_30d'], 0)
        session(self.users[0], at(self.END))
        with night(self.END + timedelta(days=1)):   # the panel was away the whole night
            services.start()
            again = self.prepare()
            self.assertEqual({**again, 'generated_at': 0}, {**first, 'generated_at': 0})
            services.settle(self.END, 1, 'kept')
            self.assertIsNone(self.prepare())
        self.assertIsNotNone(LearningDay.objects.get(day=self.END).state)   # the next month is held against it

    def test_it_goes_with_the_first_revision_or_never(self):
        """A count that fails holds the day back, so no two documents have one number."""
        with night(self.END), self.broken(), self.assertLogs('learning_report.services', 'ERROR') as logs:
            self.assertEqual(services.start(), [self.END])
            self.assertIsNone(self.prepare())
        self.assertNotIn('010000', str(logs.output))
        with night(self.END + timedelta(days=3)):
            self.assertIsNotNone(self.prepare()['state'])

    def test_after_three_nights_the_day_goes_without(self):
        with night(self.END + timedelta(days=4)):
            first = self.prepare()
            self.assertEqual((first['revision'], first['state']), (1, None))
            self.assertIsNone(self.prepare()['state'])

    def test_as_shipped_no_document_has_a_state_and_none_is_counted(self):
        self.assertIs(SHIPPED_STATE, False)
        with mock.patch.object(services, 'SEND_STATE', SHIPPED_STATE), self.broken() as counted, night(self.END):
            services.start()
            document = self.prepare()
            self.assertEqual((document['revision'], document['state'], document['truncated']), (1, None, []))
            self.assertIsNotNone(document['rest'])   # the month's small exams still go with its last day
        counted.assert_not_called()
        self.assertIsNone(LearningDay.objects.get(day=self.END).state)

    def test_a_second_state_is_left_out(self):
        with night(self.END):
            first = self.prepare()
            services.settle(self.END, 1, 'state_twice')
            document = self.prepare()
        self.assertEqual({**document, 'generated_at': 0}, {**first, 'generated_at': 0, 'state': None})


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
            written = Factory.assessment()
            for user in users:
                attempt(user, written, at(DAY), status='PENDING')
            self.assertEqual(run(DAY), [('2026-11-16', 1, False), ('2026-11-17', 1, False)])
            AssessmentAttempt.objects.update(review_status='AUTO')   # marked the next day, and that night is missed
            self.assertEqual(run(DAY + timedelta(days=2)),
                             [('2026-11-17', 2, False), ('2026-11-18', 1, False), ('2026-11-19', 1, False)])


class CanonicalTests(TestCase):
    def test_the_same_bytes_as_the_agent_s(self):
        data = {'b': [1, None, 'ي"'], 'a': {'z': False, 'c': '<10'}}
        self.assertEqual(services.canonical(data), panel.canonical(data))
