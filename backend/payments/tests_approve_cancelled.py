"""Only an order that still waits can be approved (Order.approve): a cancelled one stays cancelled and grants nothing."""
from unittest import mock

from django.contrib.admin.sites import site
from django.contrib.messages.storage.fallback import FallbackStorage
from django.test import RequestFactory

from accounts.roles import ROLE_SALES
from core.testing import BaseAPITest, Factory
from payments.models import Enrollment, Order, OrderItem


class ApproveCancelledTests(BaseAPITest):
    def setUp(self):
        super().setUp()
        self.student = Factory.school_student()
        self.course = Factory.course(price='300')
        self.order = Order.objects.create(user=self.student, payment_method='INSTAPAY', total_amount=300)
        OrderItem.objects.create(order=self.order, course=self.course, title='C', price=300)
        self.sales = self.auth(Factory.staff(roles=[ROLE_SALES]))

    def act(self, name):
        return self.sales.post(f'/api/dashboard/orders/{self.order.pk}/{name}/')

    def state(self):
        self.order.refresh_from_db()
        return self.order.status, Enrollment.objects.filter(user=self.student, course=self.course).count()

    def test_a_cancelled_order_is_not_approved(self):
        self.assertEqual(self.act('cancel').status_code, 200)
        resp = self.act('approve')
        self.assertEqual((resp.status_code, resp.data['code']), (409, 'order_cancelled'))
        self.assertEqual(self.state(), ('CANCELLED', 0))
        self.assertIsNone(self.order.paid_at)

    def test_cancelled_after_the_order_was_read(self):
        from dashboard_api.views import DashboardOrderViewSet
        real = DashboardOrderViewSet.get_object

        def read_then_cancelled(view):
            order = real(view)
            Order.objects.filter(pk=order.pk).update(status='CANCELLED')
            return order
        with mock.patch.object(DashboardOrderViewSet, 'get_object', read_then_cancelled):
            self.assertEqual(self.act('approve').status_code, 409)
        self.assertEqual(self.state(), ('CANCELLED', 0))

    def test_approving_twice_stays_harmless_and_a_paid_order_is_not_cancelled(self):
        self.assertEqual([self.act('approve').status_code, self.act('approve').status_code], [200, 200])
        self.assertEqual(self.act('cancel').status_code, 400)
        self.assertEqual(self.state(), ('PAID', 1))

    def test_the_admin_action_skips_cancelled_orders(self):
        self.act('cancel')
        other = Order.objects.create(user=self.student, payment_method='INSTAPAY', total_amount=0)
        request = RequestFactory().post('/admin/')
        request.user, request.session = Factory.staff(superuser=True), {}
        request._messages = FallbackStorage(request)
        site._registry[Order].approve_orders(request, Order.objects.all())
        other.refresh_from_db()
        self.assertEqual((self.state(), other.status), (('CANCELLED', 0), 'PAID'))
        self.assertEqual(len(request._messages), 2)
