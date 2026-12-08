"""Every staff list endpoint pages on the server (demo feedback G).

One test per list endpoint behind a staff table: with `?page=1&page_size=2` over 5 rows it answers the count, a
`next` link, `page`/`total_pages`; page 2 holds rows 3-4 of the full ordering (nothing repeated); and `page_size`
is capped (the cap is lowered to 3 for the check, and the real 100 cap is checked once on a cheap table).
Endpoints that pickers read whole (courses, roles, lookups, orders, enrollments, …) keep their plain-array answer
when `?page` is absent; that is checked where a caller relies on it.
"""
from datetime import timedelta
from math import ceil
from unittest.mock import patch

from django.contrib.auth.models import Group
from django.utils import timezone

from core.testing import BaseAPITest, Factory
from courses.grading import submit_attempt
from courses.models import QuestionTopic
from payments.models import Enrollment, Order
from project.pagination import StandardResultsSetPagination
from settings_app.models import (
    ContactTimeSlot, EducationSystem, EnglishLevel, Governorate, Nationality, NoteCategory,
)
from students.models import StudentNote
from tracking.models import BehaviorEvent, BehaviorSession

D = '/api/dashboard/'
ROWS = 5


class ListPaginationBase(BaseAPITest):
    def setUp(self):
        super().setUp()
        self.admin = Factory.staff(superuser=True)
        self.c = self.auth(self.admin)

    def assert_paginates(self, url, params=None, *, total=ROWS, key=lambda r: r['id']):
        """`total=None`: the table has seeded rows too; the count is read from the API (at least ROWS)."""
        params = dict(params or {})
        first = self.c.get(url, {**params, 'page': 1, 'page_size': 2})
        self.assertEqual(first.status_code, 200, getattr(first, 'data', first))
        p1 = first.data
        count = p1['count']
        if total is None:
            self.assertGreaterEqual(count, ROWS)
        else:
            self.assertEqual(count, total)
        self.assertEqual((p1['page'], p1['total_pages'], len(p1['results'])), (1, ceil(count / 2), 2))
        self.assertIsNone(p1['previous'])
        self.assertIn('page=2', p1['next'])

        p2 = self.c.get(url, {**params, 'page': 2, 'page_size': 2}).data
        whole = self.c.get(url, {**params, 'page': 1, 'page_size': 100}).data['results']
        self.assertEqual(len(whole), min(count, 100))
        self.assertEqual(p2['page'], 2)
        self.assertEqual([key(r) for r in p2['results']], [key(r) for r in whole[2:4]])
        self.assertFalse({key(r) for r in p1['results']} & {key(r) for r in p2['results']})

        with patch.object(StandardResultsSetPagination, 'max_page_size', 3):
            capped = self.c.get(url, {**params, 'page': 1, 'page_size': 1000}).data
        self.assertEqual(len(capped['results']), 3)
        self.assertEqual(capped['total_pages'], ceil(count / 3))
        return p1


class PeopleListsTests(ListPaginationBase):
    """Students, the approval queue, enrollments, notes, staff, roles, orders."""

    @classmethod
    def setUpTestData(cls):
        cls.students = [Factory.school_student() for _ in range(ROWS)]

    def test_students(self):
        self.assert_paginates(f'{D}students/')

    def test_students_filters_page_too(self):
        self.assert_paginates(f'{D}students/', {'status': 'active'})

    def test_pending_registrations(self):
        for s in self.students:
            s.student_profile.is_approved = False
            s.student_profile.save(update_fields=['is_approved'])
        self.assert_paginates(f'{D}pending-students/', key=lambda r: (r['track'], r['id']))
        self.assertIsInstance(self.c.get(f'{D}pending-students/').data, list)  # the header badge reads it whole

    def test_course_enrollments(self):
        course = Factory.course(title='Grammar')
        for s in self.students:
            Enrollment.objects.create(user=s, course=course, source='ADMIN')
        self.assert_paginates(f'{D}enrollments/', {'course': course.pk})

    def test_student_notes(self):
        for i in range(ROWS):
            StudentNote.objects.create(student=self.students[0], author=self.admin, body=f'note {i}')
        self.assert_paginates(f'{D}student-notes/', {'student': self.students[0].pk})

    def test_staff_users(self):
        for _ in range(ROWS - 1):
            Factory.staff()
        self.assert_paginates(f'{D}staff/')

    def test_roles(self):
        for i in range(ROWS):
            Group.objects.create(name=f'Pager role {i}')
        self.assert_paginates(f'{D}roles/', total=None)
        self.assertIsInstance(self.c.get(f'{D}roles/').data, list)  # the staff dialog's role picker

    def test_orders(self):
        for i in range(ROWS):
            Order.objects.create(user=self.students[i], status='PENDING', total_amount=10 + i)
        self.assert_paginates(f'{D}orders/')
        self.assert_paginates(f'{D}orders/', {'status': 'PENDING'})


