"""Reports page endpoints: figures, filters and per-role access."""
from datetime import timedelta

from django.utils import timezone

from accounts.roles import ROLE_ADMINISTRATOR, ROLE_SALES, ROLE_STUDENT_AFFAIRS, ROLE_TEACHER
from core.testing import BaseAPITest, Factory, pin_clock_to_noon
from courses.grading import submit_attempt
from courses.models import LectureProgress
from payments.models import Enrollment
from tracking.models import BehaviorEvent, BehaviorSession

R = '/api/dashboard/reports/'


class ReportsBase(BaseAPITest):
    def setUp(self):
        # the series' last point is today: rows made at 23:59 would land in yesterday's bucket after midnight
        pin_clock_to_noon(self)
        super().setUp()
        self.course = Factory.course(title='Grammar')
        self.l1, self.l2 = Factory.lecture(title='L1'), Factory.lecture(title='L2')
        Factory.place(self.l1, course=self.course, order=0)
        Factory.place(self.l2, course=self.course, order=1)
        self.active = Factory.school_student()
        self.idle = Factory.school_student()
        for s in (self.active, self.idle):
            Enrollment.objects.create(user=s, course=self.course)
        # the idle student enrolled long ago and never came back
        Enrollment.objects.filter(user=self.idle).update(created_at=timezone.now() - timedelta(days=40))
        type(self.idle).objects.filter(pk=self.idle.pk).update(date_joined=timezone.now() - timedelta(days=40))
        LectureProgress.record_open(self.active, self.course.pk, self.l1.pk)
        now = timezone.now()
        BehaviorSession.objects.create(user=self.active, session_id='s1')
        BehaviorEvent.objects.create(user=self.active, session_key='s1', event_type='video_pause', timestamp=now,
                                     metadata={'course_id': self.course.pk, 'lecture_id': self.l1.pk, 'duration': 600})
        BehaviorEvent.objects.create(user=self.active, session_key='s1', event_type='video_complete', timestamp=now,
                                     metadata={'course_id': self.course.pk, 'lecture_id': self.l1.pk, 'duration': 120})
        BehaviorEvent.objects.create(user=self.idle, session_key='server', event_type='download_tool_detected',
                                     timestamp=now - timedelta(days=1), metadata={})
        q = Factory.question('MCQ', correct=(0,))
        self.exam = Factory.assessment([(q, 1)], title='Quiz 1')
        first = q.choices.order_by('order').first()
        submit_attempt(user=self.active, assessment=self.exam, course=self.course,
                       data={'answers': {str(q.id): {'selected_choice_ids': [first.id]}}})
        self.admin = Factory.staff(roles=[ROLE_ADMINISTRATOR])


class OverviewTests(ReportsBase):
    def test_kpis_series_and_heatmap(self):
        data = self.auth(self.admin).get(f'{R}overview/', {'days': 7}).data
        k = data['kpis']
        self.assertEqual(k['active_students']['value'], 1)
        self.assertEqual(k['lectures_started']['value'], 1)
        self.assertEqual(k['watch_hours']['value'], 0.2)  # 720 s
        self.assertEqual(k['exam_submissions']['value'], 1)
        self.assertEqual(k['avg_grade']['value'], 100.0)
        self.assertEqual(k['violations']['value'], 1)
        self.assertEqual(len(data['series']), 7)
        self.assertEqual(data['series'][-1]['lectures_started'], 1)
        self.assertIsNotNone(data['heatmap'])

    def test_blocks_follow_permissions(self):
        data = self.auth(Factory.staff(roles=[ROLE_TEACHER])).get(f'{R}overview/').data
        self.assertIn('exam_submissions', data['kpis'])
        self.assertNotIn('violations', data['kpis'])      # no tracking permission
        self.assertNotIn('active_students', data['kpis'])
        self.assertIsNone(data['heatmap'])


