"""AI speaking (docs/AI_SPEAKING_LMS.md): the feature OFF changes nothing; ON, against the fake reviewer service
(no network anywhere)."""
import io
import json
import wave
from datetime import timedelta
from decimal import Decimal
from io import StringIO
from unittest import mock

from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management import CommandError, call_command
from django.db import DatabaseError
from django.utils import timezone

from core.testing import BaseAPITest, Factory, image_upload
from courses.models import AnswerReview, Assessment, AssessmentAttempt, AssessmentQuestion, AssessmentStart, Question
from interactive.testing import features
from payments.models import Enrollment

from . import client as reviewer
from . import locales, services
from .models import MinutesRefusal, SpeakingAttempt, SpeakingConfig, SpeakingSettings

REAL_GET_CLIENT = reviewer.get_client
ON, OFF = features('exams', 'ai_speaking'), features('exams')
POINTS = {'accuracy': '3', 'fluency': '2', 'completeness': '1'}   # sums to the question's 6 marks


def wav(seconds=2, rate=16000, channels=1):
    buf = io.BytesIO()
    with wave.open(buf, 'wb') as w:
        w.setnchannels(channels)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(b'\x00\x00' * int(rate * seconds * channels))
    return buf.getvalue()


def audio(name='a.wav', ctype='audio/wav', seconds=2, **kw):
    return SimpleUploadedFile(name, wav(seconds, **kw), content_type=ctype)


class _Base(BaseAPITest):
    def setUp(self):
        super().setUp()
        cache.delete_many([locales.FRESH_KEY, locales.LAST_KEY])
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
                '/api/dashboard/speaking/packs/', '/api/dashboard/speaking/locales/', '/api/dashboard/speaking/extra-requests/',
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

    def test_a_photo_alone_keeps_the_speaking_settings(self):
        self.client.force_authenticate(self.superuser)
        url = '/api/dashboard/library/questions/'
        points = {'accuracy': '2', 'fluency': '1', 'completeness': '1'}
        body = {'question_type': 'SPEAKING', 'text': 'Say it',
                'speaking': {'reference_text': 'Good morning', 'max_recording_seconds': 12, 'max_attempts': 3,
                             'criteria_points': points}}
        made = self.client.post(url, body, format='json').json()
        r = self.client.patch(f'{url}{made["id"]}/', {'image': image_upload('q.png')}, format='multipart')
        self.assertEqual(r.status_code, 200, r.content)
        self.assertTrue(r.json()['image_url'])
        self.assertEqual(r.json()['speaking'], made['speaking'])
        self.assertEqual(Decimal(r.json()['default_marks']), Decimal('4'))

    def test_a_text_without_a_word_is_refused_and_an_old_one_shows_as_needing_a_fix(self):
        from io import StringIO

        from django.core.management import call_command
        self.client.force_authenticate(self.superuser)
        url = '/api/dashboard/library/questions/'
        points = {'accuracy': '2', 'fluency': '1', 'completeness': '1'}
        for text, status in (('... !?', 400), ('👍', 400), ('Hi.', 201), ('أهلاً', 201), ('7', 201)):
            r = self.client.post(url, {'question_type': 'SPEAKING', 'text': 'Say it',
                                       'speaking': {'reference_text': text, 'criteria_points': points}}, format='json')
            self.assertEqual(r.status_code, status, (text, r.content))
        self.assertEqual(r.json()['issues'], [])
        SpeakingConfig.objects.filter(question_id=r.json()['id']).update(reference_text='...')
        self.assertEqual(len(self.client.get(f"{url}{r.json()['id']}/").json()['issues']), 1)
        out = StringIO()
        call_command('speaking_check_texts', stdout=out)
        self.assertIn(f"question {r.json()['id']}: in no exam", out.getvalue())
        self.assertIn('1 speaking question(s) without a word.', out.getvalue())

    def test_more_speaking_questions_cost_the_exam_editor_no_more_queries(self):
        from django.db import connection
        from django.test.utils import CaptureQueriesContext
        self.client.force_authenticate(self.superuser)
        base = f'/api/dashboard/library/assessments/{self.exam.pk}/'

        def queries(url):
            with CaptureQueriesContext(connection) as ctx:
                self.assertEqual(self.client.get(url).status_code, 200)
            return len(ctx)
        before = [queries(base), queries(f'{base}questions/')]
        for i in range(4):
            q = Question.objects.create(question_type='SPEAKING', text=f'More {i}', default_marks=6)
            SpeakingConfig.objects.create(question=q, reference_text='Good morning', criteria_points=POINTS)
            AssessmentQuestion.objects.create(assessment=self.exam, question=q, marks=6, order=10 + i)
        self.assertEqual([queries(base), queries(f'{base}questions/')], before)

    def test_course_estimate(self):
        self.client.force_authenticate(self.superuser)
        r = self.client.get(f'/api/dashboard/speaking/courses/{self.course.pk}/estimate/')
        self.assertEqual(r.json(), {'questions': 1, 'minutes_per_student': 1.0})   # 30 s x 2 attempts


