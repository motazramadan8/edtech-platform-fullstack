"""One meaning per order count (owner's demo feedback: KPI 4, tab 2, badge 4 disagreed).

Two sets, each defined once in payments/queries.py and read by every endpoint that counts or lists it:
- `to_review` (what staff must act on): PENDING with a SUBMITTED proof. The side-nav badge (overview
  `attention.pending_orders.with_proof`), the summary's `proofs_to_review` and the list's `?queue=to_review` tab.
- `awaiting_activation`: every PENDING order. The KPI and tab (summary `by_status.PENDING`, `?queue=awaiting_activation`),
  the home figure (overview `attention.pending_orders.count`) and `stats.pending_orders`.
"""
from unittest import mock

from accounts.roles import ROLE_SALES
from core.testing import BaseAPITest, Factory
from interactive.testing import features
from payments import queries
from payments.choices import ORDER_STATUS_CANCELLED, ORDER_STATUS_PAID, ORDER_STATUS_PENDING
from payments.models import Order

ON, OFF = features('online_sales'), features()
LIST, SUMMARY = '/api/dashboard/orders/', '/api/dashboard/orders/summary/'
OVERVIEW, STATS = '/api/dashboard/overview/', '/api/dashboard/stats/'


class OrderCountsTests(BaseAPITest):
    def setUp(self):
        super().setUp()
        student = Factory.school_student()

        def order(status, proof, n=1):
            return [Order.objects.create(user=student, payment_method='INSTAPAY', total_amount=100,
                                         status=status, proof_status=proof) for _ in range(n)]

        self.no_proof = order(ORDER_STATUS_PENDING, Order.PROOF_NONE, 2)          # waits for the student
        self.with_proof = order(ORDER_STATUS_PENDING, Order.PROOF_SUBMITTED, 3)   # staff must act
        self.rejected = order(ORDER_STATUS_PENDING, Order.PROOF_REJECTED)         # waits for a new upload
        self.paid = order(ORDER_STATUS_PAID, Order.PROOF_ACCEPTED, 4)
        # a cancelled order whose proof was never reviewed: not pending, so neither set
        self.cancelled = order(ORDER_STATUS_CANCELLED, Order.PROOF_SUBMITTED)
        self.sales = self.auth(Factory.staff(roles=[ROLE_SALES]))
        self.admin = self.auth(Factory.staff(superuser=True))

    @staticmethod
    def ids(orders):
        return {o.id for o in orders}

    def listed(self, client, **params):
        data = client.get(LIST, {'page': 1, 'page_size': 100, **params}).data
        return data['count'], {r['id'] for r in data['results']}

    def test_the_helpers_define_the_sets(self):
        self.assertEqual(set(queries.to_review().values_list('id', flat=True)), self.ids(self.with_proof))
        self.assertEqual(set(queries.awaiting_activation().values_list('id', flat=True)),
                         self.ids(self.no_proof + self.with_proof + self.rejected))

    def test_badge_equals_the_review_tab(self):
        with ON:
            badge = self.admin.get(OVERVIEW).data['attention']['pending_orders']['with_proof']
            summary = self.sales.get(SUMMARY).data
            count, ids = self.listed(self.sales, queue='to_review')
        self.assertEqual(badge, 3)
        self.assertEqual(summary['proofs_to_review'], badge)
        self.assertEqual((count, ids), (badge, self.ids(self.with_proof)))

    def test_awaiting_activation_is_one_number_everywhere(self):
        with ON:
            home = self.admin.get(OVERVIEW).data['attention']['pending_orders']
            summary = self.sales.get(SUMMARY).data
            stats = self.admin.get(STATS).data
            count, ids = self.listed(self.sales, queue='awaiting_activation')
            by_status, _ = self.listed(self.sales, status=ORDER_STATUS_PENDING)   # the v1 tab's filter
        self.assertEqual(home['count'], 6)
        self.assertEqual(home['amount'], 600.0)
        self.assertEqual(summary['by_status'][ORDER_STATUS_PENDING], 6)
        self.assertEqual(stats['pending_orders'], 6)
        self.assertEqual((count, by_status), (6, 6))
        self.assertEqual(ids, self.ids(self.no_proof + self.with_proof + self.rejected))
        self.assertEqual(summary['total'], 11)   # every order, the "All" tab

    def test_each_count_comes_from_the_helper(self):
        """Every endpoint reads the helper, so a change to a definition moves every number together."""
        with ON, mock.patch('dashboard_api.overview_views.to_review', wraps=queries.to_review) as ov_r, \
                mock.patch('dashboard_api.overview_views.awaiting_activation', wraps=queries.awaiting_activation) as ov_a, \
                mock.patch('dashboard_api.views.to_review', wraps=queries.to_review) as v_r, \
                mock.patch('dashboard_api.views.awaiting_activation', wraps=queries.awaiting_activation) as v_a:
            self.admin.get(OVERVIEW)
            self.sales.get(SUMMARY)
            self.admin.get(STATS)
        for m in (ov_r, ov_a, v_r):
            m.assert_called()
        self.assertEqual(v_a.call_count, 2)   # summary + stats
        self.assertIs(queries.QUEUES['to_review'], queries.TO_REVIEW)
        self.assertIs(queries.QUEUES['awaiting_activation'], queries.AWAITING_ACTIVATION)

    def test_queue_keeps_the_other_filters_and_paging(self):
        with ON:
            self.assertEqual(self.listed(self.sales, queue='to_review', status=ORDER_STATUS_PAID)[0], 0)
            page = self.sales.get(LIST, {'queue': 'to_review', 'page': 2, 'page_size': 2}).data
            unknown, _ = self.listed(self.sales, queue='nope')   # an unknown queue filters nothing
        self.assertEqual((page['count'], len(page['results'])), (3, 1))
        self.assertEqual(unknown, 11)

    def test_review_and_approve_move_the_badge(self):
        with ON:
            self.sales.post(f'/api/dashboard/orders/{self.with_proof[0].id}/approve/')
            self.sales.post(f'/api/dashboard/orders/{self.with_proof[1].id}/reject_proof/', {'reason': 'blurry'},
                            format='json')
            home = self.admin.get(OVERVIEW).data['attention']['pending_orders']
            count, _ = self.listed(self.sales, queue='to_review')
        self.assertEqual((home['with_proof'], count), (1, 1))
        self.assertEqual(home['count'], 5)   # the rejected one still awaits activation

    def test_off_sends_no_order_counts(self):
        with OFF:
            self.assertNotIn('pending_orders', self.admin.get(OVERVIEW).data['attention'])
            self.assertNotIn('pending_orders', self.admin.get(STATS).data)
            self.assertEqual(self.sales.get(SUMMARY).status_code, 404)
