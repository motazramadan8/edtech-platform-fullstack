"""seed_demo builds a full academy, and --remove deletes exactly what it created."""
from io import StringIO

from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import TestCase, override_settings

from accounts.models import User
from core.models import DemoRecord
from core.testing import Factory
from courses.models import AssessmentAttempt, Course, LectureProgress, Question
from payments.models import Enrollment, Order
from students.models import StudentNote
from tracking.models import BehaviorEvent


def counts():
    return {m.__name__: m.objects.count() for m in (User, Course, Question, AssessmentAttempt, LectureProgress,
                                                     Enrollment, Order, BehaviorEvent, StudentNote)}


@override_settings(DEBUG=True)
class SeedDemoTests(TestCase):
    def test_seed_then_remove_restores_the_database(self):
        real_student = Factory.school_student()
        real_course = Factory.course(title='Real course')
        before = counts()
        out = StringIO()
        call_command('seed_demo', '--days', '21', stdout=out)
        after = counts()
        for model in ('Course', 'Question', 'AssessmentAttempt', 'LectureProgress', 'Order', 'BehaviorEvent', 'StudentNote'):
            self.assertGreater(after[model], before[model], model)
        self.assertGreater(AssessmentAttempt.objects.filter(review_status='REVIEWED').count(), 0)
        self.assertTrue(BehaviorEvent.objects.filter(event_type='video_complete').exists())
        self.assertTrue(BehaviorEvent.objects.filter(event_type='download_tool_detected').exists()
                        or BehaviorEvent.objects.filter(event_type='screenshot_attempt').exists())
        self.assertIn('Demo@12345', out.getvalue())

        with self.assertRaises(CommandError):  # refuses to double-seed
            call_command('seed_demo', stdout=StringIO())

        call_command('seed_demo', '--remove', stdout=StringIO())
        self.assertEqual(counts(), before)
        self.assertFalse(DemoRecord.objects.exists())
        self.assertTrue(User.objects.filter(pk=real_student.pk).exists())
        self.assertTrue(Course.objects.filter(pk=real_course.pk).exists())

    @override_settings(DEBUG=False)
    def test_refuses_in_production(self):
        with self.assertRaises(CommandError):
            call_command('seed_demo', stdout=StringIO())