class AtRiskTests(ReportsBase):
    def test_flags_inactive_low_completion_and_download_attempts(self):
        data = self.auth(self.admin).get(f'{R}at-risk/').data
        rows = {r['user_id']: r for r in data['results']}
        self.assertNotIn(self.active.id, rows)
        idle = rows[self.idle.id]
        self.assertEqual(set(idle['reasons']), {'inactive', 'low_completion', 'violations'})
        self.assertEqual(idle['completion_pct'], 0.0)
        self.assertEqual(idle['phone'], self.idle.phone_number)
        self.assertEqual(data['summary']['violations'], 1)
        only = self.client.get(f'{R}at-risk/', {'reason': 'low_grade'}).data
        self.assertEqual(only['count'], 0)

    def test_teacher_sees_names_not_phones(self):
        rows = self.auth(Factory.staff(roles=[ROLE_TEACHER])).get(f'{R}at-risk/').data['results']
        self.assertTrue(rows and all(r['phone'] is None and r['name'] for r in rows))


class CourseAndExamTests(ReportsBase):
    def test_courses_and_lecture_funnel(self):
        rows = self.auth(self.admin).get(f'{R}courses/').data['results']
        c = next(r for r in rows if r['course_id'] == self.course.pk)
        self.assertEqual((c['enrolled'], c['lectures'], c['avg_completion']), (2, 2, 25.0))
        self.assertEqual(c['watch_hours'], 0.2)
        funnel = self.client.get(f'{R}courses/{self.course.pk}/lectures/').data['results']
        self.assertEqual([r['title'] for r in funnel], ['L1', 'L2'])
        self.assertEqual((funnel[0]['students'], funnel[0]['reach_pct'], funnel[0]['completed_video']), (1, 50.0, 1))
        self.assertEqual(funnel[1]['students'], 0)

    def test_exams(self):
        data = self.auth(self.admin).get(f'{R}exams/').data
        self.assertEqual(data['totals']['attempts'], 1)
        row = data['results'][0]
        self.assertEqual((row['title'], row['pass_rate'], row['avg_grade']), ('Quiz 1', 100.0, 100.0))
        self.assertEqual(sum(b['count'] for b in data['distribution']), 1)


class IntegrityAndAccessTests(ReportsBase):
    def test_integrity(self):
        data = self.auth(self.admin).get(f'{R}integrity/', {'days': 7}).data
        self.assertEqual(data['by_type'], {'download_tool_detected': 1})
        self.assertEqual(data['results'][0]['user_id'], self.idle.id)
        self.assertEqual(len(data['daily']), 7)

    def test_access_matrix(self):
        sales = self.auth(Factory.staff(roles=[ROLE_SALES]))
        self.assertEqual(sales.get(f'{R}exams/').status_code, 403)
        self.assertEqual(sales.get(f'{R}integrity/').status_code, 403)
        affairs = self.auth(Factory.staff(roles=[ROLE_STUDENT_AFFAIRS]))
        self.assertEqual(affairs.get(f'{R}integrity/').status_code, 200)
        self.assertEqual(affairs.get(f'{R}courses/').status_code, 403)
        self.assertEqual(self.auth(self.active).get(f'{R}overview/').status_code, 403)


class EventNamesTests(ReportsBase):
    def test_events_carry_name_and_phone_and_filters(self):
        c = self.auth(self.admin)
        data = c.get('/api/dashboard/behavior/events/', {'page': 1, 'group': 'video'}).data
        self.assertEqual(data['count'], 2)
        row = data['results'][0]
        self.assertEqual(row['user_phone'], self.active.phone_number)
        self.assertEqual(row['user_name'], 'Ali Hassan')
        found = c.get('/api/dashboard/behavior/events/', {'page': 1, 'search': 'Ali'}).data['count']
        self.assertEqual(found, 3)


