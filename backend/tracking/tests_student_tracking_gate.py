"""Flags PR 7: the student_tracking module behind its key (docs/design/all-modules-behind-flags.md §1, §2.3, §3.1,
§8.1 row 2).

While `student_tracking` is OFF: the tracker's endpoint, the behaviour APIs (student and staff) and the wholly
behavioural reports (integrity, idle, watch time) answer 404 before DRF (anonymous, student and superuser alike), the
admin pages of BehaviorSession and BehaviorEvent 404, and every endpoint that also carries behaviour data leaves those
keys out (never a 0 that would read as "no activity"). Content protection and its own events are core: the
protection status and the HLS download-tool refusal keep working. The server flag `behavior_tracking` stays a
sub-switch, now also on /api/dashboard/behavior/* (the §1 gap). While ON, everything is as before.
"""
from contextlib import ExitStack
from datetime import timedelta

from django.urls import reverse
from django.utils import timezone

from accounts.roles import ROLE_ADMINISTRATOR
from core.feature_flags import flags
from core.testing import BaseAPITest, Factory
from courses.models import LectureProgress
from courses.tests_hls import StreamFixture
from interactive.testing import features
from payments.models import Enrollment
from students.models import ParentStudentLink
from tracking.models import BehaviorEvent, BehaviorSession

ON, OFF = features('student_tracking'), features()
SECRET_PAGE = '/courses/tracking-secret-page'   # a value only behaviour rows hold: searched for in responses


class _Tracking(BaseAPITest):
    def setUp(self):
        super().setUp()
        self.course = Factory.course(title='Grammar')
        self.lecture = Factory.lecture(title='L1')
        Factory.place(self.lecture, course=self.course)
        self.student = Factory.school_student()
        Enrollment.objects.create(user=self.student, course=self.course)
        LectureProgress.record_open(self.student, self.course.pk, self.lecture.pk)   # core: lecture opens
        now = timezone.now()
        self.session = BehaviorSession.objects.create(user=self.student, session_id='trk-session-1')
        self.event = BehaviorEvent.objects.create(
            session=self.session, user=self.student, session_key='trk-session-1', event_type='page_view',
            page=SECRET_PAGE, timestamp=now, metadata={'path': SECRET_PAGE})
        BehaviorEvent.objects.create(user=self.student, session_key='trk-session-1', event_type='video_pause',
                                     timestamp=now, metadata={'course_id': self.course.pk,
                                                              'lecture_id': self.lecture.pk, 'duration': 600})
        BehaviorEvent.objects.create(user=self.student, session_key='server', event_type='download_tool_detected',
                                     timestamp=now - timedelta(days=1), metadata={})
        self.admin = Factory.staff(superuser=True)

    def counts(self):
        return BehaviorSession.objects.count(), BehaviorEvent.objects.count()


