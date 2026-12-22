"""Signed sales totals (`edtech-sales-totals/1`, CP-5): the Django-owned payload, the internal endpoint and the
`reconcile_sales` command. Fixtures use fixed Cairo-month timestamps; the checks are counts only."""
import base64
import hashlib
import json
from datetime import datetime, timezone as tz
from decimal import Decimal
from io import StringIO

from django.contrib.contenttypes.models import ContentType
from django.core.management import call_command
from django.test import TestCase, override_settings

from core.models import DemoRecord
from core.testing import Factory
from payments import sales_totals
from payments.choices import ORDER_STATUS_CANCELLED, ORDER_STATUS_PAID, ORDER_STATUS_PENDING
from payments.models import Order, SaleEvent

SECRET = 's' * 48
HEADER = {'HTTP_X_INTERNAL_STATS_SECRET': SECRET}
URL = '/internal/sales-totals/'
PERIOD = '2026-11'
IN = datetime(2026, 11, 10, 9, 0, tzinfo=tz.utc)


def utc(*a):
    return datetime(*a, tzinfo=tz.utc)


class Base(TestCase):
    def setUp(self):
        self.student = Factory.school_student()

    def paid(self, amount, when=IN, status=ORDER_STATUS_PAID):
        order = Order.objects.create(user=self.student, payment_method='INSTAPAY', total_amount=Decimal(amount),
                                     status=status, paid_at=when)
        return order

    def reverse(self, order, when):
        order.status = ORDER_STATUS_CANCELLED
        order.save()
        SaleEvent.objects.filter(order=order, kind='reversed').update(occurred_at=when)

    def totals(self, period=PERIOD):
        return sales_totals.collect(period)

    def egp(self, period=PERIOD):
        (row,) = self.totals(period)['currencies']
        return row