@ON
class RecordingTests(_Base):
    def test_record_then_pending_then_ready(self):
        r = self.record()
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

    def _service_says(self, **answer):
        """One recording, then the real client reads this JSON from GET /v1/assessments/{id}."""
        self.record()
        sa = SpeakingAttempt.objects.get()
        real = reviewer.ReviewerClient('https://ai.test', 'k')
        body = json.dumps({'id': sa.remote_id, 'attempt_id': sa.attempt_key, 'error': '', **answer}).encode()
        with mock.patch.object(real._http, 'request', return_value=mock.Mock(status=200, data=body)):
            changed = services.refresh(sa, real)
        sa.refresh_from_db()
        return sa, changed

    REAL = {'scores': {'accuracy': 90, 'fluency': 85, 'completeness': 100, 'overall': 91, 'prosody': None},
            'word_errors': [{'word': 'been', 'type': 'omission', 'index': 2, 'explanation': 'الكلمة دي ناقصة.'}],
            'evaluation': 'أداء ممتاز.', 'transcript': 'I have studying English', 'billed_seconds': 6.4}

    def test_the_real_services_answer_with_the_result_at_the_top_level(self):
        sa, changed = self._service_says(status='done', locale='en-US', **self.REAL)
        self.assertEqual((changed, sa.status, sa.recording_seconds), (True, 'ready', 6))
        self.assertEqual(sa.result['scores'], {'accuracy': 0.9, 'fluency': 0.85, 'completeness': 1.0})
        self.assertEqual(sa.result['points'], {'accuracy': '2.70', 'fluency': '1.70', 'completeness': '1.00'})
        self.assertEqual((sa.result['evaluation'], sa.result['transcript']), ('أداء ممتاز.', 'I have studying English'))
        self.assertEqual(sa.result['word_errors'][0]['word'], 'been')

    def test_the_same_result_under_result_is_read_too(self):
        sa, _ = self._service_says(status='done', result=self.REAL)
        self.assertEqual((sa.status, sa.result['points']['accuracy']), ('ready', '2.70'))

    def test_real_zeros_are_a_result(self):
        zeros = {'accuracy': 0, 'fluency': 0, 'completeness': 0, 'overall': 0}
        sa, _ = self._service_says(status='done', **{**self.REAL, 'scores': zeros})
        self.assertEqual((sa.status, sa.result['points']['accuracy']), ('ready', '0.00'))

    def test_done_without_usable_scores_is_never_a_zero_and_heals_on_the_next_refresh(self):
        for scores in (None, {}, {'accuracy': 90, 'fluency': 85}, {'accuracy': '', 'fluency': 85, 'completeness': 100}):
            with self.subTest(scores=scores), self.assertLogs('speaking.services', 'ERROR'):
                SpeakingAttempt.objects.all().delete()
                sa, changed = self._service_says(status='done', **{**self.REAL, 'scores': scores})
                self.assertEqual((changed, sa.status, sa.result), (False, 'pending', {}))
        self.assertFalse(self.finish(sa))   # asked again only after two minutes
        with mock.patch('django.utils.timezone.now', return_value=timezone.now() + timedelta(minutes=3)):
            self.assertTrue(self.finish(sa))
        self.assertEqual((sa.status, sa.error), ('ready', ''))

    def test_nan_and_infinite_numbers_are_not_scores_and_never_reach_the_database(self):
        for bad in (float('nan'), float('inf'), float('-inf'), 10 ** 400):
            with self.subTest(bad=bad), self.assertLogs('speaking.services', 'ERROR'):
                SpeakingAttempt.objects.all().delete()
                sa, _ = self._service_says(status='done', **{**self.REAL, 'scores': {**self.REAL['scores'], 'fluency': bad}})
                self.assertEqual((sa.status, sa.result), ('pending', {}))
        SpeakingAttempt.objects.all().delete()
        sa, _ = self._service_says(status='done', **{**self.REAL, 'billed_seconds': float('nan'),
                                                     'word_errors': [{'word': 'been', 'type': 'omission', 'score': float('inf')}]})
        self.assertEqual((sa.status, sa.result['billed_seconds'], sa.result['word_errors'][0]['score']), ('ready', None, None))

    def test_text_that_postgres_cannot_keep_is_cleaned(self):
        sa, _ = self._service_says(status='done', **{**self.REAL, 'transcript': 'I have\x00 been \ud800here', 'evaluation': '\x00جيد',
                                                     'word_errors': [{'wo\x00rd': 'be\x00en', 'type': 'omission'}]})
        self.assertEqual((sa.status, sa.result['transcript'], sa.result['evaluation'], sa.result['word_errors']),
                         ('ready', 'I have been here', 'جيد', [{'word': 'been', 'type': 'omission'}]))
        SpeakingAttempt.objects.all().delete()
        sa, _ = self._service_says(status='failed', error='bad\x00 audio')
        self.assertEqual((sa.status, sa.error), ('failed', 'bad audio'))

    def test_a_recording_that_cannot_be_saved_does_not_stop_the_others(self):
        self.record()
        self.record()
        bad, good = SpeakingAttempt.objects.order_by('id')
        for sa in (bad, good):
            self.fake.finish(sa.attempt_key)
        real = SpeakingAttempt.save

        def save(sa, *args, **kwargs):
            if sa.pk == bad.pk:
                raise DatabaseError('refused')
            return real(sa, *args, **kwargs)
        with mock.patch.object(SpeakingAttempt, 'save', save), self.assertLogs('speaking.services', 'ERROR'):
            self.assertEqual(services.refresh_pending()[:2], (2, 1))
        self.assertEqual(list(SpeakingAttempt.objects.order_by('id').values_list('status', flat=True)), ['pending', 'ready'])

    def test_a_service_that_never_sends_scores_is_asked_ever_more_rarely_and_logged_once(self):
        self.record()
        self.record()
        bad, good = SpeakingAttempt.objects.order_by('id')
        self.fake.finish(bad.attempt_key, result={'scores': None})
        start, asked = timezone.now(), []
        real = self.fake.get_assessment
        with mock.patch.object(self.fake, 'get_assessment', side_effect=lambda i: (asked.append(i), real(i))[1]), \
                self.assertLogs('speaking.services', 'ERROR') as logs:
            for minute in range(0, 24 * 60, 2):   # the cron job for a whole day
                with mock.patch('django.utils.timezone.now', return_value=start + timedelta(minutes=minute)):
                    services.refresh_pending(limit=1)
        self.assertEqual(len(logs.output), 1)
        self.assertLess(asked.count(bad.remote_id), 32)      # not 720
        self.assertGreater(asked.count(bad.remote_id), 20)   # and never given up
        self.assertGreater(asked.count(good.remote_id), 600)   # with limit=1 the newer recording still gets its turn
        bad.refresh_from_db()
        self.assertEqual((bad.status, bad.result), ('pending', {}))

    def test_the_fake_service_answers_with_exactly_the_real_services_keys(self):
        self.record()
        sa = SpeakingAttempt.objects.get()
        real = {'id', 'attempt_id', 'status', 'locale', 'scores', 'word_errors', 'evaluation', 'transcript', 'billed_seconds', 'error'}
        self.assertEqual(set(self.fake.get_assessment(sa.remote_id)), real)
        self.fake.finish(sa.attempt_key)
        self.assertEqual(set(self.fake.get_assessment(sa.remote_id)), real)

    def test_no_personal_data_reaches_the_service(self):
        self.record()
        call = self.fake.calls[0]
        blob = json.dumps({k: v for k, v in call.items()})
        self.assertEqual(call['content_type'], 'audio/wav')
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

    def test_outage_keeps_the_recording_and_sync_resends_with_the_same_key(self):
        self.fake.fail_with = reviewer.ReviewerError('down')
        r = self.record()
        self.assertEqual((r.status_code, r.json()['status']), (201, 'pending'))   # "under review", not an error
        sa = SpeakingAttempt.objects.get()
        self.assertEqual(sa.remote_id, '')
        self.assertTrue(sa.audio_path)
        sub = self.submit(sa.pk)   # submitting the exam now is not a zero: it waits like an essay
        self.assertEqual(sub.status_code, 201)
        self.assertFalse(AnswerReview.objects.exists())
        out = StringIO()
        call_command('sync_speaking', stdout=out)   # still down: nothing is dropped
        self.assertTrue(SpeakingAttempt.objects.filter(pk=sa.pk, remote_id='').exists())
        self.fake.fail_with = None
        call_command('sync_speaking', stdout=out)
        sa.refresh_from_db()
        self.assertTrue(sa.remote_id)
        self.assertEqual([c['attempt_id'] for c in self.fake.calls], [sa.attempt_key])
        self.assertTrue(self.finish(sa))
        sa.refresh_from_db()
        self.assertEqual(sa.audio_path, '')   # cleaned once the result is in
        self.assertEqual(AnswerReview.objects.get().marks_awarded, Decimal('4.40'))

    def test_the_service_refusing_the_audio_is_a_clear_4xx(self):
        for status, expected in ((413, 413), (415, 415), (422, 400)):
            self.fake.reject_audio = status
            r = self.record()
            self.assertEqual(r.status_code, expected)
            self.assertEqual(SpeakingAttempt.objects.count(), 0)

    def test_wav_only_16k_mono_2mib(self):
        self.client.force_authenticate(self.student)
        r = self.client.post(self.rec_url, {'audio': audio('a.webm', 'audio/webm')}, format='multipart')
        self.assertEqual(r.status_code, 415)
        r = self.client.post(self.rec_url, {'audio': audio(rate=44100)}, format='multipart')
        self.assertEqual((r.status_code, r.json()['code']), (400, 'bad_audio_format'))
        r = self.client.post(self.rec_url, {'audio': audio(channels=2)}, format='multipart')
        self.assertEqual(r.status_code, 400)
        junk = SimpleUploadedFile('a.wav', b'not a wav', content_type='audio/wav')
        self.assertEqual(self.client.post(self.rec_url, {'audio': junk}, format='multipart').status_code, 415)
        big = SimpleUploadedFile('a.wav', b'0' * (2 * 1024 * 1024 + 1), content_type='audio/wav')
        r = self.client.post(self.rec_url, {'audio': big}, format='multipart')
        self.assertEqual((r.status_code, r.json()['code']), (413, 'audio_too_large'))
        self.assertEqual(self.fake.calls, [])

    def test_a_retake_never_reuses_the_recordings_of_an_earlier_attempt(self):
        self.record()
        first = SpeakingAttempt.objects.get()
        self.submit(first.pk)
        first.refresh_from_db()
        self.assertIsNotNone(first.exam_attempt_id)
        self.client.force_authenticate(self.student)
        self.client.post(f'{self.base}/start/')
        self.assertEqual(self.submit(first.pk).status_code, 400)   # the old recording is not selectable
        r = self.record()   # attempts are counted per exam run: a fresh budget
        self.assertEqual((r.status_code, r.json()['attempt_no'], r.json()['attempts_left']), (201, 1, 1))
        second = SpeakingAttempt.objects.get(attempt_no=2)
        self.assertEqual(self.submit().status_code, 201)
        second.refresh_from_db()
        first.refresh_from_db()
        self.assertEqual(second.exam_attempt.pk, AssessmentAttempt.objects.latest('id').pk)
        self.assertNotEqual(first.exam_attempt_id, second.exam_attempt_id)

    def test_a_timed_exam_takes_no_recording_without_a_start(self):
        Assessment.objects.filter(pk=self.exam.pk).update(time_limit=10)
        r = self.record()
        self.assertEqual((r.status_code, r.json()['code'], SpeakingAttempt.objects.count()), (403, 'start_required', 0))
        self.client.force_authenticate(self.student)
        page = self.client.get(f'{self.base}/').json()
        self.assertEqual((page['questions'], page['has_speaking']), ([], True))   # the page can still say it needs a recorder
        started = self.client.post(f'{self.base}/start/').json()
        self.assertIn('speaking', started['questions'][0])
        self.assertEqual(self.record().status_code, 201)
        AssessmentStart.objects.update(started_at=timezone.now() - timedelta(minutes=12))   # sent as the time ended
        self.assertEqual(self.record().status_code, 201)
        AssessmentStart.objects.update(started_at=timezone.now() - timedelta(hours=5))
        self.assertEqual(self.record().status_code, 403)

    def second_sitting(self):
        self.record(attempt_no=1)
        self.submit()
        self.client.force_authenticate(self.student)
        self.client.post(f'{self.base}/start/')

    def test_the_second_take_of_a_retake_is_a_new_recording(self):
        self.second_sitting()
        one = self.record(attempt_no=1)   # the app numbers the takes of each sitting from 1
        two = self.record(attempt_no=2)
        self.assertEqual((one.status_code, two.status_code), (201, 201))
        self.assertNotEqual(one.json()['id'], two.json()['id'])
        self.assertEqual((one.json()['attempt_no'], two.json()['attempt_no'], two.json()['attempts_left']), (1, 2, 0))
        self.assertEqual(self.client.get(f"{self.rec_url}{two.json()['id']}/").json()['attempt_no'], 2)

    def test_a_resend_in_a_retake_is_not_charged_twice(self):
        self.second_sitting()
        one = self.record(attempt_no=1)
        sent = len(self.fake.calls)
        again = self.record(attempt_no=1)   # the answer was lost
        self.assertEqual((again.status_code, again.json()['id']), (200, one.json()['id']))
        self.assertEqual(len(self.fake.calls), sent)

    def test_a_new_take_after_a_lost_answer_is_not_a_resend(self):
        first = self.record(attempt_no=1, take_id='take-a')   # stored, but the answer never reached the phone
        again = self.record(attempt_no=1, take_id='take-a')
        self.assertEqual((again.status_code, again.json()['id']), (200, first.json()['id']))
        new = self.record(attempt_no=1, take_id='take-b')   # recorded again: the app still counts it as the first
        self.assertEqual((new.status_code, new.json()['attempt_no']), (201, 2))
        self.assertNotEqual(new.json()['id'], first.json()['id'])
        full = self.record(attempt_no=1, take_id='take-c')
        self.assertEqual((full.json()['code'], full.json()['latest_recording_id']), ('max_attempts', new.json()['id']))
        self.assertEqual(self.record(take_id='no spaces').json()['code'], 'bad_take_id')
        self.assertEqual(len(self.fake.calls), 2)

    def test_staff_see_the_attempt_numbers_of_the_sitting(self):
        self.second_sitting()
        self.record(attempt_no=1)
        self.submit()
        attempt = AssessmentAttempt.objects.latest('id')
        self.client.force_authenticate(self.superuser)
        records = self.client.get(f'/api/dashboard/exam-review/attempts/{attempt.pk}/').json()['records']
        info = next(r for r in records if r['id'] == self.q.pk)['speaking']
        self.assertEqual((info['attempt_no'], [(a['attempt_no'], a['used']) for a in info['attempts']]),
                         (1, [(1, True), (2, False)]))

    def test_one_quota_call_per_submit(self):
        q2 = Question.objects.create(question_type='SPEAKING', text='Second', default_marks=6)
        SpeakingConfig.objects.create(question=q2, reference_text='Hello', criteria_points=POINTS)
        AssessmentQuestion.objects.create(assessment=self.exam, question=q2, marks=6, order=5)
        with mock.patch.object(self.fake, 'student_quota', wraps=self.fake.student_quota) as quota:
            self.submit()
        self.assertEqual(quota.call_count, 1)

    def test_no_recording_after_the_submit_until_the_exam_is_started_again(self):
        self.client.force_authenticate(self.student)
        self.client.post(f'{self.base}/start/')
        self.assertEqual(self.record().status_code, 201)
        self.assertEqual(self.submit().status_code, 201)
        sent = len(self.fake.calls)
        r = self.record()
        self.assertEqual((r.status_code, r.json()['code']), (403, 'exam_submitted'))
        self.assertEqual((SpeakingAttempt.objects.count(), len(self.fake.calls)), (1, sent))   # nothing stored or billed
        self.client.post(f'{self.base}/start/')
        self.assertEqual(self.record().status_code, 201)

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
        r = self.client.post(self.rec_url, {'audio': audio(seconds=45)}, format='multipart')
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

    def test_the_submit_answer_carries_the_final_grade_once_the_ai_marked_it(self):
        self.exam.pass_mark_pct = 60
        self.exam.save(update_fields=['pass_mark_pct'])
        sa = self.ready_recording(auto=True)
        body = self.submit(sa.pk, mcq_right=False).json()   # 4.40 of 6 for speaking, 0 of 1 for the MCQ
        self.assertEqual((body['review_status'], body['marks_awarded'], body['gradable_marks'], body['total_marks']),
                         ('REVIEWED', '4.40', '7.00', '7.00'))
        self.assertEqual((body['score_pct'], body['passed']), (62.9, True))
        self.assertEqual({r['question_id']: r['marks_awarded'] for r in body['review']},
                         {self.q.pk: '4.40', self.mcq.pk: '0.00'})
        # the same figures as the results list and the exam's start page
        row = next(r for r in self.client.get('/api/students/me/results/').json()['results'] if r['id'] == body['id'])
        self.assertEqual((row['marks_awarded'], row['total_marks'], row['grade_pct']), ('4.40', '7.00', 62.9))
        last = self.client.get(f'{self.base}/').json()['last_attempt']
        self.assertEqual((last['id'], last['marks_awarded'], last['grade_pct']), (body['id'], '4.40', 62.9))

    def test_the_submit_answer_stays_automatic_while_the_ai_is_still_marking(self):
        body = self.submit(self.ready_recording().pk).json()
        self.assertEqual((body['review_status'], body['marks_awarded'], body['gradable_marks'], body['total_marks'],
                          body['score_pct']), ('PENDING', '1.00', '1.00', '7.00', 100.0))

    def test_default_is_the_latest_recording(self):
        self.record()
        self.record()
        latest = SpeakingAttempt.objects.get(attempt_no=2)
        self.submit()
        attempt = AssessmentAttempt.objects.get()
        rec = next(r for r in attempt.answers if r['id'] == self.q.pk)
        self.assertEqual(rec['speaking']['recording_id'], latest.pk)

    def two_sittings(self):
        """An old sitting with a recording, then a newer one with its own: ((start, recording), (start, recording))."""
        out = []
        for minutes in (120, 5):
            start = AssessmentStart.objects.create(user=self.student, assessment=self.exam, course=self.course,
                                                   started_at=timezone.now() - timedelta(minutes=minutes))
            sa = SpeakingAttempt.objects.get(pk=self.record().json()['id'])
            SpeakingAttempt.objects.filter(pk=sa.pk).update(created_at=start.started_at + timedelta(minutes=1))
            out.append((start, sa))
        return out

    def test_a_submit_takes_the_recording_of_the_sitting_it_names(self):
        for named in (True, False):         # the recording: chosen by the page, or the latest one of the sitting
            for first in (0, 1):            # which sitting is handed in first
                with self.subTest(named=named, first=first):
                    SpeakingAttempt.objects.all().delete()
                    AssessmentAttempt.objects.all().delete()
                    AssessmentStart.objects.all().delete()
                    pairs = self.two_sittings()
                    for start, sa in (pairs[first], pairs[1 - first]):
                        answers = {str(self.mcq.pk): {'selected_choice_ids': [self.mcq.choices.get(order=0).pk]},
                                   **({str(self.q.pk): {'recording_id': sa.pk}} if named else {})}
                        resp = self.client.post(f'{self.base}/submit/', {
                            'answers': answers, 'duration_seconds': 30, 'started_at': start.started_at.isoformat()}, format='json')
                        self.assertEqual(resp.status_code, 201, resp.content)
                        sa.refresh_from_db()
                        self.assertEqual(sa.exam_attempt_id, resp.json()['id'])

    def test_an_unusable_recording_is_named_so_the_rest_can_be_sent(self):
        resp = self.submit(999_999)
        self.assertEqual((resp.status_code, resp.json()['code'], str(resp.json()['question_id'])),
                         (400, 'bad_recording', str(self.q.pk)))
        self.assertEqual(self.submit().status_code, 201)

    def taken_meanwhile(self, recording_id):
        """prepare_records, with another submit taking that recording right after the first time it is read."""
        other = AssessmentAttempt.objects.create(user=self.student, assessment=self.exam, course=self.course, score=0,
                                                 total_scoreable=0, score_pct=0, answers=[], duration_seconds=1,
                                                 submitted_at=timezone.now() - timedelta(hours=1))
        AssessmentAttempt.objects.filter(pk=other.pk).update(submitted_at=timezone.now() - timedelta(hours=1))
        real = services.prepare_records

        def prepare(*args):
            plan = real(*args)
            SpeakingAttempt.objects.filter(pk=recording_id).update(exam_attempt=other)
            return plan
        return mock.patch.object(services, 'prepare_records', prepare)

    def test_the_recording_is_linked_before_the_students_lock_is_released(self):
        """Seen from the moment after the transaction: another sitting waiting for the lock must find it taken."""
        sa = self.record().json()['id']
        seen = []

        def settle(attempt, plan):
            seen.append(SpeakingAttempt.objects.get(pk=sa).exam_attempt_id == attempt.pk)
        with mock.patch.object(services, 'settle_after_submit', settle):
            self.assertEqual(self.submit(sa).status_code, 201)
        self.assertEqual(seen, [True])

    def test_a_named_recording_that_another_submit_took_meanwhile_is_refused(self):
        taken = self.record().json()['id']
        with self.taken_meanwhile(taken):
            resp = self.submit(taken)
        self.assertEqual((resp.status_code, resp.json()['code']), (400, 'bad_recording'))
        self.assertEqual(AssessmentAttempt.objects.count(), 1)

    def test_the_server_chooses_again_when_the_latest_was_taken_meanwhile(self):
        first, latest = (self.record().json()['id'] for _ in range(2))
        with self.taken_meanwhile(latest):
            resp = self.submit()
        self.assertEqual(resp.status_code, 201, resp.json())
        mine = AssessmentAttempt.objects.latest('id')
        self.assertEqual(SpeakingAttempt.objects.get(pk=first).exam_attempt_id, mine.pk)
        self.assertNotEqual(SpeakingAttempt.objects.get(pk=latest).exam_attempt_id, mine.pk)

    def test_a_submit_whose_only_recording_was_taken_meanwhile_keeps_the_rest(self):
        with self.taken_meanwhile(self.record().json()['id']):
            resp = self.submit()
        self.assertEqual(resp.status_code, 201, resp.json())
        self.assertIsNone(AssessmentAttempt.objects.latest('id').answers[0]['speaking']['recording_id'])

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

    def test_a_result_that_arrives_during_the_submit_still_gives_its_marks(self):
        sa = self.ready_recording()
        self.fake.finish(sa.attempt_key)
        real, asked = self.fake.get_assessment, []

        def submitted_meanwhile(remote_id):
            asked.append(remote_id)
            if len(asked) == 1:
                self.assertEqual(self.submit(sa.pk).status_code, 201)
            return real(remote_id)
        with mock.patch.object(self.fake, 'get_assessment', submitted_meanwhile):
            services.refresh(sa, self.fake)
        attempt = AssessmentAttempt.objects.get()
        self.assertEqual(SpeakingAttempt.objects.get().exam_attempt_id, attempt.pk)
        self.assertEqual((attempt.review_status, attempt.final_marks), ('REVIEWED', Decimal('5.40')))

    def test_a_result_that_arrived_after_the_submit_read_the_recording(self):
        sa = self.ready_recording()
        self.fake.finish(sa.attempt_key)
        real = services.prepare_records

        def ready_meanwhile(*args):
            plan = real(*args)
            services.refresh(SpeakingAttempt.objects.get(), self.fake)
            return plan
        with mock.patch.object(services, 'prepare_records', ready_meanwhile):
            self.submit(sa.pk)
        attempt = AssessmentAttempt.objects.get()
        self.assertEqual((attempt.review_status, attempt.final_marks), ('REVIEWED', Decimal('5.40')))

    def test_a_resent_recording_that_is_already_scored_gives_its_marks(self):
        self.fake.fail_with = reviewer.ReviewerError('status 500')
        sa = self.ready_recording()
        self.submit(sa.pk)
        self.fake.fail_with, self.fake.auto_done = None, True   # the service had it all along
        self.assertEqual(services.refresh_pending()[2], 1)
        attempt = AssessmentAttempt.objects.get()
        self.assertEqual((attempt.review_status, attempt.final_marks), ('REVIEWED', Decimal('5.40')))

    def test_failed_recording_waits_for_the_teacher(self):
        sa = self.ready_recording()
        self.submit(sa.pk)
        self.finish(sa, status='failed', error='provider down')
        sa.refresh_from_db()
        self.assertEqual(sa.status, 'failed')
        self.assertFalse(AnswerReview.objects.exists())
        self.assertEqual(AssessmentAttempt.objects.get().review_status, 'PENDING')

    def results(self):
        self.client.force_authenticate(self.student)
        row = self.client.get('/api/students/me/results/').json()
        detail = self.client.get(f"/api/students/me/results/{row['results'][0]['id']}/").json()
        return row, detail, next(r for r in detail['records'] if r['id'] == self.q.pk)

    def test_the_ai_evaluation_is_not_the_teachers_comment(self):
        self.record()
        sa = SpeakingAttempt.objects.get()
        self.submit(sa.pk)
        self.assertTrue(self.finish(sa))
        sa.refresh_from_db()
        self.assertEqual(AnswerReview.objects.get().feedback, '')
        for stored in ('', sa.result['evaluation']):   # the second: a review saved before this fix
            with self.subTest(stored=stored):
                AnswerReview.objects.update(feedback=stored)
                row, detail, rec = self.results()
                self.assertEqual((row['results'][0]['review_status'], row['results'][0]['graded_by_ai']), ('REVIEWED', True))
                self.assertEqual(row['overview']['graded_by_teacher'], 0)
                self.assertEqual((rec['feedback'], rec['speaking']['evaluation']), ('', sa.result['evaluation']))
        AnswerReview.objects.update(feedback='Good work', reviewed_by=self.superuser)   # a person's note stays theirs
        row, detail, rec = self.results()
        self.assertFalse(row['results'][0]['graded_by_ai'])
        self.assertEqual((rec['feedback'], row['overview']['graded_by_teacher']), ('Good work', 1))
    def test_a_recordings_result_waits_with_the_exams_answer_details(self):
        from courses.models import Assessment
        r = self.record()
        sa = SpeakingAttempt.objects.get(pk=r.json()['id'])
        self.finish(sa)
        url = f'{self.rec_url}{sa.pk}/'
        self.assertIn('points', self.client.get(url).json())
        Assessment.objects.filter(pk=self.exam.pk).update(results_detail='ON_RELEASE')
        for got in (self.client.get(url).json(), self.client.get(self.rec_url).json()['results'][0]):
            self.assertEqual((got['status'], got['details_hidden']), ('ready', True))
            self.assertFalse({'points', 'total_points', 'evaluation', 'transcript', 'word_errors'} & set(got))

    def test_student_result_shows_points_and_evaluation(self):
        sa = self.ready_recording(auto=True)
        attempt_id = self.submit(sa.pk).json()['id']
        self.client.force_authenticate(self.student)
        detail = self.client.get(f'/api/students/me/results/{attempt_id}/').json()
        rec = next(r for r in detail['records'] if r['id'] == self.q.pk)
        self.assertEqual(rec['speaking']['status'], 'ready')
        self.assertEqual(rec['speaking']['points']['accuracy'], '2.40')
        self.assertNotIn('audio_url', rec['speaking'])   # staff only
        self.assertEqual(rec['speaking']['transcript'], 'I have been studying English')
        self.assertTrue(rec['speaking']['reference_text'])
        self.assertEqual([w['word'] for w in rec['speaking']['word_errors']], ['studying'])

    def test_the_student_gets_each_wrong_word_with_its_explanation_and_the_whole_comment(self):
        long = 'أ' * 3000
        self.fake.result.update(evaluation=long, word_errors=[
            {'word': 'studying', 'type': 'mispronunciation', 'index': 3, 'evaluation': 'شرح', 'cost': 1, 'nbest': ['x']},
            {'word': 'been', 'explanation': 'x'}, 'junk', None])
        sa = self.ready_recording(auto=True)
        got = services.recording_payload(sa, services.SpeakingConfig.objects.get(question=self.q))
        self.assertEqual([w.get('explanation') for w in got['word_errors']], ['شرح', 'x'])
        self.assertEqual(set(got['word_errors'][0]), {'word', 'type', 'index', 'explanation'})
        sa.result['word_errors'] = None
        self.assertEqual(services.word_errors(sa), [])
        self.assertEqual(got['evaluation'], long)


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

    def refused_with(self, code):
        """The service refuses for minutes although the student's balance is above zero."""
        row = SpeakingSettings.load()
        row.out_of_minutes_policy = 'teacher_decides'
        row.save()
        with mock.patch.object(self.fake, 'submit', side_effect=reviewer.QuotaExhausted(code)):
            self.assertEqual(self.record().json()['code'], 'minutes_used_up')
            self.record()
        self.assertEqual([r.code for r in MinutesRefusal.objects.all()], [code])   # one per run

    def test_refused_while_earlier_recordings_hold_the_minutes(self):
        self.refused_with('student_quota_exceeded')
        self.assertEqual(self.submit().status_code, 201)
        attempt = AssessmentAttempt.objects.get()
        self.assertEqual(attempt.review_status, 'PENDING')   # the teacher decides, not a silent zero
        self.assertTrue(next(r for r in attempt.answers if r['id'] == self.q.pk)['speaking']['minutes_used_up'])

    def test_a_recording_accepted_after_the_refusal_is_the_answer(self):
        self.refused_with('student_quota_exceeded')
        self.assertEqual(self.record().status_code, 201)
        self.submit()
        rec = next(r for r in AssessmentAttempt.objects.get().answers if r['id'] == self.q.pk)
        self.assertEqual(rec['speaking']['recording_id'], SpeakingAttempt.objects.get().pk)

    def test_a_refusal_does_not_reach_the_next_sitting(self):
        self.client.force_authenticate(self.student)
        for started in (False, True):   # a run with a start record, and one without
            with self.subTest(started=started):
                MinutesRefusal.objects.all().delete()
                if started:   # after a submit a recording needs a new start
                    self.client.post(f'{self.base}/start/')
                self.refused_with('student_quota_exceeded')
                self.submit()
                if started:
                    self.client.post(f'{self.base}/start/')
                self.submit()   # skipped with minutes left
                rec = next(r for r in AssessmentAttempt.objects.latest('id').answers if r['id'] == self.q.pk)
                self.assertTrue(rec['speaking'].get('skipped'))

    def test_the_academy_pool_is_empty(self):
        self.fake.tenant_limit_ms = 0
        body = self.submit().json()   # never tried to record: the pool alone says it
        self.assertEqual(body['total_marks'], '1.00')
        self.record()
        self.assertTrue(services.minutes_used_up(self.student, self.fake))

    def test_skipped_with_minutes_left_is_zero(self):
        r = self.submit()
        self.assertEqual(r.json()['total_marks'], '7.00')
        self.assertEqual(AnswerReview.objects.get().marks_awarded, 0)


