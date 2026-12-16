"""Real-time sales events (Supervisor 16 Dec 11:40): the outbox written with the order's change, and the two internal
endpoints the reporting agent uses (GET the undelivered events, POST an ack by event id).

What must hold: an event exactly when an order goes into PAID or leaves it, in the same transaction (a rolled-back
change records nothing); one "paid" for a double approval; amounts as integers in minor units (Decimal, never float);
no personal data in what the agent gets; delivery tracked per row (never deleted); the endpoints as hidden as
/internal/stats/.
"""
import json
from unittest import mock
import uuid
from decimal import Decimal

from django.db import transaction
from django.conf import settings
from django.test import TestCase, override_settings
from django.utils import timezone

from core.testing import Factory
from payments.choices import ORDER_STATUS_CANCELLED, ORDER_STATUS_PAID, ORDER_STATUS_PENDING
from payments.models import Order, SaleEvent

SECRET = 's' * 48
HEADER = {'HTTP_X_INTERNAL_STATS_SECRET': SECRET}
LIST, ACK = '/internal/sales-events/', '/internal/sales-events/ack/'


class SaleEventOutboxTests(TestCase):
    def setUp(self):
        self.student = Factory.school_student()

    def order(self, amount='1250.50', status=ORDER_STATUS_PENDING):
        return Order.objects.create(user=self.student, payment_method='INSTAPAY', total_amount=Decimal(amount),
                                    status=status)

    def test_mark_paid_records_one_paid_event_with_minor_units(self):
        order = self.order()
        self.assertEqual(SaleEvent.objects.count(), 0)  # a pending order is no sale
        order.mark_paid()
        (event,) = SaleEvent.objects.all()
        self.assertEqual((event.kind, event.amount_minor, event.currency, event.order_status),
                         ('paid', 125050, 'EGP', ORDER_STATUS_PAID))
        self.assertEqual(event.occurred_at, Order.objects.get(pk=order.pk).paid_at)
        self.assertIsNone(event.delivered_at)

    def test_a_second_approval_records_nothing_more(self):
        order = self.order()
        order.mark_paid()
        Order.objects.get(pk=order.pk).mark_paid()  # already paid: mark_paid returns
        stale = Order.objects.get(pk=order.pk)
        stale.status = ORDER_STATUS_PAID  # a stale in-memory copy saved again (admin form): the stored status decides
        stale.save()
        self.assertEqual(SaleEvent.objects.filter(kind='paid').count(), 1)

    def test_an_admin_edit_into_paid_and_out_of_it(self):
        order = self.order('99.99')
        order.status = ORDER_STATUS_PAID  # the admin form's edit, not mark_paid
        order.save()
        order.status = ORDER_STATUS_CANCELLED
        order.save()
        self.assertEqual(list(SaleEvent.objects.values_list('kind', 'amount_minor', 'order_status')),
                         [('paid', 9999, ORDER_STATUS_PAID), ('reversed', 9999, ORDER_STATUS_CANCELLED)])

    def test_an_order_created_paid_records_a_paid_event(self):
        self.order('10', status=ORDER_STATUS_PAID)
        self.assertEqual(SaleEvent.objects.get().kind, 'paid')

    def test_other_saves_record_nothing(self):
        order = self.order()
        order.proof_note = 'changed'
        order.save()
        cancelled = self.order(status=ORDER_STATUS_CANCELLED)
        cancelled.status = ORDER_STATUS_PENDING
        cancelled.save()
        self.assertEqual(SaleEvent.objects.count(), 0)

    def test_a_rolled_back_change_records_nothing(self):
        order = self.order()
        try:
            with transaction.atomic():
                order.mark_paid()
                raise RuntimeError('boom')
        except RuntimeError:
            pass
        self.assertEqual(SaleEvent.objects.count(), 0)
        self.assertEqual(Order.objects.get(pk=order.pk).status, ORDER_STATUS_PENDING)


