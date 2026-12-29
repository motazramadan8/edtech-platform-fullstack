"""The same sitting submitted twice at the same moment is one attempt (courses.grading.submit_attempt)."""
import threading
from datetime import timedelta
from unittest import mock

from django.db import connections
from django.test import TransactionTestCase, skipUnlessDBFeature
from django.utils import timezone
from rest_framework.test import APIClient

from core.testing import BaseAPITest, Factory
from courses import grading
from courses.models import AssessmentAttempt, AssessmentStart


class _Exam:
    def make(self, **fields):
        self.mcq = Factory.question('MCQ', correct=(1,))
        self.exam = Factory.assessment([(self.mcq, 1)])
        for name, value in fields.items():
            setattr(self.exam, name, value)
        self.exam.save()
        self.course = Factory.course()
        Factory.place(self.exam, course=self.course)
        self.student = Factory.school_student()

    def call(self, action, body=None):
        client = APIClient()
        client.force_authenticate(user=self.student)
        return client.post(f'/api/courses/{self.course.pk}/assessments/{self.exam.pk}/{action}/', body or {}, format='json')

    def body(self, started_at=None, right=True):
        choice = self.mcq.choices.order_by('order')[1 if right else 0].pk
        return {'answers': {str(self.mcq.pk): {'selected_choice_ids': [choice]}}, 'duration_seconds': 30,
                **({'started_at': started_at} if started_at else {})}


class SubmittedMeanwhileTests(_Exam, BaseAPITest):
    """The other submit finishes after this one was let in, on any database."""

    def submit_while_another_finishes(self, body, other):
        real, answers = grading.grade, []

        def slow(*args):
            if not answers:
                answers.append(None)
                answers[0] = self.call('submit', other)
            return real(*args)
        with mock.patch.object(grading, 'grade', slow):
            return self.call('submit', body), answers[0]

    def test_the_second_submit_gets_the_first_ones_attempt(self):
        for limits in ({}, {'max_attempts': 1}, {'max_attempts': 2}, {'time_limit': 10}):
            for named in (True, False):
                with self.subTest(limits=limits, named=named):
                    self.make(**limits)
                    started = self.call('start').json()['started_at'] if named else self.call('start') and None
                    second, first = self.submit_while_another_finishes(self.body(started, right=False), self.body(started))
                    self.assertEqual((first.status_code, second.status_code), (201, 200))
                    self.assertEqual((second.json()['id'], second.json()['score']), (first.json()['id'], 1))
                    self.assertEqual(AssessmentAttempt.objects.filter(assessment=self.exam).count(), 1)

    def test_two_at_once_without_any_start_are_one_attempt(self):
        for limits in ({}, {'time_limit': 10}):
            with self.subTest(limits=limits):
                self.make(**limits)
                second, first = self.submit_while_another_finishes(self.body(right=False), self.body())
                self.assertEqual((first.status_code, second.status_code), (201, 200))
                self.assertEqual((second.json()['id'], second.json()['late']), (first.json()['id'], bool(limits)))

    KEY, OTHER = 'a' * 32, 'b' * 32

    def keyed(self, key, **kw):
        return {**self.body(**kw), 'sitting_key': key}

    def test_a_repeat_without_a_start_is_known_by_its_key(self):
        for limits in ({}, {'max_attempts': 1}, {'time_limit': 10}):
            for old_start in (False, True):
                with self.subTest(limits=limits, old_start=old_start):
                    self.make(**limits)
                    if old_start:   # an abandoned start of last week that a later submit would take
                        for days in (9, 8):
                            AssessmentStart.objects.create(user=self.student, assessment=self.exam, course=self.course,
                                                           started_at=timezone.now() - timedelta(days=days))
                    first = self.call('submit', self.keyed(self.KEY))
                    again = self.call('submit', self.keyed(self.KEY, right=False))
                    self.assertEqual((first.status_code, again.status_code), (201, 200))
                    self.assertEqual([again.json()[k] for k in ('id', 'score', 'late')],
                                     [first.json()[k] for k in ('id', 'score', 'late')])
                    self.assertEqual(AssessmentAttempt.objects.filter(assessment=self.exam).count(), 1)

    def test_a_lost_start_and_three_retries_are_one_attempt(self):
        self.make(max_attempts=2)
        answers = [self.call('submit', self.keyed(self.KEY)) for _ in range(4)]
        self.assertEqual([r.status_code for r in answers], [201, 200, 200, 200])
        self.assertEqual(len({r.json()['id'] for r in answers}), 1)
        self.assertEqual(AssessmentAttempt.objects.filter(assessment=self.exam).count(), 1)

    def test_late_answers_take_the_start_they_name_not_a_newer_one(self):
        self.make(time_limit=10)
        old = AssessmentStart.objects.create(user=self.student, assessment=self.exam, course=self.course,
                                             started_at=timezone.now() - timedelta(minutes=40))
        new = self.call('start').json()['started_at']
        first = self.call('submit', self.body(old.started_at.isoformat()))
        self.assertEqual((first.status_code, first.json()['late']), (201, True))
        old.refresh_from_db()
        self.assertEqual(old.attempt_id, first.json()['id'])
        second = self.call('submit', self.body(new))   # the newer sitting is still open and on time
        self.assertEqual((second.status_code, second.json()['late']), (201, False))

    def test_two_sittings_that_share_a_key_are_both_kept(self):
        # A tab left open past its time, the exam started again in another tab that took over its key.
        for limits in ({}, {'max_attempts': 1}):
            for old_first in (True, False):
                with self.subTest(limits=limits, old_first=old_first):
                    self.make(time_limit=10, **limits)
                    old = AssessmentStart.objects.create(user=self.student, assessment=self.exam, course=self.course,
                                                         started_at=timezone.now() - timedelta(minutes=40))
                    bodies = [self.keyed(self.KEY, started_at=old.started_at.isoformat(), right=False),
                              self.keyed(self.KEY, started_at=self.call('start').json()['started_at'])]
                    late = [True, False]
                    for body, is_late in list(zip(bodies, late))[::1 if old_first else -1]:
                        first, again = self.call('submit', body), self.call('submit', body)
                        if first.status_code == 403:   # the one attempt is the newer sitting's, whichever comes first
                            self.assertEqual((limits, is_late, first.json()['code']), (
                                {'max_attempts': 1}, True, 'newer_sitting_open' if old_first else 'attempts_used_up'))
                            continue
                        self.assertEqual((first.status_code, first.json()['late']), (201, is_late))
                        self.assertEqual((again.status_code, again.json()['id']), (200, first.json()['id']))
                    self.assertEqual(AssessmentAttempt.objects.filter(assessment=self.exam).count(), 1 if limits else 2)

    def test_another_key_is_another_sitting(self):
        self.make()
        ids = {self.call('submit', self.keyed(k)).json()['id'] for k in (self.KEY, self.OTHER)}
        self.assertEqual(len(ids), 2)

    def test_a_confirmed_newer_start_wins_over_a_key_used_before(self):
        self.make()
        first = self.call('submit', self.keyed(self.KEY))
        started = self.call('start').json()['started_at']
        second = self.call('submit', self.keyed(self.KEY, started_at=started, right=False))
        self.assertEqual((first.status_code, second.status_code), (201, 201))
        self.assertEqual(self.call('submit', self.keyed(self.KEY, started_at=started)).json()['id'], second.json()['id'])

    def test_the_start_answer_that_arrives_between_two_tries_changes_nothing(self):
        self.make()
        started = self.call('start').json()['started_at']
        first = self.call('submit', self.keyed(self.KEY))   # its start was not confirmed yet
        again = self.call('submit', self.keyed(self.KEY, started_at=started))
        self.assertEqual((again.status_code, again.json()['id']), (200, first.json()['id']))

    def test_a_key_opens_nothing_of_another_student_and_a_bad_one_is_ignored(self):
        self.make()
        self.call('submit', self.keyed(self.KEY))
        self.student = Factory.school_student()
        self.assertEqual(self.call('submit', self.keyed(self.KEY)).status_code, 201)
        for bad in (5, None, ['x'], 'short', 'x' * 65, 'a' * 20 + ' '):
            self.assertEqual(self.call('submit', self.keyed(bad)).status_code, 201, bad)
        self.assertEqual(set(AssessmentAttempt.objects.exclude(sitting_key=self.KEY).values_list('sitting_key', flat=True)), {''})

    def test_answers_of_another_sitting_are_never_dropped(self):
        self.make()
        old = self.call('start').json()['started_at']
        AssessmentStart.objects.create(user=self.student, assessment=self.exam, course=self.course,
                                       started_at=timezone.now() + timedelta(seconds=1))   # the sitting of another tab
        second, first = self.submit_while_another_finishes(self.body(old), self.body())
        self.assertEqual((first.status_code, second.status_code), (201, 201))
        self.assertEqual(AssessmentAttempt.objects.count(), 2)


