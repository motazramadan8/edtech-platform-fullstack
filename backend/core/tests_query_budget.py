"""Query budgets of the hot read endpoints, and an N+1 guard (readiness, scope item 7; docs/READINESS.md).

The data is the local demo academy (`seed_demo`, the same machinery the demo uses), seeded twice:
  * N:  the default layout, 46 students, 5 courses, 14 days of activity;
  * 3N: three times the students and the days of activity (so each student's results, notifications, sessions and
        progress also grow).
At both sizes `extras` adds what seed_demo does not scale, proportionally: courses with a unit, lectures and a quiz
in the student's licences and cart, units in the open course's tree, and (at 3N) two more children on the parent's
account. The N run is rolled back before the 3N run.
Each endpoint is called once per size, cold (the cache cleared), as the role that opens it, and its SQL queries
counted. Two checks:
  * BUDGETS: the count at N is at most the committed budget (a new query on a hot page fails CI: either remove
    it or raise the budget in the same PR, with the reason);
  * the count at 3N is at most the count at N plus GROWTH_SLACK: a query per row (an N+1) fails here.
"""
import os
from io import StringIO
from unittest import mock

from django.conf import settings
from django.core.cache import cache
from django.core.management import call_command
from django.db import connection, transaction
from django.test import TestCase, override_settings
from django.test.utils import CaptureQueriesContext
from django.urls import reverse
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import User
from core.management.commands import seed_demo as demo
from core.testing import Factory

PASSWORD = 'Budget-Test-Pw-3f9a'   # a test value only, never a demo password
FROZEN = timezone.localtime().replace(minute=0, second=0, microsecond=0)
NOW = FROZEN.isoformat()

# (key, role, URL name, URL kwargs as placeholders, query string). Route names as in core/seed_coverage_map.py.
ENDPOINTS = (
    # student app, the main demo student
    ('student dashboard', 'student', 'my-overview', {}, 'v=2'),
    ('student course list', 'student', 'course-list', {}, ''),
    ('student course tree', 'student', 'course-tree', {'pk': 'course'}, ''),
    ('student results', 'student', 'my-results', {}, 'page=1'),
    ('student notifications', 'student', 'notification-list', {}, ''),
    ('student cart', 'student', 'cart', {}, ''),
    ('student orders', 'student', 'order-list', {}, ''),
    ('student profile', 'student', 'auth-profile', {}, ''),
    ('student features-state', 'student', 'features', {}, ''),
    ('student status', 'student', 'service-status', {}, ''),
    # staff dashboard, an Administrator (a role, not the superuser: the permission checks run)
    ('staff overview', 'staff', 'dashboard-overview', {}, ''),
    ('staff dashboard stats', 'staff', 'dashboard-stats', {}, ''),
    ('staff students list', 'staff', 'dash-student-list', {}, 'page=1'),
    ('staff orders list', 'staff', 'dash-order-list', {}, 'page=1'),
    ('staff exams review queue', 'staff', 'dashboard-exam-review-students', {}, 'status=pending&page=1'),
    ('staff courses list', 'staff', 'dash-course-list', {}, ''),
    ('staff reports overview', 'staff', 'report-overview', {}, 'days=30'),
    ('staff reports at risk', 'staff', 'report-at-risk', {}, 'page=1'),
    ('staff reports courses', 'staff', 'report-courses', {}, 'days=30'),
    ('staff reports exams', 'staff', 'report-exams', {}, 'days=30'),
    ('staff reports integrity', 'staff', 'report-integrity', {}, 'days=30&page=1'),
    # parent portal, the main student's father
    ('parent dashboard', 'parent', 'parent-dashboard', {}, ''),
)

