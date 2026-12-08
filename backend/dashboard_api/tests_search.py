"""GET /api/dashboard/search/ — staff search across students, courses and orders (§23a).

Locks: a section is present only with its read permission (absent ≠ empty); each section searches the same base
queryset as its staff list page (so search never shows more than the list); matching; limits and counts; short
queries; who may call it; a bounded number of queries.
"""
from unittest import mock

from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group, Permission
from django.db import connection
from django.test.utils import CaptureQueriesContext

from core.testing import STRONG_PASSWORD, BaseAPITest, Factory, image_upload
from payments.models import Order
from settings_app.models import EnglishLevel
from students.models import AdultLearner, GeneralSecondaryStudent, IGStudent

from .views import DashboardCourseViewSet, DashboardOrderViewSet, DashboardStudentViewSet

URL = '/api/dashboard/search/'
User = get_user_model()
SECTIONS = ('students', 'courses', 'orders')


def staff_with(*perms):
    """A staff user whose only role grants exactly `perms` ('app.codename')."""
    user = Factory.staff()
    group = Group.objects.create(name=f'search-test-{user.pk}')
    for perm in perms:
        app, codename = perm.split('.')
        group.permissions.add(Permission.objects.get(content_type__app_label=app, codename=codename))
    user.groups.add(group)
    return User.objects.get(pk=user.pk)  # fresh: no cached permissions


def school(first='Ali', last='Hassan'):
    user = Factory.school_student()
    GeneralSecondaryStudent.objects.filter(user=user).update(first_name=first, last_name=last)
    return user


def ig(first='Omar', last='Saleh'):
    lk = Factory.lookups()
    phone = Factory.phone()
    user = User.objects.create_user(phone_number=phone, password=STRONG_PASSWORD, user_type='STUDENT',
                                    student_type='IG')
    IGStudent.objects.create(user=user, first_name=first, second_name='x', third_name='y', last_name=last, age=16,
                             nationality=lk['nationality'], whatsapp_number=phone,
                             birth_certificate=image_upload(), national_id_card=image_upload())
    return user


def adult(first='Mona', last='Fathy'):
    lk = Factory.lookups()
    level, _ = EnglishLevel.objects.get_or_create(name_ar='مبتدئ', defaults={'name_en': 'Beginner'})
    phone = Factory.phone()
    user = User.objects.create_user(phone_number=phone, password=STRONG_PASSWORD, user_type='STUDENT',
                                    student_type='ADULT')
    AdultLearner.objects.create(user=user, first_name=first, last_name=last, age=30, gender='F',
                                nationality=lk['nationality'], governorate=lk['governorate'], phone_number=phone,
                                preferred_contact_time=lk['slot'], preferred_contact_day='sun',
                                current_english_level=level, learning_goal='x')
    return user


def order(user, status='pending'):
    return Order.objects.create(user=user, status=status, total_amount='100')


class SearchTestBase(BaseAPITest):
    def search(self, user, q):
        return self.auth(user).get(URL, {'q': q})


class AccessTests(SearchTestBase):
    def test_anonymous_is_401(self):
        self.assertEqual(self.client.get(URL, {'q': 'ali'}).status_code, 401)

    def test_student_is_403(self):
        self.assertEqual(self.search(Factory.school_student(), 'ali').status_code, 403)

    def test_roleless_staff_is_403(self):
        self.assertEqual(self.search(Factory.staff(), 'ali').status_code, 403)

    def test_superuser_sees_every_section(self):
        data = self.search(Factory.staff(superuser=True), 'zz').data
        for name in SECTIONS:
            self.assertEqual(data[name], {'count': 0, 'items': []}, name)

    def test_sections_follow_permissions(self):
        cases = {
            ('students.view_generalsecondarystudent',): {'students'},
            ('students.view_igstudent',): {'students'},
            ('students.view_adultlearner',): {'students'},
            ('courses.view_course',): {'courses'},
            ('payments.view_order',): {'orders'},
            ('payments.view_order', 'courses.view_course'): {'orders', 'courses'},
            ('students.view_studentnote',): set(),  # a role with none of the three: every section absent
        }
        for perms, expected in cases.items():
            data = self.search(staff_with(*perms), 'ali').data
            self.assertEqual({s for s in SECTIONS if s in data}, expected, perms)

    def test_real_roles(self):
        # Teacher: courses only. Sales: school students, courses, orders. Student Affairs: students only.
        expect = {'Teacher': {'courses'}, 'Sales': {'students', 'courses', 'orders'},
                  'Student Affairs': {'students'}, 'Content Manager': {'courses'}}
        for role, sections in expect.items():
            data = self.search(Factory.staff(roles=[role]), 'ali').data
            self.assertEqual({s for s in SECTIONS if s in data}, sections, role)