@skipUnlessDBFeature('has_select_for_update')
class ParallelSubmitTests(_Exam, TransactionTestCase):
    def test_five_at_once_are_one_attempt(self):
        cases = [(limits, how) for limits in ({}, {'max_attempts': 1}, {'max_attempts': 3}, {'time_limit': 10})
                 for how in ('confirmed start', 'key, no start', 'key, old start')]
        for limits, how in cases:
            with self.subTest(limits=limits, how=how):
                self.make(**limits)
                body = (self.body(self.call('start').json()['started_at']) if how == 'confirmed start'
                        else {**self.body(), 'sitting_key': 'a' * 32})
                if how != 'key, no start':
                    for days in (2, 3):   # abandoned long ago
                        AssessmentStart.objects.create(user=self.student, assessment=self.exam, course=self.course,
                                                       started_at=timezone.now() - timedelta(days=days))
                go, out = threading.Barrier(5), []

                def submit():
                    try:
                        go.wait()
                        r = self.call('submit', body)
                        out.append((r.status_code, r.json().get('id')))
                    finally:
                        connections.close_all()
                threads = [threading.Thread(target=submit) for _ in range(5)]
                [t.start() for t in threads]
                [t.join() for t in threads]
                self.assertEqual(sorted(code for code, _ in out), [200, 200, 200, 200, 201], out)
                self.assertEqual(len({pk for _, pk in out}), 1)
                self.assertEqual(AssessmentAttempt.objects.filter(assessment=self.exam).count(), 1)


@skipUnlessDBFeature('has_select_for_update')
class ParallelStartTests(_Exam, TransactionTestCase):
    def test_starts_at_the_same_moment_open_one_sitting(self):
        for limits in ({}, {'time_limit': 10}, {'time_limit': 10, 'max_attempts': 1}):
            with self.subTest(limits=limits):
                self.make(**limits)
                go, out = threading.Barrier(5), []

                def start():
                    try:
                        go.wait()
                        out.append(self.call('start'))
                    finally:
                        connections.close_all()
                threads = [threading.Thread(target=start) for _ in range(5)]
                for t in threads:
                    t.start()
                for t in threads:
                    t.join()
                self.assertEqual(sorted(r.status_code for r in out), [200] * 4 + [201])
                self.assertEqual(len({r.json()['started_at'] for r in out}), 1)
                self.assertEqual(AssessmentStart.objects.filter(assessment=self.exam).count(), 1)
