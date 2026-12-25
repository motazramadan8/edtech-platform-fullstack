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
        for limits in ({}, {'max_attempts': 1}, {'max_attempts': 3}, {'time_limit': 10}):
            with self.subTest(limits=limits):
                self.make(**limits)
                body = self.body(self.call('start').json()['started_at'])
                AssessmentStart.objects.create(user=self.student, assessment=self.exam, course=self.course,
                                               started_at=timezone.now() - timedelta(days=2))   # abandoned long ago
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
