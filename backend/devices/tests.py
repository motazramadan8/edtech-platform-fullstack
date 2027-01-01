"""The device limit (signed feature `device_limit`, docs/DEVICE_LIMIT.md)."""
import threading
from datetime import timedelta
from unittest import mock

from django.core.cache import cache
from django.db import connection, connections
from django.test import TransactionTestCase, skipUnlessDBFeature
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from rest_framework.test import APIClient
from rest_framework_simplejwt.token_blacklist.models import BlacklistedToken, OutstandingToken
from rest_framework_simplejwt.tokens import RefreshToken

from core import feature_entitlements as fe
from core.features import CATALOG, released_keys
from core.testing import STRONG_PASSWORD, BaseAPITest, Factory
from courses.models import AssessmentStart
from devices import services
from devices.models import DeviceLimitSettings, ExamDevice, StudentDevice, StudentDeviceLimit

LOGIN, REFRESH, ME = '/api/auth/login/', '/api/auth/token/refresh/', '/api/auth/me/'
API = '/api/dashboard/student-devices/'


def feature(on=True):
    return mock.patch.object(fe, 'enabled_features', return_value=frozenset({'device_limit', 'exams'} if on else {'exams'}))


def browser(n):
    return f'browser-{n:0>20}'


class _Base(BaseAPITest):
    ON = True

    def setUp(self):
        super().setUp()
        cache.clear()
        on = feature(self.ON)
        on.start()
        self.addCleanup(on.stop)
        self.student = Factory.school_student()

    def academy(self, limit=None, over='REFUSE'):
        DeviceLimitSettings.objects.update_or_create(pk=1, defaults={'limit': limit, 'over_limit': over})

    def client_for(self, user):
        client = APIClient()
        client.force_authenticate(user=user)
        return client

    def login(self, n=None, user=None, **extra):
        body = {'phone_number': (user or self.student).phone_number, 'password': STRONG_PASSWORD, **extra}
        if n is not None:
            body.update(device_id=browser(n), device_kind='phone')
        return APIClient().post(LOGIN, body, format='json')

    def refresh(self, token, **extra):
        return APIClient().post(REFRESH, {'refresh': token, **extra}, format='json')

    def me(self, access):
        return APIClient().get(ME, HTTP_AUTHORIZATION=f'Bearer {access}')

    def active(self):
        return set(StudentDevice.objects.filter(user=self.student, removed_at=None).values_list('device_id', flat=True))

    def before_the_feature(self):
        """A session that was opened while the feature was off."""
        with feature(False):
            return self.login().json()

    def age(self, n, **delta):
        StudentDevice.objects.filter(user=self.student, device_id=browser(n)).update(last_seen=timezone.now() - timedelta(**delta))


class CatalogTests(BaseAPITest):
    def test_off_by_default_and_never_signed_by_all(self):
        f = CATALOG['device_limit']
        self.assertEqual((f.default, f.released, f.control, f.requires), (False, False, False, ()))
        self.assertNotIn('device_limit', released_keys())


class OffTests(_Base):
    ON = False

    def test_sign_in_refresh_and_requests_are_as_before_and_write_nothing(self):
        self.academy(1)
        for n in (1, 2, 3):
            data = self.login(n).json()
            self.assertEqual(set(data), {'access', 'refresh', 'must_change_password'})
            self.assertNotIn('device', RefreshToken(data['refresh']))
            again = self.refresh(data['refresh'], device_id=browser(n)).json()
            self.assertEqual(set(again), {'access', 'refresh'})
            self.assertEqual(self.me(again['access']).status_code, 200)
        self.assertFalse(StudentDevice.objects.exists())

    def test_no_query_touches_the_device_tables(self):
        data = self.login(1).json()
        with CaptureQueriesContext(connection) as q:
            self.login(1)
            self.me(data['access'])
            self.refresh(data['refresh'])
        self.assertEqual([x['sql'] for x in q.captured_queries if 'devices_' in x['sql']], [])

    def test_staff_routes_answer_404(self):
        client = self.client_for(Factory.staff(superuser=True))
        device = StudentDevice.objects.create(user=self.student)
        for method, path in (('get', 'settings/'), ('put', 'settings/'), ('get', f'{self.student.pk}/'),
                             ('put', f'{self.student.pk}/limit/'), ('post', f'{self.student.pk}/devices/{device.pk}/remove/')):
            self.assertEqual(getattr(client, method)(API + path, {}, format='json').status_code, 404, path)

    def test_switching_it_off_lets_a_signed_out_device_work_again(self):
        with feature():
            data = self.login(1).json()
            StudentDevice.objects.update(removed_at=timezone.now(), removed_reason='STAFF')
            self.assertEqual(self.me(data['access']).status_code, 401)
        self.assertEqual(self.me(data['access']).status_code, 200)


