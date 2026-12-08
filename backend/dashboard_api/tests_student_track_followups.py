"""Follow-ups to the per-track pending-students rules (students/track_access.py).

(a) Opening one student by id (profile + its action panel) needs THAT student's track view permission;
    a forbidden track answers 404 like an unknown id. Exam reviewers / note keepers keep their access.
(b) The pending list uses the same definition as the overview / stats counts (pending_profiles()):
    rejected (inactive) and suspended students are in neither.
(c) The legacy PATCH /api/students/<track>/<pk>/approve/ refuses a student who is no longer pending.
"""
from django.contrib.auth import get_user_model
from rest_framework.test import APIClient

from core.testing import BaseAPITest, Factory
from payments.models import Enrollment
from students.models import GeneralSecondaryStudent
from students.services import approve_student, reject_student, suspend_student

from .tests_pending_tracks import OVERVIEW, PENDING, STATS, _adult, _ig_student, _staff_with

User = get_user_model()
NOT_PENDING = 'لا يمكنك تنفيذ هذا الإجراء على هذا الطالب.'


def _profile_url(user_id):
    return f'/api/dashboard/student-profiles/{user_id}/'


def _actions_url(user_id):
    return f'/api/dashboard/student-profiles/{user_id}/actions/'


class _Base(BaseAPITest):
    def setUp(self):
        super().setUp()
        self.school = GeneralSecondaryStudent.objects.get(user=Factory.school_student(approved=True))
        self.ig = _ig_student(approved=True)
        self.adult = _adult(approved=True)
        self.ids = {'SCHOOL': self.school.user_id, 'IG': self.ig.user_id, 'ADULT': self.adult.user_id}
        self.sales = Factory.staff(roles=['Sales'])
        self.ig_only = _staff_with('students.view_igstudent', 'students.change_igstudent', name='IG desk')
        self.boss = Factory.staff(superuser=True)

    def client_for(self, user):
        c = APIClient()
        c.force_authenticate(user=user)
        return c

    def profile_codes(self, user):
        c = self.client_for(user)
        return {track: c.get(_profile_url(uid)).status_code for track, uid in self.ids.items()}


class StudentProfileTrackTests(_Base):
    def test_sales_opens_school_only(self):
        self.assertEqual(self.profile_codes(self.sales), {'SCHOOL': 200, 'IG': 404, 'ADULT': 404})

    def test_ig_only_user_opens_ig_only(self):
        self.assertEqual(self.profile_codes(self.ig_only), {'SCHOOL': 404, 'IG': 200, 'ADULT': 404})

    def test_superuser_administrator_and_student_affairs_open_every_track(self):
        for user in (self.boss, Factory.staff(roles=['Administrator']), Factory.staff(roles=['Student Affairs'])):
            self.assertEqual(self.profile_codes(user), {'SCHOOL': 200, 'IG': 200, 'ADULT': 200})

    def test_exam_reviewers_and_note_keepers_keep_every_track(self):
        # Teacher / Content Manager reach students through exam review and notes, not a track permission.
        for role in ('Teacher', 'Content Manager'):
            self.assertEqual(self.profile_codes(Factory.staff(roles=[role])),
                             {'SCHOOL': 200, 'IG': 200, 'ADULT': 200}, role)

    def test_forbidden_track_is_indistinguishable_from_an_unknown_id(self):
        c = self.client_for(self.sales)
        forbidden = c.get(_profile_url(self.ig.user_id))
        unknown = c.get(_profile_url(999999))
        self.assertEqual((forbidden.status_code, forbidden.data), (unknown.status_code, unknown.data))
        self.assertNotIn('Iggy', str(forbidden.data))

    def test_actions_on_a_forbidden_track_are_404(self):
        # Sales holds payments.add_enrollment: before, it could grant an IG / adult learner a course by id.
        course = Factory.course()
        c = self.client_for(self.sales)
        for track in ('IG', 'ADULT'):
            resp = c.post(_actions_url(self.ids[track]), {'action': 'grant_course', 'course': course.pk},
                          format='json')
            self.assertEqual(resp.status_code, 404, track)
        self.assertFalse(Enrollment.objects.filter(course=course).exists())
        resp = c.post(_actions_url(self.ids['SCHOOL']), {'action': 'grant_course', 'course': course.pk},
                      format='json')
        self.assertEqual(resp.status_code, 200, resp.data)

    def test_ig_only_user_actions_follow_the_track(self):
        c = self.client_for(self.ig_only)
        self.assertEqual(c.post(_actions_url(self.ids['SCHOOL']), {'action': 'logout_all'},
                                format='json').status_code, 404)
        self.assertEqual(c.post(_actions_url(self.ids['ADULT']), {'action': 'logout_all'},
                                format='json').status_code, 404)
        self.assertEqual(c.post(_actions_url(self.ids['IG']), {'action': 'logout_all'},
                                format='json').status_code, 200)