class TotalsTests(Base):
    def test_per_currency_figures_and_exact_shape(self):
        self.paid('100.00')
        self.paid('50.51')
        data = self.totals()
        self.assertEqual(list(data), ['client', 'period', 'tz', 'generated_at', 'through_seq', 'outbox_since',
                                      'currencies', 'checks'])
        self.assertEqual((data['period'], data['tz'], data['through_seq']), (PERIOD, 'Africa/Cairo', 2))
        self.assertTrue(data['generated_at'].endswith('Z') and data['outbox_since'].endswith('Z'))
        (row,) = data['currencies']
        self.assertEqual(row, {'currency': 'EGP', 'exponent': 2,
                               'events': {'paid_count': 2, 'paid_minor': 15051, 'reversed_count': 0,
                                          'reversed_minor': 0},
                               'orders': {'paid_count': 2, 'paid_minor': 15051}})
        self.assertEqual(data['checks'], {'paid_without_event': 0, 'event_without_paid_order': 0,
                                          'amount_mismatch': 0, 'unsequenced': 0, 'undelivered': 2,
                                          'oldest_undelivered_age_s': data['checks']['oldest_undelivered_age_s']})

    def test_no_sales_at_all(self):
        data = self.totals()
        self.assertEqual((data['through_seq'], data['outbox_since'], data['currencies']), (0, None, []))

    def test_paid_then_reversed_counts_the_reversal_in_its_own_month(self):
        order = self.paid('200.00')
        self.reverse(order, utc(2026, 12, 3, 9))
        nov, dec = self.egp('2026-11'), self.egp('2026-12')
        self.assertEqual(nov['events'], {'paid_count': 1, 'paid_minor': 20000, 'reversed_count': 0,
                                         'reversed_minor': 0})
        self.assertEqual(dec['events'], {'paid_count': 0, 'paid_minor': 0, 'reversed_count': 1,
                                         'reversed_minor': 20000})
        self.assertEqual(nov['orders']['paid_count'], 0)  # no longer PAID
        self.assertEqual(self.totals('2026-11')['checks']['event_without_paid_order'], 0)  # reversed afterwards

    def test_month_bounds_are_cairo_not_utc(self):
        # Cairo is UTC+2 in winter: 22:30 UTC on 30 Nov is already 1 Dec in Cairo; 21:59 is not
        self.paid('10', utc(2026, 11, 30, 21, 59))
        self.paid('20', utc(2026, 11, 30, 22, 0))
        self.assertEqual(self.egp('2026-11')['events']['paid_minor'], 1000)
        self.assertEqual(self.egp('2026-12')['events']['paid_minor'], 2000)
        start, end = sales_totals.month_bounds('2026-06')  # DST: UTC+3 in summer
        self.assertEqual((start, end), (utc(2026, 5, 31, 21), utc(2026, 6, 30, 21)))

    def test_demo_records_are_excluded(self):
        order = self.paid('100')
        DemoRecord.objects.create(content_type=ContentType.objects.get_for_model(Order), object_id=order.pk)
        self.assertEqual(self.totals()['currencies'][0]['orders']['paid_count'], 0)  # events side still counts rows
        with SaleEvent.not_recorded():
            demo = self.paid('999')  # what seed_demo does: no event
        DemoRecord.objects.create(content_type=ContentType.objects.get_for_model(Order), object_id=demo.pk)
        data = self.totals()
        self.assertEqual(data['checks']['paid_without_event'], 0)
        self.assertEqual(data['currencies'][0]['orders']['paid_minor'], 0)

    def test_an_order_paid_before_the_outbox_is_excluded(self):
        with SaleEvent.not_recorded():
            self.paid('300', utc(2026, 11, 2, 9))  # paid long before the first event, no event
        self.paid('100', utc(2026, 11, 20, 9))
        SaleEvent.objects.update(created_at=utc(2026, 11, 15))  # the outbox started on 15 Nov
        data = self.totals()
        self.assertEqual(data['checks']['paid_without_event'], 0)
        self.assertEqual(data['currencies'][0]['orders'], {'paid_count': 1, 'paid_minor': 10000})
        self.assertEqual(data['outbox_since'], '2026-11-15T00:00:00Z')

    def test_a_paid_order_after_the_outbox_without_event_is_check_a(self):
        self.paid('100', utc(2026, 11, 20, 9))
        SaleEvent.objects.update(created_at=utc(2026, 11, 15))
        with SaleEvent.not_recorded():
            self.paid('70', utc(2026, 11, 25, 9))  # paid after the outbox started, but it has no event
        data = self.totals()
        self.assertEqual(data['checks']['paid_without_event'], 1)
        self.assertEqual(data['currencies'][0]['orders']['paid_count'], 2)

    def test_amount_mismatch_is_counted(self):
        order = self.paid('100')
        Order.objects.filter(pk=order.pk).update(total_amount=Decimal('120'))  # an edit after PAID (G3)
        data = self.totals()
        self.assertEqual(data['checks']['amount_mismatch'], 1)
        self.assertEqual((data['currencies'][0]['events']['paid_minor'], data['currencies'][0]['orders']['paid_minor']),
                         (10000, 12000))

    def test_event_without_a_paid_order_is_check_b(self):
        order = self.paid('100')
        Order.objects.filter(pk=order.pk).update(status=ORDER_STATUS_PENDING)  # left PAID without an event
        self.assertEqual(self.totals()['checks']['event_without_paid_order'], 1)
        order.delete()  # the order is gone: still B
        self.assertEqual(self.totals()['checks']['event_without_paid_order'], 1)

    def test_unsequenced_and_undelivered_age(self):
        self.paid('10')
        self.assertEqual(self.totals()['checks']['unsequenced'], 0)  # numbered first (the snapshot rule)
        SaleEvent.objects.update(created_at=utc(2020, 1, 1))
        self.assertGreater(self.totals()['checks']['oldest_undelivered_age_s'], 10 ** 7)
        SaleEvent.objects.update(delivered_at=utc(2020, 1, 2))
        self.assertEqual(self.totals()['checks']['oldest_undelivered_age_s'], 0)

    def test_a_missing_paid_at_falls_back_to_the_event_then_created_at(self):
        order = self.paid('10', None)
        Order.objects.filter(pk=order.pk).update(paid_at=None)
        SaleEvent.objects.filter(order=order).update(occurred_at=utc(2026, 11, 12, 9))
        self.assertEqual(self.egp()['orders']['paid_count'], 1)

    def test_no_personal_data_or_order_reference(self):
        order = self.paid('10')
        text = json.dumps(self.totals())
        for secret in (order.reference, str(self.student.phone_number), 'order_ref'):
            self.assertNotIn(secret, text)

    def test_minor_units_round_half_up(self):
        self.assertEqual([sales_totals._minor(x) for x in ('0.005', '1.004', '1.005', '2.675', Decimal('10'))],
                         [1, 100, 101, 268, 1000])

    def test_bad_periods(self):
        for bad in ('', '2026-13', '2026-1', '26-11', '2026-11-01', 'x'):
            with self.assertRaises(sales_totals.BadPeriod):
                sales_totals.collect(bad)


