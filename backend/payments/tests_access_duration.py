"""Course access duration: N days from approval, or a fixed end date; expired = content closed, data stays; renewal at the
current price; staff extend; lifetime (and free courses) unchanged."""
from datetime import date, timedelta
from decimal import Decimal

from django.utils import timezone

from core.feature_flags import flags
from core.testing import BaseAPITest, Factory
from courses.models import AssessmentAttempt
from payments.access import has_course_access
from payments.models import Enrollment, Order, OrderItem


@flags(course_access_duration=True)
class AccessDurationTests(BaseAPITest):
    def setUp(self):
        super().setUp()
        self.student = Factory.school_student()
        self.client = self.auth(self.student)
        self.staff = Factory.staff(superuser=True)
        self.lec = Factory.lecture('L')

    def course(self, **kw):
        c = Factory.course(price='300')
        for k, v in kw.items():
            setattr(c, k, v)
        c.save()
        Factory.place(self.lec, course=c, order=0)
        return c

    def buy(self, course, user=None):
        order = Order.objects.create(user=user or self.student, payment_method='INSTAPAY',
                                     total_amount=course.price, status='PENDING')
        OrderItem.objects.create(order=order, course=course, title=course.title, price=course.price)
        order.mark_paid()
        return Enrollment.objects.get(user=user or self.student, course=course)

    def lecture(self, course):
        return self.client.get(f'/api/courses/{course.pk}/lectures/{self.lec.pk}/')

    def test_no_limit_is_lifetime_as_before(self):
        c = self.course()
        e = self.buy(c)
        self.assertIsNone(e.expires_at)
        self.assertEqual(self.lecture(c).status_code, 200)

    def test_days_count_from_approval_and_end_closes_content_but_keeps_data(self):
        c = self.course(access_days=30)
        before = timezone.now()
        e = self.buy(c)
        self.assertAlmostEqual((e.expires_at - before).total_seconds(), 30 * 86400, delta=60)
        self.assertEqual(self.lecture(c).status_code, 200)
        AssessmentAttempt.objects.create(user=self.student, assessment=Factory.assessment(), course=c, score=1,
                                         total_scoreable=1, score_pct=100)
        Enrollment.objects.filter(pk=e.pk).update(expires_at=timezone.now() - timedelta(minutes=1))
        r = self.lecture(c)
        self.assertEqual(r.status_code, 403)
        self.assertEqual(r.data['code'], 'access_expired')
        self.assertFalse(has_course_access(self.student, c))
        listing = self.client.get('/api/courses/').data
        card = next(x for x in (listing['results'] if isinstance(listing, dict) else listing) if x['id'] == c.pk)
        self.assertEqual((card['has_access'], card['is_enrolled'], card['access_expired']), (False, False, True))
        self.assertTrue(card['access_expires_at'])
        self.assertTrue(AssessmentAttempt.objects.filter(user=self.student, course=c).exists())   # results stay
        self.assertTrue(Enrollment.objects.filter(pk=e.pk).exists())

    def test_a_fixed_end_date_is_the_end_of_that_day_for_everyone(self):
        end = date.today() + timedelta(days=10)
        c = self.course(access_until=end)
        e = self.buy(c)
        local = timezone.localtime(e.expires_at)
        self.assertEqual((local.date(), local.hour, local.minute), (end, 23, 59))
        self.assertTrue(has_course_access(self.student, c))

    def test_a_course_whose_end_date_has_passed_cannot_be_bought(self):
        c = self.course(access_until=date.today() - timedelta(days=1))
        r = self.client.post('/api/payments/cart/items/', {'course_id': c.pk}, format='json')
        self.assertEqual((r.status_code, r.data['code']), (400, 'course_closed'))

    def test_renewal_after_expiry_is_a_new_period_at_the_current_price(self):
        c = self.course(access_days=30)
        e = self.buy(c)
        Enrollment.objects.filter(pk=e.pk).update(expires_at=timezone.now() - timedelta(days=1))
        # a valid owner cannot buy again, an expired one can
        c.price = Decimal('450'); c.save()
        r = self.client.post('/api/payments/cart/items/', {'course_id': c.pk}, format='json')
        self.assertEqual(r.status_code, 201, r.data)
        out = self.client.post('/api/payments/checkout/', {'payment_method': 'INSTAPAY'}, format='json')
        self.assertEqual(out.status_code, 201, out.data)
        order = Order.objects.get(pk=out.data['id'])
        self.assertEqual(order.total_amount, Decimal('450'))   # the price at renewal time
        order.mark_paid()
        e.refresh_from_db()
        self.assertEqual(Enrollment.objects.filter(user=self.student, course=c).count(), 1)
        self.assertGreater(e.expires_at, timezone.now() + timedelta(days=29))
        self.assertEqual(self.lecture(c).status_code, 200)
        again = self.client.post('/api/payments/cart/items/', {'course_id': c.pk}, format='json')
        self.assertEqual(again.status_code, 400)   # valid again: already owned

    def test_free_courses_and_old_enrollments_are_never_limited(self):
        free = Factory.course(price='0')
        free.access_days = 5; free.save()
        Factory.place(self.lec, course=free, order=0)
        self.assertIsNone(Enrollment.objects.create(user=self.student, course=free).expires_at)
        self.assertEqual(self.lecture(free).status_code, 200)

    def test_staff_extend_and_lifetime(self):
        c = self.course(access_days=30)
        e = self.buy(c)
        Enrollment.objects.filter(pk=e.pk).update(expires_at=timezone.now() - timedelta(days=3))
        self.client = self.auth(self.staff)
        url = f'/api/dashboard/enrollments/{e.pk}/extend/'
        r = self.client.post(url, {'days': 10}, format='json')
        self.assertEqual(r.status_code, 200, r.data)
        e.refresh_from_db()
        self.assertAlmostEqual((e.expires_at - timezone.now()).total_seconds(), 10 * 86400, delta=60)   # from today
        self.client.post(url, {'days': 5}, format='json')
        e.refresh_from_db()
        self.assertAlmostEqual((e.expires_at - timezone.now()).total_seconds(), 15 * 86400, delta=60)   # from the end
        for bad in ({'days': 0}, {'days': 'x'}, {}, {'expires_at': 'nope'}):
            self.assertEqual(self.client.post(url, bad, format='json').status_code, 400, bad)
        self.assertEqual(self.client.post(url, {'lifetime': True}, format='json').data['expires_at'], None)
        self.client = self.auth(self.student)
        self.assertEqual(self.client.post(url, {'days': 1}, format='json').status_code, 403)

    def test_course_rule_validation_and_staff_grant_uses_the_rule(self):
        self.client = self.auth(self.staff)
        r = self.client.post('/api/dashboard/courses/', {'title': 'T', 'price': '100', 'access_days': 30,
                                                          'access_until': '2027-06-30', 'is_for_all_systems': True}, format='json')
        self.assertEqual(r.status_code, 400)
        c = self.course(access_days=45)
        g = self.client.post('/api/dashboard/enrollments/', {'phone': self.student.phone_number, 'course': c.pk}, format='json')
        self.assertEqual(g.status_code, 201, g.data)
        self.assertIsNotNone(g.data['expires_at'])
        self.assertFalse(g.data['is_expired'])


class AccessDurationOffTests(BaseAPITest):
    """course_access_duration is OFF by default: every enrollment is lifetime, the fields and extend action are inert."""
    def test_off_means_lifetime_even_for_a_course_with_a_limit(self):
        student = Factory.school_student()
        staff = Factory.staff(superuser=True)
        course = Factory.course(price='300')
        course.access_days = 30
        course.save()
        e = Enrollment.objects.create(user=student, course=course)
        self.assertIsNone(e.expires_at)
        Enrollment.objects.filter(pk=e.pk).update(expires_at=timezone.now() - timedelta(days=1))   # left over from when it was on
        e.refresh_from_db()
        self.assertFalse(e.is_expired)
        self.assertTrue(has_course_access(student, course))
        self.client = self.auth(staff)
        self.assertEqual(self.client.post(f'/api/dashboard/enrollments/{e.pk}/extend/', {'days': 5}, format='json').status_code, 404)
        r = self.client.patch(f'/api/dashboard/courses/{course.pk}/', {'access_days': 90}, format='json')
        self.assertEqual(r.status_code, 200, r.data)
        course.refresh_from_db()
        self.assertEqual(course.access_days, 30)   # ignored while the flag is off