class TrackingRoutesTests(_Tracking):
    def requests(self):
        s, e = self.session.pk, self.event.pk
        batch = {'session_id': 'trk-session-2',
                 'events': [{'event_type': 'page_view', 'page': '/x', 'timestamp': timezone.now().isoformat()}]}
        return [
            ('post', '/api/tracking/track/', batch),
            ('get', '/api/tracking/sessions/', None), ('get', f'/api/tracking/sessions/{s}/', None),
            ('get', '/api/tracking/events/', None), ('get', f'/api/tracking/events/{e}/', None),
            ('get', '/api/dashboard/behavior/sessions/', None), ('get', f'/api/dashboard/behavior/sessions/{s}/', None),
            ('get', '/api/dashboard/behavior/events/', None), ('get', f'/api/dashboard/behavior/events/{e}/', None),
            ('get', '/api/dashboard/reports/integrity/', None), ('get', '/api/dashboard/reports/idle/', None),
            ('get', '/api/dashboard/reports/watch-time/', None),
        ]

    def test_off_every_tracking_route_is_404_for_everyone(self):
        before = self.counts()
        with OFF:
            for user in (None, self.student, self.admin):
                self.client.force_authenticate(user=user)
                for method, url, body in self.requests():
                    with self.subTest(user=user, url=url):
                        self.assertEqual(getattr(self.client, method)(url, body, format='json').status_code, 404)
        self.assertEqual(self.counts(), before)   # nothing collected, nothing removed (§3.1, §3.2)

    def test_off_a_bad_token_gets_404_too(self):
        # gated() answers before DRF authentication (§3.1): not 401.
        with OFF:
            for url in ('/api/tracking/track/', '/api/dashboard/behavior/events/'):
                r = self.client.get(url, HTTP_AUTHORIZATION='Bearer not-a-token')
                self.assertEqual(r.status_code, 404, url)

    def test_on_the_routes_answer_as_before(self):
        with ON:
            c = self.auth(self.student)
            batch = {'session_id': 'trk-session-2',
                     'events': [{'event_type': 'page_view', 'page': '/x', 'timestamp': timezone.now().isoformat()}]}
            self.assertEqual(c.post('/api/tracking/track/', batch, format='json').status_code, 201)
            a = self.auth(self.admin)
            for _method, url, _body in self.requests()[1:]:
                with self.subTest(url=url):
                    self.assertEqual(a.get(url).status_code, 200)
            ids = [r['id'] for r in a.get('/api/dashboard/behavior/events/').data['results']]
            self.assertIn(self.event.pk, ids)

    def test_off_admin_pages_of_sessions_and_events_are_404(self):
        self.client.force_login(self.admin)
        pages = (('admin:tracking_behaviorsession_changelist', ()),
                 ('admin:tracking_behaviorsession_change', (self.session.pk,)),
                 ('admin:tracking_behaviorevent_changelist', ()),
                 ('admin:tracking_behaviorevent_change', (self.event.pk,)))
        for name, args in pages:
            with self.subTest(name=name):
                with OFF:
                    self.assertEqual(self.client.get(reverse(name, args=args)).status_code, 404)
                with ON:
                    self.assertEqual(self.client.get(reverse(name, args=args)).status_code, 200)
        with OFF:
            index = self.client.get(reverse('admin:index')).content.decode()
            self.assertNotIn(reverse('admin:tracking_behaviorevent_changelist'), index)
            self.assertNotIn(reverse('admin:tracking_behaviorsession_changelist'), index)


class BehaviorTrackingFlagIsASubSwitchTests(_Tracking):
    """Design §1 (the gap) and §2.3: the module is ON only while the key AND the server flag are on. The flag can
    only turn things further off; it never opens a module the file does not name."""

    STAFF = ('/api/dashboard/behavior/sessions/', '/api/dashboard/behavior/events/')

    def test_key_on_flag_off_the_staff_behaviour_api_is_404(self):
        # Before PR 7 these two answered 200 with the flag off (all-modules-behind-flags.md §1).
        a = self.auth(self.admin)
        with ON, flags(behavior_tracking=False):
            for url in self.STAFF:
                self.assertEqual(a.get(url).status_code, 404, url)
            self.assertEqual(a.get(f'/api/dashboard/behavior/sessions/{self.session.pk}/').status_code, 404)
            self.assertEqual(a.get('/api/tracking/events/').status_code, 404)
            r = self.auth(self.student).post('/api/tracking/track/', {'session_id': 'x', 'events': []}, format='json')
            self.assertEqual(r.status_code, 404)
        a = self.auth(self.admin)
        with ON, flags(behavior_tracking=True):
            for url in self.STAFF:
                self.assertEqual(a.get(url).status_code, 200, url)

    def test_flag_on_without_the_key_opens_nothing(self):
        a = self.auth(self.admin)
        with OFF, flags(behavior_tracking=True):
            for url in (*self.STAFF, '/api/tracking/sessions/'):
                self.assertEqual(a.get(url).status_code, 404, url)


