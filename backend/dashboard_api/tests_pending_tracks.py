"""Pending students are listed / counted / decided per track: each track needs its own view permission.

Before this, /api/dashboard/pending-students/ listed school, IG and adult learners to anyone holding only
students.view_generalsecondarystudent (the Sales role), and the overview / stats counts did the same.
"""
from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group, Permission
from rest_framework.test import APIClient

from core.testing import STRONG_PASSWORD, BaseAPITest, Factory, image_upload
from settings_app.models import EnglishLevel
from students.models import AdultLearner, GeneralSecondaryStudent, IGStudent

User = get_user_model()
PENDING = '/api/dashboard/pending-students/'
OVERVIEW = '/api/dashboard/overview/'
STATS = '/api/dashboard/stats/'


def _ig_student(approved=False):
    lk = Factory.lookups()
    phone = Factory.phone()
    user = User.objects.create_user(phone_number=phone, password=STRONG_PASSWORD, user_type='STUDENT',
                                    student_type='IG')
    return IGStudent.objects.create(
        user=user, first_name='Iggy', second_name='M', third_name='A', last_name='Ig', age=16,
        nationality=lk['nationality'], whatsapp_number=phone, birth_certificate=image_upload(),
        national_id_card=image_upload(), is_approved=approved)


def _adult(approved=False):
    lk = Factory.lookups()
    level, _ = EnglishLevel.objects.get_or_create(name_ar='مبتدئ', defaults={'name_en': 'Beginner'})
    phone = Factory.phone()
    user = User.objects.create_user(phone_number=phone, password=STRONG_PASSWORD, user_type='STUDENT',
                                    student_type='ADULT')
    return AdultLearner.objects.create(
        user=user, first_name='Ada', last_name='Adult', age=30, gender='F', nationality=lk['nationality'],
        governorate=lk['governorate'], phone_number=phone, preferred_contact_time=lk['slot'],
        preferred_contact_day='sun', current_english_level=level, learning_goal='talk', is_approved=approved)


def _staff_with(*codes, name):
    """A staff user in a fresh group holding exactly these permissions."""
    group = Group.objects.create(name=name)
    for code in codes:
        app, codename = code.split('.')
        group.permissions.add(Permission.objects.get(content_type__app_label=app, codename=codename))
    user = Factory.staff()
    user.groups.add(group)
    return user