@ON
class StaffReviewFieldsTests(_Base):
    """The staff review detail (docs/AI_SPEAKING_LMS.md): extra fields for staff only, and the out-of-minutes decision."""
    def setUp(self):
        super().setUp()
        self.teacher = Factory.staff(roles=('Teacher',))

    STAFF_ONLY = ('duration_seconds', 'max_attempts', 'attempts', 'minutes_used_seconds',
                  'minutes_ran_out', 'audio_url', )

    def url(self, attempt_id, tail=''):
        return f'/api/dashboard/exam-review/attempts/{attempt_id}/{tail}'

    def staff_detail(self, attempt_id):
        self.client.force_authenticate(self.teacher)
        detail = self.client.get(self.url(attempt_id)).json()
        return next(r for r in detail['records'] if r['id'] == self.q.pk)['speaking'], detail

    def set_attempts(self, n):
        SpeakingConfig.objects.filter(question=self.q).update(max_attempts=n)

    def test_fields_for_staff_not_for_students(self):
        self.set_attempts(3)
        self.record()
        sa = SpeakingAttempt.objects.get()
        self.finish(sa, result={**self.fake.result, 'billed_seconds': 7})
        attempt_id = self.submit(sa.pk).json()['id']
        info, _ = self.staff_detail(attempt_id)
        self.assertEqual(info['reference_text'], 'I have been studying English')
        self.assertEqual((info['max_attempts'], info['duration_seconds'], info['minutes_used_seconds']), (3, 7, 7))
        self.assertIs(info['minutes_ran_out'], False)
        self.assertEqual(info['attempts'], [
            {'attempt_no': 1, 'recording_id': sa.pk, 'status': 'ready', 'score': '4.40', 'max_score': '6.00', 'used': True},
            {'attempt_no': 2, 'recording_id': None, 'status': None, 'score': None, 'max_score': '6.00', 'used': False},
            {'attempt_no': 3, 'recording_id': None, 'status': None, 'score': None, 'max_score': '6.00', 'used': False}])
        self.client.force_authenticate(self.student)
        mine = self.client.get(f'/api/students/me/results/{attempt_id}/').json()
        rec = next(r for r in mine['records'] if r['id'] == self.q.pk)['speaking']
        for key in self.STAFF_ONLY:
            self.assertNotIn(key, rec)

    def test_attempts_list_with_one_two_three_and_the_override(self):
        self.set_attempts(3)
        for n in (1, 2, 3):
            self.record()
            self.assertEqual(SpeakingAttempt.objects.count(), n)
        first, second, third = SpeakingAttempt.objects.order_by('attempt_no')
        self.finish(first)
        self.finish(second, status='failed', error='x')
        attempt_id = self.submit(third.pk).json()['id']
        info, _ = self.staff_detail(attempt_id)
        self.assertEqual([(a['attempt_no'], a['status'], a['score'], a['used']) for a in info['attempts']],
                         [(1, 'ready', '4.40', True), (2, 'failed', None, True), (3, 'pending', None, True)])
        third = SpeakingAttempt.objects.get(pk=third.pk)
        third.override_points = {'accuracy': '1.00', 'fluency': '1.00', 'completeness': '1.00'}
        third.save()
        info, _ = self.staff_detail(attempt_id)
        self.assertEqual(info['attempts'][2]['score'], '3.00')   # the teacher's override wins
        self.assertEqual(info['minutes_used_seconds'], sum(SpeakingAttempt.objects.values_list('recording_seconds', flat=True)))

    def test_a_retake_does_not_list_the_earlier_run(self):
        self.record()
        first_id = self.submit(SpeakingAttempt.objects.get().pk).json()['id']
        info, _ = self.staff_detail(first_id)
        self.assertEqual([a['used'] for a in info['attempts']], [True, False])

    def test_word_explanation_only_when_sent(self):
        self.record()
        sa = SpeakingAttempt.objects.get()
        self.finish(sa)
        sa.refresh_from_db()
        sa.result['word_errors'] = [{'word': 'studying', 'type': 'mispronunciation', 'index': 3, 'explanation': 'اتسمعت تابل'},
                                    {'word': 'have', 'type': 'omission', 'index': 1}]
        sa.save()
        attempt_id = self.submit(sa.pk).json()['id']
        info, _ = self.staff_detail(attempt_id)
        self.assertEqual(info['word_errors'][0]['explanation'], 'اتسمعت تابل')
        self.assertNotIn('explanation', info['word_errors'][1])

    # ── the out-of-minutes decision ─────────────────────────────────────────
    def out_of_minutes(self, policy='teacher_decides'):
        row = SpeakingSettings.load()
        row.out_of_minutes_policy = policy
        row.save()
        self.fake.used_ms[f'u{self.student.pk}'] = 20 * 60_000
        r = self.submit()
        self.assertEqual(r.status_code, 201, r.content)
        return r.json()['id']

    def decide(self, attempt_id, decision, user=False, **extra):
        self.client.force_authenticate(Factory.staff(roles=('Teacher',)) if user is False else user)
        item = {'question_id': self.q.pk, 'marks_awarded': '3', 'feedback': 'n', 'speaking_decision': decision, **extra}
        return self.client.post(self.url(attempt_id, 'grade/'), {'answers': [item], 'finalize': False}, format='json')

    def test_ran_out_state_is_shown(self):
        attempt_id = self.out_of_minutes()
        info, _ = self.staff_detail(attempt_id)
        self.assertIs(info['minutes_ran_out'], True)
        self.assertEqual((info['policy'], info['max_attempts']), ('teacher_decides', 2))
        self.assertEqual([a['used'] for a in info['attempts']], [False, False])
        self.assertNotIn('decision', info)

    def test_the_last_decision_makes_the_grade_final(self):
        attempt_id = self.out_of_minutes()
        body = self.decide(attempt_id, 'zero', user=self.teacher).json()
        self.assertEqual((body['review_status'], body['summary']['pending_count']), ('REVIEWED', 0))
        attempt = AssessmentAttempt.objects.get(pk=attempt_id)
        self.assertEqual((attempt.reviewed_by_id, attempt.final_marks), (self.teacher.pk, 1))
        body = self.decide(attempt_id, 'remove_from_total', user=self.teacher).json()   # changing it stays final
        attempt.refresh_from_db()
        self.assertEqual((body['review_status'], attempt.total_marks, attempt.final_pct), ('REVIEWED', 1, 100))

    def test_a_decision_does_not_publish_a_teachers_draft(self):
        attempt_id = self.out_of_minutes()
        AnswerReview.objects.create(attempt_id=attempt_id, question_id=self.mcq.pk, marks_awarded=0, reviewed_by=self.teacher)
        body = self.decide(attempt_id, 'zero', user=self.teacher).json()
        self.assertEqual((body['review_status'], body['summary']['pending_count']), ('PENDING', 0))

    def test_zero(self):
        attempt_id = self.out_of_minutes()
        r = self.decide(attempt_id, 'zero', user=self.teacher, criteria_points={'accuracy': '0', 'fluency': '0', 'completeness': '0'})
        self.assertEqual(r.status_code, 200, r.content)
        body = r.json()
        rec = next(x for x in body['records'] if x['id'] == self.q.pk)
        self.assertEqual((rec['speaking']['decision'], rec['marks_awarded'], rec['marks']), ('zero', '0.00', '6.00'))
        self.assertEqual(body['summary']['total_marks'], '7.00')
        self.assertEqual(AnswerReview.objects.get().marks_awarded, 0)
        info, _ = self.staff_detail(attempt_id)   # shows on re-open
        self.assertEqual(info['decision'], 'zero')
        self.client.force_authenticate(self.student)
        mine = self.client.get(f'/api/students/me/results/{attempt_id}/').json()
        mine_info = next(x for x in mine['records'] if x['id'] == self.q.pk)['speaking']
        self.assertEqual(mine_info['decision'], 'zero')
        for key in ('decided_by', 'decided_by_name', 'decided_at'):   # who decided is staff-only
            self.assertNotIn(key, mine_info)
        self.assertEqual(info['decided_by'], self.teacher.pk)
        self.assertTrue(info['decided_by_name'] and info['decided_at'])

    def test_remove_from_total_matches_the_automatic_policy(self):
        auto_id = self.out_of_minutes('remove_from_total')
        auto = AssessmentAttempt.objects.get(pk=auto_id)
        AssessmentAttempt.objects.all().delete()
        attempt_id = self.out_of_minutes()
        r = self.decide(attempt_id, 'remove_from_total')
        self.assertEqual(r.status_code, 200, r.content)
        attempt = AssessmentAttempt.objects.get(pk=attempt_id)
        self.assertEqual(attempt.total_marks, auto.total_marks)
        rec = next(x for x in attempt.answers if x['id'] == self.q.pk)
        self.assertEqual((rec['marks'], rec['speaking']['original_marks'], rec['speaking']['decision']),
                         ('0.00', '6.00', 'remove_from_total'))
        self.assertEqual(r.json()['summary']['total_marks'], '1.00')
        info, _ = self.staff_detail(attempt_id)
        self.assertEqual(info['decision'], 'remove_from_total')

    def test_idempotent_and_switchable(self):
        attempt_id = self.out_of_minutes()
        for _ in range(2):
            self.assertEqual(self.decide(attempt_id, 'remove_from_total').status_code, 200)
        self.assertEqual(AssessmentAttempt.objects.get(pk=attempt_id).total_marks, Decimal('1.00'))   # not 1 - 6 twice
        r = self.decide(attempt_id, 'zero')
        self.assertEqual(r.status_code, 200)
        attempt = AssessmentAttempt.objects.get(pk=attempt_id)
        rec = next(x for x in attempt.answers if x['id'] == self.q.pk)
        self.assertEqual((attempt.total_marks, rec['marks'], rec['speaking']['decision']), (Decimal('7.00'), '6.00', 'zero'))
        self.assertNotIn('original_marks', rec['speaking'])

    def test_who_and_when_stay_on_an_idempotent_resend(self):
        attempt_id = self.out_of_minutes()
        self.decide(attempt_id, 'zero', user=self.teacher)
        first, _ = self.staff_detail(attempt_id)
        other = Factory.staff(roles=('Teacher',))
        self.decide(attempt_id, 'zero', user=other)
        again, _ = self.staff_detail(attempt_id)
        self.assertEqual((again['decided_by'], again['decided_at']), (first['decided_by'], first['decided_at']))
        self.decide(attempt_id, 'remove_from_total', user=other)   # a switch is a new decision
        switched, _ = self.staff_detail(attempt_id)
        self.assertEqual(switched['decided_by'], other.pk)

    def test_students_never_get_any_one_of_the_who_when_keys(self):
        attempt_id = self.out_of_minutes()
        attempt = AssessmentAttempt.objects.get(pk=attempt_id)
        for key, value in (('decided_at', '2026-12-24T10:00:00+00:00'), ('decided_by_name', 'Mr X'), ('decided_by', 7)):
            with self.subTest(key=key):
                rec = {'id': self.q.pk, 'speaking': {'recording_id': None, 'decision': 'zero', key: value}}
                out = services.enrich_records(attempt, [rec], staff=False)[0]['speaking']
                self.assertEqual(out, {'recording_id': None, 'decision': 'zero'})

    def test_invalid_decisions_are_400_never_a_silent_success(self):
        attempt_id = self.out_of_minutes()
        for bad in ('pass', '', None, 5, ['zero'], 'teacher_decides'):
            with self.subTest(bad=bad):
                self.assertEqual(self.decide(attempt_id, bad).status_code, 400)
        self.assertFalse(AnswerReview.objects.exists())
        self.assertNotIn('decision', next(x for x in AssessmentAttempt.objects.get(pk=attempt_id).answers
                                          if x['id'] == self.q.pk)['speaking'])

    def test_wrong_state_is_400(self):
        # recorded answer
        self.record()
        sa = SpeakingAttempt.objects.get()
        recorded_id = self.submit(sa.pk).json()['id']
        self.assertEqual(self.decide(recorded_id, 'zero').status_code, 400)
        # a question that is not speaking, and a question outside the attempt
        self.client.force_authenticate(Factory.staff(roles=('Teacher',)))
        for qid in (self.mcq.pk, 999999):
            r = self.client.post(self.url(recorded_id, 'grade/'), {'answers': [
                {'question_id': qid, 'marks_awarded': '0', 'speaking_decision': 'zero'}]}, format='json')
            self.assertEqual(r.status_code, 400, qid)
        # out of minutes under another policy, and skipped with minutes left
        for policy in ('zero', 'remove_from_total'):
            AssessmentAttempt.objects.all().delete()
            SpeakingAttempt.objects.all().delete()
            attempt_id = self.out_of_minutes(policy)
            self.assertEqual(self.decide(attempt_id, 'zero').status_code, 400, policy)
        AssessmentAttempt.objects.all().delete()
        self.fake.used_ms.clear()
        skipped_id = self.submit().json()['id']
        self.assertEqual(self.decide(skipped_id, 'zero').status_code, 400)

    def test_a_failed_review_rolls_the_decision_back(self):
        attempt_id = self.out_of_minutes()
        self.client.force_authenticate(Factory.staff(roles=('Teacher',)))
        r = self.client.post(self.url(attempt_id, 'grade/'), {'answers': [
            {'question_id': self.q.pk, 'marks_awarded': '0', 'speaking_decision': 'remove_from_total'},
            {'question_id': self.mcq.pk, 'marks_awarded': '99'}]}, format='json')
        self.assertEqual(r.status_code, 400)
        attempt = AssessmentAttempt.objects.get(pk=attempt_id)
        self.assertEqual(attempt.total_marks, Decimal('7.00'))
        self.assertNotIn('decision', next(x for x in attempt.answers if x['id'] == self.q.pk)['speaking'])

    def test_permissions(self):
        attempt_id = self.out_of_minutes()
        for user in (None, self.student, Factory.staff()):   # anonymous, a student, staff with no role
            self.assertIn(self.decide(attempt_id, 'zero', user=user).status_code, (401, 403), user)
        self.client.force_authenticate(None)
        self.assertIn(self.client.post(self.url(attempt_id, 'grade/'), {'answers': [
            {'question_id': self.q.pk, 'marks_awarded': '0', 'speaking_decision': 'zero'}]}, format='json').status_code, (401, 403))
        self.assertNotIn('decision', next(x for x in AssessmentAttempt.objects.get(pk=attempt_id).answers
                                          if x['id'] == self.q.pk)['speaking'])


