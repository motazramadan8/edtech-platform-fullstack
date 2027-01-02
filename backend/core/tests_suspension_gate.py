"""Service paused mode, P2-2 (design: P2 "service paused" §2): the read-only gate core.suspension.SuspensionMiddleware,
the HLS pause check and the read-only Django admin."""
import json
from datetime import timedelta
from unittest import mock

from django.contrib.auth import get_user_model
from django.contrib.auth.models import AnonymousUser
from django.test import RequestFactory, override_settings
from django.urls import URLPattern, URLResolver, get_resolver, reverse
from django.urls.resolvers import ResolverMatch
from rest_framework_simplejwt.tokens import AccessToken

from core import suspension
from core.suspension import (ADMIN_ALWAYS, ALWAYS, STAFF_UNSAFE, SUSPENDED_DENIAL, VIEW_DECIDES,
                             SuspensionMiddleware)
from core.testing import STRONG_PASSWORD, BaseAPITest, Factory
from core.tests_suspension import _SuspensionBase
from courses import hls
from courses.models import Lecture
from courses.tests_hls import StreamFixture

User = get_user_model()
PAUSED = mock.patch('core.suspension.is_suspended', return_value=True)
SUSPENDED = (403, SUSPENDED_DENIAL)
ROLES = ('anonymous', 'student', 'parent', 'staff_no_role', 'staff', 'superuser')
STAFF_ROLES = {'staff', 'superuser'}   # core.permissions.has_dashboard_access


def bearer(user, **lifetime):
    token = AccessToken.for_user(user)
    if lifetime:
        token.set_exp(lifetime=timedelta(**lifetime))
    return f'Bearer {token}'


def all_patterns(patterns=None, prefix='', namespace=''):
    """Every final URL pattern: (path, url_name, namespace). Unnamed patterns have url_name ''."""
    out = []
    for p in get_resolver().url_patterns if patterns is None else patterns:
        if isinstance(p, URLResolver):
            ns = ':'.join(x for x in (namespace, p.namespace) if x)
            out += all_patterns(p.url_patterns, prefix + str(p.pattern), ns)
        elif isinstance(p, URLPattern):
            out.append((prefix + str(p.pattern), p.name or '', namespace, p.callback))
    return out


def make_users():
    return {
        'student': Factory.school_student(),
        'parent': User.objects.create_user(phone_number=Factory.phone(), password=STRONG_PASSWORD,
                                           user_type='PARENT'),
        'staff_no_role': Factory.staff(),
        'staff': Factory.staff(roles=('Content Manager',)),
        'superuser': Factory.staff(superuser=True),
    }


class GateRuleTableTests(BaseAPITest):
    """The tables in core/suspension.py against the URL table: no stale names, every reason given, the ALWAYS
    routes are the plumbing they claim to be."""

    def test_every_name_exists_once_in_the_url_table(self):
        names = [(ns, name) for _, name, ns, _ in all_patterns() if name]
        api_names = [name for ns, name in names if ns.split(':')[0] != 'admin']
        admin_names = {f'{ns}:{name}' for ns, name in names if ns.split(':')[0] == 'admin'}
        for name in sorted(ALWAYS | STAFF_UNSAFE | set(VIEW_DECIDES)):
            with self.subTest(name):
                self.assertEqual(api_names.count(name), 1, f'{name}: must name exactly one route')
        for name in sorted(ADMIN_ALWAYS):
            with self.subTest(name):
                self.assertIn(name, admin_names)

    def test_tables_do_not_overlap_and_every_view_decides_entry_has_a_reason(self):
        self.assertFalse(ALWAYS & STAFF_UNSAFE)
        self.assertFalse(ALWAYS & set(VIEW_DECIDES))
        self.assertFalse(STAFF_UNSAFE & set(VIEW_DECIDES))
        for name, reason in VIEW_DECIDES.items():
            self.assertTrue(reason.strip(), name)

    def test_always_is_exactly_the_plumbing(self):
        self.assertEqual({name: reverse(name) for name in ALWAYS}, {
            'health': '/api/health/', 'features': '/api/features/', 'client-config': '/api/client-config/',
            'service-status': '/api/status/', 'auth-login': '/api/auth/login/',
            'auth-token-refresh': '/api/auth/token/refresh/', 'auth-logout': '/api/auth/logout/',
            'internal-stats': '/internal/stats/', 'internal-sales-events': '/internal/sales-events/',
            'internal-sales-events-ack': '/internal/sales-events/ack/',
            'internal-sales-totals': '/internal/sales-totals/',
            'internal-learning': '/internal/learning/',
        })
        self.assertEqual({reverse(n) for n in STAFF_UNSAFE}, {'/api/auth/change-password/'})
        self.assertEqual(ADMIN_ALWAYS, {'admin:login', 'admin:logout'})


