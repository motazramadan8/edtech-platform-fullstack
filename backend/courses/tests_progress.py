"""Lecture watch progress, completion, study time, weekly goal, next lesson and averages (courses.progress)."""
from datetime import timedelta
from unittest import mock

from django.utils import timezone

from core.testing import BaseAPITest, Factory
from courses.models import LectureProgress, StudyDay


class ProgressTests(BaseAPITest):
    def setUp(self):
        super().setUp()
        self.course = Factory.course()
        self.l1 = Factory.lecture(title='L1')
        self.l2 = Factory.lecture(title='L2')
        for lec in (self.l1, self.l2):
            lec.duration_seconds = 100
            lec.save(update_fields=['duration_seconds'])
        Factory.place(self.l1, course=self.course, order=0)
        Factory.place(self.l2, course=self.course, order=1)
        self.student = Factory.school_student()
        self.client = self.auth(self.student)
        self.t0 = timezone.now()

    def beat(self, lecture, position, at_seconds):
        with mock.patch('django.utils.timezone.now', return_value=self.t0 + timedelta(seconds=at_seconds)):
            return self.client.post(f'/api/courses/{self.course.pk}/lectures/{lecture.pk}/progress/',
                                    {'position': position}, format='json')

    def test_heartbeats_credit_real_watching_only(self):
        self.assertEqual(self.beat(self.l1, 0, 0).status_code, 200)
        r = self.beat(self.l1, 15, 15)  # 15 s played in 15 s
        self.assertEqual(r.data['watched_seconds'], 15)
        r = self.beat(self.l1, 80, 20)  # seek ahead: only 5 s of wall time is credited
        self.assertEqual(r.data['watched_seconds'], 20)
        r = self.beat(self.l1, 80, 60)  # paused: no movement, no credit
        self.assertEqual(r.data['watched_seconds'], 20)
        r = self.beat(self.l1, 90, 600)  # long gap: capped at 30 s per beat, and at the movement (10 s)
        self.assertEqual(r.data['watched_seconds'], 30)
        self.assertEqual(r.data['watched_pct'], 30.0)
        self.assertFalse(r.data['completed'])
        self.assertEqual(StudyDay.objects.get(user=self.student).seconds, 30)

    def test_auto_complete_at_90_percent_and_capped_at_duration(self):
        t, pos = 0, 0
        self.beat(self.l1, 0, 0)
        for _ in range(8):
            t += 15; pos += 15
            r = self.beat(self.l1, pos, t)
        self.assertEqual(r.data['watched_seconds'], 100)  # 120 s of play, capped at the 100 s duration
        self.assertTrue(r.data['completed'])

    def test_mark_complete_and_next_lesson_and_overview(self):
        self.client.get(f'/api/courses/{self.course.pk}/lectures/{self.l1.pk}/')
        ov = self.client.get('/api/students/me/overview/').data
        self.assertEqual(ov['next_lesson']['lecture_id'], self.l1.pk)
        r = self.client.post(f'/api/courses/{self.course.pk}/lectures/{self.l1.pk}/complete/')
        self.assertTrue(r.data['completed'])
        ov = self.client.get('/api/students/me/overview/').data
        self.assertEqual(ov['next_lesson']['lecture_id'], self.l2.pk)
        self.assertEqual(ov['lessons_completed'], 1)
        self.assertIsNone(ov['avg_pct'])
        self.assertIsNone(ov['weekly_goal'])
        detail = self.client.get(f'/api/courses/{self.course.pk}/lectures/{self.l1.pk}/').data
        self.assertTrue(detail['progress']['completed'])

    def test_weekly_goal(self):
        self.assertEqual(self.client.put('/api/students/me/goal/', {'weekly_minutes': 0}, format='json').status_code,
                         400)
        r = self.client.put('/api/students/me/goal/', {'weekly_minutes': 60}, format='json')
        self.assertEqual((r.data['weekly_minutes'], r.data['minutes_this_week'], r.data['pct']), (60, 0, 0))
        StudyDay.objects.create(user=self.student, date=timezone.localdate(), seconds=30 * 60)
        self.assertEqual(self.client.get('/api/students/me/overview/').data['weekly_goal']['pct'], 50)
        self.assertIsNone(self.client.delete('/api/students/me/goal/').data['weekly_minutes'])

    def test_access_rules(self):
        outsider_lecture = Factory.lecture(title='elsewhere')
        self.assertEqual(self.client.post(f'/api/courses/{self.course.pk}/lectures/{outsider_lecture.pk}/progress/',
                                          {'position': 5}, format='json').status_code, 404)
        self.assertEqual(self.beat(self.l1, 'abc', 0).status_code, 400)
        self.assertEqual(self.beat(self.l1, -1, 0).status_code, 400)
        staff = self.auth(Factory.staff(superuser=True))
        self.assertEqual(staff.post(f'/api/courses/{self.course.pk}/lectures/{self.l1.pk}/complete/').status_code,
                         403)
        anon = self.client_class()
        self.assertIn(anon.post(f'/api/courses/{self.course.pk}/lectures/{self.l1.pk}/complete/').status_code,
                      (401, 403))
        self.assertFalse(LectureProgress.objects.exclude(user=self.student).exists())
