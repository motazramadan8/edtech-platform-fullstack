"""purge_elsaeed_uat_demo: dry run by default, only the UAT seed's own rows, never real data (R21)."""
import os
from decimal import Decimal
from io import StringIO
from unittest import mock

from django.conf import settings
from django.contrib.contenttypes.models import ContentType
from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import TestCase, override_settings

from accounts.models import User
from core.models import DemoRecord
from core.testing import Factory
from courses.models import Course
from payments.models import Enrollment, Order, OrderItem

SLUG = 'mahmoud-elsaeed'


def track(row):
    DemoRecord.objects.create(content_type=ContentType.objects.get_for_model(row), object_id=row.pk)
    return row


def run(*args):
    out = StringIO()
    with mock.patch.dict(os.environ, {'DEPLOY_CLIENT_SLUG': SLUG}):
        call_command('purge_elsaeed_uat_demo', *args, stdout=out, stderr=StringIO())
    return out.getvalue()


class PurgeTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.owner = Factory.staff(superuser=True)
        cls.real = Factory.school_student()
        cls.real_course = Factory.course(title='Real course')
        Enrollment.objects.create(user=cls.real, course=cls.real_course, source='FREE')
        cls.demo = track(User.objects.create(phone_number='UAT-EL-001', user_type='STUDENT', student_type='ADULT',
                                             full_name='ليلى (تجريبي)'))
        cls.learner = track(User.objects.create(phone_number='01099999999', user_type='STUDENT', student_type='ADULT',
                                                full_name='Demo Learner'))
        cls.course = track(Course.objects.create(title='Demo English Foundations', price=Decimal(250)))
        track(Enrollment.objects.create(user=cls.demo, course=cls.course, source='FREE'))
        order = Order.objects.create(user=cls.demo, payment_method='DUMMY_CARD', total_amount=250, status='PENDING',
                                     proof_note='Synthetic UAT order — no payment taken.')
        track(order)
        track(OrderItem.objects.create(order=order, course=cls.course, title='x', price=250))

    def test_refuses_on_any_other_stack(self):
        with (override_settings(CLIENT={**settings.CLIENT, 'SLUG': 'captain-english'}),
              mock.patch.dict(os.environ, {'DEPLOY_CLIENT_SLUG': 'captain-english'}),
              self.assertRaisesRegex(CommandError, 'only runs on the mahmoud-elsaeed')):
            call_command('purge_elsaeed_uat_demo', stdout=StringIO())

    def _stack(self):
        return override_settings(CLIENT={**settings.CLIENT, 'SLUG': SLUG})

    def test_dry_run_changes_nothing_and_lists_what_would_go(self):
        with self._stack():
            before = (User.objects.count(), Course.objects.count(), Order.objects.count(), DemoRecord.objects.count())
            out = run()
            self.assertIn('DRY RUN', out)
            self.assertIn('accounts.user=2', out)
            self.assertEqual(before, (User.objects.count(), Course.objects.count(), Order.objects.count(),
                                      DemoRecord.objects.count()))

    def test_apply_needs_the_slug_and_a_backup_statement(self):
        with self._stack():
            for args in (('--apply',), ('--apply', '--confirm', SLUG), ('--apply', '--backup-taken'),
                         ('--apply', '--confirm', 'wrong', '--backup-taken')):
                with self.assertRaisesRegex(CommandError, '--confirm'):
                    run(*args)
            self.assertTrue(User.objects.filter(pk=self.demo.pk).exists())

    def test_apply_removes_only_the_demo_rows(self):
        with self._stack():
            out = run('--apply', '--confirm', SLUG, '--backup-taken')
        self.assertIn('APPLIED', out)
        self.assertFalse(User.objects.filter(pk__in=[self.demo.pk, self.learner.pk]).exists())
        self.assertFalse(Course.objects.filter(pk=self.course.pk).exists())
        self.assertEqual(Order.objects.count(), 0)
        self.assertFalse(DemoRecord.objects.exists())
        for survivor in (self.owner, self.real):
            self.assertTrue(User.objects.filter(pk=survivor.pk).exists())
        self.assertTrue(Course.objects.filter(pk=self.real_course.pk).exists())
        self.assertTrue(Enrollment.objects.filter(user=self.real, course=self.real_course).exists())

    def test_a_real_users_enrolment_keeps_the_demo_course(self):
        Enrollment.objects.create(user=self.real, course=self.course, source='FREE')
        with self._stack():
            self.assertIn('KEPT', run())
            run('--apply', '--confirm', SLUG, '--backup-taken')
        self.assertTrue(Course.objects.filter(pk=self.course.pk).exists())
        self.assertTrue(Enrollment.objects.filter(user=self.real, course=self.course).exists())
        self.assertFalse(User.objects.filter(pk=self.demo.pk).exists())

    def test_refuses_everything_when_the_registry_holds_an_unknown_row(self):
        track(self.real)   # a real student wrongly registered: no UAT marker
        with self._stack():
            for args in ((), ('--apply', '--confirm', SLUG, '--backup-taken')):
                with self.assertRaisesRegex(CommandError, 'REFUSED'):
                    run(*args)
        self.assertTrue(User.objects.filter(pk__in=[self.demo.pk, self.real.pk]).count() == 2)

    def test_refuses_a_registered_staff_account_and_a_foreign_model(self):
        track(self.owner)
        with self._stack(), self.assertRaisesRegex(CommandError, 'REFUSED'):
            run()
        DemoRecord.objects.filter(object_id=self.owner.pk, content_type=ContentType.objects.get_for_model(User)).delete()
        track(self.real_course)   # a course without the "Demo " title marker
        with self._stack(), self.assertRaisesRegex(CommandError, 'REFUSED'):
            run()

    def test_nothing_registered_is_a_no_op(self):
        DemoRecord.objects.all().delete()
        with self._stack():
            self.assertIn('Nothing to do', run('--apply', '--confirm', SLUG, '--backup-taken'))
        self.assertTrue(User.objects.filter(pk=self.demo.pk).exists())