class RouteWalkerTests(BaseAPITest):
    """Every URL pattern in project.urls, for every caller class, safe and unsafe: while paused, the middleware either
    refuses with service_suspended or the route is on the allow-list. It runs process_view on each pattern (with the
    resolver's url_name and namespace), resolving the JWT for real, without calling the views."""

    def setUp(self):
        super().setUp()
        self.users = make_users()
        self.mw = SuspensionMiddleware(lambda r: None)
        self.rf = RequestFactory()

    def run_mw(self, method, path, name, namespace, callback, role):
        request = getattr(self.rf, method.lower())('/x/')
        user = self.users.get(role)
        if namespace.split(':')[0] == 'admin':
            request.user = user or AnonymousUser()   # the admin's session user
        else:
            request.user = AnonymousUser()            # API callers come with a JWT, never a session
            if user is not None:
                request.META['HTTP_AUTHORIZATION'] = bearer(user)
        request.resolver_match = ResolverMatch(callback, (), {}, url_name=name or None,
                                               namespaces=namespace.split(':') if namespace else [], route=path)
        return self.mw.process_view(request, callback, (), {})

    def expected_allowed(self, method, name, namespace, role):
        safe = method in ('GET', 'HEAD', 'OPTIONS')
        if namespace.split(':')[0] == 'admin':
            # The admin is read-only for everyone (superusers included); only its own sign in and out write.
            return f'{namespace}:{name}' in ADMIN_ALWAYS or (safe and role in STAFF_ROLES | {'staff_no_role'})
        if name in ALWAYS or name in VIEW_DECIDES:
            return True
        if role in STAFF_ROLES:
            return safe or name in STAFF_UNSAFE
        return False

    def test_walk_every_route(self):
        patterns = all_patterns()
        self.assertGreater(len(patterns), 100)
        checked = 0
        with PAUSED:
            for path, name, namespace, callback in patterns:
                for role in ROLES:
                    for method in ('GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'):
                        response = self.run_mw(method, path, name, namespace, callback, role)
                        allowed = self.expected_allowed(method, name, namespace, role)
                        label = f'{method} {path} ({namespace + ":" if namespace else ""}{name or "unnamed"}) {role}'
                        if allowed:
                            self.assertIsNone(response, label)
                        else:
                            self.assertIsNotNone(response, label)
                            self.assertEqual((response.status_code, json.loads(response.content)), SUSPENDED, label)
                        checked += 1
        self.assertEqual(checked, len(patterns) * len(ROLES) * 7)

    def test_a_student_get_and_a_staff_post_are_refused_on_every_ordinary_route(self):
        """The note's walker statement, literally: every route outside ALWAYS | VIEW_DECIDES."""
        with PAUSED:
            for path, name, namespace, callback in all_patterns():
                if name in ALWAYS or name in VIEW_DECIDES or namespace.split(':')[0] == 'admin':
                    continue
                with self.subTest(path=path, name=name):
                    self.assertIsNotNone(self.run_mw('GET', path, name, namespace, callback, 'student'))
                    if name not in STAFF_UNSAFE:
                        self.assertIsNotNone(self.run_mw('POST', path, name, namespace, callback, 'superuser'))

    def test_not_paused_nothing_is_decided_and_nothing_is_read(self):
        """Not paused: the cached is_suspended() is the only work; no token decode, no database query."""
        suspension.reset_cache()
        path, name, namespace, callback = next(p for p in all_patterns() if p[1] == 'auth-me')
        with mock.patch.object(suspension, '_jwt_user', side_effect=AssertionError('decoded')), \
                mock.patch.object(suspension, 'decide', side_effect=AssertionError('decided')):
            suspension.is_suspended()   # warm the cache
            with self.assertNumQueries(0):
                for role in ROLES:
                    self.assertIsNone(self.run_mw('POST', path, name, namespace, callback, role))