class PendingListMatchesCountsTests(BaseAPITest):
    def setUp(self):
        super().setUp()
        self.waiting = GeneralSecondaryStudent.objects.get(user=Factory.school_student(approved=False))
        self.suspended = GeneralSecondaryStudent.objects.get(user=Factory.school_student(approved=False))
        self.rejected = GeneralSecondaryStudent.objects.get(user=Factory.school_student(approved=False))
        self.ig_inactive = _ig_student()
        self.boss = Factory.staff(superuser=True)
        suspend_student(self.suspended, self.boss)
        reject_student(self.rejected)
        self.ig_inactive.user.is_active = False
        self.ig_inactive.user.save(update_fields=['is_active'])

    def test_suspended_and_inactive_pending_students_are_in_neither_list_nor_counts(self):
        c = APIClient()
        c.force_authenticate(user=self.boss)
        listed = [r['id'] for r in c.get(PENDING).data]
        paged = [r['id'] for r in c.get(PENDING, {'page': 1}).data['results']]
        self.assertEqual(listed, [self.waiting.pk])
        self.assertEqual(paged, [self.waiting.pk])
        self.assertEqual(c.get(OVERVIEW).data['attention']['pending_students']['count'], 1)
        self.assertEqual(c.get(STATS).data['pending_students'], 1)


class LegacyApproveTests(BaseAPITest):
    def setUp(self):
        super().setUp()
        self.school = GeneralSecondaryStudent.objects.get(user=Factory.school_student(approved=False))
        self.ig = _ig_student()
        self.affairs = Factory.staff(roles=['Student Affairs'])
        self.auth(self.affairs)

    def approve(self, url):
        return self.client.patch(url)

    def test_approving_twice_refuses_the_second(self):
        url = f'/api/students/general/{self.school.pk}/approve/'
        self.assertEqual(self.approve(url).status_code, 200)
        self.school.refresh_from_db()
        first_at = self.school.approved_at
        resp = self.approve(url)
        self.assertEqual(resp.status_code, 403)
        self.assertEqual(str(resp.data['detail']), NOT_PENDING)
        self.school.refresh_from_db()
        self.assertEqual(self.school.approved_at, first_at)  # not re-stamped

    def test_rejected_student_is_refused_and_stays_inactive(self):
        reject_student(self.ig)
        resp = self.approve(f'/api/students/ig/{self.ig.pk}/approve/')
        self.assertEqual(resp.status_code, 403)
        self.assertEqual(str(resp.data['detail']), NOT_PENDING)
        self.ig.refresh_from_db()
        self.ig.user.refresh_from_db()
        self.assertFalse(self.ig.is_approved)
        self.assertFalse(self.ig.user.is_active)

    def test_suspended_student_is_refused(self):
        suspend_student(self.school, self.affairs)
        self.assertEqual(self.approve(f'/api/students/general/{self.school.pk}/approve/').status_code, 403)
        self.school.refresh_from_db()
        self.assertFalse(self.school.is_approved)

    def test_superuser_also_refused_on_an_approved_student(self):
        approve_student(self.ig, self.affairs)
        self.auth(Factory.staff(superuser=True))
        self.assertEqual(self.approve(f'/api/students/ig/{self.ig.pk}/approve/').status_code, 403)

    def test_pending_student_still_approves(self):
        self.assertEqual(self.approve(f'/api/students/ig/{self.ig.pk}/approve/').status_code, 200)
        self.ig.refresh_from_db()
        self.assertTrue(self.ig.is_approved)
