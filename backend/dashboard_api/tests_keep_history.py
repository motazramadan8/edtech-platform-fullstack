"""Deleting content never takes the students' history with it (owner's rule: usage data is kept)."""
from django.utils import timezone
from rest_framework.test import APITestCase

from core.testing import Factory
from courses.history import TRACES
from courses.models import Assessment, AssessmentStart, ContentPlacement, Course, Lecture, LectureProgress
from payments.models import Enrollment, Order, OrderItem
from speaking.models import MinutesRefusal


class KeepStudentHistoryTests(APITestCase):
    def setUp(self):
        self.client.force_authenticate(Factory.staff(superuser=True))
        self.student = Factory.staff()   # any account: only the rows that point to it matter
        self.course = Course.objects.create(title='C')
        self.lecture = Lecture.objects.create(title='L')

    def progress(self):
        return LectureProgress.objects.create(user=self.student, course=self.course, lecture=self.lecture,
                                              watched_seconds=300, last_opened_at=timezone.now())

    def test_a_lecture_somebody_opened(self):
        self.progress()   # its placement was removed since
        for url in ('library/lectures', 'lectures'):   # the library, and the older address of the course editor
            r = self.client.delete(f'/api/dashboard/{url}/{self.lecture.pk}/')
            self.assertEqual(r.status_code, 409, r.content)
        self.assertEqual(LectureProgress.objects.count(), 1)

    def test_a_refused_lecture_stays_in_its_course(self):
        ContentPlacement.objects.create(course=self.course, lecture=self.lecture, order=0)
        self.progress()
        self.assertEqual(self.client.delete(f'/api/dashboard/lectures/{self.lecture.pk}/').status_code, 409)
        self.assertEqual((LectureProgress.objects.count(), self.lecture.placements.count()), (1, 1))

    def test_a_course_whose_students_were_removed(self):
        url = f'/api/dashboard/courses/{self.course.pk}/'
        ContentPlacement.objects.create(course=self.course, lecture=self.lecture, order=0)
        self.progress()   # the enrollment was revoked since
        r = self.client.delete(url)
        self.assertEqual((r.status_code, r.json().get('code')), (409, 'course_has_history'), r.content)
        self.assertEqual(LectureProgress.objects.count(), 1)

    def test_an_exam_somebody_only_started(self):
        exam = Assessment.objects.create(title='E')
        AssessmentStart.objects.create(user=self.student, assessment=exam, course=self.course)
        for url in ('library/assessments', 'assessments'):
            self.assertEqual(self.client.delete(f'/api/dashboard/{url}/{exam.pk}/').status_code, 409)
        self.assertEqual(AssessmentStart.objects.count(), 1)

    def test_an_exam_with_only_a_refused_recording(self):
        exam = Assessment.objects.create(title='E')
        MinutesRefusal.objects.create(user=self.student, assessment=exam, question_id=1)
        self.assertEqual(self.client.delete(f'/api/dashboard/assessments/{exam.pk}/').status_code, 409)

    def test_a_course_that_is_only_on_an_order(self):
        order = Order.objects.create(user=self.student)
        OrderItem.objects.create(order=order, course=self.course, title='C', price=100)
        self.assertEqual(self.client.delete(f'/api/dashboard/courses/{self.course.pk}/').json()['code'], 'course_has_history')

    def test_every_student_row_on_content_is_known(self):
        """A new model that points to a student AND to content, and would go or lose its link, belongs in TRACES."""
        from django.apps import apps
        from django.contrib.auth import get_user_model
        from django.db import models
        content = {'course': Course, 'lecture': Lecture, 'assessment': Assessment}
        # not a trace of use: a cart, who edited, a personal opening of a lock; an enrollment has its own answer
        other = {'payments.CartItem', 'payments.Enrollment', 'courses.LockOverride',
                 # always beside a LectureProgress, which is asked for
                 'courses.WatchBeat', 'courses.LectureOpening'}
        missing = []
        for model in apps.get_models():
            fks = [f for f in model._meta.get_fields() if isinstance(f, models.ForeignKey)]
            if not any(f.name == 'user' and f.related_model is get_user_model() for f in fks) or model._meta.label in other:
                continue
            names = {f.name for f in model._meta.get_fields()}
            for f in fks:
                for name, target in content.items():
                    if f'{f.name}_ref' in names:   # the row stays and keeps the id by itself
                        continue
                    if (f.related_model is target and f.remote_field.on_delete is not models.PROTECT
                            and model._meta.label not in TRACES[name]):
                        missing.append(f'{model._meta.label}.{f.name}')
        self.assertEqual(missing, [])

    def test_content_nobody_used_is_deleted_as_before(self):
        self.assertEqual(self.client.delete(f'/api/dashboard/library/lectures/{self.lecture.pk}/').status_code, 204)
        old = Lecture.objects.create(title='L2')
        ContentPlacement.objects.create(course=self.course, lecture=old, order=0)
        self.assertEqual(self.client.delete(f'/api/dashboard/lectures/{old.pk}/').status_code, 204)
        self.assertEqual(self.client.delete(f'/api/dashboard/courses/{self.course.pk}/').status_code, 204)

    def test_an_enrolled_course_answers_as_before(self):
        Enrollment.objects.create(user=self.student, course=self.course, source='ADMIN')
        self.progress()
        self.assertEqual(self.client.delete(f'/api/dashboard/courses/{self.course.pk}/').json()['code'], 'course_has_enrollments')
