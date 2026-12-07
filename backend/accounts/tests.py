from django.conf import settings
from django.contrib.auth import get_user_model
from django.test import override_settings
from rest_framework_simplejwt.token_blacklist.models import BlacklistedToken

from core.phone import mask_phone, normalize_phone
from core.testing import STRONG_PASSWORD, BaseAPITest, Factory

User = get_user_model()
LOGIN = '/api/auth/login/'


class PhoneNormalizationTests(BaseAPITest):
    def test_normalize_variants(self):
        for raw in ('01012345678', '+20 101 234 5678', '0020-101-234-5678', '201012345678', '٠١٠١٢٣٤٥٦٧٨'):
            self.assertEqual(normalize_phone(raw), '01012345678', raw)

    def test_mask_never_reveals_full_number(self):
        self.assertEqual(mask_phone('01012345678'), '********678')


class ParentLoginTests(BaseAPITest):
    """BUSINESS REQUIREMENT: parent accounts log in with their phone number as password."""

    def setUp(self):
        super().setUp()
        self.student = Factory.school_student(father_phone='01099887766')
        self.parent = User.objects.get(phone_number='01099887766')

    def test_parent_auto_created_with_phone_password_and_linked(self):
        self.assertEqual(self.parent.user_type, 'PARENT')
        self.assertTrue(self.parent.check_password('01099887766'))
        self.assertTrue(self.parent.child_links.filter(student__user=self.student).exists())

    def test_parent_can_login_with_phone_in_any_format(self):
        for phone, password in (('01099887766', '01099887766'), ('+201099887766', '+20 109 988 7766'),
                                ('٠١٠٩٩٨٨٧٧٦٦', '٠١٠٩٩٨٨٧٧٦٦')):
            resp = self.client.post(LOGIN, {'phone_number': phone, 'password': password}, format='json')
            self.assertEqual(resp.status_code, 200, (phone, resp.content))

    def test_parent_dashboard_returns_linked_child_only(self):
        Factory.school_student()  # unrelated student
        resp = self.auth(self.parent).get('/api/parent/dashboard/')
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(len(resp.data['students']), 1)
        self.assertEqual(resp.data['students'][0]['student']['id'], self.student.student_profile.id)

    def test_non_parent_cannot_use_parent_dashboard(self):
        self.assertEqual(self.auth(self.student).get('/api/parent/dashboard/').status_code, 403)


class LoginSecurityTests(BaseAPITest):
    def test_unknown_phone_and_wrong_password_give_identical_errors(self):
        user = Factory.school_student()
        a = self.client.post(LOGIN, {'phone_number': '01000000999', 'password': 'x'}, format='json')
        b = self.client.post(LOGIN, {'phone_number': user.phone_number, 'password': 'wrong'}, format='json')
        self.assertEqual(a.status_code, 401)
        self.assertEqual(b.status_code, 401)
        self.assertEqual(a.data, b.data)

    def test_security_log_does_not_contain_password_or_full_phone(self):
        user = Factory.school_student()
        with self.assertLogs('security', level='INFO') as logs:
            self.client.post(LOGIN, {'phone_number': user.phone_number, 'password': 'secret-pw'}, format='json')
        joined = '\n'.join(logs.output)
        self.assertNotIn('secret-pw', joined)
        self.assertNotIn(user.phone_number, joined)
        self.assertIn('login_failed', joined)

    def test_logout_revokes_refresh_token(self):
        user = Factory.school_student()
        tokens = self.client.post(LOGIN, {'phone_number': user.phone_number, 'password': STRONG_PASSWORD},
                                  format='json').data
        self.client.credentials(HTTP_AUTHORIZATION=f'Bearer {tokens["access"]}')
        self.assertEqual(self.client.post('/api/auth/logout/', {'refresh': tokens['refresh']}).status_code, 200)
        self.assertEqual(BlacklistedToken.objects.count(), 1)
        self.client.credentials()
        resp = self.client.post('/api/auth/token/refresh/', {'refresh': tokens['refresh']}, format='json')
        self.assertEqual(resp.status_code, 401)

    def test_refresh_rotation_blacklists_old_token(self):
        user = Factory.school_student()
        tokens = self.client.post(LOGIN, {'phone_number': user.phone_number, 'password': STRONG_PASSWORD},
                                  format='json').data
        first = self.client.post('/api/auth/token/refresh/', {'refresh': tokens['refresh']}, format='json')
        self.assertEqual(first.status_code, 200)
        self.assertIn('refresh', first.data)
        again = self.client.post('/api/auth/token/refresh/', {'refresh': tokens['refresh']}, format='json')
        self.assertEqual(again.status_code, 401)

    def test_jwt_does_not_embed_phone_number(self):
        import jwt
        user = Factory.school_student()
        tokens = self.client.post(LOGIN, {'phone_number': user.phone_number, 'password': STRONG_PASSWORD},
                                  format='json').data
        claims = jwt.decode(tokens['access'], options={'verify_signature': False})
        self.assertNotIn('phone_number', claims)


