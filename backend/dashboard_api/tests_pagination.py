"""Server-side pagination of dashboard tables, course-delete guard, order summary."""
from payments.models import Enrollment, Order
from settings_app.models import Nationality
from core.testing import BaseAPITest, Factory


class OptionalPaginationTests(BaseAPITest):
    def setUp(self):
        super().setUp()
        self.c = self.auth(Factory.staff(superuser=True))

    def test_page_param_returns_envelope_and_no_param_returns_array(self):
        for i in range(25):
            Factory.course(title=f'C{i:02d}')
        full = self.c.get('/api/dashboard/courses/').data
        self.assertIsInstance(full, list)  # pickers keep receiving every row
        self.assertEqual(len(full), 25)

        p1 = self.c.get('/api/dashboard/courses/', {'page': 1}).data
        self.assertEqual((p1['count'], p1['page'], p1['total_pages'], len(p1['results'])), (25, 1, 2, 20))
        p2 = self.c.get('/api/dashboard/courses/', {'page': 2}).data
        self.assertEqual(len(p2['results']), 5)
        self.assertFalse({c['id'] for c in p1['results']} & {c['id'] for c in p2['results']})

    def test_out_of_range_page_is_clamped_not_404(self):
        Factory.course()
        resp = self.c.get('/api/dashboard/courses/', {'page': 9})
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.data['page'], 1)
        self.assertEqual(len(resp.data['results']), 1)

    def test_course_search_is_server_side(self):
        Factory.course(title='Grammar Masterclass')
        Factory.course(title='Vocabulary')
        data = self.c.get('/api/dashboard/courses/', {'page': 1, 'search': 'grammar'}).data
        self.assertEqual([c['title'] for c in data['results']], ['Grammar Masterclass'])

    def test_settings_lookup_pages(self):
        Nationality.objects.all().delete()
        for i in range(23):
            Nationality.objects.create(name_ar=f'ن{i}', name_en=f'N{i}', order=i)
        data = self.c.get('/api/dashboard/settings/nationalities/', {'page': 2}).data
        self.assertEqual((data['count'], len(data['results'])), (23, 3))

    def test_staff_list_pages_and_searches(self):
        for _ in range(21):
            Factory.staff()
        data = self.c.get('/api/dashboard/staff/', {'page': 2}).data
        self.assertEqual(data['count'], 22)
        self.assertEqual(len(data['results']), 2)
        self.assertEqual(data['superusers'], 1)
        target = Factory.staff()
        found = self.c.get('/api/dashboard/staff/', {'page': 1, 'search': target.phone_number}).data
        self.assertEqual([s['id'] for s in found['results']], [target.pk])

    def test_pending_registrations_filter_tracks_and_page(self):
        Factory.school_student(approved=False)
        data = self.c.get('/api/dashboard/pending-students/', {'page': 1, 'tracks': 'IG,ADULT'}).data
        self.assertEqual(data['count'], 0)
        data = self.c.get('/api/dashboard/pending-students/', {'page': 1}).data
        self.assertEqual(data['count'], 1)
        self.assertIsInstance(self.c.get('/api/dashboard/pending-students/').data, list)

    def test_reports_page_when_asked_and_keep_legacy_shape_otherwise(self):
        legacy = self.c.get('/api/dashboard/reports/idle/').data
        self.assertEqual(set(legacy), {'results'})
        paged = self.c.get('/api/dashboard/reports/idle/', {'page': 1}).data
        self.assertIn('count', paged)

    def test_orders_summary(self):
        student = Factory.school_student()
        Order.objects.create(user=student, status='PENDING', total_amount=50)
        Order.objects.create(user=student, status='PAID', total_amount=120)
        data = self.c.get('/api/dashboard/orders/summary/').data
        self.assertEqual(data['total'], 2)
        self.assertEqual(data['by_status'], {'PENDING': 1, 'PAID': 1})
        self.assertEqual(data['revenue'], 120.0)
        self.assertEqual(self.c.get('/api/dashboard/orders/', {'page': 1, 'status': 'PAID'}).data['count'], 1)


class CourseDeleteGuardTests(BaseAPITest):
    def test_course_with_enrollments_cannot_be_deleted_and_says_why(self):
        c = self.auth(Factory.staff(superuser=True))
        course = Factory.course()
        Enrollment.objects.create(user=Factory.school_student(), course=course, source='ADMIN')
        Enrollment.objects.create(user=Factory.school_student(), course=course, source='ADMIN')

        listed = c.get('/api/dashboard/courses/', {'page': 1}).data['results'][0]
        self.assertEqual(listed['enrollment_count'], 2)

        resp = c.delete(f'/api/dashboard/courses/{course.pk}/')
        self.assertEqual(resp.status_code, 409)
        self.assertEqual(resp.data['code'], 'course_has_enrollments')
        self.assertEqual(resp.data['enrollment_count'], 2)
        self.assertIn('2', resp.data['detail'])
        self.assertTrue(type(course).objects.filter(pk=course.pk).exists())

    def test_course_without_enrollments_is_deleted(self):
        c = self.auth(Factory.staff(superuser=True))
        course = Factory.course()
        self.assertEqual(c.delete(f'/api/dashboard/courses/{course.pk}/').status_code, 204)