class RefuseTests(_Base):
    def test_no_number_is_no_limit_but_devices_are_listed(self):
        for n in range(7):
            self.assertEqual(self.login(n).status_code, 200)
        self.assertEqual(len(self.active()), 7)

    def test_one_device_too_many_is_refused_and_the_others_keep_working(self):
        self.academy(2)
        first, second = self.login(1).json(), self.login(2).json()
        tokens = OutstandingToken.objects.count()
        self.student.refresh_from_db()
        last_login = self.student.last_login
        r = self.login(3)
        self.assertEqual(r.status_code, 403)
        self.assertEqual(r.json(), {'code': 'device_limit', 'detail':
                         'الحساب ده مفتوح على أقصى عدد أجهزة. كلّم المدرس علشان يشيل جهاز قديم.'})   # nothing else
        self.student.refresh_from_db()
        self.assertEqual((OutstandingToken.objects.count(), self.student.last_login), (tokens, last_login))
        for data in (first, second):
            self.assertEqual(self.me(data['access']).status_code, 200)
            self.assertEqual(self.refresh(data['refresh']).status_code, 200)
        self.assertEqual(self.login(1).status_code, 200)   # a known device always gets in
        self.assertEqual(self.active(), {browser(1), browser(2)})

    def test_a_wrong_password_says_nothing_about_devices(self):
        self.academy(1)
        self.login(1)
        r = self.login(2, password='wrong')
        self.assertEqual(r.status_code, 401)
        self.assertNotIn('device', str(r.json()))

    def test_refusals_never_lock_the_account(self):
        self.academy(1)
        self.login(1)
        for _ in range(12):
            self.assertEqual(self.login(2).status_code, 403)
        self.assertEqual(self.login(1).status_code, 200)

    def test_signing_out_keeps_the_slot(self):
        self.academy(1)
        data = self.login(1).json()
        APIClient().post('/api/auth/logout/', {'refresh': data['refresh']}, format='json')
        self.assertEqual(self.login(2).status_code, 403)
        self.assertEqual(self.login(1).status_code, 200)

    def test_a_lowered_number_keeps_the_devices_that_are_in(self):
        tokens = [self.login(n).json() for n in range(3)]
        self.academy(1)
        for data in tokens:
            self.assertEqual(self.refresh(data['refresh']).status_code, 200)
        self.assertEqual(self.login(1).status_code, 200)
        self.assertEqual(self.login(9).status_code, 403)

    def test_the_students_own_number_wins(self):
        self.academy(1)
        StudentDeviceLimit.objects.create(user=self.student, limit=2)
        self.assertEqual([self.login(n).status_code for n in (1, 2, 3)], [200, 200, 403])
        other = Factory.school_student()
        self.assertEqual([self.login(n, user=other).status_code for n in (1, 2)], [200, 403])
        self.academy(None)   # no number for the academy: the student's own still counts
        self.assertEqual(self.login(3).status_code, 403)

    def test_a_device_not_seen_for_a_month_frees_its_slot_and_its_row_stays(self):
        self.academy(1)
        self.login(1)
        self.age(1, days=29)
        self.assertEqual(self.login(2).status_code, 403)
        self.age(1, days=31)
        self.assertEqual(self.login(2).status_code, 200)
        self.assertEqual(StudentDevice.objects.get(device_id=browser(1)).removed_reason, 'IDLE')

    def test_each_sign_in_without_a_usable_id_takes_a_slot_of_its_own(self):
        """One shared "unknown" slot would let any number of browsers in by sending no id."""
        self.academy(1)
        self.assertEqual(self.login().status_code, 200)
        for bad in ('short', 'x' * 65, 'has space in the id', "' OR 1=1 -- aaaaaaa", 'ق' * 20, 'a' * 20 + '\n', 5, ['a'], {'a': 1}, None, ''):
            self.assertEqual(self.login(device_id=bad, device_kind=bad).status_code, 403, bad)
        self.assertEqual(list(StudentDevice.objects.values_list('device_id', 'kind')), [('', '')])
        self.academy(3)
        tokens = [self.login().json(), self.login(device_id='short').json()]
        self.assertEqual(self.active(), {''})
        self.assertEqual(StudentDevice.objects.filter(removed_at__isnull=True).count(), 3)
        self.assertEqual(self.login().status_code, 403)
        services.sign_out(StudentDevice.objects.latest('pk'), StudentDevice.STAFF)   # one of them, not all
        self.assertEqual([self.me(t['access']).status_code for t in tokens], [200, 401])
        self.assertEqual(self.login(1).status_code, 200)   # its place is free
        self.assertEqual(self.login(2).status_code, 403)

    def test_another_students_device_id_gives_nothing(self):
        self.academy(1)
        other = Factory.school_student()
        mine, theirs = self.login(1).json(), self.login(1, user=other).json()
        self.assertEqual(StudentDevice.objects.count(), 2)
        self.assertEqual(self.login(1, password='wrong').status_code, 401)   # never a proof of who it is
        self.assertEqual({self.me(d['access']).json()['id'] for d in (mine, theirs)}, {self.student.pk, other.pk})