class OffDecisionTests(_Base):
    def test_flag_off_decision_is_400_but_a_plain_grade_is_unchanged(self):
        with OFF:
            self.client.force_authenticate(self.student)
            attempt_id = self.submit().json()['id']
            self.client.force_authenticate(Factory.staff(roles=('Teacher',)))
            url = f'/api/dashboard/exam-review/attempts/{attempt_id}/grade/'
            item = {'question_id': self.mcq.pk, 'marks_awarded': '1', 'feedback': ''}
            bad = self.client.post(url, {'answers': [{**item, 'speaking_decision': 'zero'}]}, format='json')
            self.assertEqual(bad.status_code, 400)
            self.assertEqual(self.client.post(url, {'answers': [item]}, format='json').status_code, 200)

    def test_flag_off_review_detail_has_no_speaking_data(self):
        with OFF:
            self.client.force_authenticate(self.student)
            attempt_id = self.submit().json()['id']
            self.client.force_authenticate(Factory.staff(roles=('Teacher',)))
            detail = self.client.get(f'/api/dashboard/exam-review/attempts/{attempt_id}/').json()
            self.assertTrue(all('speaking' not in r for r in detail['records']))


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
                                    'out_of_minutes_policy': 'zero', 'allowance_synced': False})
        self.assertEqual(self.client.put('/api/dashboard/speaking/settings/', {'out_of_minutes_policy': 'x'},
                                         format='json').status_code, 400)

    def test_pool_students_limit_packs_extra(self):
        self.record()
        self.client.force_authenticate(self.superuser)
        self.assertEqual(self.client.get('/api/dashboard/speaking/pool/').json()['limit_minutes'], 20000.0)
        with mock.patch.object(self.fake, 'student_quota') as single:
            rows = self.client.get('/api/dashboard/speaking/students/').json()['results']
        single.assert_not_called()   # never one call per row
        self.assertEqual(self.fake.bulk_calls, 1)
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

    def test_packs_are_the_services_own_and_the_request_carries_the_pack(self):
        self.client.force_authenticate(self.superuser)
        packs, extra = '/api/dashboard/speaking/packs/', '/api/dashboard/speaking/extra-requests/'
        self.assertEqual(self.client.get(packs).json()['results'], [{'id': 'p1000', 'minutes': 1000, 'price_usd': '30.00'},
                                                                    {'id': 'p5000', 'minutes': 5000, 'price_usd': '150.00'}])
        self.fake.pack_list = [{'id': 'small', 'minutes': 250, 'price_minor': 1250}]
        self.assertEqual(self.client.get(packs).json()['results'], [{'id': 'small', 'minutes': 250, 'price_usd': '12.50'}])
        body = {'pack_id': 'small', 'minutes': 250, 'note': 'n', 'key': 'click-0001'}
        first = self.client.post(extra, body, format='json')
        self.assertEqual((first.status_code, first.json()['price_minor'], first.json()['pack_id']), (201, 1250, 'small'))
        again = self.client.post(extra, body, format='json')   # a double click, or a lost answer sent again
        self.assertEqual((again.json()['id'], len(self.fake.extra)), (first.json()['id'], 1))
        # a dashboard from before sends only the minutes: the pack of that size; a size not offered is refused
        self.assertEqual(self.client.post(extra, {'minutes': 250}, format='json').json()['pack_id'], 'small')
        # a price that changed after the window opened is said, not stored behind the person's back
        self.assertEqual(self.client.post(extra, {**body, 'price_usd': '12.50', 'key': 'click-0002'}, format='json').status_code, 201)
        for bad in ({'minutes': 1000}, {'pack_id': 'gone', 'minutes': 250}, {}, {**body, 'price_usd': '10.00', 'key': 'click-0003'}):
            self.assertEqual(self.client.post(extra, bad, format='json').status_code, 400, bad)

    def test_no_packs_set_yet_offers_the_standard_sizes_without_a_price(self):
        self.client.force_authenticate(self.superuser)
        self.fake.pack_list = []   # the real service answers an empty list, not a 404
        self.assertEqual(self.client.get('/api/dashboard/speaking/packs/').json()['results'],
                         [{'id': None, 'minutes': 1000, 'price_usd': None}, {'id': None, 'minutes': 5000, 'price_usd': None}])
        r = self.client.post('/api/dashboard/speaking/extra-requests/', {'pack_id': None, 'minutes': 5000}, format='json')
        self.assertEqual((r.status_code, r.json()['ms'], r.json()['pack_id']), (201, 5000 * 60_000, None))

    def test_the_real_client_sends_the_pack_and_the_key(self):
        client = reviewer.ReviewerClient('https://service.test', 'k')
        with mock.patch.object(client._http, 'request') as req:
            req.return_value = mock.Mock(status=201, data=b'{}', headers={})
            client.request_extra(250, 'n', pack_id='small', key='click-0001')
            client.request_extra(1000)
        (one, two) = req.call_args_list
        self.assertEqual(json.loads(one.kwargs['body']), {'minutes': 250, 'note': 'n', 'pack_id': 'small'})
        self.assertEqual(one.kwargs['headers']['Idempotency-Key'], 'click-0001')
        self.assertEqual(json.loads(two.kwargs['body']), {'minutes': 1000, 'note': ''})
        self.assertNotIn('Idempotency-Key', two.kwargs['headers'])

    def test_packs_without_service_prices(self):
        with mock.patch.object(self.fake, 'packs', side_effect=reviewer.NotAvailable('packs')):
            self.client.force_authenticate(self.superuser)
            packs = self.client.get('/api/dashboard/speaking/packs/').json()['results']
        self.assertEqual(packs, [{'id': None, 'minutes': 1000, 'price_usd': None}, {'id': None, 'minutes': 5000, 'price_usd': None}])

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
                                    'resets_on': '2027-01-01', 'minutes_used_up': False, 'recent_recordings': []})
        with mock.patch.object(self.fake, 'student_quota', return_value={'student_remaining_ms': 600_000, 'tenant_remaining_ms': 0}):
            self.assertTrue(self.client.get('/api/students/me/speaking-usage/').json()['minutes_used_up'])   # the academy's pool
        row = SpeakingSettings.load()
        row.show_usage_page = False
        row.save()
        self.assertEqual(self.client.get('/api/students/me/speaking-usage/').status_code, 404)