class ContentListsTests(ListPaginationBase):
    """Courses, the library tabs, the question bank, the exams list."""

    def test_courses(self):
        for i in range(ROWS):
            Factory.course(title=f'Course {i}')
        self.assert_paginates(f'{D}courses/')
        self.assertIsInstance(self.c.get(f'{D}courses/').data, list)  # course pickers

    def test_library_modules(self):
        for i in range(ROWS):
            Factory.module(title=f'Module {i}')
        self.assert_paginates(f'{D}library/modules/')

    def test_library_lectures(self):
        for i in range(ROWS):
            Factory.lecture(title=f'Lecture {i}')
        self.assert_paginates(f'{D}library/lectures/')

    def test_library_documents(self):
        for i in range(ROWS):
            Factory.document(title=f'Doc {i}')
        self.assert_paginates(f'{D}library/documents/')

    def test_library_assessments(self):
        for i in range(ROWS):
            Factory.assessment(title=f'Quiz {i}')
        self.assert_paginates(f'{D}library/assessments/')

    def test_question_bank(self):
        for i in range(ROWS):
            Factory.question(text=f'Question {i}?')
        self.assert_paginates(f'{D}library/questions/')

    def test_exams_list(self):
        for i in range(ROWS):
            Factory.assessment(title=f'Exam {i}')
        self.assert_paginates(f'{D}assessments/')


class ExamReviewListsTests(ListPaginationBase):
    def setUp(self):
        super().setUp()
        self.mcq = Factory.question('MCQ', correct=(0,))
        self.exam = Factory.assessment([(self.mcq, 1)], title='Unit quiz')

    def submit(self, user):
        return submit_attempt(user=user, assessment=self.exam, course=None, data={'answers': {}})

    def test_students_with_attempts(self):
        for _ in range(ROWS):
            self.submit(Factory.school_student())
        self.assert_paginates(f'{D}exam-review/students/', key=lambda r: r['user_id'])

    def test_one_students_attempts(self):
        student = Factory.school_student()
        for _ in range(ROWS):
            self.submit(student)
        self.assert_paginates(f'{D}exam-review/attempts/', {'user': student.pk})


class ActivityListsTests(ListPaginationBase):
    def test_behavior_sessions(self):
        student = Factory.school_student()
        for i in range(ROWS):
            BehaviorSession.objects.create(user=student, session_id=f'pager-{i}')
        self.assert_paginates(f'{D}behavior/sessions/')

    def test_behavior_events(self):
        student = Factory.school_student()
        now = timezone.now()
        for i in range(ROWS):
            BehaviorEvent.objects.create(user=student, session_key='s', event_type='page_view',
                                         timestamp=now - timedelta(minutes=i), metadata={})
        self.assert_paginates(f'{D}behavior/events/')


