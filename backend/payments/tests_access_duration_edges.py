"""QA findings on course_access_duration (22 Dec): flag OFF with a saved date, orders after the end date, granting again
after expiry, and an exam running when access ends."""
from datetime import timedelta

from django.utils import timezone

from core.feature_flags import flags
from core.testing import BaseAPITest, Factory
from payments.models import Enrollment, Order, OrderCourseClosed, OrderItem


class Base(BaseAPITest):
    def setUp(self):
        super().setUp()
        self.course = Factory.course(price='300')
        self.lec = Factory.lecture('L1')
        Factory.place(self.lec, course=self.course, order=1)
        self.exam = Factory.assessment([(Factory.question('MCQ', correct=(1,)), 1)], title='Exam')
        Factory.place(self.exam, course=self.course, order=0)
        self.student = Factory.school_student()
        self.client = self.auth(self.student)

    def url(self, tail):
        return f'/api/courses/{self.course.pk}/{tail}'

    def pending_order(self):
        order = Order.objects.create(user=self.student, payment_method='INSTAPAY', total_amount=300, status='PENDING')
        OrderItem.objects.create(order=order, course=self.course, title='c', price=300)
        return order


class FlagOffAfterOnTests(Base):
    """F1: flag OFF with a fixed date still saved on the course must not break the cart or checkout."""
    def test_cart_and_checkout_work_with_the_flag_off(self):
        self.course.access_until = timezone.localdate() - timedelta(days=3)
        self.course.access_days = None
        self.course.save()
        self.assertFalse(self.course.access_closed())
        self.assertFalse(self.course.has_access_limit)
        self.assertEqual(self.client.post('/api/payments/cart/items/', {'course_id': self.course.pk}, format='json').status_code, 201)
        self.assertEqual(self.client.post('/api/payments/checkout/', {'payment_method': 'INSTAPAY'}, format='json').status_code, 201)


@flags(course_access_duration=True)
class EdgeTests(Base):
    def test_order_approved_after_the_fixed_end_date_is_refused_not_granted_dead(self):
        order = self.pending_order()
        self.course.access_until = timezone.localdate() - timedelta(days=1)
        self.course.save()
        with self.assertRaises(OrderCourseClosed):
            order.mark_paid()
        order.refresh_from_db()
        self.assertEqual(order.status, 'PENDING')
        self.assertFalse(Enrollment.objects.filter(user=self.student, course=self.course).exists())
        self.client = self.auth(Factory.staff(superuser=True))
        r = self.client.post(f'/api/dashboard/orders/{order.pk}/approve/')
        self.assertEqual((r.status_code, r.data['code']), (409, 'course_closed'))

    def test_staff_grant_again_after_expiry_is_a_new_period_from_today(self):
        self.course.access_days = 30
        self.course.save()
        e = Enrollment.objects.create(user=self.student, course=self.course)
        Enrollment.objects.filter(pk=e.pk).update(expires_at=timezone.now() - timedelta(days=2))
        self.client = self.auth(Factory.staff(superuser=True))
        body = {'phone': self.student.phone_number, 'course': self.course.pk}
        r = self.client.post('/api/dashboard/enrollments/', body, format='json')
        self.assertEqual(r.status_code, 201, r.data)
        e.refresh_from_db()
        self.assertGreater(e.expires_at, timezone.now() + timedelta(days=29))
        self.assertEqual(Enrollment.objects.filter(user=self.student, course=self.course).count(), 1)
        # a still-valid enrollment is refused as before
        self.assertEqual(self.client.post('/api/dashboard/enrollments/', body, format='json').status_code, 400)

    def test_regrant_on_a_closed_fixed_date_course_is_refused(self):
        self.course.access_until = timezone.localdate() - timedelta(days=1)
        self.course.save()
        e = Enrollment.objects.create(user=self.student, course=self.course)
        Enrollment.objects.filter(pk=e.pk).update(expires_at=timezone.now() - timedelta(days=1))
        self.client = self.auth(Factory.staff(superuser=True))
        r = self.client.post('/api/dashboard/enrollments/', {'phone': self.student.phone_number, 'course': self.course.pk}, format='json')
        self.assertEqual(r.status_code, 400)

    def test_access_ending_during_a_started_exam_keeps_the_answers(self):
        self.course.access_days = 30
        self.course.save()
        Enrollment.objects.create(user=self.student, course=self.course)
        self.assertEqual(self.client.post(self.url(f'assessments/{self.exam.pk}/start/'), {}, format='json').status_code, 201)
        Enrollment.objects.update(expires_at=timezone.now() - timedelta(seconds=1))
        r = self.client.post(self.url(f'assessments/{self.exam.pk}/submit/'), {'answers': {}}, format='json')
        self.assertEqual(r.status_code, 201, r.data)
        # but a NEW start after the end is refused
        self.assertEqual(self.client.post(self.url(f'assessments/{self.exam.pk}/start/'), {}, format='json').status_code, 403)

    def test_purchase_panel_gets_the_limit(self):
        self.course.access_days = 30
        self.course.save()
        listing = self.client.get('/api/courses/').data
        rows = listing['results'] if isinstance(listing, dict) else listing
        card = next(x for x in rows if x['id'] == self.course.pk)
        self.assertEqual(card['access_limit'], {'days': 30, 'until': None})