class ReplaceTests(_Base):
    def setUp(self):
        super().setUp()
        self.academy(2, 'REPLACE')

    def assertSignedOut(self, r, reason, text):
        self.assertEqual(r.status_code, 401)
        self.assertEqual(r.json(), {'code': 'device_signed_out', 'reason': reason, 'detail': text})

    def test_the_least_recently_used_device_goes_at_once(self):
        first, second = self.login(1).json(), self.login(2).json()
        self.age(1, hours=1)
        self.age(2, hours=2)   # signed in later, used longer ago
        with self.assertLogs('security') as logs:
            self.assertEqual(self.login(3).status_code, 200)
        self.assertIn('student_device_removed', str(logs.output))
        self.assertNotIn(browser(2), str(logs.output))
        self.assertEqual(self.active(), {browser(1), browser(3)})
        text = 'اتعمل تسجيل خروج من الجهاز ده لأن الحساب اتفتح على جهاز جديد.'
        self.assertSignedOut(self.me(second['access']), 'replaced', text)
        self.assertSignedOut(self.refresh(second['refresh']), 'replaced', text)
        self.assertTrue(BlacklistedToken.objects.filter(token__jti=RefreshToken(second['refresh'], verify=False)['jti']).exists())
        self.assertEqual(self.me(first['access']).status_code, 200)
        self.assertEqual(self.refresh(first['refresh']).status_code, 200)
        self.assertEqual(StudentDevice.objects.count(), 3)   # the row stays

    def test_every_session_of_the_device_ends_also_after_a_refresh_and_never_comes_back(self):
        old = self.login(1).json()
        rotated = self.refresh(self.login(1).json()['refresh']).json()
        self.age(1, hours=1)
        self.login(2), self.login(3)
        self.assertEqual(OutstandingToken.objects.filter(user=self.student, blacklistedtoken=None).count(), 2)
        self.assertEqual(self.login(1).status_code, 200)   # the same browser signs in again: a new stay
        for data in (old, rotated):
            self.assertEqual(self.me(data['access']).status_code, 401)
            self.assertEqual(self.refresh(data['refresh']).status_code, 401)

    def test_after_lowering_the_number_as_many_go_as_needed(self):
        self.academy(4, 'REPLACE')
        for n in range(4):
            self.login(n)
            self.age(n, hours=10 - n)
        self.academy(2, 'REPLACE')
        self.login(9)
        self.assertEqual(self.active(), {browser(3), browser(9)})

    def test_a_running_exam_is_never_thrown_out(self):
        exam = Factory.assessment([(Factory.question(), 1)])
        exam.time_limit = 20
        exam.save()
        from courses.models import ContentPlacement
        course = Factory.course()
        ContentPlacement.objects.create(course=course, assessment=exam, order=0)
        from payments.models import Enrollment
        Enrollment.objects.create(user=self.student, course=course)
        sitting, other = self.login(1).json(), self.login(2).json()
        url = f'/api/courses/{course.pk}/assessments/{exam.pk}/start/'
        r = APIClient().post(url, HTTP_AUTHORIZATION=f'Bearer {sitting["access"]}')
        self.assertEqual(r.status_code, 201, r.content)
        self.age(1, hours=5)
        self.assertEqual(self.login(3).status_code, 200)   # the next oldest goes instead
        self.assertEqual(self.active(), {browser(1), browser(3)})
        self.assertEqual(self.me(other['access']).status_code, 401)
        self.academy(1, 'REPLACE')   # one place, and the exam holds it
        r = self.login(4)
        self.assertEqual((r.status_code, r.json()['code']), (403, 'device_limit_exam'))
        self.assertEqual(self.active(), {browser(1), browser(3)})   # nobody was signed out for nothing
        AssessmentStart.objects.update(started_at=timezone.now() - timedelta(hours=1))   # its time is over
        self.assertEqual(self.login(4).status_code, 200)
        self.assertEqual(self.active(), {browser(4)})