def _guard_rates(pair='3/hour', phone='5/hour'):
    rf = dict(settings.REST_FRAMEWORK)
    rf['DEFAULT_THROTTLE_RATES'] = {**rf['DEFAULT_THROTTLE_RATES'],
                                    'login_fail_phone_ip': pair, 'login_fail_phone': phone}
    return override_settings(REST_FRAMEWORK=rf)


@_guard_rates()
class LoginFailureGuardTests(BaseAPITest):
    """Only FAILED logins consume budget: per (phone, IP) = 3, per phone = 5 in these tests."""

    def setUp(self):
        super().setUp()
        self.user = Factory.school_student()

    def login(self, password, ip='10.0.0.1', phone=None):
        return self.client.post(LOGIN, {'phone_number': phone or self.user.phone_number, 'password': password},
                                format='json', REMOTE_ADDR=ip).status_code

    def test_successes_never_lock(self):
        codes = [self.login(STRONG_PASSWORD) for _ in range(12)]  # > pair and > phone budgets
        self.assertEqual(codes, [200] * 12)

    def test_failures_lock_the_pair_and_success_resets_it(self):
        self.assertEqual([self.login('bad'), self.login('bad')], [401, 401])
        self.assertEqual(self.login(STRONG_PASSWORD), 200)  # reset
        self.assertEqual([self.login('bad'), self.login('bad'), self.login('bad')], [401, 401, 401])
        # Budget exhausted: blocked BEFORE the password is checked (no oracle), even if correct.
        self.assertEqual(self.login(STRONG_PASSWORD), 429)
        self.assertEqual(self.login('bad'), 429)

    def test_throttled_response_has_retry_after(self):
        for _ in range(3):
            self.login('bad')
        resp = self.client.post(LOGIN, {'phone_number': self.user.phone_number, 'password': 'bad'},
                                format='json', REMOTE_ADDR='10.0.0.1')
        self.assertEqual(resp.status_code, 429)
        # About one hour: a slow machine can let a second or more pass between the requests (it read 3599).
        self.assertTrue(3590 <= int(resp['Retry-After']) <= 3600, resp['Retry-After'])

    def test_attacker_on_one_ip_cannot_lock_victim_on_another(self):
        for _ in range(6):
            self.login('bad', ip='203.0.113.9')
        self.assertEqual(self.login('bad', ip='203.0.113.9'), 429)  # attacker is blocked
        self.assertEqual(self.login(STRONG_PASSWORD, ip='198.51.100.7'), 200)  # victim, fresh IP

    def test_distributed_attacker_cannot_lock_victim_on_known_ip(self):
        home = '198.51.100.7'
        self.assertEqual(self.login(STRONG_PASSWORD, ip=home), 200)  # victim's usual device
        for i in range(10):  # 10 failures from 10 IPs: per-phone ceiling (5) exceeded
            self.login('bad', ip=f'203.0.113.{i}')
        self.assertEqual(self.login('bad', ip='203.0.113.250'), 429)  # ceiling stops new IPs
        self.assertEqual(self.login(STRONG_PASSWORD, ip=home), 200)  # owner is not locked out

    def test_phone_formats_share_the_budget(self):
        local = self.user.phone_number  # 01xxxxxxxxx
        formats = ['+2' + local, '0020' + local[1:], local.translate(str.maketrans('0123456789', '٠١٢٣٤٥٦٧٨٩'))]
        self.assertEqual([self.login('bad', phone=p) for p in formats], [401, 401, 401])
        self.assertEqual(self.login('bad', phone=local), 429)
        self.assertEqual(self.login('bad', phone='2' + local), 429)

    def test_unknown_phone_failures_are_limited_like_real_ones(self):
        codes = [self.login('bad', phone='01000000999') for _ in range(4)]
        self.assertEqual(codes, [401, 401, 401, 429])

    def test_non_dict_bodies_are_rejected_with_400(self):
        for body in ([{'phone_number': self.user.phone_number, 'password': 'x'}], ['a', 'b'], 'just-a-string', 7):
            resp = self.client.post(LOGIN, body, format='json')
            self.assertEqual(resp.status_code, 400, body)
        for phone in (['01000000000'], {'a': 1}, 123):
            resp = self.client.post(LOGIN, {'phone_number': phone, 'password': 'x'}, format='json')
            self.assertEqual(resp.status_code, 400, phone)