@flags(content_locks=True)
class LockAddedWhileRunningTests(Base):
    """F7 for locks: a teacher adds a lock on an exam a student is taking: the running attempt is still submitted."""
    def test_rule_added_while_an_exam_is_running_keeps_the_answers(self):
        from courses.models import ContentLockRule
        Enrollment.objects.create(user=self.student, course=self.course)
        other = Factory.assessment([(Factory.question('MCQ', correct=(1,)), 1)], title='Other')
        Factory.place(other, course=self.course, order=5)
        self.assertEqual(self.client.post(self.url(f'assessments/{other.pk}/start/'), {}, format='json').status_code, 201)
        rule = ContentLockRule.objects.create(course=self.course, assessment=self.exam)
        rule.targets.create(assessment=other)
        r = self.client.post(self.url(f'assessments/{other.pk}/submit/'), {'answers': {}}, format='json')
        self.assertEqual(r.status_code, 201, r.data)


@flags(course_access_duration=True)
class FreshGrantOnClosedCourseTests(Base):
    def setUp(self):
        super().setUp()
        self.course.access_until = timezone.localdate() - timedelta(days=1)
        self.course.save()
        self.client = self.auth(Factory.staff(superuser=True))

    def test_enrollments_api_refuses_a_fresh_grant(self):
        r = self.client.post('/api/dashboard/enrollments/', {'phone': self.student.phone_number, 'course': self.course.pk}, format='json')
        self.assertEqual(r.status_code, 400, r.data)
        self.assertFalse(Enrollment.objects.filter(user=self.student, course=self.course).exists())

    def test_student_profile_action_refuses_a_fresh_grant(self):
        r = self.client.post(f'/api/dashboard/student-profiles/{self.student.pk}/actions/',
                             {'action': 'grant_course', 'course': self.course.pk}, format='json')
        self.assertEqual(r.status_code, 400, r.data)
        self.assertFalse(Enrollment.objects.filter(user=self.student, course=self.course).exists())


@flags(course_access_duration=True)
class TimedExamLateAfterAccessEndedTests(Base):
    def test_timed_exam_submitted_after_its_deadline_gets_late_handling_not_403(self):
        from courses.models import AssessmentAttempt, AssessmentStart
        self.course.access_days = 30
        self.course.save()
        Enrollment.objects.create(user=self.student, course=self.course)
        self.exam.time_limit = 10
        self.exam.save()
        self.assertEqual(self.client.post(self.url(f'assessments/{self.exam.pk}/start/'), {}, format='json').status_code, 201)
        AssessmentStart.objects.update(started_at=timezone.now() - timedelta(minutes=30))
        Enrollment.objects.update(expires_at=timezone.now() - timedelta(minutes=5))
        r = self.client.post(self.url(f'assessments/{self.exam.pk}/submit/'), {'answers': {}}, format='json')
        self.assertEqual(r.status_code, 201, r.data)
        self.assertTrue(r.data.get('late') or AssessmentAttempt.objects.get().is_late, r.data)   # normal late handling


class RevokedWhileRunningTests(Base):
    def test_revoked_student_cannot_submit_a_running_exam(self):
        enr = Enrollment.objects.create(user=self.student, course=self.course)
        self.assertEqual(self.client.post(self.url(f'assessments/{self.exam.pk}/start/'), {}, format='json').status_code, 201)
        enr.delete()   # staff revoked the licence
        r = self.client.post(self.url(f'assessments/{self.exam.pk}/submit/'), {'answers': {}}, format='json')
        self.assertEqual(r.status_code, 403, r.data)


class AtomicAndStaleStartTests(Base):
    def test_mark_paid_is_atomic(self):
        """An error after the first grant rolls the status and the first enrollment back."""
        from unittest import mock
        second = Factory.course(price='100')
        order = self.pending_order()
        OrderItem.objects.create(order=order, course=second, title='c2', price=100)
        real = Enrollment.objects.get_or_create
        calls = []

        def flaky(*a, **kw):
            calls.append(1)
            if len(calls) == 2:
                raise RuntimeError('boom')
            return real(*a, **kw)
        with mock.patch.object(Enrollment.objects, 'get_or_create', side_effect=flaky), self.assertRaises(RuntimeError):
            order.mark_paid()
        order.refresh_from_db()
        self.assertEqual(order.status, 'PENDING')
        self.assertFalse(Enrollment.objects.filter(user=self.student).exists())

    @flags(course_access_duration=True)
    def test_an_old_abandoned_start_cannot_be_submitted_after_access_ends(self):
        from courses.models import AssessmentStart
        self.course.access_days = 30
        self.course.save()
        Enrollment.objects.create(user=self.student, course=self.course)
        self.assertEqual(self.client.post(self.url(f'assessments/{self.exam.pk}/start/'), {}, format='json').status_code, 201)
        AssessmentStart.objects.update(started_at=timezone.now() - timedelta(days=20))   # opened weeks ago, untimed
        Enrollment.objects.update(expires_at=timezone.now() - timedelta(minutes=1))
        r = self.client.post(self.url(f'assessments/{self.exam.pk}/submit/'), {'answers': {}}, format='json')
        self.assertEqual(r.status_code, 403)

    @flags(course_access_duration=True)
    def test_a_timed_exam_is_submittable_within_its_deadline_only(self):
        from courses.models import AssessmentStart
        self.exam.time_limit = 30
        self.exam.save()
        self.course.access_days = 30
        self.course.save()
        Enrollment.objects.create(user=self.student, course=self.course)
        self.client.post(self.url(f'assessments/{self.exam.pk}/start/'), {}, format='json')
        Enrollment.objects.update(expires_at=timezone.now() - timedelta(minutes=1))
        AssessmentStart.objects.update(started_at=timezone.now() - timedelta(minutes=5))
        answers = {str(self.exam.questions.get().pk): {'selected_choice_ids': []}}
        self.assertEqual(self.client.post(self.url(f'assessments/{self.exam.pk}/submit/'), {'answers': answers}, format='json').status_code, 201)