@ON
class SyncCommandTests(_Base):
    def test_sync_refreshes_pending(self):
        self.record()
        sa = SpeakingAttempt.objects.get()
        self.submit(sa.pk)
        self.fake.finish(sa.attempt_key)
        out = StringIO()
        call_command('sync_speaking', stdout=out)
        self.assertIn('checked 1, updated 1, re-sent 0', out.getvalue())
        sa.refresh_from_db()
        self.assertEqual(sa.status, 'ready')
        self.assertEqual(AssessmentAttempt.objects.get().review_status, 'REVIEWED')

    def test_sync_does_nothing_while_off(self):
        out = StringIO()
        with OFF:
            call_command('sync_speaking', stdout=out)
        self.assertIn('off', out.getvalue())


@ON
class HealZeroResultsTests(_Base):
    """speaking_heal_zero_results: what the old fault stored is made right, and nothing else."""
    ZERO = {'scores': {'accuracy': 0.0, 'fluency': 0.0, 'completeness': 0.0},
            'points': {'accuracy': '0.00', 'fluency': '0.00', 'completeness': '0.00'},
            'transcript': '', 'evaluation': '', 'word_errors': [], 'billed_seconds': None}

    def setUp(self):
        super().setUp()
        with ON:   # the class decorator covers the tests, not setUp
            self.the_fault()

    def the_fault(self):
        self.record()
        self.sa = SpeakingAttempt.objects.get()
        self.submit(self.sa.pk)
        self.fake.finish(self.sa.attempt_key)
        # exactly what the fault did: a ready 0, settled and finalized by nobody
        self.sa.refresh_from_db()
        self.sa.status, self.sa.result = 'ready', dict(self.ZERO)
        self.sa.save()
        services.settle(self.sa)
        self.attempt = AssessmentAttempt.objects.get()
        self.assertEqual((self.attempt.review_status, self.attempt.final_marks), ('REVIEWED', Decimal('1.00')))

    def heal(self, *args):
        out = StringIO()
        call_command('speaking_heal_zero_results', *args, stdout=out)
        return out.getvalue()

    def everything(self):
        return [list(m.objects.order_by('pk').values()) for m in (SpeakingAttempt, AnswerReview, AssessmentAttempt)]

    def test_without_apply_nothing_is_written_and_the_real_outcome_is_shown(self):
        before = self.everything()
        out = self.heal()
        self.assertEqual(self.everything(), before)
        self.assertIn('DRY RUN', out)
        self.assertIn('mark 0.00 -> 4.40, grade 14.3% -> 77.1%', out)
        self.assertIn('would heal 1', out)

    def test_apply_writes_the_real_result_and_keeps_the_old_one(self):
        with mock.patch('notifications.services.exam_graded') as notify:
            self.assertIn('healed 1', self.heal('--apply'))
        notify.assert_not_called()
        self.sa.refresh_from_db()
        self.attempt.refresh_from_db()
        self.assertEqual(self.sa.result['points'], {'accuracy': '2.40', 'fluency': '1.00', 'completeness': '1.00'})
        old = self.sa.result['superseded']
        self.assertEqual({k: old[k] for k in self.ZERO}, self.ZERO)
        self.assertEqual((old['marks_awarded'], old['final_marks'], old['final_pct']), ('0.00', '1.00', 14.3))
        review = AnswerReview.objects.get()
        self.assertEqual((review.marks_awarded, review.reviewed_by, review.feedback), (Decimal('4.40'), None, ''))
        self.assertEqual((self.attempt.final_marks, self.attempt.final_pct), (Decimal('5.40'), 77.1))
        before = self.everything()
        self.assertIn('found 0', self.heal('--apply'))   # a second run changes nothing
        self.assertEqual(self.everything(), before)

    def test_a_persons_mark_is_never_changed(self):
        teacher = Factory.staff(roles=('Teacher',))
        AnswerReview.objects.update(reviewed_by=teacher)   # the teacher gave this 0
        AssessmentAttempt.objects.update(reviewed_by=teacher)
        before = self.everything()[1:]
        self.assertIn('mark kept', self.heal('--apply'))
        self.assertEqual(self.everything()[1:], before)
        self.sa.refresh_from_db()
        self.assertEqual(self.sa.result['points']['accuracy'], '2.40')   # the teacher now sees the real AI result

    def test_a_mark_whose_teacher_was_deleted_is_a_persons_mark(self):
        AnswerReview.objects.update(marks_awarded='2.00')
        before = self.everything()[1:]
        self.assertIn('mark kept', self.heal('--apply'))
        self.assertEqual(self.everything()[1:], before)

    def untouched(self, said):
        before = self.everything()[1:]
        self.assertIn(said, self.heal('--apply'))
        self.assertEqual(self.everything()[1:], before)

    def grade(self, teacher, **item):
        self.client.force_authenticate(teacher)
        r = self.client.post(f'/api/dashboard/exam-review/attempts/{self.attempt.pk}/grade/', {
            'answers': [{'question_id': self.q.pk, 'marks_awarded': '0', **item}], 'finalize': True}, format='json')
        self.assertEqual(r.status_code, 200, r.content)

    def test_the_plain_zero_of_a_teacher_deleted_since_stays(self):
        teacher = Factory.staff(roles=('Teacher',))
        with mock.patch('django.utils.timezone.now', return_value=timezone.now() + timedelta(hours=5)):
            self.grade(teacher)
        teacher.delete()
        self.assertIsNone(AnswerReview.objects.get().reviewed_by_id)
        self.untouched('mark kept')

    def test_the_zero_points_of_a_teacher_deleted_since_stay(self):
        teacher = Factory.staff(roles=('Teacher',))
        self.grade(teacher, criteria_points={'accuracy': '0', 'fluency': '0', 'completeness': '0'})   # the same minute
        teacher.delete()
        self.untouched('mark kept')

    def test_a_zero_given_before_the_ai_answered_stays(self):
        AnswerReview.objects.update(updated_at=timezone.now() - timedelta(hours=2))
        self.untouched('mark kept')

    def test_a_grade_confirmed_by_a_teacher_deleted_since_is_listed(self):
        AssessmentAttempt.objects.update(reviewed_at=timezone.now() + timedelta(hours=5))
        self.untouched('check it by hand')
        AssessmentAttempt.objects.update(reviewed_at=self.attempt.reviewed_at)
        AnswerReview.objects.create(attempt=self.attempt, question_id=self.mcq.pk, marks_awarded=1)
        SpeakingAttempt.objects.update(result=dict(self.ZERO))
        self.untouched('check it by hand')

    def test_a_deleted_teachers_mark_on_the_other_speaking_question_confirms_the_grade(self):
        other = SpeakingAttempt.objects.create(user=self.student, course=self.course, assessment=self.exam, question_id=999,
                                               attempt_no=1, attempt_key='other', status='ready', remote_id='gone',
                                               result=dict(self.ZERO), exam_attempt=self.attempt)
        later = timezone.now() + timedelta(hours=5)
        AssessmentAttempt.objects.update(reviewed_at=later, answers=[*self.attempt.answers, {
            'id': 999, 'type': 'SPEAKING', 'marks': '6.00', 'is_correct': None, 'speaking': {'recording_id': other.pk}}])
        review = AnswerReview.objects.create(attempt=self.attempt, question_id=999, marks_awarded=5)
        AnswerReview.objects.filter(pk=review.pk).update(updated_at=later)
        self.untouched('check it by hand')

    def test_the_fault_long_ago_with_the_result_ready_before_the_submit_is_healed(self):
        old = timezone.now() - timedelta(days=3)
        SpeakingAttempt.objects.update(updated_at=old - timedelta(minutes=20))
        AssessmentAttempt.objects.update(submitted_at=old, reviewed_at=old)
        AnswerReview.objects.update(updated_at=old)
        self.assertIn('grade 14.3% -> 77.1%', self.heal('--apply'))

    def test_a_grade_a_person_confirmed_is_listed_not_changed(self):
        AssessmentAttempt.objects.update(reviewed_by=Factory.staff(roles=('Teacher',)))
        before = self.everything()[1:]
        self.assertIn('check it by hand', self.heal('--apply'))
        self.assertEqual(self.everything()[1:], before)

    def test_an_exam_that_still_waits_for_a_teacher_stays_open(self):
        AssessmentAttempt.objects.update(review_status='PENDING', final_marks=None, final_pct=None)
        self.heal('--apply')
        self.attempt.refresh_from_db()
        self.assertEqual((AnswerReview.objects.get().marks_awarded, self.attempt.review_status, self.attempt.final_marks),
                         (Decimal('4.40'), 'PENDING', None))

    def test_what_it_never_touches(self):
        zeros = {'accuracy': 0, 'fluency': 0, 'completeness': 0, 'overall': 0}
        cases = {
            'the service says 0 too': lambda: self.fake.finish(self.sa.attempt_key, result={**self.fake.result, 'scores': zeros}),
            'no usable scores': lambda: self.fake.finish(self.sa.attempt_key, result={'scores': None}),
            'did not answer': lambda: setattr(self.fake, 'fail_with', reviewer.ReviewerError('status 500')),
            'found 0': lambda: SpeakingAttempt.objects.update(result={**self.ZERO, 'evaluation': 'صوت غير واضح'}),
        }
        for said, arrange in cases.items():
            with self.subTest(said):
                self.fake.fail_with = None
                arrange()
                before = self.everything()
                self.assertIn(said, self.heal('--apply'))
                self.assertEqual(self.everything(), before)

    def test_a_recording_the_student_did_not_choose_changes_no_mark(self):
        AssessmentAttempt.objects.update(answers=[{**r, 'speaking': {'recording_id': 0}} if r['id'] == self.q.pk else r
                                                  for r in self.attempt.answers])
        before = self.everything()[1:]
        self.assertIn('not an exam answer', self.heal('--apply'))
        self.assertEqual(self.everything()[1:], before)

    def test_off_or_not_configured(self):
        with OFF:
            self.assertIn('off', self.heal('--apply'))
        self.fake = None
        with self.assertRaises(CommandError):
            self.heal()