@override_settings(CORS_ALLOWED_ORIGINS=['https://app.example.test'], CORS_ALLOW_ALL_ORIGINS=False)
class GateEndToEndTests(BaseAPITest):
    """Through the real stack (middleware order, DRF views), with is_suspended() patched to True."""

    def setUp(self):
        super().setUp()
        self.users = make_users()
        patcher = mock.patch('core.suspension.is_suspended', return_value=True)
        patcher.start()
        self.addCleanup(patcher.stop)

    def as_(self, role, **lifetime):
        self.client.credentials(**({'HTTP_AUTHORIZATION': bearer(self.users[role], **lifetime)}
                                   if role != 'anonymous' else {}))
        return self.client

    def assertSuspended(self, response):
        self.assertEqual((response.status_code, response.json()), SUSPENDED)
        self.assertEqual(response['Cache-Control'], 'no-store')

    def test_the_refusal_body_headers_and_cors(self):
        r = self.as_('student').get('/api/auth/me/', HTTP_ORIGIN='https://app.example.test')
        self.assertSuspended(r)
        self.assertEqual(r.json(), {'detail': suspension.SUSPENDED_MESSAGE, 'code': 'service_suspended'})
        self.assertEqual(r['Access-Control-Allow-Origin'], 'https://app.example.test')

    def test_representative_route_for_each_caller(self):
        for role in ROLES:
            with self.subTest(role):
                get = self.as_(role).get('/api/dashboard/courses/')
                post = self.as_(role).post('/api/dashboard/courses/', {'title': 'X'}, format='json')
                self.assertSuspended(post)
                if role in STAFF_ROLES:
                    self.assertEqual(get.status_code, 200)
                else:
                    self.assertSuspended(get)

    def test_students_and_parents_get_no_data(self):
        for role in ('student', 'parent'):
            for url in ('/api/auth/me/', '/api/courses/', '/api/parent/dashboard/', '/api/payments/cart/'):
                with self.subTest(role=role, url=url):
                    self.assertSuspended(self.as_(role).get(url))

    def test_no_registration_and_no_tracking(self):
        self.assertSuspended(self.as_('anonymous').post('/api/students/general/register/', {}, format='json'))
        self.assertSuspended(self.as_('student').post(reverse('track-event'), {}, format='json'))

    def test_every_always_route_answers_for_anyone(self):
        calls = [('get', '/api/health/'), ('get', '/api/features/'), ('get', '/api/client-config/'),
                 ('get', '/api/status/'), ('post', '/api/auth/login/'), ('post', '/api/auth/token/refresh/'),
                 ('post', '/api/auth/logout/'), ('get', '/internal/stats/')]
        for role in ROLES:
            for method, url in calls:
                with self.subTest(role=role, url=url, method=method):
                    r = getattr(self.as_(role), method)(url, {}, format='json') if method == 'post' \
                        else self.as_(role).get(url)
                    self.assertNotEqual(r.get('Content-Type'), None)
                    if r.status_code == 403:
                        self.assertNotEqual(r.json().get('code'), 'service_suspended')

    def test_login_works_and_writes_last_login(self):
        student = self.users['student']
        r = self.as_('anonymous').post('/api/auth/login/', {'phone_number': student.phone_number,
                                                             'password': STRONG_PASSWORD}, format='json')
        self.assertEqual(r.status_code, 200, r.content)
        refresh = r.json().get('refresh') or r.json().get('tokens', {}).get('refresh')
        if refresh:
            r = self.client.post('/api/auth/token/refresh/', {'refresh': refresh}, format='json')
            self.assertEqual(r.status_code, 200, r.content)
        student.refresh_from_db()
        self.assertIsNotNone(student.last_login)

    def test_change_password_staff_only(self):
        body = {'current_password': STRONG_PASSWORD, 'new_password': 'N3w-Passw0rd!',
                'confirm_password': 'N3w-Passw0rd!'}
        r = self.as_('staff').post('/api/auth/change-password/', body, format='json')
        self.assertLess(r.status_code, 300, r.content)
        for role in ('student', 'parent', 'staff_no_role', 'anonymous'):
            with self.subTest(role):
                self.assertSuspended(self.as_(role).post('/api/auth/change-password/', body, format='json'))

    def test_a_present_but_refused_bearer_token_gets_the_401_drf_gives(self):
        """Expired, invalid, the wrong type: the same 401 (status, body, WWW-Authenticate) DRF gives when not paused,
        not service_suspended, so the app refreshes and retries. ALWAYS stays reachable with it."""
        from rest_framework_simplejwt.tokens import RefreshToken
        staff = self.users['superuser']
        for creds in (bearer(staff, seconds=-60), 'Bearer not-a-token', f'Bearer {RefreshToken.for_user(staff)}',
                      'Bearer '):
            with self.subTest(creds[:20]):
                self.client.credentials(HTTP_AUTHORIZATION=creds)
                with mock.patch('core.suspension.is_suspended', return_value=False):
                    drf = self.client.get('/api/dashboard/courses/')
                self.assertEqual(drf.status_code, 401)
                for path in ('/api/dashboard/courses/', '/api/auth/me/'):
                    r = self.client.get(path)
                    self.assertEqual((r.status_code, r.json()), (401, drf.json()), path)
                    self.assertEqual(r['WWW-Authenticate'], drf['WWW-Authenticate'])
                    self.assertNotEqual(r.json().get('code'), 'service_suspended')
                r = self.client.post('/api/dashboard/courses/', {'title': 'X'}, format='json')
                self.assertEqual(r.status_code, 401)
                self.assertEqual(self.client.get('/api/status/').status_code, 200)
                self.assertEqual(self.client.get('/api/health/').status_code, 200)

    def test_an_expired_staff_token_refreshes_and_reads_again(self):
        """The 30-minute access lifetime while paused: 401, refresh (ALWAYS), the same GET succeeds."""
        from rest_framework_simplejwt.tokens import RefreshToken
        staff = self.users['staff']
        refresh = RefreshToken.for_user(staff)
        self.client.credentials(HTTP_AUTHORIZATION=bearer(staff, seconds=-60))
        self.assertEqual(self.client.get('/api/dashboard/courses/').status_code, 401)
        self.client.credentials()
        r = self.client.post('/api/auth/token/refresh/', {'refresh': str(refresh)}, format='json')
        self.assertEqual(r.status_code, 200, r.content)
        self.client.credentials(HTTP_AUTHORIZATION=f'Bearer {r.json()["access"]}')
        self.assertEqual(self.client.get('/api/dashboard/courses/').status_code, 200)
        # still read-only
        self.assertSuspended(self.client.post('/api/dashboard/courses/', {'title': 'X'}, format='json'))

    def test_a_refreshed_student_is_still_refused(self):
        """A student's 401 -> refresh -> retry ends on service_suspended (the paused page), never a loop of 401s."""
        from rest_framework_simplejwt.tokens import RefreshToken
        student = self.users['student']
        self.client.credentials(HTTP_AUTHORIZATION=bearer(student, seconds=-60))
        self.assertEqual(self.client.get('/api/auth/me/').status_code, 401)
        self.client.credentials()
        r = self.client.post('/api/auth/token/refresh/', {'refresh': str(RefreshToken.for_user(student))}, format='json')
        self.assertEqual(r.status_code, 200, r.content)
        self.client.credentials(HTTP_AUTHORIZATION=f'Bearer {r.json()["access"]}')
        self.assertSuspended(self.client.get('/api/auth/me/'))

    def test_no_bearer_token_is_anonymous(self):
        """No header, or a non-Bearer one (DRF ignores it): anonymous, refused like any non-staff caller."""
        for creds in (None, 'Basic abc', 'Token abc'):
            with self.subTest(creds):
                self.client.credentials(**({'HTTP_AUTHORIZATION': creds} if creds else {}))
                self.assertSuspended(self.client.get('/api/dashboard/courses/'))
                self.assertSuspended(self.client.get('/api/auth/me/'))
                self.assertEqual(self.client.get('/api/status/').status_code, 200)

    def test_an_inactive_staff_token_gets_401_as_drf_gives(self):
        token = bearer(self.users['superuser'])
        User.objects.filter(pk=self.users['superuser'].pk).update(is_active=False)
        self.client.credentials(HTTP_AUTHORIZATION=token)
        with mock.patch('core.suspension.is_suspended', return_value=False):
            drf = self.client.get('/api/dashboard/courses/')
        r = self.client.get('/api/dashboard/courses/')
        self.assertEqual((r.status_code, r.json()), (401, drf.json()))
        self.assertEqual(drf.status_code, 401)

    def test_an_unexpected_failure_while_resolving_the_token_is_anonymous(self):
        with mock.patch('rest_framework_simplejwt.authentication.JWTAuthentication.authenticate',
                        side_effect=RuntimeError('database down')):
            self.assertSuspended(self.as_('superuser').get('/api/dashboard/courses/'))

    def test_a_session_does_not_count_on_the_api(self):
        """A superuser signed in to the admin is still anonymous to the API (the API reads only the JWT)."""
        self.client.force_login(self.users['superuser'])
        self.client.credentials()
        self.assertSuspended(self.client.get('/api/dashboard/courses/'))


