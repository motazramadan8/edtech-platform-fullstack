"""Publishing / hiding a course (Course.is_active) from the staff dashboard.

The owner's demo: an Administrator pressed the course builder's "Hide from students" and got
"is_active: ليس لديك صلاحية نشر/إخفاء الكورسات." because the Administrator role lacked courses.publish_course
(accounts/roles.py). The banner then stayed on screen when the students tab was opened, which read as "opening
the tab fails". The role now carries the permission; opening the students tab only reads.
"""
from django.contrib.auth.models import Group
from django.db import connection
from django.test.utils import CaptureQueriesContext

from accounts.roles import ROLE_ADMINISTRATOR, ROLE_CONTENT_MANAGER, ROLES, apply_roles
from core.testing import BaseAPITest, Factory
from courses.models import Course
from payments.models import Enrollment

WRITES = ('INSERT', 'UPDATE', 'DELETE')


class CoursePublishPermissionTests(BaseAPITest):
    def setUp(self):
        super().setUp()
        self.course = Factory.course(active=True, title='Grammar')

    def patch(self, user, **body):
        return self.auth(user).patch(f'/api/dashboard/courses/{self.course.pk}/', body, format='json')

    def test_administrator_role_carries_publish_course(self):
        self.assertIn('courses.publish_course', ROLES[ROLE_ADMINISTRATOR])
        apply_roles()
        group = Group.objects.get(name=ROLE_ADMINISTRATOR)
        self.assertTrue(group.permissions.filter(content_type__app_label='courses', codename='publish_course').exists())
        apply_roles()  # idempotent: applied again after every migrate
        self.assertEqual(group.permissions.filter(codename='publish_course').count(), 1)

    def test_administrator_can_hide_and_publish(self):
        admin = Factory.staff(roles=[ROLE_ADMINISTRATOR])
        resp = self.patch(admin, is_active=False)
        self.assertEqual(resp.status_code, 200, resp.content)
        self.course.refresh_from_db()
        self.assertFalse(self.course.is_active)
        resp = self.patch(admin, is_active=True)
        self.assertEqual(resp.status_code, 200, resp.content)
        self.course.refresh_from_db()
        self.assertTrue(self.course.is_active)

    def test_role_without_publish_course_still_refused(self):
        # Content Manager keeps its current rights: editing yes, publishing no (unchanged by this fix).
        manager = Factory.staff(roles=[ROLE_CONTENT_MANAGER])
        resp = self.patch(manager, is_active=False)
        self.assertEqual(resp.status_code, 400)
        self.assertIn('is_active', resp.data)
        self.course.refresh_from_db()
        self.assertTrue(self.course.is_active)
        # Sending the unchanged value is still accepted (the check is on a change only).
        self.assertEqual(self.patch(manager, is_active=True, title='Grammar 2').status_code, 200)

    def test_opening_the_students_tab_writes_nothing(self):
        """The tab's requests (the course, its tree and its enrollments) are reads: no INSERT / UPDATE / DELETE."""
        admin = Factory.staff(roles=[ROLE_ADMINISTRATOR])
        student = Factory.school_student()
        Enrollment.objects.create(user=student, course=self.course, source='ADMIN')
        before = Course.objects.values('is_active', 'updated_at').get(pk=self.course.pk)
        c = self.auth(admin)
        with CaptureQueriesContext(connection) as ctx:
            for url in (f'/api/dashboard/courses/{self.course.pk}/', f'/api/dashboard/courses/{self.course.pk}/tree/',
                        f'/api/dashboard/enrollments/?course={self.course.pk}&page=1'):
                self.assertEqual(c.get(url).status_code, 200, url)
        writes = [q['sql'] for q in ctx.captured_queries if q['sql'].lstrip().upper().startswith(WRITES)]
        self.assertEqual(writes, [])
        self.assertEqual(Course.objects.values('is_active', 'updated_at').get(pk=self.course.pk), before)
        self.assertEqual(Enrollment.objects.filter(course=self.course).count(), 1)

    def test_creating_a_course_never_publishes_it_without_the_permission(self):
        """The model's default is active: a create that leaves is_active out published the course for anyone who may add one."""
        self.client.force_authenticate(Factory.staff(roles=('Content Manager',)))
        for body, status, active in (({}, 201, False), ({'is_active': False}, 201, False), ({'is_active': True}, 400, None)):
            for fmt in ('json', 'multipart'):
                with self.subTest(body=body, format=fmt):
                    title = f'New {fmt} {body}'
                    r = self.client.post('/api/dashboard/courses/', {'title': title, 'price': '10', **body}, format=fmt)
                    self.assertEqual(r.status_code, status, r.content)
                    self.assertEqual(Course.objects.filter(title=title).values_list('is_active', flat=True).first(), active)

    def test_someone_who_may_publish_still_creates_an_active_course_by_default(self):
        self.client.force_authenticate(Factory.staff(roles=('Administrator',)))
        r = self.client.post('/api/dashboard/courses/', {'title': 'New', 'price': '10'}, format='json')
        self.assertEqual((r.status_code, r.json().get('is_active')), (201, True), r.content)
