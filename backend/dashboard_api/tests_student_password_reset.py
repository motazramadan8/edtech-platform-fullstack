"""Staff reset a student's password: POST /api/dashboard/students/<user_id>/reset-password/.

Permission students.reset_password, per track (the track's view + change too); only student accounts; generated or
typed (Django's validators); shown once with Cache-Control: no-store; must change at the next login; every refresh
token blacklisted; audited with ids only; rate-limited per staff member and per student; the plain password never in
a log. Fixture passwords only.
"""
import logging
import re
from unittest import mock

from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group, Permission
from rest_framework.test import APIClient
from rest_framework_simplejwt.token_blacklist.models import BlacklistedToken, OutstandingToken

from accounts.roles import ROLE_ADMINISTRATOR, ROLE_STUDENT_AFFAIRS, ROLE_TEACHER
from accounts.throttling import StudentPasswordResetStaffThrottle
from core.testing import STRONG_PASSWORD, BaseAPITest, Factory
from dashboard_api import tests_pending_tracks as tracks  # module import: its TestCase is not collected twice

User = get_user_model()
LOGIN = '/api/auth/login/'
REFRESH = '/api/auth/token/refresh/'
TYPED = 'Fixture-Typed-Pass-91'  # fixture only
SCHOOL_PERMS = ('students.view_generalsecondarystudent', 'students.change_generalsecondarystudent')
IG_PERMS = ('students.view_igstudent', 'students.change_igstudent')
RESET = 'students.reset_password'


def url(user_id):
    return f'/api/dashboard/students/{user_id}/reset-password/'


def staff_with(*codes):
    group = Group.objects.create(name=f'Fixture role {Factory.phone()}')
    for code in codes:
        app, codename = code.split('.')
        group.permissions.add(Permission.objects.get(content_type__app_label=app, codename=codename))
    user = Factory.staff()
    user.groups.add(group)
    return user


class CaptureAllLogs:
    """Every record on the security logger (it does not propagate) and on the root logger, as text."""

    def __enter__(self):
        self.records = []
        self.handler = logging.Handler(level=logging.DEBUG)
        self.handler.emit = lambda record: self.records.append(record)
        self.loggers = [logging.getLogger('security'), logging.getLogger()]
        self.levels = [lg.level for lg in self.loggers]
        for lg in self.loggers:
            lg.addHandler(self.handler)
            lg.setLevel(logging.DEBUG)
        return self

    def __exit__(self, *exc):
        for lg, level in zip(self.loggers, self.levels):
            lg.removeHandler(self.handler)
            lg.setLevel(level)

    @property
    def text(self):
        return '\n'.join(f'{r.getMessage()} {r.args!r} {r.__dict__!r}' for r in self.records)


class ResetBase(BaseAPITest):
    def setUp(self):
        super().setUp()
        self.student = Factory.school_student()
        self.admin = Factory.staff(roles=[ROLE_ADMINISTRATOR])

    def reset(self, user, target, body=None):
        return self.auth(user).post(url(target.pk), body if body is not None else {'generate': True}, format='json')


class PermissionPerTrackTests(ResetBase):
    def test_administrator_and_student_affairs_have_it_and_teacher_does_not(self):
        # owner's decision: Student Affairs keep it (students call them); per track like every other student action
        self.assertEqual(self.reset(self.admin, self.student).status_code, 200)
        self.assertEqual(self.reset(Factory.staff(roles=[ROLE_STUDENT_AFFAIRS]), Factory.school_student()).status_code,
                         200)
        self.assertEqual(self.reset(Factory.staff(roles=[ROLE_TEACHER]), self.student).status_code, 403)
        self.assertEqual(self.reset(Factory.staff(superuser=True), self.student).status_code, 200)

    def test_the_permission_works_only_on_tracks_the_staff_member_may_view_and_change(self):
        ig = tracks._ig_student(approved=True).user
        adult = tracks._adult(approved=True).user
        school_resetter = staff_with(*SCHOOL_PERMS, RESET)
        self.assertEqual(self.reset(school_resetter, self.student).status_code, 200)
        self.assertEqual(self.reset(school_resetter, ig).status_code, 404)      # unseen track: like an unknown id
        self.assertEqual(self.reset(school_resetter, adult).status_code, 404)

        ig_resetter = staff_with(*IG_PERMS, RESET)
        self.assertEqual(self.reset(ig_resetter, ig).status_code, 200)
        self.assertEqual(self.reset(ig_resetter, self.student).status_code, 404)

    def test_track_access_without_the_permission_or_without_change_is_refused(self):
        ig = tracks._ig_student(approved=True).user
        self.assertEqual(self.reset(staff_with(*IG_PERMS), ig).status_code, 403)                       # no reset
        self.assertEqual(self.reset(staff_with('students.view_igstudent', RESET), ig).status_code, 403)  # no change
        ig.refresh_from_db()
        self.assertTrue(ig.check_password(STRONG_PASSWORD))
        self.assertFalse(ig.must_change_password)

    def test_the_profile_shows_the_action_only_when_allowed(self):
        def shown(viewer):
            return self.auth(viewer).get(f'/api/dashboard/student-profiles/{self.student.pk}/').data[
                'actions']['reset_password']
        self.assertTrue(shown(self.admin))
        self.assertTrue(shown(staff_with(*SCHOOL_PERMS, RESET)))
        self.assertFalse(shown(staff_with(*SCHOOL_PERMS)))
        self.assertTrue(shown(Factory.staff(roles=[ROLE_STUDENT_AFFAIRS])))
        self.assertFalse(shown(Factory.staff(roles=[ROLE_TEACHER])))

    def test_anonymous_and_students_are_refused(self):
        self.assertEqual(APIClient().post(url(self.student.pk), {'generate': True}, format='json').status_code, 401)
        other = Factory.school_student()
        self.assertEqual(self.reset(other, self.student).status_code, 403)

    def test_suspended_student_is_refused(self):
        self.student.is_suspended = True
        self.student.save(update_fields=['is_suspended'])
        self.assertEqual(self.reset(self.admin, self.student).status_code, 403)