class PendingTracksTests(BaseAPITest):
    def setUp(self):
        super().setUp()
        self.school = GeneralSecondaryStudent.objects.get(user=Factory.school_student(approved=False))
        Factory.school_student(approved=True)
        self.ig = _ig_student()
        _ig_student(approved=True)
        self.adult = _adult()
        self.sales = Factory.staff(roles=['Sales'])
        self.ig_only = _staff_with('students.view_igstudent', 'students.change_igstudent', name='IG desk')
        self.boss = Factory.staff(superuser=True)

    def client_for(self, user):
        c = APIClient()
        c.force_authenticate(user=user)
        return c

    def tracks_listed(self, user, **params):
        resp = self.client_for(user).get(PENDING, params)
        self.assertEqual(resp.status_code, 200, resp.data)
        rows = resp.data['results'] if isinstance(resp.data, dict) else resp.data
        return sorted(r['track'] for r in rows)

    # ── the list ──────────────────────────────────────────────────────────
    def test_sales_role_sees_school_pending_only(self):
        self.assertEqual(self.tracks_listed(self.sales), ['SCHOOL'])
        self.assertEqual(self.tracks_listed(self.sales, page=1), ['SCHOOL'])
        self.assertEqual(self.tracks_listed(self.sales, tracks='IG,ADULT'), [])  # asking for them does not help

    def test_group_with_only_the_school_view_permission_sees_school_only(self):
        user = _staff_with('students.view_generalsecondarystudent', name='School viewers')
        self.assertEqual(self.tracks_listed(user), ['SCHOOL'])

    def test_ig_only_user_may_call_it_and_sees_ig_only(self):
        self.assertEqual(self.tracks_listed(self.ig_only), ['IG'])

    def test_superuser_and_full_roles_see_every_track(self):
        for user in (self.boss, Factory.staff(roles=['Administrator']), Factory.staff(roles=['Student Affairs'])):
            self.assertEqual(self.tracks_listed(user), ['ADULT', 'IG', 'SCHOOL'])

    def test_roles_without_any_student_view_permission_are_refused(self):
        for role in ('Teacher', 'Content Manager'):
            self.assertEqual(self.client_for(Factory.staff(roles=[role])).get(PENDING).status_code, 403, role)

    # ── approve / reject ──────────────────────────────────────────────────
    def decide(self, user, track, pk, decision='approve'):
        return self.client_for(user).post(PENDING, {'track': track, 'id': pk, 'decision': decision}, format='json')

    def test_sales_cannot_decide_any_track(self):
        for track, pk in (('SCHOOL', self.school.pk), ('IG', self.ig.pk), ('ADULT', self.adult.pk)):
            self.assertEqual(self.decide(self.sales, track, pk).status_code, 403, track)
            self.assertEqual(self.decide(self.sales, track, pk, 'reject').status_code, 403, track)
        self.ig.refresh_from_db()
        self.assertFalse(self.ig.is_approved)

    def test_ig_only_user_decides_ig_but_not_other_tracks(self):
        self.assertEqual(self.decide(self.ig_only, 'SCHOOL', self.school.pk).status_code, 403)
        self.assertEqual(self.decide(self.ig_only, 'ADULT', self.adult.pk, 'reject').status_code, 403)
        self.assertEqual(self.decide(self.ig_only, 'IG', self.ig.pk).status_code, 200)
        self.ig.refresh_from_db()
        self.assertTrue(self.ig.is_approved)

    def test_change_without_view_cannot_decide(self):
        blind = _staff_with('students.view_generalsecondarystudent', 'students.change_igstudent', name='Blind IG')
        self.assertEqual(self.decide(blind, 'IG', self.ig.pk).status_code, 403)
        # the student-profile action and the legacy track endpoint follow the same rule
        resp = self.client_for(blind).post(f'/api/dashboard/student-profiles/{self.ig.user_id}/actions/',
                                           {'action': 'approve'}, format='json')
        self.assertEqual(resp.status_code, 404)  # the IG profile itself is out of reach (track view needed)
        resp = self.client_for(_staff_with('students.change_igstudent', name='Blind IG 2')).patch(
            f'/api/students/ig/{self.ig.pk}/approve/')
        self.assertEqual(resp.status_code, 403)
        self.ig.refresh_from_db()
        self.assertFalse(self.ig.is_approved)

    def test_school_viewset_approve_needs_view_too(self):
        blind = _staff_with('students.change_generalsecondarystudent', name='Blind school')
        c = self.client_for(blind)
        self.assertEqual(c.post(f'/api/dashboard/students/{self.school.pk}/approve/').status_code, 403)
        self.assertEqual(c.post(f'/api/dashboard/students/{self.school.pk}/reject/').status_code, 403)

    def test_superuser_and_student_affairs_decide_every_track(self):
        affairs = Factory.staff(roles=['Student Affairs'])
        self.assertEqual(self.decide(affairs, 'IG', self.ig.pk).status_code, 200)
        self.assertEqual(self.decide(affairs, 'ADULT', self.adult.pk, 'reject').status_code, 200)
        self.assertEqual(self.decide(self.boss, 'SCHOOL', self.school.pk).status_code, 200)
        self.ig.refresh_from_db()
        self.adult.refresh_from_db()
        self.school.refresh_from_db()
        self.assertTrue(self.ig.is_approved)
        self.assertFalse(self.adult.user.is_active)
        self.assertTrue(self.school.is_approved)

    # ── counts match the list ─────────────────────────────────────────────
    def assert_counts_match_list(self, user):
        listed = len(self.tracks_listed(user))
        c = self.client_for(user)
        overview = c.get(OVERVIEW).data['attention']['pending_students']
        self.assertEqual(overview['count'], listed)
        self.assertEqual(sorted({i['track'] for i in overview['items']}), sorted(set(self.tracks_listed(user))))
        self.assertEqual(c.get(STATS).data['pending_students'], listed)
        return listed

    def test_counts_match_the_list_per_user(self):
        self.assertEqual(self.assert_counts_match_list(self.sales), 1)
        self.assertEqual(self.assert_counts_match_list(self.ig_only), 1)
        self.assertEqual(self.assert_counts_match_list(self.boss), 3)
        self.assertEqual(self.client_for(self.sales).get(STATS).data['total_students'], 2)  # school only
        self.assertEqual(self.client_for(self.boss).get(STATS).data['total_students'], 5)

    def test_no_track_permission_hides_the_counts(self):
        c = self.client_for(Factory.staff(roles=['Teacher']))
        self.assertNotIn('pending_students', c.get(OVERVIEW).data['attention'])
        self.assertNotIn('pending_students', c.get(STATS).data)
