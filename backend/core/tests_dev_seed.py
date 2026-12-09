"""SEC-2 / owner rule: dev-only seed commands refuse to run with DEBUG=False or on a deployed stack
(DEPLOY_CLIENT_SLUG set), and no flag overrides it."""
import os
from io import StringIO
from unittest import mock

from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import TestCase, override_settings

from accounts.models import User
from core.testing import Factory
from tracking.models import BehaviorEvent, BehaviorSession

TEST_STUDENT_PHONE = '01111111111'   # one of createtestdata's fixed test phones
SEED_COMMANDS = ('createtestdata', 'seed_behavior', 'seed_demo', 'seed_coverage')


class GuardTests(TestCase):
    @override_settings(DEBUG=False)
    def test_every_seed_command_refuses_with_debug_off(self):
        for command in SEED_COMMANDS:
            with self.subTest(command), self.assertRaisesMessage(CommandError, 'DEBUG is False'):
                call_command(command, stdout=StringIO(), stderr=StringIO())

    @override_settings(DEBUG=True)
    def test_every_seed_command_refuses_on_a_deployed_stack_even_with_debug_on(self):
        with mock.patch.dict(os.environ, {'DEPLOY_CLIENT_SLUG': 'some-client'}):
            for command in SEED_COMMANDS:
                with self.subTest(command), self.assertRaisesMessage(CommandError, 'DEPLOY_CLIENT_SLUG'):
                    call_command(command, stdout=StringIO(), stderr=StringIO())

    @override_settings(DEBUG=False)
    def test_there_is_no_override_flag(self):
        for command in SEED_COMMANDS:
            with self.subTest(command), self.assertRaises((CommandError, TypeError)):  # unknown option
                call_command(command, '--allow-production', stdout=StringIO(), stderr=StringIO())


class CreateTestDataGuardTests(TestCase):
    def setUp(self):
        call_command('seed_choices', verbosity=0)

    @override_settings(DEBUG=False)
    def test_refuses_in_production(self):
        before = User.objects.count()
        with self.assertRaisesMessage(CommandError, 'DEBUG is False'):
            call_command('createtestdata', stdout=StringIO(), stderr=StringIO())
        self.assertEqual(User.objects.count(), before)

    @override_settings(DEBUG=True)
    def test_unchanged_with_debug_on(self):
        call_command('createtestdata', stdout=StringIO(), stderr=StringIO())
        user = User.objects.get(phone_number=TEST_STUDENT_PHONE)
        self.assertTrue(user.check_password(TEST_STUDENT_PHONE))


class SeedBehaviorGuardTests(TestCase):
    def setUp(self):
        Factory.school_student()

    def test_refuses_in_production_and_clear_deletes_nothing(self):
        with self.settings(DEBUG=True):
            call_command('seed_behavior', '--days', '2', stdout=StringIO())
        events = BehaviorEvent.objects.count()
        self.assertGreater(events, 0)
        with self.settings(DEBUG=False), self.assertRaisesMessage(CommandError, 'DEBUG is False'):
            call_command('seed_behavior', '--clear', stdout=StringIO())
        self.assertEqual(BehaviorEvent.objects.count(), events)

    @override_settings(DEBUG=True)
    def test_unchanged_with_debug_on(self):
        call_command('seed_behavior', '--days', '2', stdout=StringIO())
        self.assertTrue(BehaviorSession.objects.exists())
