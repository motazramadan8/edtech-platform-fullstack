"""Task 21/22: role-less staff are locked out; every staff action follows roles & permissions."""
from settings_app.models import Nationality
from core.testing import STRONG_PASSWORD, BaseAPITest, Factory

LOGIN = '/api/auth/login/'
DASH_READS = [
    '/api/dashboard/courses/', '/api/dashboard/students/', '/api/dashboard/orders/', '/api/dashboard/enrollments/',
    '/api/dashboard/library/lectures/', '/api/dashboard/library/questions/', '/api/dashboard/assessments/',
    '/api/dashboard/settings/nationalities/', '/api/dashboard/pending-students/', '/api/dashboard/reports/idle/',
    '/api/dashboard/behavior/sessions/', '/api/dashboard/staff/', '/api/dashboard/staff/me/',
    '/api/dashboard/roles/', '/api/dashboard/permissions/', '/api/dashboard/stats/',
]


class RolelessStaffTests(BaseAPITest):
    def setUp(self):
        super().setUp()
        self.user = Factory.staff()  # is_staff, no role

    def test_cannot_log_in(self):
        resp = self.client.post(LOGIN, {'phone_number': self.user.phone_number, 'password': STRONG_PASSWORD},
                                format='json')
        self.assertEqual(resp.status_code, 403)
        self.assertEqual(resp.data['code'], 'no_role')
        self.assertNotIn('access', resp.data)

    def test_wrong_password_does_not_reveal_the_role_state(self):
        resp = self.client.post(LOGIN, {'phone_number': self.user.phone_number, 'password': 'wrong-pass-123'},
                                format='json')
        self.assertEqual(resp.status_code, 401)

    def test_existing_token_is_refused_everywhere_with_no_role_code(self):
        c = self.auth(self.user)
        for url in DASH_READS:
            resp = c.get(url)
            self.assertEqual(resp.status_code, 403, url)
        self.assertEqual(c.get('/api/dashboard/staff/me/').data['code'], 'no_role')

    def test_cannot_use_learning_api_as_staff(self):
        course = Factory.course(price='100')
        c = self.auth(self.user)
        self.assertEqual(c.get('/api/courses/').status_code, 403)
        self.assertEqual(c.get(f'/api/courses/{course.pk}/modules/').status_code, 403)

    def test_assigning_a_role_restores_access(self):
        self.user.groups.add(*Factory.staff(roles=['Teacher']).groups.all())
        resp = self.client.post(LOGIN, {'phone_number': self.user.phone_number, 'password': STRONG_PASSWORD},
                                format='json')
        self.assertEqual(resp.status_code, 200)

    def test_superuser_without_role_still_works(self):
        boss = Factory.staff(superuser=True)
        resp = self.client.post(LOGIN, {'phone_number': boss.phone_number, 'password': STRONG_PASSWORD},
                                format='json')
        self.assertEqual(resp.status_code, 200)

    def test_students_still_log_in(self):
        student = Factory.school_student()
        resp = self.client.post(LOGIN, {'phone_number': student.phone_number, 'password': STRONG_PASSWORD},
                                format='json')
        self.assertEqual(resp.status_code, 200)


class RolePermissionEnforcementTests(BaseAPITest):
    def test_public_settings_api_writes_need_settings_permissions(self):
        nat = Nationality.objects.create(name_ar='تجربة', name_en='Test')
        for role in ('Sales', 'Teacher', 'Student Affairs'):
            c = self.auth(Factory.staff(roles=[role]))
            self.assertEqual(c.delete(f'/api/settings/nationalities/{nat.pk}/').status_code, 403, role)
            self.assertEqual(c.post('/api/settings/nationalities/', {'name_ar': 'x', 'name_en': 'x'},
                                    format='json').status_code, 403, role)
        admin = self.auth(Factory.staff(roles=['Administrator']))
        self.assertEqual(admin.delete(f'/api/settings/nationalities/{nat.pk}/').status_code, 204)

    def test_roles_only_reach_their_own_areas(self):
        sales = self.auth(Factory.staff(roles=['Sales']))
        self.assertEqual(sales.get('/api/dashboard/orders/').status_code, 200)
        self.assertEqual(sales.get('/api/dashboard/library/lectures/').status_code, 403)
        self.assertEqual(sales.get('/api/dashboard/settings/nationalities/').status_code, 403)
        self.assertEqual(sales.post('/api/dashboard/courses/', {'title': 'x'}, format='json').status_code, 403)

        teacher = self.auth(Factory.staff(roles=['Teacher']))
        self.assertEqual(teacher.get('/api/dashboard/library/lectures/').status_code, 200)
        self.assertEqual(teacher.get('/api/dashboard/orders/').status_code, 403)
        self.assertEqual(teacher.get('/api/dashboard/students/').status_code, 403)
        self.assertEqual(teacher.delete(f'/api/dashboard/courses/{Factory.course().pk}/').status_code, 403)

    def test_stats_only_include_what_the_role_may_see(self):
        teacher = self.auth(Factory.staff(roles=['Teacher'])).get('/api/dashboard/stats/').data
        self.assertIn('total_courses', teacher)
        self.assertNotIn('total_revenue', teacher)
        self.assertNotIn('total_students', teacher)
        sales = self.auth(Factory.staff(roles=['Sales'])).get('/api/dashboard/stats/').data
        self.assertIn('total_revenue', sales)

    def test_me_reports_effective_permissions(self):
        data = self.auth(Factory.staff(roles=['Sales'])).get('/api/dashboard/staff/me/').data
        self.assertIn('payments.view_order', data['permissions'])
        self.assertNotIn('courses.add_course', data['permissions'])
        self.assertFalse(data['can_manage_staff'])
