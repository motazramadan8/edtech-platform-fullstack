"""GET /internal/stats/ and the request metrics (observability/)."""
import json
import re
from datetime import timedelta
from decimal import Decimal
from unittest import mock

from django.core.cache import cache
from django.http import HttpResponse
from django.test import SimpleTestCase, TestCase, override_settings
from django.urls import URLResolver, get_resolver, include, path
from django.utils import timezone

from observability import metrics, stats, views

URL = '/internal/stats/'
SECRET = 's' * 48
HEADER = {'HTTP_X_INTERNAL_STATS_SECRET': SECRET}
T0 = 1_900_000_020.0  # 20 s into a minute


def _raise(request, pk):
    raise ValueError('secret detail 01000000071 fixture.leak@example.org')


def _teapot(request, pk):
    return HttpResponse(status=418)


# Test URLconf: the project's URLs plus a view that fails, to see exception classes and 5xx counts.
urlpatterns = [
    path('obs-test/boom/<int:pk>/', _raise),
    path('obs-test/teapot/<int:pk>/', _teapot),
    path('', include('project.urls')),
]


def fresh():
    cache.clear()
    metrics.recorder.reset()


def read(now, *recorders):
    """The worker buffers up to FLUSH_EVERY_S; flush it (and any other 'worker') as time passing would."""
    for r in (metrics.recorder, *recorders):
        r.flush()
    return stats.app_stats(now=now)


@override_settings(INTERNAL_STATS_SECRET=SECRET)
class AccessTests(TestCase):
    """Control 2 of §8.1: the shared secret. Every refusal is the same 404 as any unknown URL."""

    def setUp(self):
        fresh()

    def assert_hidden(self, resp):
        unknown = self.client.get('/definitely-not-a-route/')
        self.assertEqual(resp.status_code, 404)
        self.assertEqual(resp.content, unknown.content)
        self.assertNotIn(b'schema', resp.content)

    def test_right_secret_gets_stats(self):
        resp = self.client.get(URL, **HEADER)
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body['schema'], stats.SCHEMA)
        self.assertEqual(set(body), {'schema', 'generated_at', 'app', 'database', 'jobs', 'business', 'ui', 'unavailable'})
        self.assertIn('no-store', resp['Cache-Control'])

    def test_says_which_screens_the_running_backend_shows(self):
        from core.feature_flags import flags
        for student, staff in ((False, True), (True, True), (True, False)):
            with flags(ui_v2=student, staff_ui_v2=staff):
                self.assertEqual(self.client.get(URL, **HEADER).json()['ui'], {'student_v2': student, 'staff_v2': staff})

    def test_missing_secret_is_404(self):
        self.assert_hidden(self.client.get(URL))

    def test_wrong_secret_is_404(self):
        self.assert_hidden(self.client.get(URL, HTTP_X_INTERNAL_STATS_SECRET='x' * 48))
        self.assert_hidden(self.client.get(URL, HTTP_X_INTERNAL_STATS_SECRET=SECRET[:-1]))
        self.assert_hidden(self.client.get(URL, HTTP_X_INTERNAL_STATS_SECRET=''))

    def test_no_secret_configured_disables_the_endpoint(self):
        with override_settings(INTERNAL_STATS_SECRET=''):
            self.assert_hidden(self.client.get(URL, HTTP_X_INTERNAL_STATS_SECRET=''))
            self.assert_hidden(self.client.get(URL, **HEADER))

    def test_through_the_host_nginx_is_404_even_with_the_secret(self):
        # The host Nginx always sets these; the agent on the internal network never does.
        self.assert_hidden(self.client.get(URL, HTTP_X_REAL_IP='203.0.113.7', **HEADER))
        self.assert_hidden(self.client.get(URL, HTTP_X_FORWARDED_FOR='203.0.113.7', **HEADER))

    def test_other_methods(self):
        self.assert_hidden(self.client.post(URL))
        self.assertEqual(self.client.post(URL, **HEADER).status_code, 405)

    def test_compare_is_constant_time(self):
        with mock.patch('observability.views.hmac.compare_digest', wraps=views.hmac.compare_digest) as spy:
            self.assertEqual(self.client.get(URL, **HEADER).status_code, 200)
            self.assertEqual(self.client.get(URL, HTTP_X_INTERNAL_STATS_SECRET='nope').status_code, 404)
        self.assertEqual(spy.call_count, 2)
        for call in spy.call_args_list:
            self.assertIsInstance(call.args[0], bytes)
            self.assertEqual(call.args[1], SECRET.encode())
        source = open(views.__file__).read()
        self.assertNotRegex(source, r'given\s*==|==\s*expected|expected\s*==|!=\s*expected')

    def test_wrong_secret_is_logged_without_the_value(self):
        with self.assertLogs('security', 'WARNING') as logs:
            self.client.get(URL, HTTP_X_INTERNAL_STATS_SECRET='wrong-value-1234')
        self.assertNotIn('wrong-value-1234', '\n'.join(logs.output))

    def test_short_secret_refused_at_startup(self):
        settings_src = open(__import__('project.settings', fromlist=['x']).__file__).read()
        self.assertIn("INTERNAL_STATS_SECRET must be at least 32 characters", settings_src)