@ON
class StudentShapeTests(_Base):
    def question(self):
        self.client.force_authenticate(self.student)
        qs = self.client.get(f'{self.base}/').json()['questions']
        return next(x for x in qs if x['id'] == self.q.pk)['speaking']

    def progress(self):
        sp = self.question()
        return sp['attempts_made'], sp['latest_recording_id']

    def test_a_retake_does_not_show_an_unsent_recording_of_the_submitted_sitting(self):
        self.client.force_authenticate(self.student)
        self.client.post(f'{self.base}/start/')
        self.record()
        self.record()   # two takes; the student sends the first, the second stays tied to no attempt
        first, second = SpeakingAttempt.objects.order_by('attempt_no')
        self.assertEqual(self.progress(), (2, second.pk))   # a reload inside the sitting still finds it
        self.assertEqual(self.submit(first.pk).status_code, 201)
        second.refresh_from_db()
        self.assertIsNone(second.exam_attempt_id)
        self.assertEqual(self.progress(), (0, None))   # before the retake starts
        self.client.post(f'{self.base}/start/')
        self.assertEqual(self.progress(), (0, None))

    def test_a_sitting_whose_time_is_over_does_not_show_its_recording(self):
        self.exam.time_limit = 10
        self.exam.save()
        self.client.force_authenticate(self.student)
        self.client.post(f'{self.base}/start/')
        self.record()
        sa = SpeakingAttempt.objects.get()
        self.assertEqual(self.progress(), (1, sa.pk))
        old = timezone.now() - timedelta(hours=1)
        AssessmentStart.objects.update(started_at=old)
        SpeakingAttempt.objects.update(created_at=old + timedelta(minutes=1))
        self.assertEqual(self.client.get(f'{self.base}/').json()['questions'], [])   # nothing at all before a new start
        self.client.post(f'{self.base}/start/')
        self.assertEqual(self.progress(), (0, None))

    def test_a_first_recording_refused_for_an_empty_pool_still_shows_after_a_reload(self):
        self.assertFalse(self.question()['minutes_used_up'])
        self.fake.tenant_limit_ms = 0
        self.assertEqual(self.record().json()['code'], 'minutes_used_up')
        self.assertFalse(SpeakingAttempt.objects.exists())
        self.assertTrue(self.question()['minutes_used_up'])
        self.fake.tenant_limit_ms = 1000 * 60_000   # the academy bought minutes: open again
        self.assertFalse(self.question()['minutes_used_up'])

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