@override_settings(INTERNAL_STATS_SECRET=SECRET)
class SaleEventEndpointTests(TestCase):
    def setUp(self):
        student = Factory.school_student()
        self.orders = [Order.objects.create(user=student, payment_method='INSTAPAY', total_amount=Decimal('100'))
                       for _ in range(3)]
        for order in self.orders:
            order.mark_paid()

    def test_hidden_like_internal_stats(self):
        for response in (
            self.client.get(LIST),
            self.client.get(LIST, HTTP_X_INTERNAL_STATS_SECRET='x' * 48),
            self.client.get(LIST, HTTP_X_FORWARDED_FOR='203.0.113.9', **HEADER),
            self.client.post(ACK, '{}', content_type='application/json'),
        ):
            self.assertEqual(response.status_code, 404)
        with override_settings(INTERNAL_STATS_SECRET=''):
            self.assertEqual(self.client.get(LIST, HTTP_X_INTERNAL_STATS_SECRET='').status_code, 404)

    def test_list_gives_the_undelivered_events_oldest_first_without_personal_data(self):
        body = self.client.get(LIST, **HEADER).json()
        self.assertEqual(set(body), {'client', 'events'})
        self.assertEqual(body['client'], settings.CLIENT['SLUG'])  # the agent puts it in the signed payload
        events = body['events']
        self.assertEqual([e['order_ref'] for e in events], [o.reference for o in self.orders])
        self.assertEqual(set(events[0]), {'event_id', 'seq', 'order_ref', 'kind', 'amount_minor', 'currency',
                                          'exponent', 'occurred_at', 'order_status'})
        self.assertEqual((events[0]['amount_minor'], events[0]['exponent']), (10000, 2))
        self.assertTrue(events[0]['occurred_at'].endswith('Z'))
        body = json.dumps(events)
        student = self.orders[0].user
        self.assertNotIn(str(student.phone_number), body)
        self.assertNotIn(f'"{student.pk}"', body)

    def test_ack_marks_once_and_never_deletes(self):
        events = self.client.get(LIST, **HEADER).json()['events']
        first = [events[0]['event_id']]
        answer = self.client.post(ACK, json.dumps({'event_ids': first}), content_type='application/json', **HEADER)
        self.assertEqual(answer.json(), {'marked': 1})
        again = self.client.post(ACK, json.dumps({'event_ids': first + [str(uuid.uuid4())]}),
                                 content_type='application/json', **HEADER)
        self.assertEqual(again.json(), {'marked': 0})  # already delivered, unknown: nothing changes
        left = self.client.get(LIST, **HEADER).json()['events']
        self.assertEqual(len(left), 2)
        self.assertEqual(SaleEvent.objects.count(), 3)

    def test_ack_refuses_a_bad_body(self):
        for body in ('not json', '{}', '{"event_ids": []}', '{"event_ids": ["nope"]}',
                     json.dumps({'event_ids': [str(uuid.uuid4())] * 201})):
            answer = self.client.post(ACK, body, content_type='application/json', **HEADER)
            self.assertEqual(answer.status_code, 400, body)
        self.assertEqual(self.client.get(ACK, **HEADER).status_code, 405)


@override_settings(INTERNAL_STATS_SECRET=SECRET)
class SaleEventSeqTests(TestCase):
    """seq has no gap even when an insert was rolled back (PostgreSQL spends the id anyway)."""

    def test_seq_is_gapless_and_stable(self):
        student = Factory.school_student()
        first = Order.objects.create(user=student, payment_method='INSTAPAY', total_amount=Decimal('5'))
        first.mark_paid()
        doomed = Order.objects.create(user=student, payment_method='INSTAPAY', total_amount=Decimal('6'))
        try:
            with transaction.atomic():
                doomed.mark_paid()
                raise RuntimeError
        except RuntimeError:
            pass
        doomed.refresh_from_db()
        doomed.mark_paid()
        seqs = [e['seq'] for e in self.client.get(LIST, **HEADER).json()['events']]
        self.assertEqual(seqs, [1, 2])
        third = Order.objects.create(user=student, payment_method='INSTAPAY', total_amount=Decimal('7'))
        third.mark_paid()
        again = [e['seq'] for e in self.client.get(LIST, **HEADER).json()['events']]
        self.assertEqual(again, [1, 2, 3])  # numbers given once never change