class KeyOnFlagOffStaffReadRoutesTests(_Tracking):
    """Supervisor decision 2026-12-08 05:35, "flag OFF = module OFF" for routes too: every staff READ route of the
    module is gated on module_on('student_tracking') (gated(..., sub_switch=True)), so with the key ON and the
    behavior_tracking flag OFF it answers exactly like a key-OFF route: the same 404 before DRF, the same body, for
    anyone, a bad token included. The ingest track/ (requires_flag in the view; the student app's TrackerBridge
    stops posting while the flag is off) and content protection (core, §8.1) are not touched."""

    READ_ROUTES = ('dash-behavior-session', 'dash-behavior-event', 'behavior-session', 'behavior-event',
                   'report-integrity', 'report-idle', 'report-watch-time')

    def urls(self):
        s, e = self.session.pk, self.event.pk
        return ('/api/tracking/sessions/', f'/api/tracking/sessions/{s}/',
                '/api/tracking/events/', f'/api/tracking/events/{e}/',
                '/api/dashboard/behavior/sessions/', f'/api/dashboard/behavior/sessions/{s}/',
                '/api/dashboard/behavior/events/', f'/api/dashboard/behavior/events/{e}/',
                '/api/dashboard/reports/integrity/', '/api/dashboard/reports/idle/',
                '/api/dashboard/reports/watch-time/')

    def answers(self, ctx):
        out = []
        with ctx:
            for user in (None, self.student, self.admin, 'bad-token'):
                self.client.force_authenticate(user=None if user == 'bad-token' else user)
                extra = {'HTTP_AUTHORIZATION': 'Bearer not-a-token'} if user == 'bad-token' else {}
                for url in self.urls():
                    r = self.client.get(url, **extra)
                    out.append((str(user), url, r.status_code, r.get('Content-Type'), r.content))
        self.client.force_authenticate(user=None)
        return out

    def test_exactly_the_staff_read_routes_carry_the_sub_switch(self):
        from core.module_walkers import routes
        marked = {r.name for r in routes() if getattr(r.callback, 'gated_sub_switch', False)}
        self.assertEqual(marked, set(self.READ_ROUTES))

    def test_key_on_flag_off_answers_exactly_like_key_off(self):
        off, flag_off = self.answers(OFF), self.answers(KeyOnFlagOff())
        self.assertEqual(flag_off, off)
        self.assertEqual({row[2] for row in off}, {404})

    def test_key_on_flag_on_is_unchanged(self):
        a = self.auth(self.admin)
        with ON, flags(behavior_tracking=True):
            for url in self.urls():
                with self.subTest(url=url):
                    self.assertEqual(a.get(url).status_code, 200)
            ids = [r['id'] for r in a.get('/api/dashboard/behavior/events/').data['results']]
            self.assertIn(self.event.pk, ids)
            self.assertIn('results', a.get('/api/dashboard/reports/integrity/').data)

    def test_ingest_and_protection_keep_their_own_switches(self):
        # track/: still gated on the key only (a bad token reaches DRF and gets 401), the flag via requires_flag
        with KeyOnFlagOff():
            r = self.client.post('/api/tracking/track/', {}, format='json', HTTP_AUTHORIZATION='Bearer not-a-token')
            self.assertEqual(r.status_code, 401)
            r = self.auth(self.student).post('/api/tracking/track/', {'session_id': 'x', 'events': []}, format='json')
            self.assertEqual(r.status_code, 404)
            self.assertEqual(self.auth(self.student).get('/api/tracking/protection/').status_code, 200)
        with ON, flags(behavior_tracking=True):
            r = self.auth(self.student).post('/api/tracking/track/', {'session_id': 'x', 'events': []}, format='json')
            self.assertEqual(r.status_code, 201)


class ContentProtectionIsCoreTests(StreamFixture):
    """Design §8.1 row 2: content protection and its own events keep working with student_tracking OFF."""

    def test_off_download_tools_are_still_refused_flagged_and_blocked(self):
        master_url = self._path(self._video()['video']['hls'])
        key_url = master_url.rsplit('/', 1)[0] + '/key'
        self.client.force_authenticate(user=None)
        del self.client.defaults['HTTP_SEC_FETCH_MODE']
        with OFF:
            self.assertEqual(self.client.get(key_url).status_code, 403)
            self.assertEqual(BehaviorEvent.objects.filter(user=self.student,
                                                          event_type='download_tool_detected').count(), 1)
            r = self.auth(self.student).get('/api/tracking/protection/')
            self.assertEqual(r.status_code, 200)
            self.assertTrue(r.data['download_tool'])
            # ...while the tracker's own endpoint is gated: the lockout never went through track/
            self.assertEqual(self.client.post('/api/tracking/track/', {}, format='json').status_code, 404)


