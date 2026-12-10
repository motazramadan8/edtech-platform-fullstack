"""Staff home, "sales this month" (owner's demo feedback C): the card leads with the month's paid sales total.

The total is the overview's `today.revenue_month`, the same number as the revenue KPI (`kpis.revenue_month.value`):
the sum of `total_amount` over orders with status PAID and `paid_at` in the current Cairo month. Unpaid (pending),
cancelled and other months' orders are left out. With the online_sales module OFF no sales key is sent at all.
"""
from datetime import timedelta
from decimal import Decimal

from django.utils import timezone

from core.testing import BaseAPITest, Factory, pin_clock_to_noon
from interactive.testing import features
from payments.choices import ORDER_STATUS_CANCELLED, ORDER_STATUS_PAID, ORDER_STATUS_PENDING
from payments.models import Order

ON, OFF = features('online_sales'), features()
URL = '/api/dashboard/overview/'


class HomeSalesTotalTests(BaseAPITest):
    def setUp(self):
        # "this month" is decided at request time: a run crossing the month's last midnight would count none
        pin_clock_to_noon(self)
        super().setUp()
        self.admin = Factory.staff(superuser=True)
        student = Factory.school_student()
        today = timezone.localdate()   # Africa/Cairo
        month_start = timezone.make_aware(timezone.datetime.combine(today.replace(day=1), timezone.datetime.min.time()))
        self.assertEqual(str(timezone.get_current_timezone()), 'Africa/Cairo')

        def order(amount, status, paid_at):
            return Order.objects.create(user=student, payment_method='INSTAPAY', total_amount=Decimal(amount),
                                        status=status, paid_at=paid_at)

        # counted: paid this Cairo month (the first minute of the month included)
        order('1000.00', ORDER_STATUS_PAID, month_start + timedelta(minutes=1))
        order('250.50', ORDER_STATUS_PAID, timezone.now())
        # not counted
        order('5000.00', ORDER_STATUS_PAID, month_start - timedelta(minutes=1))   # paid last month (Cairo)
        order('700.00', ORDER_STATUS_PENDING, None)                              # unpaid
        order('900.00', ORDER_STATUS_CANCELLED, timezone.now())                   # cancelled

    def test_total_is_the_months_paid_orders_only(self):
        with ON:
            data = self.auth(self.admin).get(URL).data
        self.assertEqual(data['today']['revenue_month'], 1250.5)
        self.assertEqual(data['today']['paid_orders_month'], 2)
        # the same number the revenue KPI shows (one definition, reused by the card)
        self.assertEqual(data['kpis']['revenue_month']['value'], data['today']['revenue_month'])
        self.assertEqual(data['kpis']['paid_orders_month']['value'], 2)
        # pending activation stays its own figure: the unpaid order
        self.assertEqual(data['attention']['pending_orders']['count'], 1)
        self.assertEqual(data['attention']['pending_orders']['amount'], 700.0)

    def test_off_sends_no_sales(self):
        with OFF:
            data = self.auth(self.admin).get(URL).data
        for key in ('revenue_month', 'paid_orders_month'):
            self.assertNotIn(key, data['today'])
            self.assertNotIn(key, data.get('kpis', {}))
        self.assertNotIn('pending_orders', data['attention'])
        self.assertFalse([f for f in data['feed'] if f['type'].startswith('order_')])