class StudentTrackScopingTests(SearchTestBase):
    def setUp(self):
        super().setUp()
        self.s, self.i, self.a = school('Kareem', 'Nabil'), ig('Kareem', 'Adel'), adult('Kareem', 'Samir')

    def ids(self, user):
        return {r['id'] for r in self.search(user, 'kareem').data['students']['items']}

    def test_each_track_needs_its_own_permission(self):
        self.assertEqual(self.ids(staff_with('students.view_generalsecondarystudent')), {self.s.pk})
        self.assertEqual(self.ids(staff_with('students.view_igstudent')), {self.i.pk})
        self.assertEqual(self.ids(staff_with('students.view_adultlearner')), {self.a.pk})
        self.assertEqual(self.ids(Factory.staff(superuser=True)), {self.s.pk, self.i.pk, self.a.pk})

    def test_count_is_per_allowed_tracks(self):
        data = self.search(staff_with('students.view_igstudent', 'students.view_adultlearner'), 'kareem').data
        self.assertEqual(data['students']['count'], 2)

    def test_sales_cannot_find_ig_or_adult_students(self):
        self.assertEqual(self.ids(Factory.staff(roles=['Sales'])), {self.s.pk})


class ListParityTests(SearchTestBase):
    """Search reads the list pages' own get_queryset(): whatever a list hides, search hides too."""

    def test_school_students_match_the_list_page(self):
        boss = Factory.staff(superuser=True)
        for n in range(3):
            school('Ziad', f'N{n}')
        listed = {r['user'] for r in self.auth(boss).get('/api/dashboard/students/', {'search': 'Ziad'}).data['results']}
        found = {r['id'] for r in self.search(boss, 'Ziad').data['students']['items']}
        self.assertEqual(len(listed), 3)
        self.assertEqual(found, listed)

    def _scoped(self, viewset, exclude):
        original = viewset.get_queryset

        def scoped(view):
            return original(view).exclude(pk__in=exclude)
        return mock.patch.object(viewset, 'get_queryset', scoped)

    def test_a_scoped_course_list_scopes_search(self):
        boss = Factory.staff(superuser=True)
        hidden, shown = Factory.course(title='Grammar A'), Factory.course(title='Grammar B')
        with self._scoped(DashboardCourseViewSet, [hidden.pk]):
            listed = {c['id'] for c in self.auth(boss).get('/api/dashboard/courses/').data}
            data = self.search(boss, 'grammar').data['courses']
        self.assertNotIn(hidden.pk, listed)
        self.assertEqual([c['id'] for c in data['items']], [shown.pk])
        self.assertEqual(data['count'], 1)

    def test_a_scoped_order_list_scopes_search(self):
        boss = Factory.staff(superuser=True)
        student = school('Hady', 'Ramy')
        hidden, shown = order(student), order(student)
        with self._scoped(DashboardOrderViewSet, [hidden.pk]):
            data = self.search(boss, 'hady').data['orders']
        self.assertEqual([o['id'] for o in data['items']], [shown.pk])
        self.assertEqual(data['count'], 1)

    def test_a_scoped_student_list_scopes_search(self):
        boss = Factory.staff(superuser=True)
        hidden, shown = school('Yara', 'One'), school('Yara', 'Two')
        hidden_profile = GeneralSecondaryStudent.objects.get(user=hidden).pk
        with self._scoped(DashboardStudentViewSet, [hidden_profile]):
            data = self.search(boss, 'yara').data['students']
        self.assertEqual([s['id'] for s in data['items']], [shown.pk])

    def test_list_filters_in_the_query_string_do_not_leak_in(self):
        boss = Factory.staff(superuser=True)
        o = order(school('Laila', 'Fouad'), status='paid')
        data = self.auth(boss).get(URL, {'q': 'laila', 'status': 'pending', 'search': 'nobody'}).data
        self.assertEqual([r['id'] for r in data['orders']['items']], [o.pk])
        self.assertEqual(data['students']['count'], 1)