@ON
class StaffNetworkAndSettingsTests(_Base):
    def test_students_page_falls_back_to_the_last_known_values(self):
        self.record()
        self.client.force_authenticate(self.superuser)
        self.client.get('/api/dashboard/speaking/students/')   # fills the cache
        with mock.patch.object(self.fake, 'students_quota', side_effect=reviewer.NotAvailable('bulk')), \
                mock.patch.object(self.fake, 'student_quota') as single:
            rows = self.client.get('/api/dashboard/speaking/students/').json()['results']
        single.assert_not_called()
        self.assertEqual(rows[0]['limit_minutes'], 20.0)

    def test_default_allowance_goes_to_the_service_when_it_can(self):
        self.client.force_authenticate(self.superuser)
        r = self.client.put('/api/dashboard/speaking/settings/', {'default_student_minutes': 30}, format='json')
        self.assertEqual((r.json()['default_student_minutes'], r.json()['allowance_synced']), (30, False))
        self.fake.allowance_supported = True
        r = self.client.put('/api/dashboard/speaking/settings/', {'default_student_minutes': 40}, format='json')
        self.assertTrue(r.json()['allowance_synced'])
        self.assertEqual(self.fake.default_limit_minutes, 40)

    def test_audio_token_rechecks_the_staff_member_anonymously(self):
        self.record()
        sa = SpeakingAttempt.objects.get()
        self.fake.audio_available = True
        self.client.force_authenticate(None)   # as in production: an <audio> tag, no bearer header
        url = lambda staff: f'/api/dashboard/speaking/audio/{services.audio_token(sa, staff.pk)}/'   # noqa: E731
        ok = self.client.get(url(self.superuser))
        self.assertEqual((ok.status_code, ok['X-Content-Type-Options']), (200, 'nosniff'))
        gone = Factory.staff(superuser=True)
        gone.is_active = False
        gone.save()
        self.assertEqual(self.client.get(url(gone)).status_code, 403)
        self.assertEqual(self.client.get(url(Factory.staff())).status_code, 403)   # no role: no access
        self.assertEqual(self.client.get(url(Factory.staff(roles=('Teacher',)))).status_code, 200)   # may view courses
        self.assertEqual(self.client.get(url(self.student)).status_code, 403)
        with mock.patch.object(self.fake, 'audio', return_value=(b'x' * (services.MAX_AUDIO_RESPONSE + 1), 'audio/wav')):
            self.assertEqual(self.client.get(url(self.superuser)).status_code, 503)
        with mock.patch.object(self.fake, 'audio', return_value=(b'<html>', 'text/html')):
            self.assertEqual(self.client.get(url(self.superuser)).status_code, 503)

    def test_a_rejected_row_does_not_block_a_later_row(self):
        self.fake.fail_with = reviewer.ReviewerError('down')
        self.record()
        self.record()
        first, second = SpeakingAttempt.objects.order_by('attempt_no')
        self.fake.fail_with = None
        real = self.fake.submit

        def submit(**kw):
            if kw['attempt_id'] == first.attempt_key:
                raise reviewer.AudioRejected(400)
            return real(**kw)
        with mock.patch.object(self.fake, 'submit', side_effect=submit):
            call_command('sync_speaking', stdout=StringIO())
        first.refresh_from_db()
        second.refresh_from_db()
        self.assertEqual((first.status, first.audio_path), ('failed', ''))
        self.assertTrue(second.remote_id)

    def test_a_resend_that_is_refused_is_marked_failed(self):
        for exc, error in ((reviewer.AudioRejected(415), 'audio_rejected_415'),
                           (reviewer.QuotaExhausted('student_quota_exceeded'), 'minutes_used_up')):
            SpeakingAttempt.objects.all().delete()
            self.fake.fail_with = reviewer.ReviewerError('down')
            self.record()
            sa = SpeakingAttempt.objects.get()
            self.fake.fail_with = exc
            r = self.record(attempt_no=sa.attempt_no)   # the student re-sends the same attempt
            self.assertIn(r.status_code, (403, 415))
            sa.refresh_from_db()
            self.assertEqual((sa.status, sa.error, sa.audio_path), ('failed', error, ''))
            self.fake.fail_with = None

    def test_a_text_the_service_refuses_is_not_the_recordings_fault(self):
        self.fake.fail_with = reviewer.TextRejected('no words')
        r = self.record()
        self.assertEqual((r.status_code, r.json()['code']), (409, 'question_without_words'))
        self.assertFalse(SpeakingAttempt.objects.exists())   # no attempt used up
        self.fake.fail_with = reviewer.ReviewerError('down')
        self.record()
        self.fake.fail_with = reviewer.TextRejected('no words')   # accepted during an outage, refused by the later re-send
        call_command('sync_speaking', stdout=StringIO())
        sa = SpeakingAttempt.objects.get()
        self.assertEqual((sa.status, sa.error, sa.audio_path), ('failed', 'question_without_words', ''))

    def test_only_the_no_words_422_is_about_the_text(self):
        client = reviewer.ReviewerClient('http://x.invalid', 'k')
        for body, exc in ((b'{"detail": "reference_text has no words"}', reviewer.TextRejected),
                          (b'{"detail": "audio is not a WAV"}', reviewer.AudioRejected),
                          (b'{"detail": [{"msg": "field required"}]}', reviewer.AudioRejected)):
            with mock.patch.object(client._http, 'request', return_value=mock.Mock(status=422, data=body)), \
                    self.assertRaises(exc):
                client.submit(audio=b'x', content_type='audio/wav', student_ref='u1', attempt_id='a',
                              reference_text='.', locale='en-US', criteria={})

    def test_a_wrong_key_stops_the_batch(self):
        self.fake.fail_with = reviewer.ReviewerError('down')
        self.record()
        self.record()
        self.fake.fail_with = None
        with mock.patch.object(self.fake, 'submit', side_effect=reviewer.ReviewerError('status 401')) as sub:
            call_command('sync_speaking', stdout=StringIO())
        self.assertEqual(sub.call_count, 1)

    def test_only_transient_errors_stop_the_batch(self):
        self.fake.fail_with = reviewer.ReviewerError('down')
        self.record()
        self.record()
        first, second = SpeakingAttempt.objects.order_by('attempt_no')
        real = self.fake.submit

        def submit(**kw):
            if kw['attempt_id'] == first.attempt_key:
                raise reviewer.ReviewerError('status 409')   # not transient, not a key problem
            return real(**kw)
        self.fake.fail_with = None
        with mock.patch.object(self.fake, 'submit', side_effect=submit):
            call_command('sync_speaking', stdout=StringIO())
        first.refresh_from_db()
        second.refresh_from_db()
        self.assertEqual((first.remote_id, first.status), ('', 'pending'))   # kept, retried next run
        self.assertTrue(second.remote_id)

    def test_a_400_from_the_real_client_is_audio_rejected(self):
        resp = mock.Mock(status=400, data=b'{}')
        client = reviewer.ReviewerClient('http://x.invalid', 'k')
        with mock.patch.object(client._http, 'request', return_value=resp):
            with self.assertRaises(reviewer.AudioRejected):
                client.submit(audio=b'x', content_type='audio/wav', student_ref='u1', attempt_id='a',
                              reference_text='t', locale='en-US', criteria={})
            resp.status = 502
            with self.assertRaises(reviewer.ReviewerError) as cm:
                client.quota()
            self.assertTrue(cm.exception.transient)


