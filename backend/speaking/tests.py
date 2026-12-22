"""AI speaking (docs/AI_SPEAKING_LMS.md): the feature OFF changes nothing; ON, against the fake reviewer service
(no network anywhere)."""
import json
from decimal import Decimal
from io import StringIO
from unittest import mock

from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management import call_command

from core.testing import BaseAPITest, Factory
from courses.models import AnswerReview, AssessmentAttempt, AssessmentQuestion, Question
from interactive.testing import features
from payments.models import Enrollment

from . import client as reviewer
from . import services
from .models import SpeakingAttempt, SpeakingConfig, SpeakingSettings

REAL_GET_CLIENT = reviewer.get_client
ON, OFF = features('exams', 'ai_speaking'), features('exams')
POINTS = {'accuracy': '3', 'fluency': '2', 'completeness': '1'}   # sums to the question's 6 marks


def audio(name='a.webm', ctype='audio/webm', size=200):
    return SimpleUploadedFile(name, b'x' * size, content_type=ctype)


class _Base(BaseAPITest):
    def setUp(self):
        super().setUp()
        self.fake = reviewer.FakeReviewerClient()
        patcher = mock.patch('speaking.client.get_client', lambda: self.fake)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.student = Factory.school_student()
        self.course = Factory.course(price='100')
        Enrollment.objects.create(user=self.student, course=self.course)
        self.mcq = Factory.question('MCQ', correct=(0,))
        self.q = Question.objects.create(question_type='SPEAKING', text='Read aloud', default_marks=6)
        SpeakingConfig.objects.create(question=self.q, reference_text='I have been studying English',
                                      max_attempts=2, criteria_points=POINTS)
        self.exam = Factory.assessment([(self.q, 6), (self.mcq, 1)], title='Exam')
        Factory.place(self.exam, course=self.course)
        self.base = f'/api/courses/{self.course.pk}/assessments/{self.exam.pk}'
        self.rec_url = f'{self.base}/speaking/{self.q.pk}/recordings/'
        self.superuser = Factory.staff(superuser=True)

    def record(self, **extra):
        self.client.force_authenticate(self.student)
        return self.client.post(self.rec_url, {'audio': audio(), **extra}, format='multipart')

    def submit(self, recording_id=None, mcq_right=True):
        self.client.force_authenticate(self.student)
        answers = {str(self.mcq.pk): {'selected_choice_ids': [self.mcq.choices.get(order=0 if mcq_right else 1).pk]}}
        if recording_id is not None:
            answers[str(self.q.pk)] = {'recording_id': recording_id}
        return self.client.post(f'{self.base}/submit/', {'answers': answers, 'duration_seconds': 30}, format='json')

    def finish(self, sa, **kw):
        self.fake.finish(sa.attempt_key, **kw)
        sa.refresh_from_db()
        return services.refresh(sa)


class OffChangesNothingTests(_Base):
    def test_question_type_and_bank(self):
        with OFF:
            self.client.force_authenticate(self.superuser)
            types = [t['value'] for t in self.client.get('/api/courses/question-types/').json()]
            self.assertEqual(types, ['MCQ', 'MULTI_SELECT', 'TRUE_FALSE', 'SHORT_ANSWER'])
            rows = self.client.get('/api/dashboard/library/questions/').json()
            rows = rows['results'] if isinstance(rows, dict) else rows
            self.assertNotIn(self.q.pk, [r['id'] for r in rows])
            self.assertTrue(all('speaking' not in r for r in rows))
            r = self.client.post('/api/dashboard/library/questions/', {
                'question_type': 'SPEAKING', 'text': 'x', 'speaking': {'reference_text': 'hi', 'criteria_points': POINTS}},
                format='json')
            self.assertEqual(r.status_code, 400)

    def test_every_route_is_404(self):
        urls = [self.rec_url, f'{self.rec_url}1/', '/api/students/me/speaking-usage/',
                '/api/dashboard/speaking/settings/', '/api/dashboard/speaking/pool/', '/api/dashboard/speaking/students/',
                '/api/dashboard/speaking/packs/', '/api/dashboard/speaking/extra-requests/',
                f'/api/dashboard/speaking/courses/{self.course.pk}/estimate/', '/api/dashboard/speaking/audio/x/']
        with OFF:
            for user in (None, self.student, self.superuser):
                self.client.force_authenticate(user)
                for url in urls:
                    with self.subTest(user=user, url=url):
                        self.assertEqual(self.client.get(url).status_code, 404)

    def test_exam_ignores_a_leftover_speaking_question(self):
        with OFF:
            self.client.force_authenticate(self.student)
            qs = self.client.get(f'{self.base}/').json()['questions']
            self.assertEqual([x['id'] for x in qs], [self.mcq.pk])
            r = self.submit()
            self.assertEqual(r.status_code, 201)
            self.assertEqual(r.json()['total_marks'], '1.00')
            attempt = AssessmentAttempt.objects.get()
            self.assertEqual(attempt.review_status, 'AUTO')
            self.assertFalse(SpeakingAttempt.objects.exists())
        self.assertEqual(self.fake.calls, [])


