"""Deleting content never takes the students' history with it (owner's rule: usage data is kept)."""
from django.utils import timezone
from rest_framework.test import APITestCase

from core.testing import Factory
from courses.models import Assessment, AssessmentStart, ContentPlacement, Course, Lecture, LectureProgress
from payments.models import Enrollment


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
        url = f'/api/dashboard/library/lectures/{self.lecture.pk}/'
        self.progress()   # its placement was removed since
        r = self.client.delete(url)
        self.assertEqual(r.status_code, 409, r.content)
        self.assertEqual(LectureProgress.objects.count(), 1)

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
        self.assertEqual(self.client.delete(f'/api/dashboard/library/assessments/{exam.pk}/').status_code, 409)
        self.assertEqual(AssessmentStart.objects.count(), 1)

    def test_content_nobody_used_is_deleted_as_before(self):
        self.assertEqual(self.client.delete(f'/api/dashboard/library/lectures/{self.lecture.pk}/').status_code, 204)
        self.assertEqual(self.client.delete(f'/api/dashboard/courses/{self.course.pk}/').status_code, 204)

    def test_an_enrolled_course_answers_as_before(self):
        Enrollment.objects.create(user=self.student, course=self.course, source='ADMIN')
        self.progress()
        self.assertEqual(self.client.delete(f'/api/dashboard/courses/{self.course.pk}/').json()['code'], 'course_has_enrollments')
