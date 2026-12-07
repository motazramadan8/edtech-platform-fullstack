"""SEC-3: the assessment time limit is enforced on the server (start record + server-measured duration)."""
from datetime import timedelta

from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from core.testing import BaseAPITest, Factory
from courses.models import AssessmentAttempt, AssessmentStart


@override_settings(EXAM_SUBMIT_GRACE_SECONDS=60)
class ExamTimeLimitTests(BaseAPITest):
    def setUp(self):
        super().setUp()
        self.mcq = Factory.question('MCQ', correct=(1,))
        self.exam = Factory.assessment([(self.mcq, 1)])
        self.exam.time_limit = 10  # minutes
        self.exam.save(update_fields=['time_limit'])
        self.course = Factory.course()
        Factory.place(self.exam, course=self.course)
        self.student = Factory.school_student()
        self.client = self.auth(self.student)

    def url(self, action, assessment=None):
        return f'/api/courses/{self.course.pk}/assessments/{(assessment or self.exam).pk}/{action}/'

    def start(self, client=None, assessment=None):
        return (client or self.client).post(self.url('start', assessment), {}, format='json')

    def submit(self, client=None, assessment=None, duration=30):
        choice = list(self.mcq.choices.order_by('order'))[1].id
        return (client or self.client).post(
            self.url('submit', assessment),
            {'answers': {str(self.mcq.id): {'selected_choice_ids': [choice]}}, 'duration_seconds': duration},
            format='json')

    def age_start(self, start, seconds):
        AssessmentStart.objects.filter(pk=start.pk).update(started_at=timezone.now() - timedelta(seconds=seconds))

    def test_on_time_submission_uses_the_server_duration(self):
        self.assertEqual(self.start().status_code, 201)
        start = AssessmentStart.objects.get()
        self.age_start(start, 5 * 60)
        resp = self.submit(duration=1)  # the client claims 1 s; the server measured ~300 s
        self.assertEqual(resp.status_code, 201)
        self.assertFalse(resp.data['late'])
        attempt = AssessmentAttempt.objects.get()
        self.assertGreaterEqual(attempt.duration_seconds, 300)
        self.assertLess(attempt.duration_seconds, 330)
        start.refresh_from_db()
        self.assertEqual(start.attempt, attempt)
        self.assertFalse(start.submitted_late)

    def test_within_grace_is_on_time(self):
        self.start()
        self.age_start(AssessmentStart.objects.get(), 10 * 60 + 30)
        resp = self.submit()
        self.assertEqual(resp.status_code, 201)
        self.assertFalse(resp.data['late'])

    def test_late_submission_is_accepted_graded_and_marked_late(self):
        self.start()
        start = AssessmentStart.objects.get()
        self.age_start(start, 10 * 60 + 61 + 5)
        resp = self.submit(duration=60)
        self.assertEqual(resp.status_code, 201)  # no student work is lost
        self.assertTrue(resp.data['late'])
        self.assertEqual(resp.data['score'], 1)  # still graded
        attempt = AssessmentAttempt.objects.get()
        self.assertGreaterEqual(attempt.duration_seconds, 10 * 60 + 66)
        self.assertEqual(len(attempt.answers), 1)
        start.refresh_from_db()
        self.assertEqual(start.attempt, attempt)
        self.assertTrue(start.submitted_late)

    def test_no_start_record_keeps_the_old_behaviour_and_logs(self):
        with self.assertLogs('courses.grading', level='WARNING') as logs:
            resp = self.submit(duration=42)
        self.assertEqual(resp.status_code, 201)
        self.assertFalse(resp.data['late'])
        self.assertEqual(AssessmentAttempt.objects.get().duration_seconds, 42)
        self.assertIn('without a server start record', logs.output[0])

    def test_no_time_limit_is_unchanged(self):
        self.exam.time_limit = None
        self.exam.save(update_fields=['time_limit'])
        self.assertEqual(self.start().status_code, 201)
        start = AssessmentStart.objects.get()
        self.age_start(start, 5 * 3600)
        resp = self.submit(duration=42)
        self.assertEqual(resp.status_code, 201)
        self.assertFalse(resp.data['late'])
        self.assertEqual(AssessmentAttempt.objects.get().duration_seconds, 42)  # client duration, as before
        start.refresh_from_db()
        self.assertFalse(start.submitted_late)

    def test_repeated_start_is_idempotent_and_does_not_reset_the_clock(self):
        first = self.start()
        self.assertEqual(first.status_code, 201)
        start = AssessmentStart.objects.get()
        self.age_start(start, 4 * 60)
        start.refresh_from_db()
        again = self.start()
        self.assertEqual(again.status_code, 200)
        self.assertEqual(AssessmentStart.objects.count(), 1)
        self.assertEqual(again.data['started_at'], start.started_at)
        self.assertEqual(again.data['deadline'], start.started_at + timedelta(seconds=10 * 60 + 60))

    def test_start_returns_the_server_clock_for_the_page_countdown(self):
        # SEC-3b: the page counts down to started_at + time_limit using these server times (not the device clock).
        before = timezone.now()
        first = self.start()
        start = AssessmentStart.objects.get()
        self.age_start(start, 4 * 60)
        start.refresh_from_db()
        again = self.start()
        self.assertEqual(set(again.data), {'started_at', 'deadline', 'time_limit', 'server_now'})
        self.assertGreaterEqual(first.data['server_now'], before)
        self.assertEqual(again.data['time_limit'], 10)
        remaining = start.started_at + timedelta(minutes=10) - again.data['server_now']
        self.assertTrue(timedelta(minutes=5, seconds=50) < remaining <= timedelta(minutes=6), remaining)

    def test_start_after_submit_opens_a_new_attempt_clock(self):
        self.start()
        self.submit()
        self.assertEqual(self.start().status_code, 201)
        self.assertEqual(AssessmentStart.objects.filter(attempt__isnull=True).count(), 1)

    def test_an_expired_open_start_is_replaced_by_a_new_one(self):
        self.start()
        old = AssessmentStart.objects.get()
        self.age_start(old, 2 * 3600)  # abandoned (tab closed) long ago
        self.assertEqual(self.start().status_code, 201)
        resp = self.submit()
        self.assertFalse(resp.data['late'])
        old.refresh_from_db()
        self.assertIsNone(old.attempt)  # kept as history, not reused

    def test_another_students_start_does_not_count(self):
        other = Factory.school_student()
        other_client = APIClient()
        other_client.force_authenticate(user=other)
        # The other student starts long ago; this student never starts.
        self.assertEqual(self.start(client=other_client).status_code, 201)
        theirs = AssessmentStart.objects.get(user=other)
        self.age_start(theirs, 2 * 3600)
        with self.assertLogs('courses.grading', level='WARNING'):
            resp = self.submit(duration=42)  # no start of MY own: old behaviour, not late
        self.assertFalse(resp.data['late'])
        self.assertEqual(AssessmentAttempt.objects.get(user=self.student).duration_seconds, 42)
        theirs.refresh_from_db()
        self.assertIsNone(theirs.attempt)  # my submit did not consume their start

    def test_deleting_an_attempt_does_not_reopen_its_start(self):
        self.start()
        self.submit()
        AssessmentAttempt.objects.all().delete()
        self.assertFalse(AssessmentStart.objects.filter(attempt__isnull=True).exists())

    def test_start_requires_the_same_access_as_submit(self):
        hidden = Factory.assessment([(self.mcq, 1)], title='Not placed')
        self.assertEqual(self.start(assessment=hidden).status_code, 404)
        paid = Factory.course(price='100', title='Paid')
        Factory.place(hidden, course=paid)
        resp = self.client.post(f'/api/courses/{paid.pk}/assessments/{hidden.pk}/start/', {}, format='json')
        self.assertEqual(resp.status_code, 403)
        self.assertEqual(self.anon_start().status_code, 401)
        self.assertFalse(AssessmentStart.objects.exists())

    def anon_start(self):
        return APIClient().post(self.url('start'), {}, format='json')