@ON
class QuestionBankTests(_Base):
    def test_create_and_read_a_speaking_question(self):
        self.client.force_authenticate(self.superuser)
        body = {'question_type': 'SPEAKING', 'text': 'Say it',
                'speaking': {'reference_text': 'Good morning', 'max_recording_seconds': 12, 'max_attempts': 3,
                             'criteria_points': {'accuracy': '2', 'fluency': '1.5', 'completeness': '0.5'}}}
        r = self.client.post('/api/dashboard/library/questions/', body, format='json')
        self.assertEqual(r.status_code, 201, r.content)
        data = r.json()
        self.assertEqual(data['speaking']['seconds_per_attempt'], 12)
        self.assertEqual(data['speaking']['max_attempts'], 3)
        self.assertEqual(Decimal(data['default_marks']), Decimal('4'))
        self.assertIn('SPEAKING', [t['value'] for t in self.client.get('/api/courses/question-types/').json()])
        bad = {**body, 'speaking': {**body['speaking'], 'max_recording_seconds': 31}}
        self.assertEqual(self.client.post('/api/dashboard/library/questions/', bad, format='json').status_code, 400)
        no_cfg = {'question_type': 'SPEAKING', 'text': 'x'}
        self.assertEqual(self.client.post('/api/dashboard/library/questions/', no_cfg, format='json').status_code, 400)

    def test_course_estimate(self):
        self.client.force_authenticate(self.superuser)
        r = self.client.get(f'/api/dashboard/speaking/courses/{self.course.pk}/estimate/')
        self.assertEqual(r.json(), {'questions': 1, 'minutes_per_student': 1.0})   # 30 s x 2 attempts


