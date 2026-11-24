from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group, Permission
from rest_framework_simplejwt.token_blacklist.models import BlacklistedToken

from core.testing import STRONG_PASSWORD, BaseAPITest, Factory

User = get_user_model()
STAFF, ROLES, PERMS = '/api/dashboard/staff/', '/api/dashboard/roles/', '/api/dashboard/permissions/'


class StaffManagementTests(BaseAPITest):
    def setUp(self):
        super().setUp()
        self.root = Factory.staff(superuser=True)
        self.c = self.auth(self.root)
        from accounts.roles import apply_roles
        apply_roles()

    def create(self, **over):
        data = {'full_name': 'Mona Ali', 'phone_number': Factory.phone(), 'password': STRONG_PASSWORD,
                'roles': ['Teacher', 'Student Affairs'], 'permissions': ['courses.publish_course']}
        data.update(over)
        return self.c.post(STAFF, data, format='json')

    def test_create_with_several_roles_and_extra_permissions(self):
        resp = self.create()
        self.assertEqual(resp.status_code, 201, resp.content)
        self.assertEqual(sorted(resp.data['roles']), ['Student Affairs', 'Teacher'])
        self.assertEqual(resp.data['direct_permissions'], ['courses.publish_course'])
        user = User.objects.get(pk=resp.data['id'])
        self.assertTrue(user.is_staff and user.user_type == 'ADMIN' and user.full_name == 'Mona Ali')
        self.assertTrue(user.has_perm('courses.publish_course'))
        self.assertTrue(user.has_perm('students.change_generalsecondarystudent'))

    def test_clear_errors(self):
        student = Factory.school_student()
        self.assertIn('طالب', str(self.create(phone_number=student.phone_number).data['phone_number']))
        self.assertIn('password', self.create(password='').data)
        self.assertIn('password', self.create(password='12345678').data)
        self.assertIn('permissions', self.create(permissions=['auth.add_group']).data)

    def test_edit_roles_and_reset_password_revokes_sessions(self):
        uid = self.create().data['id']
        user = User.objects.get(pk=uid)
        self.client.force_authenticate(user=None)
        tokens = self.client.post('/api/auth/login/', {'phone_number': user.phone_number, 'password': STRONG_PASSWORD},
                                  format='json').data
        self.c = self.auth(self.root)
        resp = self.c.patch(f'{STAFF}{uid}/', {'roles': ['Sales'], 'permissions': []}, format='json')
        self.assertEqual(resp.data['roles'], ['Sales'])
        self.assertEqual(resp.data['direct_permissions'], [])
        r = self.c.patch(f'{STAFF}{uid}/', {'password': 'An0ther-Str0ng!'}, format='json')
        self.assertEqual(r.status_code, 200)
        self.assertTrue(BlacklistedToken.objects.filter(token__user_id=uid).exists())
        self.client.force_authenticate(user=None)
        self.assertEqual(self.client.post('/api/auth/token/refresh/', {'refresh': tokens['refresh']},
                                          format='json').status_code, 401)

    def test_superuser_lockout_guards(self):
        me = f'{STAFF}{self.root.pk}/'
        self.assertEqual(self.c.patch(me, {'is_active': False}, format='json').status_code, 400)
        self.assertEqual(self.c.patch(me, {'is_superuser': False}, format='json').status_code, 400)
        self.assertEqual(self.c.delete(me).status_code, 400)
        other = Factory.staff(superuser=True)
        self.assertEqual(self.c.patch(f'{STAFF}{other.pk}/', {'is_superuser': False}, format='json').status_code, 200)

    def test_force_logout(self):
        uid = self.create().data['id']
        resp = self.c.post(f'{STAFF}{uid}/logout/')
        self.assertEqual(resp.status_code, 200)

    def test_manage_staff_holder_cannot_escalate(self):
        manager = Factory.staff(roles=['Student Affairs'])
        manager.user_permissions.add(Permission.objects.get(codename='manage_staff'))
        manager = User.objects.get(pk=manager.pk)
        m = self.auth(manager)
        ok = m.post(STAFF, {'phone_number': Factory.phone(), 'password': STRONG_PASSWORD, 'roles': ['Student Affairs']},
                    format='json')
        self.assertEqual(ok.status_code, 201, ok.content)
        self.assertEqual(m.post(STAFF, {'phone_number': Factory.phone(), 'password': STRONG_PASSWORD,
                                        'roles': ['Administrator']}, format='json').status_code, 403)
        self.assertEqual(m.post(STAFF, {'phone_number': Factory.phone(), 'password': STRONG_PASSWORD,
                                        'is_superuser': True}, format='json').status_code, 403)
        self.assertEqual(m.patch(f'{STAFF}{manager.pk}/', {'roles': ['Administrator']}, format='json').status_code, 403)
        self.assertEqual(m.patch(f'{STAFF}{self.root.pk}/', {'is_active': False}, format='json').status_code, 403)
        self.assertEqual(m.post(ROLES, {'name': 'X', 'permissions': []}, format='json').status_code, 403)

    def test_plain_staff_cannot_read_or_manage_staff(self):
        teacher = self.auth(Factory.staff(roles=['Teacher']))
        # Staff list / roles / permission catalogue are for staff managers only; own profile is fine.
        self.assertEqual(teacher.get(STAFF).status_code, 403)
        self.assertEqual(teacher.get('/api/dashboard/roles/').status_code, 403)
        self.assertEqual(teacher.get('/api/dashboard/permissions/').status_code, 403)
        self.assertEqual(teacher.get(f'{STAFF}me/').status_code, 200)
        self.assertEqual(teacher.post(STAFF, {'phone_number': Factory.phone(), 'password': STRONG_PASSWORD},
                                      format='json').status_code, 403)