class AdminReadOnlyTests(BaseAPITest):
    def setUp(self):
        super().setUp()
        self.superuser = Factory.staff(superuser=True)
        self.nationality = Factory.lookups()['nationality']
        self.change_url = reverse('admin:settings_app_nationality_change', args=[self.nationality.pk])

    def test_superuser_reads_but_cannot_write(self):
        self.client.force_login(self.superuser)
        with PAUSED:
            self.assertEqual(self.client.get('/admin/').status_code, 200)
            self.assertEqual(self.client.get(self.change_url).status_code, 200)
            r = self.client.post(self.change_url, {'name_ar': 'Changed', 'name_en': 'Changed', 'order': 0})
            self.assertEqual((r.status_code, json.loads(r.content)), SUSPENDED)
            r = self.client.post(reverse('admin:settings_app_nationality_delete', args=[self.nationality.pk]),
                                 {'post': 'yes'})
            self.assertEqual(r.status_code, 403)
        self.nationality.refresh_from_db()
        self.assertNotEqual(self.nationality.name_ar, 'Changed')

    def test_login_and_logout_work(self):
        with PAUSED:
            r = self.client.post(reverse('admin:login'), {'username': self.superuser.phone_number,
                                                          'password': STRONG_PASSWORD})
            self.assertEqual(r.status_code, 302, r.content[:300])
            self.assertEqual(self.client.get('/admin/').status_code, 200)
            r = self.client.post(reverse('admin:logout'))
            self.assertIn(r.status_code, (200, 302))
            self.assertEqual(self.client.get('/admin/').status_code, 403)   # anonymous: the admin is closed

    def test_not_paused_the_admin_writes(self):
        self.client.force_login(self.superuser)
        r = self.client.post(self.change_url, {'name_ar': 'Changed', 'name_en': 'Changed', 'order': 0})
        self.assertNotEqual(r.status_code, 403)


