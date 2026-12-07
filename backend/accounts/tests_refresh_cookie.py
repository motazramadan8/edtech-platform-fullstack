"""SEC-6: the refresh token in an httpOnly cookie (docs/design/refresh-token-cookie.md).

Off (the default): no cookie is ever set or read, the body token works as before, even when an app sends X-Auth-App.
On: an app that names itself gets its token only in its own cookie (httpOnly, SameSite=Strict, Path=/api/auth/);
refresh rotates the cookie; logout revokes and clears it; a request without the header still gets the body token;
a foreign Origin is refused.
"""
from django.test import override_settings
from rest_framework_simplejwt.token_blacklist.models import BlacklistedToken
from rest_framework_simplejwt.tokens import RefreshToken

from core.testing import STRONG_PASSWORD, BaseAPITest, Factory

LOGIN, REFRESH, LOGOUT = '/api/auth/login/', '/api/auth/token/refresh/', '/api/auth/logout/'
WEB = 'https://example.com'
ON = override_settings(AUTH_REFRESH_COOKIE=True, CORS_ALLOWED_ORIGINS=[WEB, 'https://dashboard.example.com'])
STUDENT, STAFF = {'HTTP_X_AUTH_APP': 'student'}, {'HTTP_X_AUTH_APP': 'staff'}


class _Base(BaseAPITest):
    def setUp(self):
        super().setUp()
        self.user = Factory.school_student()

    def login(self, **headers):
        return self.client.post(LOGIN, {'phone_number': self.user.phone_number, 'password': STRONG_PASSWORD},
                                format='json', **headers)


class OffTests(_Base):
    """The default: behaviour exactly as before SEC-6."""

    def test_login_and_refresh_return_body_tokens_and_set_no_cookie(self):
        for headers in ({}, STUDENT):
            with self.subTest(headers=headers):
                r = self.login(**headers)
                self.assertEqual(r.status_code, 200)
                self.assertIn('refresh', r.data)
                self.assertNotIn('refresh_in_cookie', r.data)
                self.assertEqual(dict(r.cookies), {})
                again = self.client.post(REFRESH, {'refresh': r.data['refresh']}, format='json', **headers)
                self.assertEqual(again.status_code, 200)
                self.assertIn('refresh', again.data)
                self.assertEqual(dict(again.cookies), {})

    def test_client_config_does_not_mention_it(self):
        self.assertNotIn('auth_refresh_cookie', self.client.get('/api/client-config/').data)

    def test_a_cookie_is_never_read(self):
        token = self.login().data['refresh']
        self.client.cookies['edtech_rt_student'] = token
        self.assertEqual(self.client.post(REFRESH, {}, format='json', **STUDENT).status_code, 400)
        self.client.post(LOGOUT, {}, format='json', **STUDENT)
        self.assertFalse(BlacklistedToken.objects.exists())


@ON
class OnTests(_Base):
    def test_login_puts_the_token_only_in_the_apps_cookie(self):
        r = self.login(**STUDENT)
        self.assertEqual(r.status_code, 200)
        self.assertNotIn('refresh', r.data)
        self.assertIn('access', r.data)
        self.assertTrue(r.data['refresh_in_cookie'])
        c = r.cookies['edtech_rt_student']
        self.assertTrue(c.value)
        self.assertTrue(c['httponly'])
        self.assertEqual(c['samesite'], 'Strict')
        self.assertEqual(c['path'], '/api/auth/')
        self.assertNotIn('edtech_rt_staff', r.cookies)

    def test_without_the_header_old_builds_keep_the_body_token(self):
        r = self.login()
        self.assertIn('refresh', r.data)
        self.assertEqual(dict(r.cookies), {})
        self.assertIn('refresh', self.client.post(REFRESH, {'refresh': r.data['refresh']}, format='json').data)

    def test_refresh_with_the_cookie_rotates_it(self):
        old = self.login(**STUDENT).cookies['edtech_rt_student'].value
        r = self.client.post(REFRESH, {}, format='json', **STUDENT)
        self.assertEqual(r.status_code, 200)
        self.assertIn('access', r.data)
        self.assertNotIn('refresh', r.data)
        new = r.cookies['edtech_rt_student'].value
        self.assertNotEqual(new, old)
        self.client.cookies['edtech_rt_student'] = old           # the rotated-out token is blacklisted
        stale = self.client.post(REFRESH, {}, format='json', **STUDENT)
        self.assertEqual(stale.status_code, 401)
        self.assertEqual(stale.cookies['edtech_rt_student'].value, '')   # and its cookie is dropped

    def test_each_app_has_its_own_cookie(self):
        self.login(**STUDENT)
        self.assertEqual(self.client.post(REFRESH, {}, format='json', **STAFF).status_code, 400)
        self.assertEqual(self.client.post(REFRESH, {}, format='json', **STUDENT).status_code, 200)

    def test_logout_revokes_and_clears_the_cookie(self):
        token = self.login(**STUDENT).cookies['edtech_rt_student'].value
        r = self.client.post(LOGOUT, {}, format='json', **STUDENT)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.cookies['edtech_rt_student'].value, '')
        jti = RefreshToken(token, verify=False)['jti']   # stored token strings lack the custom claims: match by jti
        self.assertTrue(BlacklistedToken.objects.filter(token__jti=jti).exists())

    def test_a_foreign_origin_is_refused(self):
        self.login(**STUDENT)
        r = self.client.post(REFRESH, {}, format='json', HTTP_ORIGIN='https://evil.example.net', **STUDENT)
        self.assertEqual(r.status_code, 403)
        r = self.client.post(REFRESH, {}, format='json', HTTP_ORIGIN=WEB, **STUDENT)
        self.assertEqual(r.status_code, 200)

    def test_change_password_puts_the_new_token_in_the_cookie(self):
        self.login(**STUDENT)
        self.client.force_authenticate(user=self.user)
        r = self.client.post('/api/auth/change-password/', {
            'current_password': STRONG_PASSWORD, 'new_password': 'N3w-Passw0rd!', 'confirm_password': 'N3w-Passw0rd!',
        }, format='json', **STUDENT)
        self.assertEqual(r.status_code, 200, r.data)
        self.assertNotIn('refresh', r.data)
        self.assertTrue(r.data['refresh_in_cookie'])
        self.assertTrue(r.cookies['edtech_rt_student'].value)

    def test_client_config_tells_the_apps_before_login(self):
        self.assertIs(self.client.get('/api/client-config/').data['auth_refresh_cookie'], True)

    def test_an_unknown_app_name_is_treated_as_no_header(self):
        r = self.login(HTTP_X_AUTH_APP='other')
        self.assertIn('refresh', r.data)
        self.assertEqual(dict(r.cookies), {})