class SaleEventReviewFixTests(TestCase):
    """Review of PR 215: stale copies, orders paid before the outbox, deletions, demo data, the stored amount."""

    def setUp(self):
        self.student = Factory.school_student()

    def order(self, amount='100'):
        return Order.objects.create(user=self.student, payment_method='INSTAPAY', total_amount=Decimal(amount))

    def test_a_stale_partial_save_records_nothing(self):
        order = self.order()
        stale = Order.objects.get(pk=order.pk)  # loaded PENDING (a proof upload in progress)
        order.mark_paid()  # staff approve meanwhile
        stale.proof_note = 'uploaded'
        stale.save(update_fields=['proof_note'])  # status not written: no 'reversed'
        self.assertEqual(list(SaleEvent.objects.values_list('kind', flat=True)), ['paid'])
        self.assertEqual(Order.objects.get(pk=order.pk).status, ORDER_STATUS_PAID)

    def test_an_order_paid_before_the_outbox_is_not_reversed(self):
        order = self.order()
        Order.objects.filter(pk=order.pk).update(status=ORDER_STATUS_PAID)  # paid before this release
        order.refresh_from_db()
        order.status = ORDER_STATUS_CANCELLED
        order.save()
        self.assertEqual(SaleEvent.objects.count(), 0)

    def test_deleting_the_user_keeps_the_event(self):
        order = self.order('42.50')
        order.mark_paid()
        reference = order.reference
        self.student.delete()  # CASCADE to the order
        event = SaleEvent.objects.get()
        self.assertIsNone(event.order_id)
        self.assertEqual((event.order_ref, event.amount_minor), (reference, 4250))
        self.assertEqual(event.as_event()['order_ref'], reference)

    def test_demo_orders_record_nothing(self):
        order = self.order()
        with SaleEvent.not_recorded():
            order.mark_paid()
        self.assertEqual(SaleEvent.objects.count(), 0)
        order.status = ORDER_STATUS_CANCELLED
        order.save()  # no 'paid' was ever told: no 'reversed' either
        self.assertEqual(SaleEvent.objects.count(), 0)

    def test_the_amount_is_the_stored_one_rounded_half_up(self):
        order = self.order('10.00')
        Order.objects.filter(pk=order.pk).update(total_amount=Decimal('12.34'))  # in memory: stale 10.00
        order.status = ORDER_STATUS_PAID
        order.save(update_fields=['status', 'paid_at'])  # total not written: the stored total counts
        self.assertEqual(SaleEvent.objects.get().amount_minor, 1234)
        self.assertEqual(SaleEvent.record(order, 'paid', timezone.now(), Decimal('0.125')).amount_minor, 13)


@override_settings(INTERNAL_STATS_SECRET=SECRET)
class SaleEventReadTests(TestCase):
    def test_an_event_without_seq_is_never_sent(self):
        student = Factory.school_student()
        order = Order.objects.create(user=student, payment_method='INSTAPAY', total_amount=Decimal('5'))
        order.mark_paid()
        with mock.patch.object(SaleEvent, 'assign_seq'):  # an event committed after the numbering, before the read
            self.assertEqual(self.client.get(LIST, **HEADER).json()['events'], [])
        self.assertEqual([e['seq'] for e in self.client.get(LIST, **HEADER).json()['events']], [1])

    def test_reversed_only_when_the_last_told_event_is_paid(self):
        student = Factory.school_student()
        order = Order.objects.create(user=student, payment_method='INSTAPAY', total_amount=Decimal('5'))
        order.mark_paid()
        order.status = ORDER_STATUS_CANCELLED
        order.save()
        with SaleEvent.not_recorded():
            order.status = ORDER_STATUS_PAID
            order.save()
        order.status = ORDER_STATUS_CANCELLED
        order.save()  # the panel's last word is 'reversed': no second reversal
        self.assertEqual(list(SaleEvent.objects.values_list('kind', flat=True)), ['paid', 'reversed'])