class StaffRBACTests(BaseAPITest):
    def test_staff_without_role_is_denied(self):
        staff = Factory.staff()
        self.assertEqual(self.auth(staff).get('/api/dashboard/courses/').status_code, 403)

    def test_role_grants_access(self):
        staff = Factory.staff(roles=['Content Manager'])
        self.assertEqual(self.auth(staff).get('/api/dashboard/courses/').status_code, 200)
        self.assertEqual(self.client.get('/api/dashboard/orders/').status_code, 403)

    def test_non_superuser_cannot_create_superuser_or_escalate(self):
        admin = Factory.staff(roles=['Administrator'])
        c = self.auth(admin)
        resp = c.post('/api/dashboard/staff/', {'phone_number': Factory.phone(), 'password': STRONG_PASSWORD,
                                                 'is_superuser': True}, format='json')
        self.assertEqual(resp.status_code, 403)
        resp = c.patch(f'/api/dashboard/staff/{admin.pk}/', {'is_superuser': True}, format='json')
        self.assertEqual(resp.status_code, 403)
        admin.refresh_from_db()
        self.assertFalse(admin.is_superuser)

    def test_superuser_can_create_staff_without_password(self):
        root = Factory.staff(superuser=True)
        resp = self.auth(root).post('/api/dashboard/staff/', {'phone_number': Factory.phone(),
                                                              'roles': ['Teacher']}, format='json')
        self.assertEqual(resp.status_code, 201, resp.content)
        self.assertEqual(resp.data['roles'], ['Teacher'])

    def test_students_cannot_reach_dashboard(self):
        self.assertEqual(self.auth(Factory.school_student()).get('/api/dashboard/stats/').status_code, 403)


