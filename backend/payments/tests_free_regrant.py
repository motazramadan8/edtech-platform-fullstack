"""H5: a free staff re-grant (after expiry, or a first grant) is recorded with its true source (ADMIN), never as a
purchase, and never creates an order or a sale event. A real paid order still records PURCHASE."""
from datetime import timedelta

from django.utils import timezone

from core.feature_flags import flags
from core.testing import BaseAPITest, Factory
from payments.choices import ENROLLMENT_SOURCE_ADMIN, ENROLLMENT_SOURCE_PURCHASE
from payments.models import Enrollment, Order, OrderItem, SaleEvent

ENROLLMENTS = '/api/dashboard/enrollments/'


@flags(course_access_duration=True)
class FreeRegrantTests(BaseAPITest):
    def setUp(self):
        super().setUp()
        self.student = Factory.school_student()
        self.staff = Factory.staff(superuser=True)
        self.course = Factory.course(price='300')
        self.course.access_days = 30
        self.course.save()

    def buy(self):
        order = Order.objects.create(user=self.student, payment_method='INSTAPAY',
                                     total_amount=self.course.price, status='PENDING')
        OrderItem.objects.create(order=order, course=self.course, title=self.course.title, price=self.course.price)
        order.mark_paid()
        return order, Enrollment.objects.get(user=self.student, course=self.course)

    def expire(self, e):
        Enrollment.objects.filter(pk=e.pk).update(expires_at=timezone.now() - timedelta(days=1))

    def grant_action(self):
        c = self.auth(self.staff)
        return c.post(f'/api/dashboard/student-profiles/{self.student.pk}/actions/',
                      {'action': 'grant_course', 'course': self.course.pk}, format='json')

    def grant_by_phone(self):
        return self.auth(self.staff).post(
            ENROLLMENTS, {'phone': self.student.phone_number, 'course': self.course.pk}, format='json')

    def assert_free_only(self, e, orders=0, events=0):
        e.refresh_from_db()
        self.assertEqual(e.source, ENROLLMENT_SOURCE_ADMIN)
        self.assertIsNone(e.order_id)
        self.assertGreater(e.expires_at, timezone.now())
        self.assertEqual(Order.objects.filter(user=self.student).count(), orders)
        self.assertEqual(SaleEvent.objects.count(), events)

    def test_first_free_grant_is_admin_not_purchase(self):
        self.assertEqual(self.grant_action().status_code, 200)
        e = Enrollment.objects.get(user=self.student, course=self.course)
        self.assert_free_only(e)

    def test_regrant_of_expired_purchase_via_student_action_is_admin(self):
        order, e = self.buy()
        self.assertEqual(e.source, ENROLLMENT_SOURCE_PURCHASE)
        self.expire(e)
        events = SaleEvent.objects.count()
        self.assertEqual(self.grant_action().status_code, 200)
        self.assert_free_only(e, orders=1, events=events)
        order.refresh_from_db()
        self.assertEqual((order.status, order.total_amount), ('PAID', self.course.price))   # history untouched
        self.assertEqual(Enrollment.objects.filter(user=self.student, course=self.course).count(), 1)

    def test_regrant_of_expired_purchase_via_enrollments_endpoint_is_admin(self):
        _, e = self.buy()
        self.expire(e)
        events = SaleEvent.objects.count()
        self.assertEqual(self.grant_by_phone().status_code, 201)
        self.assert_free_only(e, orders=1, events=events)

    def test_granting_twice_does_not_duplicate(self):
        _, e = self.buy()
        self.expire(e)
        events = SaleEvent.objects.count()
        self.assertEqual(self.grant_action().status_code, 200)
        self.assertEqual(self.grant_action().status_code, 400)      # already active
        self.assertIn('phone', self.grant_by_phone().data)          # already active
        self.assertEqual(Enrollment.objects.filter(user=self.student, course=self.course).count(), 1)
        self.assert_free_only(e, orders=1, events=events)

    def test_real_paid_renewal_still_records_purchase(self):
        _, e = self.buy()
        self.expire(e)
        order = Order.objects.create(user=self.student, payment_method='INSTAPAY',
                                     total_amount=self.course.price, status='PENDING')
        OrderItem.objects.create(order=order, course=self.course, title=self.course.title, price=self.course.price)
        order.mark_paid()
        e.refresh_from_db()
        self.assertEqual((e.source, e.order_id), (ENROLLMENT_SOURCE_PURCHASE, order.pk))
        self.assertEqual(SaleEvent.objects.filter(order=order, kind='paid').count(), 1)

    def test_real_first_purchase_records_purchase(self):
        order, e = self.buy()
        self.assertEqual((e.source, e.order_id), (ENROLLMENT_SOURCE_PURCHASE, order.pk))