class TargetTests(ResetBase):
    def test_staff_and_superusers_are_never_targets(self):
        boss = Factory.staff(superuser=True)
        self.assertEqual(self.reset(self.admin, boss).status_code, 404)           # not a student account
        self.assertEqual(self.reset(self.admin, Factory.staff(roles=[ROLE_TEACHER])).status_code, 404)
        # a student-typed account that is staff or superuser (should not exist; refused anyway)
        for flag in ('is_staff', 'is_superuser'):
            odd = Factory.school_student()
            setattr(odd, flag, True)
            odd.save(update_fields=[flag])
            self.assertEqual(self.reset(Factory.staff(superuser=True), odd).status_code, 403, flag)
            odd.refresh_from_db()
            self.assertTrue(odd.check_password(STRONG_PASSWORD))

    def test_parent_accounts_and_unknown_ids_are_not_found(self):
        parent = User.objects.create_user(phone_number=Factory.phone(), password=STRONG_PASSWORD, user_type='PARENT')
        self.assertEqual(self.reset(self.admin, parent).status_code, 404)
        self.assertEqual(self.auth(self.admin).post(url(999999), {'generate': True}, format='json').status_code, 404)


class GeneratedAndTypedTests(ResetBase):
    def test_generated_password_is_readable_works_once_and_is_not_cached(self):
        resp = self.reset(self.admin, self.student)
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(set(resp.data), {'temporary_password'})
        self.assertIn('no-store', resp['Cache-Control'])
        pw = resp.data['temporary_password']
        self.assertRegex(pw, r'^[a-hjkmnp-z2-9]{5}-[a-hjkmnp-z2-9]{5}$')
        self.assertTrue(re.search(r'\d', pw) and re.search(r'[a-z]', pw))
        self.student.refresh_from_db()
        self.assertTrue(self.student.check_password(pw))
        self.assertFalse(self.student.check_password(STRONG_PASSWORD))
        self.assertNotEqual(self.reset(self.admin, self.student).data['temporary_password'], pw)
        # never shown again: not in the profile, nor stored in plain text
        profile = self.auth(self.admin).get(f'/api/dashboard/student-profiles/{self.student.pk}/')
        self.assertNotIn(pw, profile.content.decode())
        self.assertNotIn(pw, User.objects.get(pk=self.student.pk).password)

    def test_typed_password_is_used_and_shown_once(self):
        resp = self.reset(self.admin, self.student, {'password': TYPED})
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.data, {'temporary_password': TYPED})
        self.assertIn('no-store', resp['Cache-Control'])
        self.student.refresh_from_db()
        self.assertTrue(self.student.check_password(TYPED))

    def test_typed_password_goes_through_the_validators(self):
        for bad in ('12345678', 'short1', 'password123', self.student.phone_number):
            resp = self.reset(self.admin, self.student, {'password': bad})
            self.assertEqual(resp.status_code, 400, bad)
            self.assertIn('password', resp.data)
            self.assertNotIn(bad, resp.content.decode())  # the error never echoes the password
        self.student.refresh_from_db()
        self.assertTrue(self.student.check_password(STRONG_PASSWORD))
        self.assertFalse(self.student.must_change_password)

    def test_body_must_choose_one_way(self):
        for body in ({}, {'generate': False}, {'generate': 'true'}, {'password': TYPED, 'generate': True},
                     {'password': ['x']}):
            self.assertEqual(self.reset(self.admin, self.student, body).status_code, 400, body)
        self.student.refresh_from_db()
        self.assertTrue(self.student.check_password(STRONG_PASSWORD))

    def test_the_legacy_profile_action_no_longer_resets(self):
        resp = self.auth(self.admin).post(f'/api/dashboard/student-profiles/{self.student.pk}/actions/',
                                          {'action': 'reset_password'}, format='json')
        self.assertEqual(resp.status_code, 400)
        self.student.refresh_from_db()
        self.assertTrue(self.student.check_password(STRONG_PASSWORD))