# The committed per-endpoint maximum at N: SQL queries of one cold request, the count measured on SQLite (PR of
# readiness item 7) plus 2 (PostgreSQL in CI, and data-dependent branches such as an empty prefetch). Raise a number
# only in the PR that adds the query, with the reason in docs/READINESS.md; lower it when a PR removes queries.
BUDGETS = {
    'student dashboard': 50,            # measured 48
    'student course list': 15,          # measured 13
    'student course tree': 13,          # measured 11
    'student results': 8,               # measured 6
    'student notifications': 4,         # measured 2
    'student cart': 5,                  # measured 3
    'student orders': 8,                # measured 6
    'student profile': 6,               # measured 4
    'student features-state': 2,        # measured 0
    'student status': 2,                # measured 0
    'staff overview': 79,               # measured 77
    'staff dashboard stats': 15,        # measured 13
    'staff students list': 4,           # measured 2
    'staff orders list': 20,            # measured 18
    'staff exams review queue': 5,      # measured 3
    'staff courses list': 8,            # measured 6
    'staff reports overview': 27,       # measured 25
    'staff reports at risk': 19,        # measured 17
    'staff reports courses': 15,        # measured 13
    'staff reports exams': 9,           # measured 7
    'staff reports integrity': 6,       # measured 4
    'parent dashboard': 21,             # measured 19
}
GROWTH_SLACK = 2   # 3N may cost at most this many queries more than N (a query per row fails)
# Known, bounded per-row costs (docs/READINESS.md): endpoint -> (extra rows at 3N, max queries per extra row)
PER_ROW = {
    'parent dashboard': (2, 18),   # learning_analytics + results + notes run once per child (a parent has 1-3)
}


def seed(scale):
    """seed_demo at `scale` times the default students and days. The parents' phones move to their own range (the
    default layout puts them right after the 46 students), so a bigger plan never collides with them."""
    plan = [(track, count * scale) for track, count in demo.STUDENT_PLAN]
    with mock.patch.multiple(demo, STUDENT_PLAN=plan, FATHER_BASE=6000, MOTHER_BASE=7000,
                             MAIN_PARENT=demo.phone(6001)), \
            mock.patch.dict(os.environ, {'DEMO_PASSWORD': PASSWORD}):
        call_command('seed_demo', '--days', str(14 * scale), '--now', NOW, stdout=StringIO(), stderr=StringIO())


def client_for(user):
    hosts = [h for h in settings.ALLOWED_HOSTS if h and h != '*' and not h.startswith('.')]
    client = APIClient(HTTP_HOST=hosts[0] if hosts else 'localhost')
    client.force_authenticate(user)
    return client


def users_and_refs():
    from courses.models import Course
    users = {
        'student': User.objects.get(phone_number=demo.MAIN_STUDENT),
        'staff': User.objects.get(phone_number=demo.STAFF[1][0]),   # the Administrator
        'parent': User.objects.get(phone_number=demo.phone(6001)),
    }
    return users, {'course': demo.Command.tracked(Course, title=demo.COURSES[0]['title']).pk}


def extras(scale, users, refs):
    """Rows seed_demo does not scale, `scale` times over."""
    from courses.models import Course
    from payments.models import Cart, CartItem, Enrollment
    from students.models import GeneralSecondaryStudent, ParentStudentLink
    student, main_course = users['student'], Course.objects.get(pk=refs['course'])
    cart, _ = Cart.objects.get_or_create(user=student)
    for i in range(4 * scale):
        course = Factory.course(price='100', title=f'Budget course {i}')
        unit = Factory.module(title=f'Budget unit {i}')
        Factory.place(unit, course=course)
        for j in range(3):
            Factory.place(Factory.lecture(title=f'Budget lecture {i}.{j}'), module=unit, order=j)
        quiz = Factory.assessment([(Factory.question(text=f'Budget Q {i}.{k}'), 1) for k in range(2)],
                                  title=f'Budget quiz {i}')
        Factory.place(quiz, module=unit, order=3)
        if i % 2:
            CartItem.objects.create(cart=cart, course=course)
        else:
            Enrollment.objects.create(user=student, course=course, source='ADMIN')
    for i in range(3 * scale):
        unit = Factory.module(title=f'Extra unit {i}')
        Factory.place(unit, course=main_course, order=100 + i)
        Factory.place(Factory.lecture(title=f'Extra lecture {i}'), module=unit)
    children = (GeneralSecondaryStudent.objects.exclude(user=student).filter(user__is_active=True, is_approved=True)
                .order_by('pk')[:scale - 1])
    for prof in children:
        ParentStudentLink.objects.get_or_create(parent=users['parent'], student=prof, relation='FATHER')