@ON
class RecordingTests(_Base):
    def test_record_then_pending_then_ready(self):
        r = self.record(duration_seconds=10)
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual((r.json()['status'], r.json()['attempt_no'], r.json()['attempts_left']), ('pending', 1, 1))
        sa = SpeakingAttempt.objects.get()
        self.assertEqual(sa.attempt_key, f'u{self.student.pk}-a{self.exam.pk}-q{self.q.pk}-n1')
        self.assertTrue(sa.remote_id)
        self.assertTrue(self.finish(sa))
        got = self.client.get(f'{self.rec_url}{sa.pk}/').json()
        self.assertEqual(got['status'], 'ready')
        self.assertEqual(got['points'], {'accuracy': '2.40', 'fluency': '1.00', 'completeness': '1.00'})
        self.assertEqual(got['total_points'], '4.40')
        self.assertTrue(got['evaluation'])

    def test_no_personal_data_reaches_the_service(self):
        self.record()
        call = self.fake.calls[0]
        blob = json.dumps({k: v for k, v in call.items()})
        profile = self.student.student_profile
        for secret in (self.student.phone_number, profile.first_name, profile.last_name, profile.personal_phone):
            self.assertNotIn(secret, blob)
        self.assertEqual(call['student_ref'], f'u{self.student.pk}')
        self.assertEqual(call['criteria'], POINTS)

    def test_idempotent_resubmit_never_double_submits(self):
        self.assertEqual(self.record().status_code, 201)
        again = self.record(attempt_no=1)
        self.assertEqual(again.status_code, 200)
        self.assertEqual(SpeakingAttempt.objects.count(), 1)
        self.assertEqual(len(self.fake.calls), 1)

    def test_resend_when_the_service_never_accepted_it(self):
        self.fake.fail_with = reviewer.ReviewerError('down')
        self.assertEqual(self.record().status_code, 503)
        self.assertEqual(SpeakingAttempt.objects.count(), 0)   # a refused send is not an attempt
        self.fake.fail_with = None
        self.assertEqual(self.record().json()['attempt_no'], 1)

    def test_max_attempts(self):
        self.assertEqual(self.record().status_code, 201)
        self.assertEqual(self.record().json()['attempts_left'], 0)
        r = self.record()
        self.assertEqual((r.status_code, r.json()['code']), (403, 'max_attempts'))
        self.assertEqual(SpeakingAttempt.objects.count(), 2)

    def test_minutes_used_up(self):
        self.fake.used_ms[f'u{self.student.pk}'] = 20 * 60_000
        r = self.record()
        self.assertEqual((r.status_code, r.json()['code']), (403, 'minutes_used_up'))
        self.assertEqual(SpeakingAttempt.objects.count(), 0)   # does not burn an attempt

    def test_bad_input_and_guards(self):
        self.client.force_authenticate(self.student)
        r = self.client.post(self.rec_url, {'audio': audio('a.txt', 'text/plain')}, format='multipart')
        self.assertEqual(r.status_code, 415)
        self.assertEqual(self.client.post(self.rec_url, {}, format='multipart').status_code, 400)
        r = self.client.post(self.rec_url, {'audio': audio(), 'duration_seconds': 45}, format='multipart')
        self.assertEqual(r.json()['code'], 'recording_too_long')
        other = Factory.school_student()   # no licence for the course
        self.client.force_authenticate(other)
        self.assertEqual(self.client.post(self.rec_url, {'audio': audio()}, format='multipart').status_code, 403)
        wrong_q = f'{self.base}/speaking/{self.mcq.pk}/recordings/'
        self.client.force_authenticate(self.student)
        self.assertEqual(self.client.post(wrong_q, {'audio': audio()}, format='multipart').status_code, 404)
        self.client.force_authenticate(self.superuser)
        self.assertEqual(self.client.post(self.rec_url, {'audio': audio()}, format='multipart').status_code, 403)

    def test_other_students_recording_is_404(self):
        self.record()
        sa = SpeakingAttempt.objects.get()
        other = Factory.school_student()
        Enrollment.objects.create(user=other, course=self.course)
        self.client.force_authenticate(other)
        self.assertEqual(self.client.get(f'{self.rec_url}{sa.pk}/').status_code, 404)

    def test_not_configured_is_a_clean_503(self):
        with mock.patch('speaking.client.get_client', lambda: None):
            self.client.force_authenticate(self.student)
            r = self.client.post(self.rec_url, {'audio': audio()}, format='multipart')
            self.assertEqual((r.status_code, r.json()['code']), (503, 'not_configured'))
            self.assertEqual(self.client.get('/api/students/me/speaking-usage/').status_code, 503)
            self.client.force_authenticate(self.superuser)
            self.assertEqual(self.client.get('/api/dashboard/speaking/pool/').status_code, 503)

    def test_get_client_reads_the_environment_settings(self):
        from django.test import override_settings
        real = REAL_GET_CLIENT
        with override_settings(AI_SPEAKING={'URL': '', 'API_KEY': ''}):
            self.assertIsNone(real())
        with override_settings(AI_SPEAKING={'URL': 'http://x.invalid', 'API_KEY': 'k'}):
            self.assertIsInstance(real(), reviewer.ReviewerClient)