class OffBankQueriesTests(_Base):
    def test_bank_list_makes_no_speaking_query_while_off(self):
        from django.db import connection
        from django.test.utils import CaptureQueriesContext
        self.client.force_authenticate(self.superuser)
        counts = []
        for extra in (0, 5):
            for i in range(extra):
                Factory.question('MCQ', text=f'more {i}')
            with OFF, CaptureQueriesContext(connection) as ctx:
                self.assertEqual(self.client.get('/api/dashboard/library/questions/').status_code, 200)
            self.assertFalse([q for q in ctx.captured_queries if 'speaking_' in q['sql']])
            counts.append(len(ctx))
        self.assertEqual(counts[0], counts[1])   # no per-question query


@ON
class QuestionLanguageTests(_Base):
    URL = '/api/dashboard/library/questions/'

    def body(self, **speaking):
        return {'question_type': 'SPEAKING', 'text': 'Say it',
                'speaking': {'reference_text': 'Bonjour', 'criteria_points': POINTS, **speaking}}

    def test_default_is_en_US_and_existing_rows_have_it(self):
        self.assertEqual(SpeakingConfig.objects.get(question=self.q).language, 'en-US')
        self.client.force_authenticate(self.superuser)
        data = self.client.post(self.URL, self.body(), format='json').json()
        self.assertEqual((data['speaking']['language'], data['speaking']['language_name']), ('en-US', 'English (US)'))

    def test_a_listed_code_is_saved_canonical_and_an_unknown_one_is_400(self):
        self.client.force_authenticate(self.superuser)
        r = self.client.post(self.URL, self.body(language='fr-fr'), format='json')
        self.assertEqual((r.status_code, r.json()['speaking']['language']), (201, 'fr-FR'))
        self.assertEqual(r.json()['speaking']['language_name'], 'Français')
        for bad in ('xx-YY', 'klingon', ''):
            with self.subTest(bad=bad):
                self.assertEqual(self.client.post(self.URL, self.body(language=bad), format='json').status_code, 400)
        qid = r.json()['id']
        r = self.client.patch(f'{self.URL}{qid}/', {'speaking': {'language': 'tlh'}}, format='json')
        self.assertEqual(r.status_code, 400)

    def test_the_language_is_sent_to_the_service_with_each_recording(self):
        SpeakingConfig.objects.filter(question=self.q).update(language='fr-FR')
        self.assertEqual(self.record().status_code, 201)
        self.assertEqual(self.fake.calls[-1]['locale'], 'fr-FR')
        self.assertEqual(self.client.get(f'{self.base}/').json()['questions'][0]['speaking']['language_name'], 'Français')

    def test_the_real_client_sends_the_locale_field(self):
        client = reviewer.ReviewerClient('http://x.invalid', 'k')
        resp = mock.Mock(status=202, data=b'{}')
        with mock.patch.object(client._http, 'request', return_value=resp) as req:
            client.submit(audio=b'x', content_type='audio/wav', student_ref='u1', attempt_id='a', reference_text='t',
                          locale='de-DE', criteria={})
        fields = req.call_args.kwargs['fields']
        self.assertEqual(fields['locale'], 'de-DE')
        self.assertNotIn('language', fields)

    def test_staff_lists_native_names_and_the_service_list_is_cached(self):
        self.client.force_authenticate(self.superuser)
        data = self.client.get('/api/dashboard/speaking/locales/').json()
        by = {r['code']: r['native_name'] for r in data['results']}
        self.assertEqual((data['default'], by['en-GB'], by['fr-FR'], by['de-DE'], by['es-ES']),
                         ('en-US', 'English (UK)', 'Français', 'Deutsch', 'Español'))
        self.client.get('/api/dashboard/speaking/locales/')
        self.assertEqual(self.fake.locales_calls, 1)   # the second read came from the cache

    def test_the_service_list_decides_what_is_valid(self):
        self.fake.locale_payload = {'default': 'en-US', 'locales': [{'locale': 'en-US', 'language': 'English', 'label': 'English (US)'},
                                                                      {'locale': 'ja-JP', 'language': 'Japanese', 'label': 'Japanese'}]}
        self.client.force_authenticate(self.superuser)
        self.assertEqual(self.client.post(self.URL, self.body(language='ja-JP'), format='json').status_code, 201)
        self.assertEqual(self.client.post(self.URL, self.body(language='fr-FR'), format='json').status_code, 400)

    def test_service_down_falls_back_to_the_last_good_list_then_the_builtin_set(self):
        self.client.force_authenticate(self.superuser)
        self.fake.locale_payload = {'locales': [{'locale': 'ja-JP', 'language': 'Japanese', 'label': 'Japanese'}]}
        self.assertEqual([r['code'] for r in self.client.get('/api/dashboard/speaking/locales/').json()['results']], ['ja-JP'])
        cache.delete(locales.FRESH_KEY)   # the short TTL ran out; the service is now down
        self.fake.locales_fail = reviewer.ReviewerError('down')
        self.assertEqual([r['code'] for r in self.client.get('/api/dashboard/speaking/locales/').json()['results']], ['ja-JP'])
        cache.delete_many([locales.FRESH_KEY, locales.LAST_KEY])   # never reached at all
        codes = [r['code'] for r in self.client.get('/api/dashboard/speaking/locales/').json()['results']]
        self.assertEqual(codes, list(locales.BUILTIN_CODES))
        self.assertEqual(self.client.post(self.URL, self.body(language='fr-FR'), format='json').status_code, 201)
        # an old service without the endpoint behaves the same
        cache.delete(locales.FRESH_KEY)
        self.fake.locales_fail = reviewer.NotAvailable('/v1/locales')
        self.assertIn('en-GB', [r['code'] for r in self.client.get('/api/dashboard/speaking/locales/').json()['results']])

    def test_a_question_keeps_its_language_while_the_list_does_not_have_it(self):
        self.client.force_authenticate(self.superuser)
        SpeakingConfig.objects.filter(question=self.q).update(language='ja-JP')
        self.fake.locales_fail = reviewer.ReviewerError('down')   # nothing cached: only the built-in set is known
        url = f'{self.URL}{self.q.pk}/'
        r = self.client.patch(url, {'speaking': {'reference_text': 'New text', 'criteria_points': POINTS, 'language': 'ja-JP'}},
                              format='json')
        self.assertEqual((r.status_code, r.json()['speaking']['language'], r.json()['speaking']['reference_text']),
                         (200, 'ja-JP', 'New text'))
        # another unlisted language is still refused, here and on a new question
        speaking = {'reference_text': 'x', 'criteria_points': POINTS}
        self.assertEqual(self.client.patch(url, {'speaking': {**speaking, 'language': 'ko-KR'}}, format='json').status_code, 400)
        self.assertEqual(self.client.post(self.URL, self.body(language='ja-JP'), format='json').status_code, 400)

    def test_a_malformed_service_answer_never_500s_and_a_bare_code_means_its_main_locale(self):
        self.client.force_authenticate(self.superuser)
        for bad in ([], 'oops', {'locales': 'x'}, {'locales': [None, 5, {'locale': ''}]}):
            cache.delete(locales.FRESH_KEY)
            self.fake.locale_payload = bad
            r = self.client.get('/api/dashboard/speaking/locales/')
            self.assertEqual(r.status_code, 200)
            self.assertEqual([x['code'] for x in r.json()['results']], list(locales.BUILTIN_CODES))
        cache.delete(locales.FRESH_KEY)
        self.fake.locale_payload = None
        with mock.patch.object(self.fake, 'locales', side_effect=ValueError('not json')):
            self.assertEqual(self.client.get('/api/dashboard/speaking/locales/').status_code, 200)
        cache.delete_many([locales.FRESH_KEY, locales.LAST_KEY])
        for bare, full in (('en', 'en-US'), ('fr', 'fr-FR'), ('FR', 'fr-FR'), ('de', 'de-DE')):
            self.assertEqual(locales.canonical(bare), full)
        self.assertIsNone(locales.canonical('xx'))
        r = self.client.post(self.URL, self.body(language='fr'), format='json')
        self.assertEqual((r.status_code, r.json()['speaking']['language']), (201, 'fr-FR'))

    def test_not_configured_still_offers_the_builtin_set(self):
        self.client.force_authenticate(self.superuser)
        with mock.patch('speaking.client.get_client', lambda: None):
            r = self.client.get('/api/dashboard/speaking/locales/')
        self.assertEqual(r.status_code, 200)
        self.assertEqual([x['code'] for x in r.json()['results']], list(locales.BUILTIN_CODES))

    def test_students_cannot_list_locales(self):
        self.client.force_authenticate(self.student)
        self.assertIn(self.client.get('/api/dashboard/speaking/locales/').status_code, (401, 403))