class RefreshTests(_Base):
    def test_sessions_from_before_are_counted_even_above_the_limit(self):
        sessions = [self.before_the_feature() for _ in range(3)]
        self.academy(1)
        for n, data in enumerate(sessions):
            self.assertEqual(self.me(data['access']).status_code, 200)
            new = self.refresh(data['refresh'], device_id=browser(n), device_kind='tablet')
            self.assertEqual(new.status_code, 200)
            self.assertEqual(set(new.json()), {'access', 'refresh'})
            self.assertIn('device', RefreshToken(new.json()['refresh']))
        self.assertEqual(len(self.active()), 3)
        self.assertEqual(self.login(8).status_code, 403)

    def test_a_session_without_an_id_is_asked_once_then_counts_as_unknown(self):
        asked = self.refresh(self.before_the_feature()['refresh']).json()
        self.assertIs(asked['device_id_wanted'], True)
        self.assertFalse(StudentDevice.objects.exists())
        old_tab = self.refresh(asked['refresh']).json()
        self.assertNotIn('device_id_wanted', old_tab)
        self.assertEqual(self.active(), {''})
        answered = self.refresh(self.refresh(self.before_the_feature()['refresh']).json()['refresh'], device_id=browser(1))
        self.assertEqual(answered.status_code, 200)
        self.assertEqual(self.active(), {'', browser(1)})
        second = self.refresh(self.refresh(self.before_the_feature()['refresh']).json()['refresh'])
        self.assertEqual(second.status_code, 200)
        self.assertEqual(StudentDevice.objects.filter(device_id='', removed_at__isnull=True).count(), 2)   # not shared
        self.refresh(second.json()['refresh'])
        self.assertEqual(StudentDevice.objects.count(), 3)   # a later refresh of the same session adds none

    def test_a_used_or_broken_token_is_refused_as_before(self):
        for first in (self.before_the_feature(), self.login(1).json()):
            self.assertEqual(self.refresh(first['refresh'], device_id=browser(1)).status_code, 200)
            again = self.refresh(first['refresh'], device_id=browser(5))
            self.assertEqual((again.status_code, again.json()['code']), (401, 'token_not_valid'))
            self.assertEqual(self.refresh(first['access']).status_code, 401)
        self.assertEqual(self.refresh('junk').status_code, 401)
        self.assertEqual(self.active(), {browser(1)})

    def test_a_refresh_marks_the_device_as_used(self):
        data = self.login(1).json()
        self.age(1, days=2)
        self.refresh(data['refresh'])
        self.assertGreater(StudentDevice.objects.get().last_seen, timezone.now() - timedelta(minutes=1))

    def test_a_password_change_stays_on_the_device(self):
        data = self.login(1).json()
        new = 'An0ther-Str0ng-Pass!'
        r = APIClient().post('/api/auth/change-password/', {'current_password': STRONG_PASSWORD, 'new_password': new,
                                                            'confirm_password': new},
                             format='json', HTTP_AUTHORIZATION=f'Bearer {data["access"]}').json()
        self.assertEqual(RefreshToken(r['refresh'])['device'], StudentDevice.objects.get().pk)
        services.sign_out(StudentDevice.objects.get(), StudentDevice.STAFF)
        self.assertEqual(self.refresh(r['refresh']).json()['reason'], 'removed')
        self.assertFalse(OutstandingToken.objects.filter(user=self.student, blacklistedtoken=None).exists())

    def test_one_read_per_request(self):
        data = self.login(1).json()
        with CaptureQueriesContext(connection) as q:
            self.me(data['access'])
        self.assertEqual(len([x for x in q.captured_queries if 'devices_' in x['sql']]), 1)


