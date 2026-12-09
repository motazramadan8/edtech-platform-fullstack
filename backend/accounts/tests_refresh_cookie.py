"""SEC-6: the refresh token in an httpOnly cookie (docs/design/refresh-token-cookie.md).

Off (the default): no cookie is ever set or read, the body token works as before, even when an app sends X-Auth-App.
On: an app that names itself gets its token only in its own cookie (httpOnly, SameSite=Strict, Path=/api/auth/);
refresh rotates the cookie; logout revokes and clears it; a request without the header still gets the body token;
each app is accepted only from its own origin (a missing Origin is refused); credentials are allowed on /api/auth/
only; a configuration that would weaken that is refused at startup.
"""
from django.conf import settings
from django.core.exceptions import ImproperlyConfigured
from django.test import SimpleTestCase, override_settings
from rest_framework_simplejwt.token_blacklist.models import BlacklistedToken
from rest_framework_simplejwt.tokens import RefreshToken

from core.testing import STRONG_PASSWORD, BaseAPITest, Factory
from project.auth_cookie import CREDENTIALS_MIDDLEWARE, cookie_mode_settings

LOGIN, REFRESH, LOGOUT = '/api/auth/login/', '/api/auth/token/refresh/', '/api/auth/logout/'
WEB, DASH = 'https://example.com', 'https://dashboard.example.com'
CORS = [WEB, 'https://www.example.com', DASH]
APP_ORIGINS = {'student': [WEB, 'https://www.example.com'], 'staff': [DASH]}
ON = override_settings(AUTH_REFRESH_COOKIE=True, CORS_ALLOWED_ORIGINS=CORS, CORS_ALLOW_ALL_ORIGINS=False, **cookie_mode_settings(
    debug=False, cors_allowed_origins=CORS, app_origins=APP_ORIGINS, middleware=settings.MIDDLEWARE))
# each app from its own site, as a browser sends them
STUDENT = {'HTTP_X_AUTH_APP': 'student', 'HTTP_ORIGIN': WEB}
STAFF = {'HTTP_X_AUTH_APP': 'staff', 'HTTP_ORIGIN': DASH}
ACAC = 'Access-Control-Allow-Credentials'


class _Base(BaseAPITest):
    def setUp(self):
        super().setUp()
        self.user = Factory.school_student()

    def login(self, **headers):
        return self.client.post(LOGIN, {'phone_number': self.user.phone_number, 'password': STRONG_PASSWORD},
                                format='json', **headers)


