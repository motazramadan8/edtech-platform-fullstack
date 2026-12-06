"""SEC-2: dev-only seed commands refuse to run with DEBUG=False unless --allow-production is passed."""
from io import StringIO

from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import TestCase, override_settings

from accounts.models import User
from core.testing import Factory
from tracking.models import BehaviorEvent, BehaviorSession

TEST_STUDENT_PHONE = '01111111111'   # one of createtestdata's fixed test phones


class CreateTestDataGuardTests(TestCase):
    def setUp(self):
        call_command('seed_choices', verbosity=0)

    @override_settings(DEBUG=False)
    def test_refuses_in_production(self):
        before = User.objects.count()
        with self.assertRaisesMessage(CommandError, '--allow-production'):
            call_command('createtestdata', stdout=StringIO(), stderr=StringIO())
        self.assertEqual(User.objects.count(), before)

    @override_settings(DEBUG=False)
    def test_runs_in_production_only_with_the_explicit_flag(self):
        call_command('createtestdata', '--allow-production', stdout=StringIO(), stderr=StringIO())
        self.assertTrue(User.objects.filter(phone_number=TEST_STUDENT_PHONE).exists())

    @override_settings(DEBUG=True)
    def test_unchanged_with_debug_on(self):
        call_command('createtestdata', stdout=StringIO(), stderr=StringIO())
        user = User.objects.get(phone_number=TEST_STUDENT_PHONE)
        self.assertTrue(user.check_password(TEST_STUDENT_PHONE))


class SeedBehaviorGuardTests(TestCase):
    def setUp(self):
        Factory.school_student()

    @override_settings(DEBUG=False)
    def test_refuses_in_production_and_clear_deletes_nothing(self):
        call_command('seed_behavior', '--allow-production', '--days', '2', stdout=StringIO())
        events = BehaviorEvent.objects.count()
        self.assertGreater(events, 0)
        with self.assertRaisesMessage(CommandError, '--allow-production'):
            call_command('seed_behavior', '--clear', stdout=StringIO())
        self.assertEqual(BehaviorEvent.objects.count(), events)

    @override_settings(DEBUG=True)
    def test_unchanged_with_debug_on(self):
        call_command('seed_behavior', '--days', '2', stdout=StringIO())
        self.assertTrue(BehaviorSession.objects.exists())