@ON
class ExamSubmitTests(_Base):
    def ready_recording(self, auto=False):
        self.record()
        sa = SpeakingAttempt.objects.get()
        if auto:
            self.finish(sa)
        return sa

    def test_pending_is_like_an_essay_then_ready_writes_an_ai_review(self):
        sa = self.ready_recording()
        r = self.submit(sa.pk)
        self.assertEqual(r.status_code, 201, r.content)
        body = r.json()
        self.assertEqual((body['total_marks'], body['gradable_marks']), ('7.00', '1.00'))   # speaking not gradable yet
        attempt = AssessmentAttempt.objects.get()
        self.assertEqual(attempt.review_status, 'PENDING')
        self.assertFalse(AnswerReview.objects.exists())
        sa.refresh_from_db()
        self.assertEqual(sa.exam_attempt_id, attempt.pk)
        self.assertTrue(self.finish(sa))
        review = AnswerReview.objects.get()
        self.assertIsNone(review.reviewed_by)
        self.assertEqual((review.question_id, review.marks_awarded), (self.q.pk, Decimal('4.40')))
        attempt.refresh_from_db()
        self.assertEqual(attempt.review_status, 'REVIEWED')
        self.assertEqual(attempt.final_marks, Decimal('5.40'))   # 4.40 + the right MCQ
        self.assertIsNone(attempt.reviewed_by)

    def test_ready_before_submit_is_marked_at_once(self):
        sa = self.ready_recording(auto=True)
        self.submit(sa.pk)
        attempt = AssessmentAttempt.objects.get()
        self.assertEqual(attempt.review_status, 'REVIEWED')
        self.assertEqual(AnswerReview.objects.get().marks_awarded, Decimal('4.40'))

    def test_default_is_the_latest_recording(self):
        self.record()
        self.record()
        latest = SpeakingAttempt.objects.get(attempt_no=2)
        self.submit()
        attempt = AssessmentAttempt.objects.get()
        rec = next(r for r in attempt.answers if r['id'] == self.q.pk)
        self.assertEqual(rec['speaking']['recording_id'], latest.pk)

    def test_a_chosen_recording_must_be_the_students_own(self):
        self.assertEqual(self.submit(999999).status_code, 400)
        self.assertFalse(AssessmentAttempt.objects.exists())

    def test_the_person_who_reviews_wins(self):
        sa = self.ready_recording()
        self.submit(sa.pk)
        attempt = AssessmentAttempt.objects.get()
        teacher = Factory.staff(roles=('Teacher',))
        self.client.force_authenticate(teacher)
        r = self.client.post(f'/api/dashboard/exam-review/attempts/{attempt.pk}/grade/', {
            'answers': [{'question_id': self.q.pk, 'marks_awarded': '1.50', 'feedback': 'ok'}], 'finalize': False},
            format='json')
        self.assertEqual(r.status_code, 200, r.content)
        self.assertTrue(self.finish(sa))   # the AI result arrives after the teacher
        review = AnswerReview.objects.get()
        self.assertEqual((review.marks_awarded, review.reviewed_by_id), (Decimal('1.50'), teacher.pk))
        # the teacher's draft is not finalized by the late AI result
        self.assertEqual(AssessmentAttempt.objects.get().review_status, 'PENDING')

    def test_override_after_the_ai_result_by_criteria(self):
        sa = self.ready_recording(auto=True)
        self.submit(sa.pk)
        attempt = AssessmentAttempt.objects.get()
        teacher = Factory.staff(roles=('Teacher',))
        self.client.force_authenticate(teacher)
        r = self.client.post(f'/api/dashboard/exam-review/attempts/{attempt.pk}/grade/', {
            'answers': [{'question_id': self.q.pk, 'criteria_points': {'accuracy': '3', 'fluency': '2',
                                                                      'completeness': '0'}}]}, format='json')
        self.assertEqual(r.status_code, 200, r.content)
        review = AnswerReview.objects.get()
        self.assertEqual((review.marks_awarded, review.reviewed_by_id), (Decimal('5.00'), teacher.pk))
        sa.refresh_from_db()
        self.assertEqual(sa.override_points['accuracy'], '3.00')
        bad = self.client.post(f'/api/dashboard/exam-review/attempts/{attempt.pk}/grade/', {
            'answers': [{'question_id': self.q.pk, 'criteria_points': {'accuracy': '9'}}]}, format='json')
        self.assertEqual(bad.status_code, 400)

    def test_failed_recording_waits_for_the_teacher(self):
        sa = self.ready_recording()
        self.submit(sa.pk)
        self.finish(sa, status='failed', error='provider down')
        sa.refresh_from_db()
        self.assertEqual(sa.status, 'failed')
        self.assertFalse(AnswerReview.objects.exists())
        self.assertEqual(AssessmentAttempt.objects.get().review_status, 'PENDING')

    def test_student_result_shows_points_and_evaluation(self):
        sa = self.ready_recording(auto=True)
        attempt_id = self.submit(sa.pk).json()['id']
        self.client.force_authenticate(self.student)
        detail = self.client.get(f'/api/students/me/results/{attempt_id}/').json()
        rec = next(r for r in detail['records'] if r['id'] == self.q.pk)
        self.assertEqual(rec['speaking']['status'], 'ready')
        self.assertEqual(rec['speaking']['points']['accuracy'], '2.40')
        self.assertNotIn('audio_url', rec['speaking'])   # staff only