@override_settings(CORS_ALLOWED_ORIGINS=CORS, CORS_ALLOW_ALL_ORIGINS=False)   # as in production
class OffTests(_Base):
    """The default: behaviour exactly as before SEC-6."""

    def test_no_cookie_mode_settings_and_no_credentials(self):
        self.assertFalse(settings.AUTH_REFRESH_COOKIE)
        self.assertNotIn(CREDENTIALS_MIDDLEWARE, settings.MIDDLEWARE)
        self.assertFalse(getattr(settings, 'CORS_ALLOW_CREDENTIALS', False))
        for path in ('/admin/login/', '/api/client-config/', REFRESH):
            with self.subTest(path=path):
                r = self.client.get(path, HTTP_ORIGIN=WEB)
                self.assertEqual(r['Access-Control-Allow-Origin'], WEB)
                self.assertFalse(r.has_header(ACAC))

    def test_origin_is_not_checked(self):
        r = self.login(HTTP_X_AUTH_APP='staff')   # no Origin, the other app's name: ignored while off
        self.assertEqual(r.status_code, 200)
        self.assertIn('refresh', r.data)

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
        r = self.client.post(REFRESH, {}, format='json', **{**STUDENT, 'HTTP_ORIGIN': 'https://evil.example.net'})
        self.assertEqual(r.status_code, 403)
        r = self.client.post(REFRESH, {}, format='json', **STUDENT)
        self.assertEqual(r.status_code, 200)

    def test_an_app_is_refused_from_the_other_apps_origin(self):
        # the student site must never get the staff cookie's access token (one registrable domain: SameSite=Strict
        # does not separate the subdomains), and the other way round
        self.assertEqual(self.login(**{**STAFF, 'HTTP_ORIGIN': WEB}).status_code, 403)
        self.assertEqual(self.login(**{**STUDENT, 'HTTP_ORIGIN': DASH}).status_code, 403)
        self.login(**STAFF)   # a staff cookie in this browser
        self.assertTrue(self.client.cookies['edtech_rt_staff'].value)
        for origin in (WEB, 'https://www.example.com'):
            with self.subTest(origin=origin):
                r = self.client.post(REFRESH, {}, format='json', **{**STAFF, 'HTTP_ORIGIN': origin})
                self.assertEqual(r.status_code, 403)
                self.assertNotIn('access', r.data)
                r = self.client.post(LOGOUT, {}, format='json', **{**STAFF, 'HTTP_ORIGIN': origin})
                self.assertEqual(r.status_code, 403)
        self.assertEqual(self.client.post(REFRESH, {}, format='json', **STAFF).status_code, 200)

    def test_a_missing_origin_is_refused(self):
        self.login(**STUDENT)
        bare = {'HTTP_X_AUTH_APP': 'student'}
        self.assertEqual(self.login(**bare).status_code, 403)
        self.assertEqual(self.client.post(REFRESH, {}, format='json', **bare).status_code, 403)
        self.assertEqual(self.client.post(LOGOUT, {}, format='json', **bare).status_code, 403)
        self.assertEqual(self.client.post(REFRESH, {}, format='json', **{**bare, 'HTTP_ORIGIN': 'null'}).status_code, 403)

    def test_logout_revokes_the_cookie_token_and_the_body_token(self):
        cookie_token = self.login(**STUDENT).cookies['edtech_rt_student'].value
        body_token = self.login().data['refresh']   # an old build's session in the same browser
        r = self.client.post(LOGOUT, {'refresh': body_token}, format='json', **STUDENT)
        self.assertEqual(r.status_code, 200)
        for token in (cookie_token, body_token):
            jti = RefreshToken(token, verify=False)['jti']
            self.assertTrue(BlacklistedToken.objects.filter(token__jti=jti).exists())

    def test_credentials_are_allowed_on_auth_only(self):
        preflight = self.client.options(REFRESH, HTTP_ORIGIN=WEB, HTTP_ACCESS_CONTROL_REQUEST_METHOD='POST',
                                        HTTP_ACCESS_CONTROL_REQUEST_HEADERS='content-type,x-auth-app')
        self.assertEqual(preflight[ACAC], 'true')
        self.assertEqual(self.client.post(REFRESH, {}, format='json', **STUDENT)[ACAC], 'true')
        for path in ('/admin/login/', '/api/client-config/'):
            with self.subTest(path=path):
                r = self.client.get(path, HTTP_ORIGIN=WEB)
                self.assertEqual(r['Access-Control-Allow-Origin'], WEB)   # plain CORS still answers
                self.assertFalse(r.has_header(ACAC))
                pre = self.client.options(path, HTTP_ORIGIN=WEB, HTTP_ACCESS_CONTROL_REQUEST_METHOD='GET')
                self.assertFalse(pre.has_header(ACAC))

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


class StartupChecks(SimpleTestCase):
    """Cookie mode refuses a configuration that would weaken the per-app origin check."""

    def build(self, debug=False, cors=CORS, **apps):
        return cookie_mode_settings(debug=debug, cors_allowed_origins=cors, middleware=settings.MIDDLEWARE,
                                    app_origins={**APP_ORIGINS, **apps})

    def test_a_valid_configuration(self):
        built = self.build()
        self.assertEqual(built['AUTH_COOKIE_APP_ORIGINS'], {'student': (WEB, 'https://www.example.com'), 'staff': (DASH,)})
        self.assertTrue(built['CORS_ALLOW_CREDENTIALS'])
        mw = built['MIDDLEWARE']
        self.assertLess(mw.index(CREDENTIALS_MIDDLEWARE), mw.index('corsheaders.middleware.CorsMiddleware'))
        self.assertNotIn(CREDENTIALS_MIDDLEWARE, settings.MIDDLEWARE)   # the original list is untouched

    def test_refusals(self):
        cases = {
            'no CORS list': dict(cors=[]),
            'no student origin': dict(student=[]),
            'no staff origin': dict(staff=['', ' ']),
            'origin not in CORS': dict(staff=['https://other.example.com']),
            'http without DEBUG': dict(cors=[*CORS, 'http://dashboard.example.com'], staff=['http://dashboard.example.com']),
            'a path, not an origin': dict(cors=[*CORS, 'https://dashboard.example.com/x'], staff=['https://dashboard.example.com/x']),
            'one origin for both apps': dict(staff=[DASH, WEB]),
        }
        for name, kwargs in cases.items():
            with self.subTest(name), self.assertRaises(ImproperlyConfigured):
                self.build(**kwargs)

    def test_http_is_allowed_with_debug(self):
        local = ['http://localhost:5173', 'http://localhost:5174']
        built = self.build(debug=True, cors=local, student=[local[0]], staff=[local[1]])
        self.assertEqual(built['AUTH_COOKIE_APP_ORIGINS']['staff'], (local[1],))
