"""Mark lesson done ("خلّصت الدرس", §24): one notion of done (LectureProgress.completed_at) plus how it was set."""
from datetime import timedelta
from unittest import mock

from django.utils import timezone

from core.testing import BaseAPITest, Factory
from courses.models import LectureProgress
from students.models import ParentStudentLink


class MarkLessonDoneTests(BaseAPITest):
    def setUp(self):
        super().setUp()
        self.course = Factory.course()
        self.l1 = Factory.lecture(title='L1', duration_seconds=100)
        self.l2 = Factory.lecture(title='L2', duration_seconds=100)
        Factory.place(self.l1, course=self.course, order=0)
        Factory.place(self.l2, course=self.course, order=1)
        self.student = Factory.school_student()
        self.client = self.auth(self.student)
        self.t0 = timezone.now()

    def url(self, lecture=None, course=None):
        return f'/api/courses/{(course or self.course).pk}/lectures/{(lecture or self.l1).pk}/complete/'

    def beat(self, position, at_seconds, lecture=None):
        with mock.patch('django.utils.timezone.now', return_value=self.t0 + timedelta(seconds=at_seconds)):
            return self.client.post(f'/api/courses/{self.course.pk}/lectures/{(lecture or self.l1).pk}/progress/',
                                    {'position': position}, format='json')

    def watch_to_end(self, lecture=None):
        self.beat(0, 0, lecture)
        for i in range(1, 9):
            r = self.beat(15 * i, 15 * i, lecture)
        return r

    def row(self, lecture=None):
        return LectureProgress.objects.get(user=self.student, course=self.course, lecture=lecture or self.l1)

    def test_mark_unmark_and_idempotent(self):
        r = self.client.post(self.url())
        self.assertEqual(r.status_code, 200)
        self.assertEqual((r.data['completed'], r.data['completed_by'], r.data['can_unmark']), (True, 'student', True))
        first = self.row().completed_at
        r = self.client.post(self.url())  # again: unchanged
        self.assertEqual((r.status_code, r.data['completed_by']), (200, 'student'))
        self.assertEqual(self.row().completed_at, first)
        self.assertEqual(LectureProgress.objects.filter(user=self.student).count(), 1)

        r = self.client.delete(self.url())
        self.assertEqual(r.status_code, 200)
        self.assertEqual((r.data['completed'], r.data['completed_by'], r.data['can_unmark']), (False, None, False))
        row = self.row()
        self.assertEqual((row.completed_at, row.completed_by), (None, ''))
        self.assertEqual(self.client.delete(self.url()).status_code, 200)  # again: still not complete
        # undoing a lesson never opened creates nothing
        self.assertEqual(self.client.delete(self.url(self.l2)).status_code, 200)
        self.assertFalse(LectureProgress.objects.filter(user=self.student, lecture=self.l2).exists())

    def test_watch_completion_cannot_be_unmarked(self):
        r = self.watch_to_end()
        self.assertEqual((r.data['completed'], r.data['completed_by'], r.data['can_unmark']), (True, 'watch', False))
        r = self.client.delete(self.url())
        self.assertEqual(r.status_code, 409)
        self.assertIsNotNone(self.row().completed_at)
        r = self.client.post(self.url())  # marking it again keeps the watch completion
        self.assertEqual(r.data['completed_by'], 'watch')

    def test_student_mark_reached_by_watching_becomes_watch(self):
        self.client.post(self.url())
        first = self.row().completed_at
        r = self.watch_to_end()
        self.assertEqual((r.data['completed_by'], r.data['can_unmark']), ('watch', False))
        self.assertEqual(self.row().completed_at, first)
        self.assertEqual(self.client.delete(self.url()).status_code, 409)

    def test_older_completion_without_how_stays(self):
        LectureProgress.objects.create(user=self.student, course=self.course, lecture=self.l1,
                                       completed_at=timezone.now())  # completed before completed_by existed
        r = self.client.get(f'/api/courses/{self.course.pk}/lectures/{self.l1.pk}/')
        self.assertEqual((r.data['progress']['completed'], r.data['progress']['completed_by'],
                          r.data['progress']['can_unmark']), (True, None, False))
        self.assertEqual(self.client.delete(self.url()).status_code, 409)

    def test_access(self):
        elsewhere = Factory.lecture(title='elsewhere')
        self.assertEqual(self.client.post(self.url(elsewhere)).status_code, 404)
        self.assertEqual(self.client.delete(self.url(elsewhere)).status_code, 404)
        paid = Factory.course(price='100', title='Paid')
        locked = Factory.lecture(title='Paid L1')
        Factory.place(locked, course=paid)
        self.assertEqual(self.client.post(self.url(locked, paid)).status_code, 403)
        hidden = Factory.course(active=False, title='Hidden')
        Factory.place(Factory.lecture(title='H'), course=hidden)
        self.assertIn(self.client.post(self.url(self.l1, hidden)).status_code, (403, 404))
        staff = self.auth(Factory.staff(superuser=True))
        self.assertEqual(staff.post(self.url()).status_code, 403)
        self.assertEqual(staff.delete(self.url()).status_code, 403)
        parent = ParentStudentLink.objects.filter(student__user=self.student).first().parent
        self.assertEqual(self.auth(parent).post(self.url()).status_code, 403)
        self.assertEqual(self.auth(parent).delete(self.url()).status_code, 403)
        self.assertIn(self.client_class().post(self.url()).status_code, (401, 403))
        self.assertFalse(LectureProgress.objects.exists())

    def test_dashboards_count_the_mark(self):
        self.client.get(f'/api/courses/{self.course.pk}/lectures/{self.l1.pk}/')  # opened, not done
        ov = self.client.get('/api/students/me/overview/').data
        self.assertEqual((ov['lessons_completed'], ov['courses'][0]['lessons_completed']), (0, 0))
        self.client.post(self.url(self.l2))  # marked done without opening first: it counts as opened too
        ov = self.client.get('/api/students/me/overview/').data
        self.assertEqual((ov['lessons_completed'], ov['courses'][0]['lessons_completed']), (1, 1))
        self.assertEqual((ov['lectures_watched'], ov['completion_pct']), (2, 100.0))
        self.assertEqual(ov['next_lesson']['lecture_id'], self.l1.pk)
        tree = self.client.get(f'/api/courses/{self.course.pk}/tree/').data
        self.assertEqual((tree['opened_lecture_ids'], tree['completed_lecture_ids']),
                         (sorted([self.l1.pk, self.l2.pk]), [self.l2.pk]))

        parent = ParentStudentLink.objects.filter(student__user=self.student).first().parent
        child = self.auth(parent).get('/api/parent/dashboard/').data['students'][0]
        self.assertEqual((child['lessons_completed'], child['course_progress'][0]['lessons_completed']), (1, 1))

        self.auth(self.student).delete(self.url(self.l2))  # auth() re-points the one test client
        self.assertEqual(self.client.get('/api/students/me/overview/').data['lessons_completed'], 0)
        child = self.auth(parent).get('/api/parent/dashboard/').data['students'][0]
        self.assertEqual(child['lessons_completed'], 0)

    def test_v1_overview_shape_unchanged(self):
        self.client.post(self.url())
        ov = self.client.get('/api/students/me/overview/').data
        for key in ('courses_current', 'courses_completed', 'lectures_watched', 'lectures_total', 'completion_pct',
                    'this_week', 'last_week', 'courses', 'pending_reviews', 'latest_results', 'shared_notes'):
            self.assertIn(key, ov)
        self.assertNotIn('continue_lecture', ov)  # the v2 home keys only with ?v=2, as before
        course = ov['courses'][0]
        self.assertEqual(set(course) - {'lessons_completed'}, {
            'course_id', 'title', 'thumbnail', 'lectures_watched', 'total_lectures', 'completion_pct',
            'visit_count', 'watch_time_minutes', 'last_accessed'})