@override_settings(INTERNAL_STATS_SECRET=SECRET, ROOT_URLCONF='observability.tests', REDIS_URL='')
class RequestMetricsTests(TestCase):
    def setUp(self):
        fresh()
        self.client.raise_request_exception = False

    def at(self, t):
        return mock.patch('observability.metrics._now', return_value=t)

    def test_route_templates_counts_and_errors(self):
        with self.at(T0):
            self.client.get('/api/health/?phone=01000000071')
            self.client.get('/api/courses/555444333/')
            self.client.get('/no/such/path/555444333/fixture.leak@example.org')
            self.client.get('/obs-test/boom/555444333/')
            self.client.get('/obs-test/teapot/555444333/')
            self.client.get(URL, **HEADER)  # not measured
        with self.at(T0 + 60):
            app = read(T0 + 60)
        self.assertEqual(app['rpm'], 5)
        self.assertEqual(app['http_5xx'], 1)
        self.assertEqual(app['http_4xx'], 3)  # unknown path 404, teapot 418, course 401/404
        self.assertEqual(app['exceptions'], 1)
        routes = {r['route'] for r in app['routes']}
        self.assertIn('GET /api/health/', routes)
        self.assertIn('GET /obs-test/boom/<int:pk>/', routes)
        self.assertIn('GET /<unmatched>', routes)
        self.assertFalse(any('555444333' in r or 'internal' in r for r in routes))
        self.assertEqual(app['errors'], [{'route': 'GET /obs-test/boom/<int:pk>/', 'status': 500,
                                          'exception': 'ValueError', 'count': 1}])
        for r in app['routes']:
            self.assertRegex(r['route'], r'^(GET|POST|PUT|PATCH|DELETE) /[a-z0-9/_<>:-]{0,120}$')
        self.assertIsNotNone(app['p50_ms'])
        self.assertLessEqual(app['p50_ms'], app['p95_ms'])
        self.assertLessEqual(app['p95_ms'], app['p99_ms'])

    def test_only_the_last_complete_minute_counts_for_totals(self):
        with self.at(T0):
            self.client.get('/api/health/')
        with self.at(T0 + 60):
            self.client.get('/api/health/')
            self.client.get('/api/health/')
        app = read(T0 + 120)
        self.assertEqual(app['rpm'], 2)
        hour = {r['route']: r['requests'] for r in app['routes']}
        self.assertEqual(hour['GET /api/health/'], 3)  # routes: the last hour

    def test_workers_merge(self):
        other = metrics.Recorder()  # a second worker process
        with self.at(T0):
            metrics.recorder.record('GET', '/api/x/', 200, 12.0)
            other.record('GET', '/api/x/', 503, 40.0, 'TimeoutError')
        app = read(T0 + 60, other)
        self.assertEqual(app['rpm'], 2)
        self.assertEqual(app['http_5xx'], 1)
        self.assertEqual(app['routes'][0]['max_ms'], 40.0)

    def test_middleware_never_changes_the_response(self):
        public = {'HTTP_X_REAL_IP': '203.0.113.7'}  # the public answer: no timings in the body
        with self.at(T0):
            measured = self.client.get('/api/health/', **public)
        with self.modify_settings(MIDDLEWARE={'remove': 'observability.middleware.RequestMetricsMiddleware'}):
            plain = self.client.get('/api/health/', **public)
        self.assertEqual(measured.status_code, plain.status_code)
        self.assertEqual(measured.content, plain.content)
        self.assertEqual(sorted(measured.headers), sorted(plain.headers))

    def test_a_broken_recorder_or_cache_never_breaks_a_request(self):
        with mock.patch.object(metrics.recorder, 'record', side_effect=RuntimeError):
            self.assertEqual(self.client.get('/api/health/').status_code, 200)
        with mock.patch('observability.metrics.cache.set', side_effect=ConnectionError), self.at(T0):
            self.assertEqual(self.client.get('/api/health/').status_code, 200)

    def test_flush_is_throttled(self):
        with mock.patch('observability.metrics.cache.set') as cache_set, self.at(T0):
            for _ in range(20):
                self.client.get('/api/health/')
        self.assertEqual(cache_set.call_count, 1)  # one write in FLUSH_EVERY_S, not one per request


