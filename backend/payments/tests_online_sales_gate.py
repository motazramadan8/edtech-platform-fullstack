"""Flags PR 6: the online_sales module behind its key (docs/design/all-modules-behind-flags.md §2.1, §3.1, §8.1).

While `online_sales` is OFF: every cart, checkout and order route answers 404 before DRF (anonymous, student and
superuser alike), the admin pages of Order and Cart 404, and every endpoint that also carries order or cart data
leaves those keys out (never a 0 that would look like "no orders yet"). Enrollments are core: the student's own
list, the staff grant/revoke API and the Enrollment admin keep working. The server flag `cart` stays a sub-switch.
While ON, everything is as before.
"""
from django.urls import reverse

from core.feature_flags import flags
from core.testing import BaseAPITest, Factory
from interactive.testing import features
from payments.models import Cart, CartItem, Enrollment, Order, OrderItem

ON, OFF = features('online_sales'), features()


class _Sales(BaseAPITest):
    def setUp(self):
        super().setUp()
        self.course = Factory.course(price='300', title='Paid course')
        self.free = Factory.course(title='Free course')
        self.student = Factory.school_student()
        self.order = Order.objects.create(user=self.student, payment_method='INSTAPAY', total_amount=300)
        OrderItem.objects.create(order=self.order, course=self.course, title='Paid course', price=300)
        self.cart = Cart.objects.create(user=self.student)
        CartItem.objects.create(cart=self.cart, course=self.course)
        self.admin = Factory.staff(superuser=True)


class SalesRoutesTests(_Sales):
    def requests(self):
        o, c = self.order.pk, self.course.pk
        return [
            ('get', '/api/payments/cart/', None), ('post', '/api/payments/cart/items/', {'course_id': c}),
            ('delete', f'/api/payments/cart/items/{c}/', None), ('post', '/api/payments/cart/clear/', None),
            ('post', '/api/payments/checkout/', {'payment_method': 'INSTAPAY'}),
            ('get', '/api/payments/orders/', None), ('get', f'/api/payments/orders/{o}/', None),
            ('post', f'/api/payments/orders/{o}/proof/', {}),
            ('get', '/api/dashboard/orders/', None), ('get', f'/api/dashboard/orders/{o}/', None),
            ('get', '/api/dashboard/orders/summary/', None), ('post', f'/api/dashboard/orders/{o}/approve/', None),
        ]

    def test_off_every_sales_route_is_404_for_everyone(self):
        with OFF:
            for user in (None, self.student, self.admin):
                self.client.force_authenticate(user=user)
                for method, url, body in self.requests():
                    with self.subTest(user=user, url=url, method=method):
                        self.assertEqual(getattr(self.client, method)(url, body, format='json').status_code, 404)
        # nothing was changed behind the 404s: data is kept (§3.1)
        self.assertEqual(Order.objects.get(pk=self.order.pk).status, 'PENDING')
        self.assertEqual(CartItem.objects.filter(cart=self.cart).count(), 1)
        self.assertFalse(Enrollment.objects.exists())

    def test_off_a_bad_token_gets_404_too(self):
        # gated() answers before DRF authentication (§3.1): not 401.
        with OFF:
            r = self.client.get('/api/payments/orders/', HTTP_AUTHORIZATION='Bearer not-a-token')
        self.assertEqual(r.status_code, 404)

    def test_on_the_routes_answer_as_before(self):
        with ON:
            c = self.auth(self.student)
            self.assertEqual(c.get('/api/payments/cart/').data['item_count'], 1)
            self.assertEqual([o['id'] for o in c.get('/api/payments/orders/').data], [self.order.pk])
            self.assertEqual(c.get(f'/api/payments/orders/{self.order.pk}/').status_code, 200)
            a = self.auth(self.admin)
            self.assertEqual(a.get('/api/dashboard/orders/').status_code, 200)
            self.assertEqual(a.get('/api/dashboard/orders/summary/').status_code, 200)

    def test_off_admin_pages_of_order_and_cart_are_404_enrollment_stays(self):
        self.client.force_login(self.admin)
        for name, args in (('admin:payments_order_changelist', ()), ('admin:payments_order_change', (self.order.pk,)),
                           ('admin:payments_cart_changelist', ())):
            with self.subTest(name=name):
                with OFF:
                    self.assertEqual(self.client.get(reverse(name, args=args)).status_code, 404)
                with ON:
                    self.assertEqual(self.client.get(reverse(name, args=args)).status_code, 200)
        with OFF:
            self.assertEqual(self.client.get(reverse('admin:payments_enrollment_changelist')).status_code, 200)
            index = self.client.get(reverse('admin:index')).content.decode()
            self.assertNotIn(reverse('admin:payments_order_changelist'), index)
            self.assertIn(reverse('admin:payments_enrollment_changelist'), index)


class CartFlagIsASubSwitchTests(_Sales):
    """Design §2.3: the server flag `cart` can only turn things further off; it never opens a module the file
    does not name."""

    def test_flag_on_without_the_module_opens_nothing(self):
        c = self.auth(self.student)
        with OFF, flags(cart=True):
            self.assertEqual(c.get('/api/payments/cart/').status_code, 404)
            self.assertEqual(c.post('/api/payments/cart/items/', {'course_id': self.course.pk}, format='json')
                             .status_code, 404)

    def test_module_on_with_the_flag_off_is_buy_one_course_at_a_time_as_today(self):
        other = Factory.course(price='100', title='Other')
        c = self.auth(self.student)
        with ON, flags(cart=False):
            r = c.post('/api/payments/cart/items/', {'course_id': other.pk}, format='json')
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual([i['course']['id'] for i in r.data['items']], [other.pk])