class MatchingTests(SearchTestBase):
    def setUp(self):
        super().setUp()
        self.boss = Factory.staff(superuser=True)

    def test_student_by_first_last_and_both_name_parts(self):
        u = school('Tamer', 'Hosny')
        school('Tamer', 'Other')
        self.assertEqual(self.search(self.boss, 'tamer').data['students']['count'], 2)
        self.assertEqual(self.search(self.boss, 'hosny').data['students']['count'], 1)
        data = self.search(self.boss, 'Tamer Hosny').data['students']
        self.assertEqual([r['id'] for r in data['items']], [u.pk])

    def test_student_by_phone_in_any_format(self):
        u = school('Sara', 'Ali')
        local = u.phone_number  # 010xxxxxxxx
        for q in (local, local[3:], '+2' + local, '٠' + local[1:].translate(str.maketrans('0123456789', '٠١٢٣٤٥٦٧٨٩'))):
            ids = [r['id'] for r in self.search(self.boss, q).data['students']['items']]
            self.assertEqual(ids, [u.pk], q)

    def test_ig_and_adult_by_phone(self):
        i, a = ig(), adult()
        self.assertEqual([r['id'] for r in self.search(self.boss, i.phone_number).data['students']['items']], [i.pk])
        self.assertEqual([r['id'] for r in self.search(self.boss, a.phone_number).data['students']['items']], [a.pk])

    def test_student_item_shape(self):
        u = school('Nour', 'Said')
        item = self.search(self.boss, 'nour').data['students']['items'][0]
        profile = GeneralSecondaryStudent.objects.get(user=u)
        self.assertEqual(item, {'id': u.pk, 'profile_id': profile.pk, 'track': 'SCHOOL', 'title': 'Nour Said',
                                'subtitle': u.phone_number, 'path': f'/students/{u.pk}/profile'})

    def test_course_by_title_only(self):
        c = Factory.course(title='Advanced Writing')
        Factory.course(title='Other').__class__.objects.filter(title='Other').update(description='writing')
        data = self.search(self.boss, 'writ').data['courses']
        self.assertEqual(data['count'], 1)
        self.assertEqual(data['items'][0], {'id': c.pk, 'title': 'Advanced Writing', 'subtitle': None,
                                            'is_active': True, 'enrollment_count': 0, 'path': f'/courses/{c.pk}'})

    def test_order_by_reference_name_and_phone(self):
        u = school('Rami', 'Gad')
        o = order(u)
        other = order(school('Someone', 'Else'))
        for q in (o.reference, o.reference.lower(), 'rami', 'Rami Gad', u.phone_number, '+2' + u.phone_number):
            ids = [r['id'] for r in self.search(self.boss, q).data['orders']['items']]
            self.assertEqual(ids, [o.pk], q)
        self.assertNotIn(other.pk, [r['id'] for r in self.search(self.boss, 'rami').data['orders']['items']])

    def test_order_item_shape(self):
        u = school('Hala', 'Zaki')
        o = order(u)
        item = self.search(self.boss, 'hala').data['orders']['items'][0]
        self.assertEqual(item['title'], o.reference)
        self.assertEqual(item['subtitle'], f'Hala Zaki · {u.phone_number}')
        self.assertEqual(item['status'], 'pending')
        self.assertEqual(item['path'], '/orders')
        self.assertEqual(item['total_amount'], 100.0)

    def test_a_name_with_a_digit_is_not_a_phone_search(self):
        # review of #131: normalising 'Ali 5' used to leave '5', which matched nearly every phone
        school('Ali', 'Hassan')
        for _ in range(3):
            order(school('Other', 'Person'))
        self.assertEqual(self.search(self.boss, 'Ali 5').data['students']['count'], 0)
        self.assertEqual(self.search(self.boss, 'Other 1').data['orders']['count'], 0)

    def test_an_order_reference_is_not_read_as_a_phone(self):
        o = order(school('Rana', 'Adel'))
        for _ in range(3):
            order(school('More', 'Students'))
        ids = [r['id'] for r in self.search(self.boss, o.reference).data['orders']['items']]
        self.assertEqual(ids, [o.pk])

    def test_wildcards_are_literal(self):
        school('Ali', 'Hassan')
        Factory.course(title='Writing')
        for q in ('%%', '__', '%a%', '_l_'):
            data = self.search(self.boss, q).data
            self.assertEqual((data['students']['count'], data['courses']['count'], data['orders']['count']), (0, 0, 0), q)

    def test_only_the_first_words_count(self):
        u = school('Tamer', 'Hosny')
        # 5 words are used; the rest are ignored (each word adds a LIKE per name field)
        data = self.search(self.boss, 'Tamer Hosny Tamer Hosny Tamer nomatch nomatch').data['students']
        self.assertEqual([r['id'] for r in data['items']], [u.pk])

    def test_staff_accounts_are_not_students(self):
        staff = Factory.staff(roles=['Teacher'])
        self.assertEqual(self.search(self.boss, staff.phone_number).data['students']['count'], 0)