class ReportTablesTests(ListPaginationBase):
    R = f'{D}reports/'

    def test_at_risk(self):
        for _ in range(ROWS):
            s = Factory.school_student()
            type(s).objects.filter(pk=s.pk).update(date_joined=timezone.now() - timedelta(days=40))
        self.assert_paginates(f'{self.R}at-risk/', key=lambda r: r['user_id'])

    def test_integrity_offenders(self):
        for _ in range(ROWS):
            BehaviorEvent.objects.create(user=Factory.school_student(), session_key='server',
                                         event_type='download_tool_detected', timestamp=timezone.now(), metadata={})
        p1 = self.assert_paginates(f'{self.R}integrity/', key=lambda r: r['user_id'])
        self.assertIn('daily', p1)  # the charts ride along with the paged table

    def test_courses_report(self):
        student = Factory.school_student()
        for i in range(ROWS):
            Enrollment.objects.create(user=student, course=Factory.course(title=f'Course {i}'), source='ADMIN')
        p1 = self.assert_paginates(f'{self.R}courses/', key=lambda r: r['course_id'])
        self.assertEqual(p1['days'], 30)
        legacy = self.c.get(f'{self.R}courses/').data  # without ?page: every row, as before
        self.assertEqual(len(legacy['results']), ROWS)
        self.assertNotIn('count', legacy)

    def test_course_lectures_report(self):
        course = Factory.course(title='Grammar')
        for i in range(ROWS):
            Factory.place(Factory.lecture(title=f'L{i}'), course=course, order=i)
        p1 = self.assert_paginates(f'{self.R}courses/{course.pk}/lectures/', key=lambda r: r['lecture_id'])
        self.assertEqual(p1['course_id'], course.pk)
        self.assertEqual(len(self.c.get(f'{self.R}courses/{course.pk}/lectures/').data['results']), ROWS)

    def test_exams_report(self):
        student = Factory.school_student()
        q = Factory.question('MCQ', correct=(0,))
        for i in range(ROWS):
            submit_attempt(user=student, assessment=Factory.assessment([(q, 1)], title=f'Exam {i}'), course=None,
                           data={'answers': {}})
        p1 = self.assert_paginates(f'{self.R}exams/', key=lambda r: r['assessment_id'])
        self.assertEqual(p1['totals']['attempts'], ROWS)  # totals and charts cover every row, not the page
        self.assertEqual(sum(b['count'] for b in p1['distribution']), ROWS)
        self.assertEqual(len(self.c.get(f'{self.R}exams/').data['results']), ROWS)

    def test_idle_report(self):
        for i in range(ROWS):
            BehaviorSession.objects.create(user=Factory.school_student(), session_id=f'idle-{i}',
                                           total_idle_seconds=60 * (i + 1))
        self.assert_paginates(f'{self.R}idle/', key=lambda r: r['user'])

    def test_watch_time_report(self):
        for i in range(ROWS):
            BehaviorEvent.objects.create(user=Factory.school_student(), session_key='s', event_type='video_pause',
                                         timestamp=timezone.now(), metadata={'duration': 60 * (i + 1)})
        self.assert_paginates(f'{self.R}watch-time/', key=lambda r: r['user'])

    def test_exam_time_report(self):
        student = Factory.school_student()
        q = Factory.question('MCQ', correct=(0,))
        for i in range(ROWS):
            submit_attempt(user=student, assessment=Factory.assessment([(q, 1)], title=f'Timed {i}'), course=None,
                           data={'answers': {}})
        self.assert_paginates(f'{self.R}exam-time/', key=lambda r: r['assessment_id'])


class SettingsListsTests(ListPaginationBase):
    def test_every_lookup_table(self):
        def name_rows(model, **extra):
            return lambda i: model.objects.create(name_ar=f'ع{i}', name_en=f'Pager {i}', order=100 + i, **extra)

        tables = {
            'nationalities': name_rows(Nationality),
            'governorates': name_rows(Governorate),
            'education-systems': name_rows(EducationSystem),
            'english-levels': name_rows(EnglishLevel),
            'note-categories': name_rows(NoteCategory),
            'contact-slots': lambda i: ContactTimeSlot.objects.create(label_ar=f'ع{i}', label_en=f'Pager {i}',
                                                                      order=100 + i),
            'question-topics': lambda i: QuestionTopic.objects.create(name=f'Pager topic {i}', order=100 + i),
        }
        for resource, make in tables.items():
            with self.subTest(resource):
                for i in range(ROWS):
                    make(i)
                self.assert_paginates(f'{D}settings/{resource}/', total=None)
                self.assertIsInstance(self.c.get(f'{D}settings/{resource}/').data, list)  # form pickers

    def test_the_real_page_size_cap_is_100(self):
        Nationality.objects.bulk_create(
            [Nationality(name_ar=f'ع{i}', name_en=f'N{i}', order=i) for i in range(105)])
        data = self.c.get(f'{D}settings/nationalities/', {'page': 1, 'page_size': 1000}).data
        self.assertEqual(len(data['results']), 100)
        self.assertIsNotNone(data['next'])

    def test_a_page_past_the_end_is_clamped_on_always_paged_lists(self):
        Factory.module(title='Only one')
        resp = self.c.get(f'{D}library/modules/', {'page': 7})
        self.assertEqual(resp.status_code, 200)  # a reloaded ?page= URL outlived its rows: no 404
        self.assertEqual((resp.data['page'], len(resp.data['results'])), (1, 1))