class OverviewPageTests(ReportsBase):
    def test_admin_gets_every_block(self):
        data = self.auth(self.admin).get('/api/dashboard/overview/').data
        for key in ('pending_students', 'pending_grading', 'pending_orders', 'at_risk', 'violations'):
            self.assertIn(key, data['attention'], key)
        self.assertEqual(data['attention']['violations']['download_attempts'], 1)
        self.assertGreaterEqual(data['attention']['at_risk']['count'], 1)
        self.assertEqual(len(data['trend']), 14)
        self.assertTrue(data['feed'] and all('name' in f for f in data['feed']))
        self.assertIn('revenue_month', data['today'])

    def test_home_kpis_lecture_views_and_completion(self):
        """Design fix plan PR 13: KPI value / previous / 14-day series, lecture views per day, course completion."""
        BehaviorEvent.objects.create(user=self.active, session_key='s1', event_type='page_view', timestamp=timezone.now(),
                                     page=f'/courses/{self.course.pk}/lectures/{self.l1.pk}')
        BehaviorEvent.objects.create(user=self.active, session_key='s1', event_type='page_view', timestamp=timezone.now(),
                                     page=f'/courses/{self.course.pk}')  # not a lecture
        data = self.auth(self.admin).get('/api/dashboard/overview/').data
        kpis = data['kpis']
        self.assertEqual(set(kpis), {'active_students', 'new_students', 'paid_orders_month', 'revenue_month'})
        self.assertTrue(all(len(k['series']) == 14 for k in kpis.values()))
        self.assertEqual((kpis['active_students']['value'], kpis['active_students']['series'][-1]), (1, 1))
        self.assertEqual(kpis['new_students']['value'], 1)  # the idle student joined 40 days ago
        self.assertEqual(kpis['new_students']['previous'], 0)
        self.assertEqual(len(data['lecture_views']), 14)
        self.assertEqual(data['lecture_views'][-1]['views'], 1)
        # 2 enrolled, one opened 1 of 2 lectures → (50 + 0) / 2
        self.assertEqual(data['completion'], [{'course_id': self.course.pk, 'title': 'Grammar', 'students': 2,
                                               'completion_pct': 25.0}])

    def test_home_active_students_count_lecture_activity(self):
        """Lecture activity is core: a student who only opened or watched lectures counts as active, whatever
        modules are installed (as in today.active_students)."""
        from courses.models import StudyDay
        BehaviorSession.objects.all().delete()
        StudyDay.objects.create(user=self.idle, date=timezone.localdate() - timedelta(days=9), seconds=120)
        StudyDay.objects.create(user=self.idle, date=timezone.localdate() - timedelta(days=2), seconds=0)  # not a watch
        kpis = self.auth(self.admin).get('/api/dashboard/overview/').data['kpis']
        self.assertEqual(kpis['active_students']['value'], 1)      # the active student opened a lecture today
        self.assertEqual(kpis['active_students']['previous'], 1)   # the idle one watched 9 days ago
        self.assertEqual(kpis['active_students']['series'][-1], 1)

    def test_home_blocks_follow_roles(self):
        data = self.auth(Factory.staff(roles=[ROLE_TEACHER])).get('/api/dashboard/overview/').data
        self.assertNotIn('revenue_month', data.get('kpis', {}))
        self.assertNotIn('active_students', data.get('kpis', {}))

    def test_lecture_views_need_the_event_permission_itself(self):
        from django.contrib.auth.models import Permission
        user = Factory.staff(roles=[ROLE_TEACHER])
        user.user_permissions.add(Permission.objects.get(codename='view_behaviorsession'))
        user = type(user).objects.get(pk=user.pk)   # fresh permission cache
        self.assertFalse(user.has_perm('tracking.view_behaviorevent'))   # the case under test
        self.assertNotIn('lecture_views', self.auth(user).get('/api/dashboard/overview/').data)

    def test_blocks_follow_roles(self):
        data = self.auth(Factory.staff(roles=[ROLE_TEACHER])).get('/api/dashboard/overview/').data
        self.assertIn('pending_grading', data['attention'])
        self.assertNotIn('pending_orders', data['attention'])
        self.assertNotIn('violations', data['attention'])
        self.assertNotIn('trend', data)
        self.assertFalse(any(f['type'].startswith('order_') for f in data['feed']))
        self.assertTrue(all(f['name'] is None or not f['name'].startswith('01') for f in data['feed']))