@ON
class OutOfMinutesPolicyTests(_Base):
    def run_policy(self, policy):
        row = SpeakingSettings.load()
        row.out_of_minutes_policy = policy
        row.save()
        self.fake.used_ms[f'u{self.student.pk}'] = 20 * 60_000
        self.assertEqual(self.record().status_code, 403)
        r = self.submit()
        self.assertEqual(r.status_code, 201, r.content)
        return r.json(), AssessmentAttempt.objects.get()

    def test_remove_from_total_is_the_default(self):
        body, attempt = self.run_policy('remove_from_total')
        self.assertEqual(body['total_marks'], '1.00')
        self.assertEqual(attempt.review_status, 'REVIEWED')
        self.assertEqual(attempt.final_marks, Decimal('1.00'))

    def test_zero(self):
        body, attempt = self.run_policy('zero')
        self.assertEqual(body['total_marks'], '7.00')
        self.assertEqual(attempt.final_marks, Decimal('1.00'))
        self.assertEqual(AnswerReview.objects.get().marks_awarded, 0)

    def test_teacher_decides(self):
        body, attempt = self.run_policy('teacher_decides')
        self.assertEqual(attempt.review_status, 'PENDING')
        self.assertFalse(AnswerReview.objects.exists())

    def test_skipped_with_minutes_left_is_zero(self):
        r = self.submit()
        self.assertEqual(r.json()['total_marks'], '7.00')
        self.assertEqual(AnswerReview.objects.get().marks_awarded, 0)