class LimitsTests(SearchTestBase):
    def setUp(self):
        super().setUp()
        self.boss = Factory.staff(superuser=True)

    def test_five_items_and_the_full_count(self):
        for n in range(4):
            school('Mazen', f'S{n}')
            ig('Mazen', f'I{n}')
            Factory.course(title=f'Mazen course {n}')
            Factory.course(title=f'Mazen extra {n}')
            order(school('Mazen', f'O{n}'))
        data = self.search(self.boss, 'mazen').data
        self.assertEqual(data['students']['count'], 12)  # 4 school + 4 IG + 4 order owners
        self.assertEqual(len(data['students']['items']), 5)
        self.assertEqual(data['courses']['count'], 8)
        self.assertEqual(len(data['courses']['items']), 5)
        self.assertEqual(data['orders']['count'], 4)
        self.assertEqual(len(data['orders']['items']), 4)

    def test_students_newest_first_across_tracks(self):
        first, second, third = school('Adam', 'A'), ig('Adam', 'B'), adult('Adam', 'C')
        ids = [r['id'] for r in self.search(self.boss, 'adam').data['students']['items']]
        self.assertEqual(ids, [third.pk, second.pk, first.pk])

    def test_short_query_returns_empty_sections_without_searching(self):
        school('A', 'B')
        for q in ('', ' ', 'a', '  a  '):
            with CaptureQueriesContext(connection) as ctx:
                resp = self.search(self.boss, q)
            self.assertEqual(resp.status_code, 200)
            for name in SECTIONS:
                self.assertEqual(resp.data[name], {'count': 0, 'items': []}, (q, name))
            self.assertFalse([x for x in ctx.captured_queries if 'student' in x['sql'].lower()], q)

    def test_short_query_still_hides_sections_without_access(self):
        data = self.search(staff_with('courses.view_course'), 'a').data
        self.assertEqual(set(data) & set(SECTIONS), {'courses'})

    def test_query_is_trimmed_and_capped(self):
        data = self.search(self.boss, '  ' + 'x' * 300 + '  ').data
        self.assertEqual(data['q'], 'x' * 100)


class QueryCountTests(SearchTestBase):
    def _count(self, user, q):
        self.search(user, 'warmup-')  # warm per-process caches (content types, permissions on a fresh user)
        with CaptureQueriesContext(connection) as ctx:
            resp = self.search(user, q)
        self.assertEqual(resp.status_code, 200)
        return len(ctx.captured_queries)

    def _seed(self, n):
        for k in range(n):
            u = school('Bassem', f'S{k}')
            ig('Bassem', f'I{k}')
            adult('Bassem', f'A{k}')
            Factory.course(title=f'Bassem {k}')
            order(u)

    def test_superuser_query_count_is_bounded_and_flat(self):
        boss = Factory.staff(superuser=True)
        self._seed(1)
        small = self._count(boss, 'bassem')
        self._seed(6)
        self.assertEqual(self._count(boss, 'bassem'), small)
        # 3 tracks × (count + rows) + courses (count + rows) + orders (count + rows) = 10 (force_authenticate: no auth query).
        self.assertLessEqual(small, 10, small)

    def test_role_query_count_is_bounded(self):
        self._seed(6)
        sales = self._count(Factory.staff(roles=['Sales']), 'bassem')
        self.assertLessEqual(sales, 8, sales)