class OtherPeopleTests(_Base):
    def test_staff_and_parents_are_never_counted(self):
        from students.models import ParentStudentLink
        self.academy(1)
        staff = Factory.staff(roles=('Administrator',))
        parent = ParentStudentLink.objects.first().parent
        parent.set_password(STRONG_PASSWORD)
        parent.save()
        for user in (staff, parent):
            for n in range(3):
                r = self.login(n, user=user)
                self.assertEqual(r.status_code, 200)
                self.assertNotIn('device', RefreshToken(r.json()['refresh']))
                new = self.refresh(r.json()['refresh'])
                self.assertEqual(set(new.json()), {'access', 'refresh'})
                self.assertEqual(self.me(new.json()['access']).status_code, 200)
        self.assertFalse(StudentDevice.objects.exists())


class StaffApiTests(_Base):
    def setUp(self):
        super().setUp()
        self.admin = self.client_for(Factory.staff(roles=('Administrator',)))
        self.affairs = self.client_for(Factory.staff(roles=('Student Affairs',)))

    def test_settings(self):
        self.assertEqual(self.admin.get(API + 'settings/').json(), {'limit': None, 'over_limit': 'REFUSE'})
        self.assertFalse(DeviceLimitSettings.objects.exists())   # reading writes nothing
        with self.assertLogs('security') as logs:
            r = self.admin.put(API + 'settings/', {'limit': 2, 'over_limit': 'REPLACE'}, format='json')
        self.assertEqual(r.json(), {'limit': 2, 'over_limit': 'REPLACE'})
        self.assertIn('limit=None->2', logs.output[0])
        for bad in ({'limit': 0}, {'limit': 6}, {'limit': '2'}, {'limit': True}, {'limit': 1.5}, {'over_limit': 'X'}, {'over_limit': None}):
            self.assertEqual(self.admin.put(API + 'settings/', bad, format='json').status_code, 400, bad)
        self.assertEqual(self.admin.put(API + 'settings/', {'limit': None}, format='json').json(), {'limit': None, 'over_limit': 'REPLACE'})

    def test_settings_need_the_settings_permission(self):
        for role in ('Student Affairs', 'Teacher', 'Content Manager', 'Sales'):
            client = self.client_for(Factory.staff(roles=(role,)))
            self.assertEqual(client.get(API + 'settings/').status_code, 403, role)
            self.assertEqual(client.put(API + 'settings/', {'limit': 1}, format='json').status_code, 403, role)
        self.assertEqual(self.client_for(self.student).get(API + 'settings/').status_code, 403)

    def test_the_students_devices(self):
        self.login(1), self.login(2)
        self.age(1, hours=3)
        StudentDevice.objects.create(user=self.student, device_id=browser(7), last_seen=timezone.now() - timedelta(days=40))
        for days in (1, 29, 31):
            StudentDevice.objects.create(user=self.student, device_id=browser(8), removed_reason='REPLACED',
                                         removed_at=timezone.now() - timedelta(days=days))
        data = self.affairs.get(f'{API}{self.student.pk}/').json()
        self.assertEqual([set(d) for d in data['devices']], [{'id', 'kind', 'first_seen', 'last_seen'}] * 2)
        self.assertEqual(data['devices'][0]['id'], StudentDevice.objects.get(device_id=browser(2)).pk)
        self.assertNotIn('browser-', str(data))
        self.assertEqual((data['limit'], data['academy_limit'], data['can_change'], data['automatic_sign_outs_30d']),
                         (None, None, True, 2))

    def test_remove_frees_the_slot_ends_the_session_and_keeps_the_row(self):
        self.academy(1)
        data = self.login(1).json()
        device = StudentDevice.objects.get()
        with self.assertLogs('security') as logs:
            r = self.affairs.post(f'{API}{self.student.pk}/devices/{device.pk}/remove/')
        self.assertEqual((r.status_code, r.json()['devices']), (200, []))
        self.assertIn('event=student_device_removed', logs.output[0])
        self.assertEqual(self.me(data['access']).json()['reason'], 'removed')
        self.assertEqual(self.refresh(data['refresh']).json()['code'], 'device_signed_out')
        device.refresh_from_db()
        self.assertEqual((device.removed_reason, device.removed_by is not None), ('STAFF', True))
        self.assertEqual(self.login(2).status_code, 200)
        self.assertEqual(self.affairs.post(f'{API}{self.student.pk}/devices/{device.pk}/remove/').status_code, 404)

    def test_a_device_is_removed_only_through_its_own_student(self):
        self.login(1)
        other = Factory.school_student()
        r = self.affairs.post(f'{API}{other.pk}/devices/{StudentDevice.objects.get().pk}/remove/')
        self.assertEqual(r.status_code, 404)
        self.assertEqual(len(self.active()), 1)

    def test_the_students_own_number(self):
        url = f'{API}{self.student.pk}/limit/'
        self.assertEqual(self.affairs.put(url, {'limit': 3}, format='json').json()['limit'], 3)
        for bad in ({}, {'limit': 9}, {'limit': 'x'}):
            self.assertEqual(self.affairs.put(url, bad, format='json').status_code, 400)
        self.assertIsNone(self.affairs.put(url, {'limit': None}, format='json').json()['limit'])

    def test_only_staff_who_may_change_the_student(self):
        self.login(1)
        device = StudentDevice.objects.get()
        base = f'{API}{self.student.pk}/'
        sales = self.client_for(Factory.staff(roles=('Sales',)))   # sees school students, changes none
        self.assertIs(sales.get(base).json()['can_change'], False)
        teacher = self.client_for(Factory.staff(roles=('Teacher',)))
        self.assertEqual(teacher.get(base).status_code, 403)
        for client in (sales, teacher, self.client_for(self.student), APIClient()):
            self.assertIn(client.put(base + 'limit/', {'limit': 5}, format='json').status_code, (401, 403))
            self.assertIn(client.post(f'{base}devices/{device.pk}/remove/').status_code, (401, 403))
        self.assertEqual(len(self.active()), 1)
        self.assertEqual(self.admin.get(f'{API}{Factory.staff().pk}/').status_code, 404)