@ON
class StaffTests(_Base):
    def test_permissions(self):
        for user, code in ((None, 401), (self.student, 403), (Factory.staff(), 403)):
            self.client.force_authenticate(user)
            self.assertEqual(self.client.get('/api/dashboard/speaking/settings/').status_code, code, user)
        teacher = Factory.staff(roles=('Teacher',))   # may read (view_course) but not change
        self.client.force_authenticate(teacher)
        self.assertEqual(self.client.get('/api/dashboard/speaking/settings/').status_code, 200)
        self.assertEqual(self.client.put('/api/dashboard/speaking/settings/', {'show_usage_page': False},
                                         format='json').status_code, 403)
        self.assertEqual(self.client.post('/api/dashboard/speaking/extra-requests/', {'minutes': 1000},
                                          format='json').status_code, 403)
        manager = Factory.staff(roles=('Content Manager',))
        self.client.force_authenticate(manager)
        r = self.client.put('/api/dashboard/speaking/settings/', {'show_usage_page': False,
                                                                   'out_of_minutes_policy': 'zero',
                                                                   'default_student_minutes': 10}, format='json')
        self.assertEqual(r.json(), {'default_student_minutes': 10, 'show_usage_page': False,
                                    'out_of_minutes_policy': 'zero'})
        self.assertEqual(self.client.put('/api/dashboard/speaking/settings/', {'out_of_minutes_policy': 'x'},
                                         format='json').status_code, 400)

    def test_pool_students_limit_packs_extra(self):
        self.record()
        self.client.force_authenticate(self.superuser)
        self.assertEqual(self.client.get('/api/dashboard/speaking/pool/').json()['limit_minutes'], 20000.0)
        rows = self.client.get('/api/dashboard/speaking/students/').json()['results']
        self.assertEqual([(r['user_id'], r['limit_minutes']) for r in rows], [(self.student.pk, 20.0)])
        r = self.client.put(f'/api/dashboard/speaking/students/{self.student.pk}/limit/', {'minutes': 45}, format='json')
        self.assertEqual(r.json()['limit_minutes'], 45.0)
        self.assertEqual(self.client.put(f'/api/dashboard/speaking/students/{self.student.pk}/limit/', {'minutes': 0},
                                         format='json').status_code, 400)
        self.assertEqual(self.client.get('/api/dashboard/speaking/students/?search=zzzz').json()['count'], 0)
        packs = self.client.get('/api/dashboard/speaking/packs/').json()['results']
        self.assertEqual([p['minutes'] for p in packs], [1000, 5000])   # prices come from the service
        r = self.client.post('/api/dashboard/speaking/extra-requests/', {'minutes': 1000}, format='json')
        self.assertEqual(r.status_code, 201)
        self.assertEqual(self.client.post('/api/dashboard/speaking/extra-requests/', {'minutes': 7},
                                          format='json').status_code, 400)
        self.assertEqual(len(self.client.get('/api/dashboard/speaking/extra-requests/').json()['results']), 1)

    def test_packs_without_service_prices(self):
        with mock.patch.object(self.fake, 'packs', side_effect=reviewer.NotAvailable('packs')):
            self.client.force_authenticate(self.superuser)
            packs = self.client.get('/api/dashboard/speaking/packs/').json()['results']
        self.assertEqual(packs, [{'minutes': 1000, 'price_usd': None}, {'minutes': 5000, 'price_usd': None}])

    def test_review_payload_and_audio_proxy(self):
        self.record()
        sa = SpeakingAttempt.objects.get()
        attempt_id = self.submit(sa.pk).json()['id']
        self.fake.finish(sa.attempt_key)   # the dashboard visit asks the service itself
        self.client.force_authenticate(Factory.staff(roles=('Teacher',)))
        detail = self.client.get(f'/api/dashboard/exam-review/attempts/{attempt_id}/').json()
        rec = next(r for r in detail['records'] if r['id'] == self.q.pk)['speaking']
        self.assertEqual(rec['status'], 'ready')
        self.assertEqual(rec['transcript'], 'I have been studying English')
        self.assertEqual(rec['points']['fluency'], '1.00')
        self.assertEqual(rec['max_points'], POINTS)
        self.assertIn('/api/dashboard/speaking/audio/', rec['audio_url'])
        self.assertEqual(AnswerReview.objects.get().reviewed_by, None)
        self.client.force_authenticate(None)   # the <audio> tag carries no bearer token
        path = rec['audio_url'].split('testserver')[-1]
        gone = self.client.get(path)
        self.assertEqual((gone.status_code, gone.json()['code']), (404, 'audio_unavailable'))
        self.fake.audio_available = True
        ok = self.client.get(path)
        self.assertEqual((ok.status_code, ok.content, ok['Content-Type']), (200, b'RIFFfake', 'audio/wav'))
        self.assertEqual(self.client.get('/api/dashboard/speaking/audio/not-a-token/').status_code, 404)