def measure(users, refs):
    """{endpoint: (status, queries)}: each endpoint once, cold, at the seed's "now" (timezone.now frozen), so
    weekday / "this week" / "today" branches cannot change a count with the date the suite runs."""
    with mock.patch('django.utils.timezone.now', return_value=FROZEN):
        return _measure(users, refs)


def _measure(users, refs):
    clients = {role: client_for(user) for role, user in users.items()}
    found = {}
    for key, role, name, kwargs, query in ENDPOINTS:
        url = reverse(name, kwargs={k: refs[v] for k, v in kwargs.items()}) + (f'?{query}' if query else '')
        cache.clear()
        connection.queries_log.clear()   # seeding fills the 9000-query log, and a full log counts 0 queries
        with CaptureQueriesContext(connection) as ctx:
            response = clients[role].get(url)
        found[key] = (response.status_code, len(ctx.captured_queries))
        if key == os.environ.get('BUDGET_DUMP'):   # debugging aid: BUDGET_DUMP='student cart' prints the SQL
            print(f'\n== {key}: {len(ctx.captured_queries)} queries')
            for q in ctx.captured_queries:
                print('  ', q['sql'][:240])
    return found


@override_settings(DEBUG=True)   # seed_demo refuses DEBUG=False
class QueryBudgetTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        with transaction.atomic():
            seed(1)
            users, refs = users_and_refs()
            extras(1, users, refs)
            cls.small = measure(users, refs)
            transaction.set_rollback(True)
        seed(3)
        users, refs = users_and_refs()
        extras(3, users, refs)
        cls.large = measure(users, refs)
        if os.environ.get('BUDGET_REPORT'):   # the table in docs/READINESS.md
            print('\n| Endpoint | URL name | Queries at N | Queries at 3N | Budget |\n|---|---|---|---|---|')
            for key, _role, name, *_ in ENDPOINTS:
                print(f'| {key} | `{name}` | {cls.small[key][1]} | {cls.large[key][1]} | {BUDGETS.get(key, "?")} |')

    def test_every_endpoint_answers(self):
        for size in (self.small, self.large):
            self.assertEqual({k: s for k, (s, _n) in size.items() if s != 200}, {})

    def test_the_budget_table_lists_every_endpoint(self):
        self.assertEqual(sorted(BUDGETS), sorted(k for k, *_ in ENDPOINTS))
        self.assertLessEqual(set(PER_ROW), set(BUDGETS))

    def test_query_counts_stay_within_budget(self):
        over = {k: f'{n} > {BUDGETS[k]}' for k, (_s, n) in self.small.items() if n > BUDGETS.get(k, 0)}
        self.assertEqual(over, {}, 'a hot endpoint runs more queries than its budget (BUDGETS in this file)')

    def test_query_counts_do_not_grow_with_the_data(self):
        grew = {}
        for key, (_s, n) in self.small.items():
            rows, per_row = PER_ROW.get(key, (0, 0))
            allowed = n + GROWTH_SLACK + rows * per_row
            if self.large[key][1] > allowed:
                grew[key] = f'{n} at N, {self.large[key][1]} at 3N (allowed {allowed})'
        self.assertEqual(grew, {}, 'queries grow with the rows: an N+1 (select_related / prefetch_related)')