class HlsPauseTests(StreamFixture):
    def tokens(self, user, course_id):
        token = hls.make_token(Lecture.objects.get(pk=self.lecture.pk), user, course_id)
        return f'/api/courses/hls/{token}'

    def test_student_master_and_key_refused_variant_left_to_the_key(self):
        base = self._path(self._video()['video']['hls']).rsplit('/', 1)[0]
        self.client.force_authenticate(user=None)
        with PAUSED:
            self.assertEqual(self.client.get(f'{base}/master.m3u8').status_code, 404)
            self.assertEqual(self.client.get(f'{base}/key').status_code, 404)
            # hls-variant has no access check by design: its segments are useless without the key.
            self.assertEqual(self.client.get(f'{base}/480.m3u8').status_code, 200)
        self.assertEqual(self.client.get(f'{base}/key').status_code, 200)   # lifted: plays again

    def test_content_staff_keep_playing(self):
        staff = Factory.staff(superuser=True)
        base = self.tokens(staff, self.course.pk)
        with PAUSED:
            self.assertEqual(self.client.get(f'{base}/master.m3u8').status_code, 200)
            self.assertEqual(self.client.get(f'{base}/key').status_code, 200)


class RealSuspensionWiringTests(_SuspensionBase, BaseAPITest):
    """Not patched: the host marker turns the gate on, and removing it turns it off again."""

    def setUp(self):
        _SuspensionBase.setUp(self)
        BaseAPITest.setUp(self)
        self.student = Factory.school_student()
        self.client.credentials(HTTP_AUTHORIZATION=bearer(self.student))

    def test_marker_on_then_off(self):
        self.assertEqual(self.client.get('/api/auth/me/').status_code, 200)
        self.marker().write_text('1\n')
        self.tick()
        r = self.client.get('/api/auth/me/')
        self.assertEqual((r.status_code, r.json()), SUSPENDED)
        self.assertEqual(self.client.get('/api/status/').json(), {'suspended': True})
        self.marker().unlink()
        self.tick()
        self.assertEqual(self.client.get('/api/auth/me/').status_code, 200)