class KeyOnFlagOff:
    """student_tracking ON in the flags file, the server flag behavior_tracking OFF: the module counts as OFF for the
    cross-module reads (§2.3, owner decision 2026-12-08, QUESTIONS flags PR 7 #2; core/feature_entitlements.module_on)."""

    def __enter__(self):
        self._stack = ExitStack()
        self._stack.enter_context(features('student_tracking'))
        self._stack.enter_context(flags(behavior_tracking=False))
        return self

    def __exit__(self, *exc):
        return self._stack.__exit__(*exc)


class CrossModuleReadsTests(_Tracking):
    """Every endpoint that reads behaviour data (core/modules.py READS) leaves it out while the module is OFF."""
    OFF = staticmethod(features)   # self.OFF(): no key at all


    def assertNoTracking(self, data):
        text = str(data)
        self.assertNotIn(SECRET_PAGE, text)
        self.assertNotIn('trk-session-1', text)

    def test_staff_stats(self):
        c = self.auth(self.admin)
        with ON:
            data = c.get('/api/dashboard/stats/').data
            self.assertIn('total_sessions_today', data)
            self.assertIn('avg_session_duration', data)
        with self.OFF():
            data = c.get('/api/dashboard/stats/').data
            self.assertNotIn('total_sessions_today', data)
            self.assertNotIn('avg_session_duration', data)
            self.assertIn('total_courses', data)

    def test_staff_overview(self):
        c = self.auth(self.admin)
        # a second student whose only activity is a behaviour session: counted ON, never while OFF
        BehaviorSession.objects.create(user=Factory.school_student(), session_id='only-a-session')
        with ON:
            data = c.get('/api/dashboard/overview/').data
            self.assertIn('online_now', data['today'])
            self.assertIn('trend', data)
            self.assertEqual(data['attention']['violations']['download_attempts'], 1)
            self.assertTrue([f for f in data['feed'] if f['type'] == 'download_tool_detected'])
            self.assertEqual(data['today']['active_students'], 2)
            self.assertEqual(data['kpis']['active_students']['value'], 2)
        with self.OFF():
            data = c.get('/api/dashboard/overview/').data
            self.assertNotIn('online_now', data['today'])
            self.assertNotIn('trend', data)
            self.assertNotIn('violations', data['attention'])
            self.assertFalse([f for f in data['feed'] if f['type'] == 'download_tool_detected'])
            for row in data['attention'].get('at_risk', {}).get('items', []):
                self.assertNotIn('violations', row['reasons'])
            # active students stay: the lecture open is core
            self.assertEqual(data['today']['active_students'], 1)
            # the home KPI never reads behaviour sessions while OFF; the student still counts through the lecture open,
            # which is core (as in today.active_students above)
            self.assertEqual(data['kpis']['active_students']['value'], 1)

    def test_staff_student_profile(self):
        c = self.auth(self.admin)
        url = f'/api/dashboard/student-profiles/{self.student.pk}/'
        with ON:
            data = c.get(url).data
            self.assertTrue(data['permissions']['activity'])
            self.assertEqual(data['activity']['total_sessions'], 1)
            self.assertIn('total_watch_time_minutes', data['progress'])
            self.assertIn('visit_count', data['progress']['courses'][0])
            self.assertEqual(data['overview']['active_days_30'], 1)
        with self.OFF():
            data = c.get(url).data
            self.assertFalse(data['permissions']['activity'])
            self.assertNotIn('activity', data)
            self.assertNotIn('total_watch_time_minutes', data['progress'])
            self.assertEqual(data['progress']['lectures_watched'], 1)   # course progress is core
            row = data['progress']['courses'][0]
            self.assertNotIn('visit_count', row)
            self.assertNotIn('watch_time_minutes', row)
            self.assertIsNone(data['overview']['active_days_30'])
            self.assertNoTracking(data)

    def test_parent_dashboard(self):
        from django.contrib.auth import get_user_model
        parent = get_user_model().objects.create_user(phone_number=Factory.phone(), password='Str0ng!Passw0rd#',
                                                      user_type='PARENT')
        ParentStudentLink.objects.create(parent=parent, student=self.student.student_profile, relation='FATHER')
        c = self.auth(parent)
        keys = ('total_sessions', 'avg_session_duration_minutes', 'total_watch_time_minutes', 'weekly_activity',
                'activity_by_hour', 'most_active_hour')
        with ON:
            row = c.get('/api/parent/dashboard/').data['students'][0]
            for key in keys:
                self.assertIn(key, row)
            self.assertEqual(row['total_sessions'], 1)
            self.assertIn('watch_time_minutes', row['course_progress'][0])
        with self.OFF():
            row = c.get('/api/parent/dashboard/').data['students'][0]
            for key in keys:
                self.assertNotIn(key, row)
            progress = row['course_progress'][0]
            self.assertNotIn('visit_count', progress)
            self.assertNotIn('watch_time_minutes', progress)
            self.assertEqual(progress['lectures_watched'], 1)   # core
            self.assertIn('last_login', row)
            self.assertNoTracking(row)

    def test_student_home(self):
        c = self.auth(self.student)
        with ON:
            data = c.get('/api/students/me/overview/').data
            self.assertEqual(sum(data['this_week']) + sum(data['last_week']), 1)
        with self.OFF():
            data = c.get('/api/students/me/overview/').data
            self.assertNotIn('this_week', data)
            self.assertNotIn('last_week', data)
            self.assertEqual(data['lectures_watched'], 1)   # core
            self.assertNotIn('watch_time_minutes', data['courses'][0])

    def test_student_home_v2_study_minutes(self):
        """The v2 home's study_minutes_week sums behaviour sessions: tracking data, left out while OFF; the
        watch-based study minutes (courses.progress, core) stay."""
        c = self.auth(self.student)
        with ON:
            self.assertIn('study_minutes_week', c.get('/api/students/me/overview/?v=2').data)
        with self.OFF():
            data = c.get('/api/students/me/overview/?v=2').data
            self.assertNotIn('study_minutes_week', data)
            self.assertIn('study_minutes_this_week', data)
            self.assertIn('continue_lecture', data)

    def test_reports(self):
        admin = Factory.staff(roles=[ROLE_ADMINISTRATOR])
        c = self.auth(admin)
        with ON:
            data = c.get('/api/dashboard/reports/overview/', {'days': 7}).data
            self.assertIn('watch_hours', data['kpis'])
            self.assertIn('violations', data['kpis'])
            self.assertIn('watch_minutes', data['series'][-1])
            self.assertIsNotNone(data['heatmap'])
            risk = c.get('/api/dashboard/reports/at-risk/').data
            self.assertIn('violations', risk['summary'])
            course = c.get('/api/dashboard/reports/courses/').data['results'][0]
            self.assertIn('watch_hours', course)
            lec = c.get(f'/api/dashboard/reports/courses/{self.course.pk}/lectures/').data['results'][0]
            self.assertIn('avg_watch_minutes', lec)
        with self.OFF():
            data = c.get('/api/dashboard/reports/overview/', {'days': 7}).data
            self.assertNotIn('watch_hours', data['kpis'])
            self.assertNotIn('violations', data['kpis'])
            self.assertNotIn('watch_minutes', data['series'][-1])
            self.assertIsNone(data['heatmap'])
            self.assertEqual(data['kpis']['active_students']['value'], 1)   # lecture opens are core
            risk = c.get('/api/dashboard/reports/at-risk/').data
            self.assertNotIn('violations', risk['summary'])
            self.assertNotIn('violations', risk['thresholds'])
            for row in risk['results']:
                self.assertNotIn('violations', row['reasons'])
                self.assertNotIn('violations', row)
                self.assertNotIn('download_attempts', row)
            course = c.get('/api/dashboard/reports/courses/').data['results'][0]
            self.assertNotIn('watch_hours', course)
            self.assertEqual(course['active_learners'], 1)
            lec = c.get(f'/api/dashboard/reports/courses/{self.course.pk}/lectures/').data['results'][0]
            self.assertNotIn('avg_watch_minutes', lec)
            self.assertNotIn('completed_video', lec)
            self.assertEqual(lec['students'], 1)


class CrossModuleReadsFlagOffTests(CrossModuleReadsTests):
    """The same endpoints, the same answers, with the key ON and the behavior_tracking flag OFF (§2.3: ON = key AND
    flag). With both ON nothing changes (the ON half of every inherited test runs with the flag at its default, on)."""
    OFF = KeyOnFlagOff
