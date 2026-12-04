"""Existing totals stay unchanged: checkpoint attempts are a separate category and never reach an exam total,
an overview, a report or the student profile (every byte of those responses is the same before and after)."""
from decimal import Decimal

from django.core.cache import cache

from core.testing import BaseAPITest, Factory
from courses.models import AssessmentAttempt
from payments.models import Enrollment

from .models import LectureCheckpoint
from .testing import ALL, features


@features(*ALL)
class ExistingTotalsUnchangedTests(BaseAPITest):
    def setUp(self):
        super().setUp()
        self.student = Factory.school_student()
        self.admin = Factory.staff(superuser=True)
        self.course = Factory.course(price='0')
        Enrollment.objects.create(user=self.student, course=self.course)
        q = Factory.question('MCQ', correct=(0,))
        self.assessment = Factory.assessment([(q, 2)])
        Factory.place(self.assessment, course=self.course)
        AssessmentAttempt.objects.create(user=self.student, assessment=self.assessment, course=self.course, score=1,
                                         total_scoreable=1, score_pct=100.0, marks_awarded=Decimal('2'),
                                         gradable_marks=Decimal('2'), total_marks=Decimal('2'))
        self.lecture = Factory.lecture(duration_seconds=600)
        Factory.place(self.lecture, course=self.course)
        self.cp_q = Factory.question('MCQ', correct=(1,))
        self.cp = LectureCheckpoint.objects.create(lecture=self.lecture, at_seconds=60, question=self.cp_q,
                                                   on_wrong='retry')

    def snapshot(self):
        cache.clear()
        out = {}
        self.client.force_authenticate(self.student)
        for url in ('/api/students/me/results/', '/api/students/me/overview/'):
            out[url] = self.client.get(url).content
        self.client.force_authenticate(self.admin)
        for url in (f'/api/dashboard/student-profiles/{self.student.pk}/', '/api/dashboard/stats/',
                    '/api/dashboard/overview/', '/api/dashboard/reports/overview/', '/api/dashboard/reports/courses/',
                    f'/api/dashboard/reports/courses/{self.course.pk}/lectures/', '/api/dashboard/reports/at-risk/'):
            r = self.client.get(url)
            out[url] = (r.status_code, r.content)
        return out

    def test_checkpoint_attempts_change_no_existing_response(self):
        before = self.snapshot()
        self.client.force_authenticate(self.student)
        base = f'/api/courses/{self.course.pk}/lectures/{self.lecture.pk}/checkpoints/{self.cp.pk}/answer/'
        wrong = self.cp_q.choices.filter(is_correct=False).first().id
        right = self.cp_q.choices.get(is_correct=True).id
        for ids in ([wrong], [wrong], [right]):
            self.assertEqual(self.client.post(base, {'selected_choice_ids': ids}, format='json').status_code, 200)
        after = self.snapshot()
        for url in before:
            with self.subTest(url):
                self.assertEqual(before[url], after[url])
        self.assertEqual(AssessmentAttempt.objects.count(), 1)