@override_settings(INTERNAL_STATS_SECRET=SECRET)
class EndpointTests(Base):
    def test_refusals_are_all_404(self):
        for response in (
            self.client.get(f'{URL}?period={PERIOD}'),
            self.client.get(f'{URL}?period={PERIOD}', HTTP_X_INTERNAL_STATS_SECRET='x' * 48),
            self.client.get(f'{URL}?period={PERIOD}', HTTP_X_FORWARDED_FOR='203.0.113.9', **HEADER),
            self.client.get(f'{URL}?period={PERIOD}', HTTP_X_REAL_IP='203.0.113.9', **HEADER),
            self.client.post(f'{URL}?period={PERIOD}', '{}', content_type='application/json'),
        ):
            self.assertEqual(response.status_code, 404)
        with override_settings(INTERNAL_STATS_SECRET=''):
            self.assertEqual(self.client.get(f'{URL}?period={PERIOD}', HTTP_X_INTERNAL_STATS_SECRET='').status_code, 404)

    def test_answer_and_json_integers(self):
        self.paid('12.34')
        response = self.client.get(f'{URL}?period={PERIOD}', **HEADER)
        self.assertEqual(response.status_code, 200)
        self.assertLessEqual(len(response.content), 16 * 1024)
        data = json.loads(response.content, parse_float=lambda s: self.fail('float in the payload'))

        def walk(node):
            if isinstance(node, dict):
                for v in node.values():
                    walk(v)
            elif isinstance(node, list):
                for v in node:
                    walk(v)
            else:
                self.assertIsNot(node, True)
                self.assertIsNot(node, False)
        walk(data)
        self.assertEqual(data['currencies'][0]['events']['paid_minor'], 1234)
        self.assertEqual(self.client.get(f'{URL}?period=2026-99', **HEADER).status_code, 400)
        self.assertEqual(self.client.get(URL, **HEADER).status_code, 400)
        self.assertEqual(self.client.post(URL, '{}', content_type='application/json', **HEADER).status_code, 405)

    def test_the_maximum_body_is_far_below_16_kb(self):
        row = {'currency': 'EGP', 'exponent': 2, 'events': {'paid_count': 10 ** 9, 'paid_minor': 10 ** 13,
                                                           'reversed_count': 10 ** 9, 'reversed_minor': 10 ** 13},
               'orders': {'paid_count': 10 ** 9, 'paid_minor': 10 ** 13}}
        payload = {'schema': 'x' * 21, 'server': 'u' * 36, 'client': 'c' * 64, 'stream': 's' * 64,
                   'currencies': [row] * 5, 'extra': 'y' * 800}
        self.assertLess(len(base64.urlsafe_b64encode(json.dumps(payload).encode())) + 400, 16 * 1024)


class CommandTests(Base):
    def run_command(self, *args):
        out = StringIO()
        try:
            call_command('reconcile_sales', *args, stdout=out)
            return 0, out.getvalue()
        except SystemExit as exc:
            return exc.code, out.getvalue()

    def test_clean_month_prints_the_numbers_and_exits_zero(self):
        self.paid('100')
        code, text = self.run_command('--period', PERIOD)
        self.assertEqual(code, 0)
        self.assertIn('EGP', text)
        self.assertIn('10000', text)
        self.assertNotIn('RED', text)

    def test_json_matches_the_endpoint_numbers(self):
        self.paid('100')
        code, text = self.run_command('--period', PERIOD, '--json')
        data = json.loads(text)
        self.assertEqual(data['currencies'], self.totals()['currencies'])

    def test_a_mismatch_exits_one(self):
        order = self.paid('100')
        Order.objects.filter(pk=order.pk).update(total_amount=Decimal('5'))
        code, text = self.run_command('--period', PERIOD)
        self.assertEqual(code, 1)
        self.assertIn('RED', text)
        self.assertNotIn(order.reference, text)
