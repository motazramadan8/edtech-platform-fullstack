"""SEC-3: the assessment time limit is enforced on the server (start record + server-measured duration)."""
from datetime import timedelta

from django.db import transaction
from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from core.testing import BaseAPITest, Factory
from courses.models import Assessment, AssessmentAttempt, AssessmentQuestion, AssessmentStart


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
        self.assertTrue(resp.data['late'])   # graded, never lost, but the time it took is unknown: marked, with the reason
        attempt = AssessmentAttempt.objects.get()
        self.assertEqual(attempt.duration_seconds, 42)
        self.assertEqual((attempt.start.submitted_late, attempt.start.made_at_submit), (True, True))
        self.assertIn('without a server start record', logs.output[0])

    def family_answers(self):
        """Everything a student and a parent can read about the attempts, as (results detail, student list, parent page)."""
        from accounts.parent_views import learning_analytics
        attempt = AssessmentAttempt.objects.get()
        detail = self.client.get(f'/api/students/me/results/{attempt.pk}/')
        listing = self.client.get('/api/students/me/results/')
        self.assertEqual((detail.status_code, listing.status_code), (200, 200))
        return detail.data, listing.data, learning_analytics(self.student)

    def test_a_forgotten_tab_does_not_take_the_last_attempt_from_the_sitting_in_progress(self):
        """One attempt allowed: a tab past its end wakes up while the student works in a newer sitting."""
        self.exam.max_attempts = 1
        self.exam.save()
        now = timezone.now()
        old, new = (AssessmentStart.objects.create(user=self.student, assessment=self.exam, course=self.course,
                                                   started_at=now - timedelta(minutes=m))
                    for m in (self.exam.time_limit * 3, 1))
        choice = self.mcq.choices.order_by('order')[1].id
        body = {'answers': {str(self.mcq.id): {'selected_choice_ids': [choice]}}, 'duration_seconds': 5}

        def send(start):
            return self.client.post(self.url('submit'), {**body, 'started_at': start.started_at.isoformat()}, format='json')
        resp = send(old)
        self.assertEqual((resp.status_code, resp.json()['code']), (403, 'newer_sitting_open'))
        self.assertFalse(AssessmentAttempt.objects.exists())
        with self.subTest('the newer sitting is handed in: the attempt is its own'), transaction.atomic():
            self.assertEqual(send(new).status_code, 201)
            self.assertEqual(send(old).json()['code'], 'attempts_used_up')
            transaction.set_rollback(True)
        with self.subTest('two attempts allowed: both count'), transaction.atomic():
            Assessment.objects.filter(pk=self.exam.pk).update(max_attempts=2)
            self.assertEqual((send(old).status_code, send(new).status_code), (201, 201))
            transaction.set_rollback(True)
        # The newer one ran out without a submit: the older answers count after all.
        AssessmentStart.objects.filter(pk=new.pk).update(started_at=now - timedelta(minutes=self.exam.time_limit * 2))
        self.assertEqual(send(old).status_code, 201)

    def submit_wrong(self):
        type(self.mcq).objects.filter(pk=self.mcq.pk).update(text='SECRET question')
        for c in self.mcq.choices.all():
            type(c).objects.filter(pk=c.pk).update(text=f'SECRET choice {c.order}')
        choice = list(self.mcq.choices.order_by('order'))[0].id
        return self.client.post(self.url('submit'), {'answers': {str(self.mcq.id): {'selected_choice_ids': [choice]}},
                                                     'duration_seconds': 5}, format='json')

    def test_a_junk_submit_without_a_start_shows_no_question(self):
        resp = self.submit_wrong()
        self.assertEqual(resp.status_code, 201)   # kept and graded
        self.assertEqual((resp.data['review'], resp.data['total_marks']), ([], '1.00'))
        detail, listing, parent = self.family_answers()
        self.assertEqual((detail['records'], detail['summary']['total_marks']), ([], '1.00'))   # the grade is still right
        self.assertEqual(listing['overview']['mistakes'], [])
        for data in (detail, listing, parent):
            self.assertNotIn('SECRET', str(data))

    def test_a_second_submit_without_a_start_is_refused(self):
        self.assertEqual(self.submit_wrong().status_code, 201)
        self.assertEqual(self.submit().status_code, 400)   # the marks of many tries would tell the right answers
        self.assertEqual(AssessmentAttempt.objects.count(), 1)
        self.start()                                       # an ordinary sitting is still open to the student
        resp = self.submit()
        self.assertEqual((resp.status_code, resp.data['late']), (201, False))

    def test_an_attempt_with_a_start_still_shows_its_questions(self):
        self.start()
        resp = self.submit_wrong()
        self.assertEqual(len(resp.data['review']), 1)
        detail, listing, parent = self.family_answers()
        self.assertEqual(len(detail['records']), 1)
        self.assertEqual(len(listing['overview']['mistakes']), 1)
        self.assertIn('SECRET', str(parent))

    def test_a_submit_without_a_start_and_without_a_usable_answer_uses_no_attempt(self):
        written = Factory.question('SHORT_ANSWER')
        AssessmentQuestion.objects.create(assessment=self.exam, question=written, order=1, marks=1)
        q, other = str(self.mcq.id), Factory.question('MCQ').choices.first().pk
        for answers in ({}, {q: {}}, {q: {'selected_choice_ids': [], 'text_answer': '', 'recording_id': None}},
                        {q: {'text_answer': '  '}}, {str(written.id): {'text_answer': ' \u200b\u200d\n'}},
                        {str(written.id): {'text_answer': '\u3164\u2800\ufe0f'}},
                        {q: {'text_answer': 'not a choice'}}, {q: {'selected_choice_ids': [other]}},
                        {'999999': {'selected_choice_ids': [1], 'text_answer': 'x'}}):
            with self.subTest(answers=answers):
                resp = self.client.post(self.url('submit'), {'answers': answers, 'duration_seconds': 5}, format='json')
                self.assertEqual(resp.status_code, 400)
                self.assertEqual((AssessmentAttempt.objects.count(), AssessmentStart.objects.count()), (0, 0))
        self.assertEqual(self.start().status_code, 201)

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
        self.assertEqual(set(again.data), {'started_at', 'deadline', 'time_limit', 'server_now', 'questions'})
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
            resp = self.submit(duration=42)  # no start of MY own: graded and marked
        self.assertTrue(resp.data['late'])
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

    # ── the questions of a timed exam are sent only inside a running sitting (grading.questions_open) ──
    def page(self, client=None):
        return (client or self.client).get(f'/api/courses/{self.course.pk}/assessments/{self.exam.pk}/')

    def leaks(self, resp):
        body = resp.content.decode()
        return [t for t in (self.mcq.text, *self.mcq.choices.values_list('text', flat=True)) if t in body]

    def test_before_the_start_only_the_count_and_the_marks(self):
        page = self.page()
        self.assertEqual((page.data['questions'], page.data['question_count'], page.data['total_marks'],
                          page.data['has_speaking']), ([], 1, '1.00', False))
        self.assertEqual(self.leaks(page), [])

    def test_the_exams_of_a_unit_list_none_either(self):
        module = Factory.module()
        Factory.place(module, course=self.course)
        Factory.place(self.exam, module=module)
        for url in (f'modules/{module.pk}/assessments/', f'modules/{module.pk}/assessments/{self.exam.pk}/', 'tree/',
                    f'modules/{module.pk}/', 'modules/'):
            resp = self.client.get(f'/api/courses/{self.course.pk}/{url}')
            self.assertEqual((url, resp.status_code, self.leaks(resp)), (url, 200, []))

    def test_they_come_with_the_start_and_stay_while_it_runs(self):
        started = self.start()
        self.assertEqual([q['id'] for q in started.data['questions']], [self.mcq.pk])
        self.assertNotIn('is_correct', started.content.decode())
        self.assertEqual(self.page().data['questions'], started.data['questions'])   # a reload
        self.assertEqual(self.start().data['questions'], started.data['questions'])  # resumed

    def test_none_after_the_submit_or_after_the_time(self):
        self.start()
        self.submit()
        self.assertEqual(self.leaks(self.page()), [])
        self.start()
        self.age_start(AssessmentStart.objects.get(attempt__isnull=True), 10 * 60 + 61)
        self.assertEqual(self.leaks(self.page()), [])

    def test_another_students_start_opens_nothing_for_me(self):
        other = APIClient()
        other.force_authenticate(user=Factory.school_student())
        self.start(client=other)
        self.assertEqual(self.leaks(self.page()), [])

    def test_a_refused_start_sends_none(self):
        self.exam.closes_at = timezone.now() - timedelta(hours=1)
        self.exam.save(update_fields=['closes_at'])
        resp = self.start()
        self.assertEqual((resp.status_code, self.leaks(resp)), (403, []))

    def test_staff_and_exams_without_a_time_limit_get_them_as_before(self):
        staff = APIClient()
        staff.force_authenticate(user=Factory.staff(superuser=True))
        self.assertEqual(len(self.page(staff).data['questions']), 1)
        self.exam.time_limit = None
        self.exam.save(update_fields=['time_limit'])
        self.assertEqual(len(self.page().data['questions']), 1)
        self.assertNotIn('questions', self.start().data)

    def test_an_empty_submit_before_the_time_ends_records_nothing(self):
        # a page from before a deploy draws an empty exam: after a reload the sitting goes on
        self.start()
        resp = self.client.post(self.url('submit'), {'answers': {}}, format='json')
        self.assertEqual((resp.status_code, AssessmentAttempt.objects.count()), (400, 0))
        self.age_start(AssessmentStart.objects.get(), 10 * 60 + 5)   # the time is up: an unanswered exam is handed in
        self.assertEqual(self.client.post(self.url('submit'), {'answers': {}}, format='json').status_code, 201)