class AuditTests(ResetBase):
    def test_security_log_has_ids_only(self):
        with self.assertLogs('security', level='INFO') as logs:
            pw = self.reset(self.admin, self.student).data['temporary_password']
        line = next(x for x in logs.output if 'event=student_password_reset' in x)
        self.assertIn(f'user_id={self.student.pk}', line)
        self.assertIn(f'by={self.admin.pk}', line)
        self.assertIn('mode=generated', line)
        self.assertNotIn(pw, '\n'.join(logs.output))
        self.assertNotIn(self.student.phone_number, '\n'.join(logs.output))

    def test_plain_password_absent_from_every_log_typed_valid_or_not(self):
        with CaptureAllLogs() as cap:
            self.reset(self.admin, self.student, {'password': '12345678'})
            self.reset(self.admin, self.student, {'password': TYPED})
            self.reset(Factory.staff(roles=[ROLE_TEACHER]), self.student, {'password': 'Other-Fixture-Pass-7'})
        self.assertIn('event=student_password_reset', cap.text)
        self.assertIn('mode=typed', cap.text)
        for secret in (TYPED, '12345678', 'Other-Fixture-Pass-7'):
            self.assertNotIn(secret, cap.text)


class SessionsAndMustChangeTests(ResetBase):
    def login(self, password=STRONG_PASSWORD):
        return APIClient().post(LOGIN, {'phone_number': self.student.phone_number, 'password': password},
                                format='json')

    def test_every_refresh_token_is_blacklisted(self):
        sessions = [self.login().data['refresh'] for _ in range(2)]
        self.assertEqual(OutstandingToken.objects.filter(user=self.student).count(), 2)
        self.assertEqual(self.reset(self.admin, self.student).status_code, 200)
        self.assertEqual(BlacklistedToken.objects.filter(token__user=self.student).count(), 2)
        for refresh in sessions:
            self.assertEqual(APIClient().post(REFRESH, {'refresh': refresh}, format='json').status_code, 401)

    def test_must_change_is_set_by_the_reset_and_cleared_by_a_change(self):
        first = self.login()
        self.assertIs(first.data['must_change_password'], False)
        pw = self.reset(self.admin, self.student).data['temporary_password']
        self.student.refresh_from_db()
        self.assertTrue(self.student.must_change_password)

        login = self.login(pw)
        self.assertEqual(login.status_code, 200)
        self.assertIs(login.data['must_change_password'], True)
        c = APIClient()
        c.credentials(HTTP_AUTHORIZATION=f"Bearer {login.data['access']}")
        self.assertIs(c.get('/api/auth/me/').data['must_change_password'], True)

        changed = c.post('/api/auth/change-password/', {'current_password': pw, 'new_password': 'N3w-Fixture-Pass!',
                                                        'confirm_password': 'N3w-Fixture-Pass!'}, format='json')
        self.assertEqual(changed.status_code, 200, changed.content)
        self.student.refresh_from_db()
        self.assertFalse(self.student.must_change_password)
        again = self.login('N3w-Fixture-Pass!')
        self.assertIs(again.data['must_change_password'], False)


class RateLimitTests(ResetBase):
    def test_per_student_limit(self):
        for _ in range(5):  # default THROTTLE_STUDENT_PASSWORD_RESET_STUDENT = 5/hour
            self.assertEqual(self.reset(self.admin, self.student).status_code, 200)
        other_admin = Factory.staff(roles=[ROLE_ADMINISTRATOR])
        resp = self.reset(other_admin, self.student)
        self.assertEqual(resp.status_code, 429)  # whoever resets it
        self.assertIn('Retry-After', resp)
        self.assertEqual(self.reset(other_admin, Factory.school_student()).status_code, 200)  # other students: fine

    def test_per_staff_limit(self):
        with mock.patch.object(StudentPasswordResetStaffThrottle, 'THROTTLE_RATES',
                               {'student_password_reset_staff': '2/hour'}):
            students = [Factory.school_student() for _ in range(3)]
            self.assertEqual(self.reset(self.admin, students[0]).status_code, 200)
            self.assertEqual(self.reset(self.admin, students[1]).status_code, 200)
            self.assertEqual(self.reset(self.admin, students[2]).status_code, 429)
            self.assertEqual(self.reset(Factory.staff(roles=[ROLE_ADMINISTRATOR]), students[2]).status_code, 200)

    def test_a_password_the_validators_reject_uses_no_reset(self):
        # owner's decision: a typo in a typed password must not cost the student (or the staff member) a reset
        with mock.patch.object(StudentPasswordResetStaffThrottle, 'THROTTLE_RATES',
                               {'student_password_reset_staff': '2/hour'}):
            for _ in range(8):
                resp = self.reset(self.admin, self.student, {'password': '123'})
                self.assertEqual(resp.status_code, 400)
            for _ in range(2):
                self.assertEqual(self.reset(self.admin, self.student).status_code, 200)

    def test_refused_attempts_do_not_use_up_a_students_budget(self):
        teacher = Factory.staff(roles=[ROLE_TEACHER])
        for _ in range(8):
            self.assertEqual(self.reset(teacher, self.student).status_code, 403)
        self.assertEqual(self.reset(self.admin, self.student).status_code, 200)