@skipUnlessDBFeature('has_select_for_update')
class RaceTests(TransactionTestCase):
    def setUp(self):
        cache.clear()
        on = feature()
        on.start()
        self.addCleanup(on.stop)
        self.student = Factory.school_student()

    def at_once(self, jobs):
        go, out = threading.Barrier(len(jobs)), []

        def run(job):
            try:
                go.wait()
                out.append(job().status_code)
            finally:
                connections.close_all()
        threads = [threading.Thread(target=run, args=(j,)) for j in jobs]
        [t.start() for t in threads]
        [t.join() for t in threads]
        return sorted(out)

    def login(self, n):
        return APIClient().post(LOGIN, {'phone_number': self.student.phone_number, 'password': STRONG_PASSWORD,
                                        'device_id': browser(n)}, format='json')

    def test_sign_ins_at_the_same_moment_never_pass_the_limit(self):
        for over, expected in (('REFUSE', [200, 200, 403, 403, 403]), ('REPLACE', [200] * 5)):
            with self.subTest(over):
                StudentDevice.objects.all().delete()
                DeviceLimitSettings.objects.update_or_create(pk=1, defaults={'limit': 2, 'over_limit': over})
                self.assertEqual(self.at_once([lambda n=n: self.login(n) for n in range(5)]), expected)
                self.assertEqual(StudentDevice.objects.filter(removed_at=None).count(), 2)

    def test_the_same_browser_twice_is_one_device(self):
        self.assertEqual(self.at_once([lambda: self.login(1)] * 4), [200] * 4)
        self.assertEqual(StudentDevice.objects.count(), 1)


class LockTests(_Base):
    """What SQLite cannot race: every writer takes the student's row lock first."""

    def test_sign_in_refresh_and_removal_lock_the_student(self):
        admin = self.client_for(Factory.staff(superuser=True))
        with mock.patch.object(services, 'lock_student', wraps=services.lock_student) as lock:
            data = self.login(1).json()
            self.assertEqual(lock.call_count, 1)
            self.refresh(data['refresh'])
            self.assertEqual(lock.call_count, 2)
            admin.post(f'{API}{self.student.pk}/devices/{StudentDevice.objects.get().pk}/remove/')
            self.assertEqual(lock.call_count, 3)
        self.assertFalse(ExamDevice.objects.exists())