class MyAccountTests(BaseAPITest):
    def setUp(self):
        super().setUp()
        self.student = Factory.school_student(father_phone='01099887711')

    def test_profile_shows_details_without_documents(self):
        data = self.auth(self.student).get('/api/auth/profile/').data
        self.assertEqual(data['phone_number'], self.student.phone_number)
        self.assertTrue(data['full_name'].startswith('Ali'))
        keys = {d['key'] for d in data['details']}
        self.assertIn('school_name', keys)
        self.assertFalse(keys & {'birth_certificate', 'national_id_card', 'passport_copy'})
        grade = next(d for d in data['details'] if d['key'] == 'academic_grade')
        self.assertEqual(grade['value'], 'الثالث الثانوي')  # display value, not '3'

    def test_parent_profile_lists_children(self):
        parent = User.objects.get(phone_number='01099887711')
        data = self.auth(parent).get('/api/auth/profile/').data
        self.assertEqual(len(data['children']), 1)
        self.assertEqual(data['children'][0]['relation'], 'الأب')

    def test_profile_name_falls_back_to_the_account_name(self):
        # design audit #6: an empty profile name made the account page say "طالب"
        from students.models import GeneralSecondaryStudent
        GeneralSecondaryStudent.objects.filter(user=self.student).update(first_name='', second_name='', third_name='',
                                                                         last_name='')
        self.student.full_name = 'Account Name'
        self.student.save(update_fields=['full_name'])
        fresh = User.objects.get(pk=self.student.pk)  # the instance above still holds the old profile
        self.assertEqual(self.auth(fresh).get('/api/auth/profile/').data['full_name'], 'Account Name')
        parent = User.objects.get(phone_number='01099887711')
        parent.full_name = 'Parent Name'
        parent.save(update_fields=['full_name'])
        self.assertEqual(self.auth(parent).get('/api/auth/profile/').data['full_name'], 'Parent Name')

    def test_profile_name_prefers_the_profile(self):
        self.student.full_name = 'Account Name'
        self.student.save(update_fields=['full_name'])
        self.assertTrue(self.auth(self.student).get('/api/auth/profile/').data['full_name'].startswith('Ali'))

    def test_change_password(self):
        c = self.auth(self.student)
        url = '/api/auth/change-password/'
        bad = c.post(url, {'current_password': 'nope', 'new_password': 'N3w-Passw0rd!', 'confirm_password': 'N3w-Passw0rd!'})
        self.assertIn('current_password', bad.data)
        mismatch = c.post(url, {'current_password': STRONG_PASSWORD, 'new_password': 'N3w-Passw0rd!',
                                'confirm_password': 'other'})
        self.assertIn('confirm_password', mismatch.data)
        weak = c.post(url, {'current_password': STRONG_PASSWORD, 'new_password': '12345678', 'confirm_password': '12345678'})
        self.assertIn('new_password', weak.data)
        ok = c.post(url, {'current_password': STRONG_PASSWORD, 'new_password': 'N3w-Passw0rd!',
                          'confirm_password': 'N3w-Passw0rd!'})
        self.assertEqual(ok.status_code, 200, ok.content)
        self.assertTrue(ok.data['access'] and ok.data['refresh'])
        self.client.force_authenticate(user=None)
        self.assertEqual(self.client.post(LOGIN, {'phone_number': self.student.phone_number,
                                                  'password': 'N3w-Passw0rd!'}, format='json').status_code, 200)


class LogoutWithoutAccessTokenTests(BaseAPITest):
    """The client often has no (or an expired) access token at logout — the refresh token must still be revoked."""

    def _tokens(self):
        user = Factory.school_student()
        return user, self.client.post(LOGIN, {'phone_number': user.phone_number, 'password': STRONG_PASSWORD},
                                      format='json').data

    def test_revokes_with_refresh_only(self):
        _, tokens = self._tokens()
        self.client.credentials()
        self.assertEqual(self.client.post('/api/auth/logout/', {'refresh': tokens['refresh']}, format='json').status_code, 200)
        self.assertEqual(BlacklistedToken.objects.count(), 1)

    def test_invalid_access_token_does_not_block_logout(self):
        _, tokens = self._tokens()
        self.client.credentials(HTTP_AUTHORIZATION='Bearer not-a-real-token')
        self.assertEqual(self.client.post('/api/auth/logout/', {'refresh': tokens['refresh']}, format='json').status_code, 200)
        self.assertEqual(BlacklistedToken.objects.count(), 1)

    def test_cannot_revoke_someone_elses_token_while_signed_in_as_another_user(self):
        _, victim = self._tokens()
        _, mine = self._tokens()
        self.client.credentials(HTTP_AUTHORIZATION=f'Bearer {mine["access"]}')
        self.client.post('/api/auth/logout/', {'refresh': victim['refresh']}, format='json')
        self.assertEqual(BlacklistedToken.objects.count(), 0)