class RouteTemplateTests(SimpleTestCase):
    def test_every_project_route_is_a_clean_template(self):
        def walk(resolver, prefix=''):
            for p in resolver.url_patterns:
                if isinstance(p, URLResolver):
                    yield from walk(p, prefix + str(p.pattern))
                else:
                    yield prefix + str(p.pattern)
        routes = list(walk(get_resolver('project.urls')))
        self.assertGreater(len(routes), 50)
        for route in routes:
            template = metrics.route_template(route)
            self.assertRegex(template, metrics.ROUTE_RE)
            self.assertNotEqual(template, metrics.OTHER, route)

    def test_regex_routes(self):
        self.assertEqual(metrics.route_template('api/x/^items/(?P<pk>[^/.]+)/$'), '/api/x/items/<pk>/')
        self.assertEqual(metrics.route_template('^media/(?P<path>(?:a|b)/.+)$'), '/media/<path>')
        self.assertEqual(metrics.route_template(None), metrics.UNMATCHED)
        self.assertEqual(metrics.route_template('api/(unbalanced'), metrics.OTHER)
        self.assertEqual(metrics.route_template('api/Ünï"cøde/'), metrics.OTHER)

    def test_percentile(self):
        hist = [0] * (len(metrics.BUCKETS_MS) + 1)
        self.assertIsNone(metrics.percentile(hist, 50))
        hist[metrics.bucket_index(30)] = 100
        self.assertTrue(25 <= metrics.percentile(hist, 50) <= 50)


PII = ('Zubaidafixture', 'Leakname', 'Fixture Leakname', '01000000071', '01000000072', 'fixture.leak@example.org',
       'REFLEAK123', '555444333', 'phone=', 'example.org')
IDS = (987654321, 876543210, 765432109)