class EnrollmentsAreCoreTests(_Sales):
    """Design §2.1: enrollment is access control, not sales."""

    def test_off_staff_grant_and_the_students_own_list_still_work(self):
        with OFF:
            a = self.auth(self.admin)
            r = a.post('/api/dashboard/enrollments/', {'phone': self.student.phone_number, 'course': self.course.pk},
                       format='json')
            self.assertEqual(r.status_code, 201, r.data)
            self.assertEqual(a.get('/api/dashboard/enrollments/').status_code, 200)
            mine = self.auth(self.student).get('/api/payments/enrollments/')
            self.assertEqual(mine.status_code, 200)
            self.assertEqual([e['course']['id'] for e in mine.data], [self.course.pk])
            # access granted by hand opens the course, as today
            detail = self.auth(self.student).get(f'/api/courses/{self.course.pk}/').data
            self.assertTrue(detail['has_access'])


class EnrollmentOrderLinkTests(_Sales):
    """Owner decision 2026-12-08 (#129 question 1): the order an enrollment came from is online_sales data; the
    staff enrollment API and the Enrollment admin leave it out while the module is OFF. The enrollment stays."""

    def setUp(self):
        super().setUp()
        self.enrollment = Enrollment.objects.create(user=self.student, course=self.course, source='PURCHASE',
                                                    order=self.order)

    def rows(self):
        data = self.auth(self.admin).get('/api/dashboard/enrollments/').data
        return data['results'] if isinstance(data, dict) else data

    def test_staff_api_leaves_the_order_out_while_off(self):
        with OFF:
            row = self.rows()[0]
            self.assertEqual(row['id'], self.enrollment.pk)
            self.assertNotIn('order', row)
        with ON:
            self.assertEqual(self.rows()[0]['order'], self.order.pk)

    def test_admin_leaves_the_order_out_while_off(self):
        self.client.force_login(self.admin)
        change = reverse('admin:payments_enrollment_change', args=(self.enrollment.pk,))
        with OFF:
            self.assertNotContains(self.client.get(reverse('admin:payments_enrollment_changelist')), 'column-order')
            page = self.client.get(change)
            self.assertEqual(page.status_code, 200)
            self.assertNotContains(page, 'name="order"')
        with ON:
            self.assertContains(self.client.get(reverse('admin:payments_enrollment_changelist')), 'column-order')
            self.assertContains(self.client.get(change), 'name="order"')


class CrossModuleReadsTests(_Sales):
    def test_course_list_and_detail_leave_in_cart_out(self):
        c = self.auth(self.student)
        with ON:
            rows = {r['id']: r for r in c.get('/api/courses/').data['results']}
            self.assertTrue(rows[self.course.pk]['in_cart'])
            self.assertTrue(c.get(f'/api/courses/{self.course.pk}/').data['in_cart'])
        with OFF:
            rows = {r['id']: r for r in c.get('/api/courses/').data['results']}
            self.assertEqual(set(rows), {self.course.pk, self.free.pk})   # the course stays visible (§8.1 row 3)
            for row in rows.values():
                self.assertNotIn('in_cart', row)
                self.assertIn('price', row)
                self.assertIn('has_access', row)
            detail = c.get(f'/api/courses/{self.course.pk}/').data
            self.assertNotIn('in_cart', detail)
            self.assertFalse(detail['has_access'])

    def test_staff_stats(self):
        c = self.auth(self.admin)
        with ON:
            data = c.get('/api/dashboard/stats/').data
            self.assertEqual(data['pending_orders'], 1)
            self.assertIn('total_revenue', data)
            self.assertIn('paid_orders', data)
        with OFF:
            data = c.get('/api/dashboard/stats/').data
            for key in ('pending_orders', 'total_revenue', 'paid_orders'):
                self.assertNotIn(key, data)
            self.assertIn('total_courses', data)

    def test_staff_overview(self):
        c = self.auth(self.admin)
        with ON:
            data = c.get('/api/dashboard/overview/').data
            self.assertEqual(data['attention']['pending_orders']['count'], 1)
            self.assertIn('revenue_month', data['today'])
            self.assertIn('paid_orders_month', data['today'])
            self.assertTrue([f for f in data['feed'] if f['type'].startswith('order_')])
        with OFF:
            data = c.get('/api/dashboard/overview/').data
            self.assertNotIn('pending_orders', data['attention'])
            self.assertNotIn('revenue_month', data['today'])
            self.assertNotIn('paid_orders_month', data['today'])
            self.assertFalse([f for f in data['feed'] if f['type'].startswith('order_')])
            self.assertNotIn(self.order.reference, str(data))
            self.assertIn('new_students', data['today'])   # the rest of the overview is core

    def test_staff_search_has_no_orders_section_while_off(self):
        """The staff search (§23a) reads orders through the orders viewset's queryset, past the route gate: its
        orders section follows online_sales itself."""
        c = self.auth(self.admin)
        url = f'/api/dashboard/search/?q={self.order.reference}'
        with ON:
            self.assertEqual(c.get(url).data['orders']['count'], 1)
        with OFF:
            data = c.get(url).data
            self.assertNotIn('orders', data)   # (the answer echoes q, so the reference itself is in it)
            self.assertIn('courses', data)   # the rest of the search is core