class RoleManagementTests(BaseAPITest):
    def setUp(self):
        super().setUp()
        from accounts.roles import apply_roles
        apply_roles()
        self.c = self.auth(Factory.staff(superuser=True))

    def test_catalog_groups_permissions(self):
        data = self.c.get(PERMS).data
        apps = {a['app'] for a in data}
        self.assertIn('courses', apps)
        self.assertNotIn('auth', apps)
        codes = {p['code'] for a in data for m in a['models'] for p in m['permissions']}
        self.assertIn('courses.publish_course', codes)
        self.assertNotIn('accounts.change_user', codes)

    def test_custom_role_crud(self):
        resp = self.c.post(ROLES, {'name': 'Moderator', 'permissions': [
            'students.view_generalsecondarystudent', 'students.change_generalsecondarystudent']}, format='json')
        self.assertEqual(resp.status_code, 201, resp.content)
        self.assertFalse(resp.data['is_builtin'])
        rid = resp.data['id']
        resp = self.c.patch(f'{ROLES}{rid}/', {'permissions': ['students.view_generalsecondarystudent']}, format='json')
        self.assertEqual(resp.data['permissions'], ['students.view_generalsecondarystudent'])
        self.assertEqual(self.c.delete(f'{ROLES}{rid}/').status_code, 204)

    def test_builtin_roles_are_read_only_but_can_be_duplicated(self):
        admin = Group.objects.get(name='Administrator')
        self.assertEqual(self.c.patch(f'{ROLES}{admin.pk}/', {'permissions': []}, format='json').status_code, 400)
        self.assertEqual(self.c.delete(f'{ROLES}{admin.pk}/').status_code, 400)
        self.assertEqual(self.c.post(ROLES, {'name': 'Administrator'}, format='json').status_code, 400)
        copy = self.c.post(f'{ROLES}{admin.pk}/duplicate/')
        self.assertEqual(copy.status_code, 201)
        self.assertEqual(copy.data['name'], 'Administrator (copy)')
        self.assertEqual(len(copy.data['permissions']), admin.permissions.count())