@ON
class StudentUsageTests(_Base):
    def test_usage_and_hide(self):
        self.client.force_authenticate(self.student)
        r = self.client.get('/api/students/me/speaking-usage/')
        self.assertEqual(r.json(), {'used_minutes': 0.0, 'remaining_minutes': 20.0, 'allowance_minutes': 20.0,
                                    'resets_on': '2027-01-01', 'recent_recordings': []})
        row = SpeakingSettings.load()
        row.show_usage_page = False
        row.save()
        self.assertEqual(self.client.get('/api/students/me/speaking-usage/').status_code, 404)


@ON
class SyncCommandTests(_Base):
    def test_sync_refreshes_pending_and_drops_unsent(self):
        self.record()
        sa = SpeakingAttempt.objects.get()
        self.submit(sa.pk)
        self.fake.finish(sa.attempt_key)
        stale = SpeakingAttempt.objects.create(user=self.student, assessment=self.exam, question_id=self.q.pk,
                                               attempt_no=9, attempt_key='u1-a1-q1-n9')
        SpeakingAttempt.objects.filter(pk=stale.pk).update(created_at='2020-01-01T00:00:00Z')
        out = StringIO()
        call_command('sync_speaking', stdout=out)
        self.assertIn('checked 1, updated 1, dropped 1', out.getvalue())
        sa.refresh_from_db()
        self.assertEqual(sa.status, 'ready')
        self.assertEqual(AssessmentAttempt.objects.get().review_status, 'REVIEWED')

    def test_sync_does_nothing_while_off(self):
        out = StringIO()
        with OFF:
            call_command('sync_speaking', stdout=out)
        self.assertIn('off', out.getvalue())


@ON
class StudentShapeTests(_Base):
    def question(self):
        self.client.force_authenticate(self.student)
        qs = self.client.get(f'{self.base}/').json()['questions']
        return next(x for x in qs if x['id'] == self.q.pk)['speaking']

    def test_question_payload_and_one_service_call(self):
        sp = self.question()   # no recordings: the service is not asked at all
        self.assertEqual((sp['attempts_made'], sp['latest_recording_id'], sp['minutes_used_up'], sp['resets_on']),
                         (0, None, False, None))
        self.assertEqual(sp['out_of_minutes_policy'], 'remove_from_total')
        self.assertEqual(sp['criteria_points'], POINTS)
        self.record()
        sa = SpeakingAttempt.objects.get()
        with mock.patch.object(self.fake, 'student_quota', wraps=self.fake.student_quota) as quota:
            sp = self.question()
            self.assertEqual(quota.call_count, 1)
        self.assertEqual((sp['attempts_made'], sp['latest_recording_id'], sp['resets_on']), (1, sa.pk, '2027-01-01'))
        self.fake.used_ms[f'u{self.student.pk}'] = 20 * 60_000
        self.assertTrue(self.question()['minutes_used_up'])
        self.fake.fail_with = reviewer.ReviewerError('down')
        self.assertFalse(self.question()['minutes_used_up'])   # fail open

    def test_recording_payload_extras_and_recent(self):
        self.record()
        sa = SpeakingAttempt.objects.get()
        self.finish(sa, status='failed', error='boom')
        got = self.client.get(f'{self.rec_url}{sa.pk}/').json()
        self.assertEqual((got['status'], got['error']), ('failed', 'boom'))
        self.assertNotIn('word_errors', got)
        self.client.post(self.rec_url, {'audio': audio()}, format='multipart')
        sa2 = SpeakingAttempt.objects.get(attempt_no=2)
        self.finish(sa2)
        self.assertEqual(self.client.get(f'{self.rec_url}{sa2.pk}/').json()['word_errors'][0]['word'], 'studying')
        self.assertNotIn('error', self.client.get(f'{self.rec_url}{sa2.pk}/').json())
        usage = self.client.get('/api/students/me/speaking-usage/').json()
        self.assertEqual([r['id'] for r in usage['recent_recordings']], [sa2.pk, sa.pk])
        self.assertEqual(sorted(usage['recent_recordings'][0]),
                         ['created_at', 'exam_title', 'id', 'question_id', 'recording_seconds', 'status'])