class BatchedAccessTests(TestCase):
    """The N+1 fixes of this PR keep the answers: accessible_course_ids == has_course_access per course; the cart
    and the staff course list cost the same number of queries for 1 or 6 rows."""

    def test_accessible_course_ids_matches_has_course_access(self):
        """A table: every kind of user x every kind of course, given as a mixed list of instances and ids plus a
        course id that does not exist. The batch must answer exactly what has_course_access answers per course."""
        from django.contrib.auth.models import AnonymousUser

        from payments.access import accessible_course_ids, has_course_access
        from payments.models import Enrollment
        owner, other = Factory.school_student(), Factory.school_student()
        free = Factory.course(title='free, price 0')
        free_none = Factory.course(title='free, price None')
        free_none.price = None   # the column is NOT NULL; is_free also treats None as free (instance only)
        paid = Factory.course(price='100', title='paid')
        owned = Factory.course(price='100', title='paid + owned')
        hidden_owned = Factory.course(price='100', active=False, title='hidden + owned')
        hidden_free = Factory.course(active=False, title='hidden + free')
        for c in (owned, hidden_owned):
            Enrollment.objects.create(user=owner, course=c, source='ADMIN')
        for c in (paid, hidden_free):   # another user's licence never counts for `owner`
            Enrollment.objects.create(user=other, course=c, source='ADMIN')
        courses = [free, free_none, paid, owned, hidden_owned, hidden_free]
        mixed = [free, free_none.pk, paid, owned.pk, hidden_owned, hidden_free.pk, 999999]
        users = {
            'anonymous': AnonymousUser(),
            'student with own licences': owner,
            'student whose courses only others own': Factory.school_student(),
            'student with other licences': other,
            'superuser': Factory.staff(superuser=True),
            'staff with courses.view_course': Factory.staff(roles=('Teacher',)),
            'staff without courses.view_course': Factory.staff(roles=('Student Affairs',)),
            'staff with no dashboard role': Factory.staff(),
        }
        expected_owner = {free.pk, free_none.pk, owned.pk, hidden_owned.pk}
        for label, user in users.items():
            with self.subTest(user=label):
                for given in (courses, mixed):
                    expected = {(c.pk if hasattr(c, 'pk') else c) for c in given
                                if has_course_access(user, c)}
                    self.assertEqual(accessible_course_ids(user, given), expected)
        self.assertEqual(accessible_course_ids(owner, courses), expected_owner)
        self.assertEqual(accessible_course_ids(users['student whose courses only others own'], courses),
                         {free.pk, free_none.pk})
        self.assertEqual(accessible_course_ids(users['staff without courses.view_course'], mixed), set())
        self.assertEqual(accessible_course_ids(users['staff with no dashboard role'], mixed), set())
        self.assertEqual(accessible_course_ids(users['anonymous'], mixed), set())
        with CaptureQueriesContext(connection) as ctx:
            accessible_course_ids(users['superuser'], mixed)
        self.assertEqual(len(ctx.captured_queries), 0)   # the staff path reads no course row

    def _cart_queries(self, user, n):
        from payments.models import Cart, CartItem
        cart, _ = Cart.objects.get_or_create(user=user)
        for i in range(n):
            course = Factory.course(price='50', title=f'cart {n}.{i}')
            Factory.module(title='legacy', course=course)
            CartItem.objects.create(cart=cart, course=course)
        client = client_for(user)
        with CaptureQueriesContext(connection) as ctx:
            body = client.get(reverse('cart')).json()
        return len(ctx.captured_queries), body

    def test_cart_costs_the_same_for_one_or_six_items(self):
        one, body1 = self._cart_queries(Factory.school_student(), 1)
        six, body6 = self._cart_queries(Factory.school_student(), 6)
        self.assertEqual(one, six)
        self.assertEqual((body6['item_count'], body6['total']), (6, '300.00'))
        self.assertEqual(body6['items'][0]['course']['module_count'], 1)
        self.assertEqual(body1['item_count'], 1)

    def test_staff_course_list_costs_the_same_for_one_or_six_courses(self):
        admin = Factory.staff(superuser=True)
        client = client_for(admin)

        def add(i):
            course = Factory.course(title=f'list {i}')
            unit = Factory.module(title=f'u{i}')
            Factory.place(unit, course=course)
            Factory.place(Factory.lecture(title=f'l{i}'), module=unit)

        add(0)
        with CaptureQueriesContext(connection) as one:
            client.get(reverse('dash-course-list'))
        for i in range(1, 6):
            add(i)
        with CaptureQueriesContext(connection) as six:
            rows = client.get(reverse('dash-course-list')).json()
        self.assertEqual(len(one.captured_queries), len(six.captured_queries))
        rows = rows['results'] if isinstance(rows, dict) else rows
        self.assertEqual({(r['module_count'], r['lecture_count']) for r in rows}, {(1, 1)})