@override_settings(INTERNAL_STATS_SECRET=SECRET, ROOT_URLCONF='observability.tests', REDIS_URL='')
class PrivacyTests(TestCase):
    """The answer holds aggregates only: no name, phone, email, id, path or error text (design §3)."""

    def setUp(self):
        fresh()
        self.client.raise_request_exception = False
        from core.testing import Factory
        from courses.models import AssessmentAttempt, LectureProgress
        from payments.models import Order
        from students.models import GeneralSecondaryStudent
        from tracking.models import BehaviorEvent, BehaviorSession
        from accounts.models import User

        student = Factory.school_student()
        GeneralSecondaryStudent.objects.filter(user=student).update(
            first_name='Zubaidafixture', last_name='Leakname', email='fixture.leak@example.org',
            personal_phone='01000000071', father_phone='01000000072')
        User.objects.filter(pk=student.pk).update(full_name='Fixture Leakname')
        self.user = User.objects.create_user(id=IDS[0], phone_number='01000000073', password='x' * 12,
                                             user_type='STUDENT', full_name='Fixture Leakname')
        Order.objects.create(id=IDS[1], user=self.user, reference='REFLEAK123', status='PAID',
                             payment_method='INSTAPAY', total_amount=Decimal('149.50'), paid_at=timezone.now())
        course = Factory.course()
        lecture = Factory.lecture()
        LectureProgress.objects.create(user=self.user, course=course, lecture=lecture)
        assessment = Factory.assessment()
        AssessmentAttempt.objects.create(id=IDS[2], user=student, assessment=assessment, course=course)
        session = BehaviorSession.objects.create(user=student, session_id='sess-fixture-leak',
                                                 user_agent='FixtureAgent', ip_address='198.51.100.9')
        BehaviorEvent.objects.create(user=student, session=session, session_key='sess-fixture-leak',
                                     event_type='video_pause', page='/courses/555444333/fixture.leak@example.org',
                                     metadata={'duration': 1800, 'course_id': course.pk}, timestamp=timezone.now())

    def test_output_holds_no_personal_data_and_no_ids(self):
        with mock.patch('observability.metrics._now', return_value=T0):
            self.client.get('/api/health/?phone=01000000071&email=fixture.leak@example.org')
            self.client.get('/api/courses/555444333/')
            self.client.get('/obs-test/boom/555444333/')
            self.client.get('/no/fixture.leak@example.org/01000000071/')
        metrics.recorder.flush()
        with mock.patch('observability.metrics._now', return_value=T0 + 60):
            resp = self.client.get(URL, **HEADER)
        self.assertEqual(resp.status_code, 200)
        text = resp.content.decode()
        body = json.loads(text)
        for needle in PII + ('sess-fixture-leak', 'FixtureAgent', '198.51.100.9', 'secret detail'):
            self.assertNotIn(needle, text)
        for pk in IDS:
            self.assertNotIn(str(pk), text)

        # Business numbers are there, as counts and sums.
        b = body['business']
        self.assertEqual(b['students_total'], 2)
        self.assertEqual(b['registrations_day'], 2)
        self.assertEqual(b['orders'], [{'currency': 'EGP', 'count': 1, 'amount': 149.5}])
        self.assertEqual(b['watch_hours_day'], 0.5)
        self.assertEqual(b['exam_attempts_day'], 1)
        self.assertEqual(b['daily_actions'], 1)
        self.assertEqual(b['active_7d'], 2)
        self.assertEqual(b['active_30d'], 2)
        self.assertEqual(body['unavailable'], [])
        self.assertTrue(body['database']['connected'])
        self.assertEqual(body['database']['unapplied_migrations'], 0)
        from django.db import connection
        if connection.vendor == 'postgresql':  # CI and the local gate
            for key in ('connections_max', 'connections_used', 'active', 'idle', 'idle_in_tx', 'long_queries',
                        'size', 'oldest_tx_s', 'locks_waiting'):
                self.assertIsInstance(body['database'][key], int, key)
            self.assertIsInstance(body['database']['cache_hit_pct'], (int, float))

        # Structure: every string is one of a few strict shapes; no free text anywhere.
        allowed = [re.compile(p) for p in (
            r'^(GET|POST|PUT|PATCH|DELETE) /[a-z0-9/_<>:-]{0,120}$',   # route template
            r'^[A-Za-z_][A-Za-z0-9_.]{0,80}$',                          # exception class / queue / section name
            r'^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}Z)?$',              # stamp or day
            r'^[A-Z]{3}$',                                             # currency
            r'^edtech-internal-stats/1$',
        )]

        def walk(value, where):
            if isinstance(value, dict):
                for k, v in value.items():
                    self.assertRegex(k, r'^[a-z0-9_]{1,40}$', where)
                    walk(v, f'{where}.{k}')
            elif isinstance(value, list):
                for i, v in enumerate(value):
                    walk(v, f'{where}[{i}]')
            elif isinstance(value, str):
                self.assertTrue(any(p.match(value) for p in allowed), f'{where}: {value!r}')
            else:
                self.assertTrue(value is None or isinstance(value, (bool, int, float)), where)
        walk(body, '$')

    @mock.patch('courses.question_types.speaking_enabled', return_value=True)
    def test_usage_counts(self, _on):
        """The figures of edtech-report/4: students only, the same way; demo and staff accounts are in none of them."""
        from core.models import DemoRecord
        from core.testing import Factory
        from courses.models import AssessmentAttempt, LectureProgress
        from payments.models import Enrollment, Order, OrderItem
        from speaking.models import MinutesRefusal, SpeakingAttempt, SpeakingConfig
        base = stats.business_stats()
        self.assertEqual((base['speaking']['students_total'], base['speaking']['minutes_day'], base['speaking']['score_avg_day']), (0, 0, None))
        now, old = timezone.now(), timezone.now() - timedelta(days=40)
        second = Factory.course()
        course, lecture, exam = Factory.course(), Factory.lecture(), Factory.assessment()
        question = Factory.question('SHORT_ANSWER')
        SpeakingConfig.objects.create(question=question, reference_text='x', criteria_points={'accuracy': 6, 'fluency': 4})
        kinds = {'one': Factory.school_student(), 'two': Factory.school_student(), 'demo': Factory.school_student(),
                 'staff': Factory.staff(roles=('Teacher',))}
        DemoRecord.objects.create(obj=kinds['demo'])

        def record(user, n, seconds, **extra):
            return SpeakingAttempt.objects.create(user=user, assessment=exam, question_id=question.pk, attempt_no=n,
                                                  attempt_key=f'{user.pk}-{n}', recording_seconds=seconds, **extra)
        for user in kinds.values():
            record(user, 1, 30, status='ready', result={'scores': {'accuracy': 1, 'fluency': 0.5}})
            record(user, 2, 15, status='ready', result={'scores': {'accuracy': 0.5, 'fluency': 0.25}})
            MinutesRefusal.objects.create(user=user, assessment=exam, question_id=question.pk, code='x')
            LectureProgress.objects.create(user=user, course=course, lecture=lecture, last_heartbeat_at=now, completed_at=now)
            AssessmentAttempt.objects.create(user=user, assessment=exam, course=course)
            order = Order.objects.create(user=user, status='PAID', payment_method='INSTAPAY', total_amount=100, paid_at=now)
            OrderItem.objects.create(order=order, course=course, price=100)
            Enrollment.objects.create(user=user, course=course, source='ADMIN')   # free access first, bought later
            LectureProgress.objects.create(user=user, course=second, lecture=lecture, last_heartbeat_at=now, completed_at=now)
        record(kinds['one'], 3, 30, status='failed', error='minutes_used_up')      # refused: not use
        record(kinds['one'], 4, 30, status='failed', error='audio_rejected_422')
        SpeakingAttempt.objects.filter(user=kinds['two']).update(created_at=old)    # used it, but not this month
        free = Factory.school_student()
        Enrollment.objects.create(user=free, course=course, source='ADMIN')
        nothing_paid = Order.objects.create(user=free, status='PAID', payment_method='INSTAPAY', total_amount=0)
        OrderItem.objects.create(order=nothing_paid, course=course, price=0)
        Enrollment.objects.create(user=free, course=second, source='PURCHASE', order=nothing_paid)

        got = stats.business_stats()
        self.assertEqual({k: got[k] - base[k] for k in (
            'students_total', 'active_1d', 'paying_students', 'enrollments_total', 'enrollments_day', 'courses_published',
            'lectures_watched_day', 'lecture_completions_day', 'exam_submissions_day', 'exam_attempts_day')},
            {'students_total': 3, 'active_1d': 2, 'paying_students': 2, 'enrollments_total': 4, 'enrollments_day': 4,
             'courses_published': 2, 'lectures_watched_day': 2, 'lecture_completions_day': 2, 'exam_submissions_day': 2,
             'exam_attempts_day': 2})
        self.assertEqual(got['speaking'], {
            'students_day': 1, 'students_30d': 1, 'students_month': 1, 'students_total': 2, 'attempts_day': 2,
            'minutes_day': 0.75, 'refused_no_minutes_day': 2, 'refused_service_day': None, 'score_avg_day': 60.0})
        self.assertEqual(got['courses'][0], {'id': course.pk, 'title': None, 'enrolled': 3})
        self.assertIn({'gateway': 'instapay', 'status': 'paid', 'currency': 'EGP', 'count': 4, 'amount': 349.5}, got['orders_by'])

    def test_demo_accounts_are_not_in_orders_watching_answers_and_actions(self):
        from core.models import DemoRecord
        from core.testing import Factory
        from interactive.models import CheckpointAttempt, LectureCheckpoint
        from payments.models import Order
        from tracking.models import BehaviorEvent
        now = timezone.now()
        checkpoint = LectureCheckpoint.objects.create(lecture=Factory.lecture(), question=Factory.question(), at_seconds=5)

        def acts(user):
            Order.objects.create(user=user, status='PAID', payment_method='INSTAPAY', total_amount=100, paid_at=now)
            BehaviorEvent.objects.create(user=user, session_key=f's{user.pk}', event_type='video_pause',
                                         metadata={'duration': 3600}, timestamp=now)
            CheckpointAttempt.objects.create(user=user, checkpoint=checkpoint, attempt_number=1)

        def figures():
            b = stats.business_stats()
            return {'orders': b['orders'][0]['count'], 'amount': b['orders'][0]['amount'], 'hours': b['watch_hours_day'],
                    'answers': b['interactive_answers_day'], 'actions': b['daily_actions']}
        base = figures()
        demo = Factory.school_student()
        DemoRecord.objects.create(obj=demo)
        acts(demo)
        self.assertEqual(figures(), base)
        acts(Factory.staff(roles=('Teacher',)))   # not a student, and still counted
        got = figures()
        self.assertEqual({k: got[k] - base[k] for k in got}, {'orders': 1, 'amount': 100, 'hours': 1, 'answers': 1, 'actions': 1})

    def test_the_score_average_stays_within_100_and_skips_what_is_not_a_number(self):
        self.assertAlmostEqual(stats._share({'accuracy': 0.8, 'fluency': 0.8}, {'accuracy': '3', 'fluency': 1}), 0.8)
        self.assertEqual(stats._share({'accuracy': 7}, {'accuracy': 1}), 1.0)
        for scores, weights in ((None, None), ({}, None), ({'accuracy': 'x'}, None), ({'accuracy': float('nan')}, None),
                                ({'accuracy': 1}, {'accuracy': 0})):
            self.assertIsNone(stats._share(scores, weights), (scores, weights))

    def test_order_codes_are_clean_merged_and_cut_by_size(self):
        def row(method, n, status='PAID'):
            return {'payment_method': method, 'status': status, 'n': n, 's': Decimal(n)}
        got = stats._orders_by([row('INSTAPAY', 2), row('instapay', 1), row('', 1), row('a/b', 1), row('محفظة', 1)], 'EGP')
        self.assertEqual([(o['gateway'], o['count'], o['amount']) for o in got], [('instapay', 3, 3.0), ('other', 3, 3.0)])
        many = stats._orders_by([row(f'm{i:02}', i + 1) for i in range(70)], 'EGP')
        self.assertEqual((len(many), many[0]['gateway'], many[-1]['gateway']), (60, 'm69', 'm10'))

    def test_one_figure_that_cannot_be_read_does_not_hide_the_others(self):
        with mock.patch('interactive.models.CheckpointAttempt.objects.filter', side_effect=RuntimeError('01000000071')):
            b = stats.business_stats()
        self.assertIsNone(b['interactive_answers_day'])
        self.assertEqual(b['students_total'], 2)

    def test_speaking_is_null_when_off_or_unreadable_and_the_rest_stays(self):
        self.assertIsNone(stats.business_stats()['speaking'])
        with mock.patch('observability.stats.speaking_stats', side_effect=RuntimeError('01000000071')):
            b = stats.business_stats()
        self.assertIsNone(b['speaking'])
        self.assertEqual(b['students_total'], 2)

    def test_a_failing_section_hides_its_error(self):
        with mock.patch('observability.stats.business_stats', side_effect=RuntimeError('01000000071 leak')), \
                mock.patch.object(stats, 'SECTIONS', (('app', stats.app_stats), ('database', stats.database_stats),
                                                      ('jobs', stats.jobs_stats),
                                                      ('business', stats.business_stats))):
            resp = self.client.get(URL, **HEADER)
        body = resp.json()
        self.assertIsNone(body['business'])
        self.assertEqual(body['unavailable'], ['business'])
        self.assertNotIn('01000000071', resp.content.decode())

    def test_old_activity_is_not_active(self):
        from tracking.models import BehaviorSession
        BehaviorSession.objects.all().update(started_at=timezone.now() - timedelta(days=10))
        from courses.models import AssessmentAttempt, LectureProgress
        AssessmentAttempt.objects.all().update(submitted_at=timezone.now() - timedelta(days=10))
        LectureProgress.objects.all().update(last_opened_at=timezone.now() - timedelta(days=40))
        b = stats.business_stats()
        self.assertEqual((b['active_7d'], b['active_30d']), (0, 1))
