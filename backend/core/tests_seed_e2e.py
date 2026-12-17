import json
import os
from io import StringIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import mock

from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import override_settings

from core.testing import BaseAPITest, Factory, STRONG_PASSWORD, image_upload
from courses.models import Assessment, AssessmentAttempt, ContentPlacement, Course, CourseModule, Lecture, Question
from interactive.models import LectureCheckpoint
from payments.models import Cart, CartItem, Enrollment
from students.models import GeneralSecondaryStudent
from students.services import approve_student, register_student


@override_settings(DEBUG=True, ALLOWED_HOSTS=['testserver'])
class SeedE2ETests(BaseAPITest):
    def setUp(self):
        super().setUp()
        directory = Path(self.enterContext(TemporaryDirectory()))
        self.enterContext(override_settings(MEDIA_ROOT=directory / 'media'))
        self.video = directory / 'source.mp4'
        self.video.write_bytes(b'fake video for mocked media tasks')
        self.metadata = self.enterContext(mock.patch('courses.tasks.extract_video_metadata', side_effect=self.extract))
        self.transcode = self.enterContext(mock.patch('courses.tasks.transcode_lecture_hls', side_effect=self.encode))

    def extract(self, lecture_id):
        lecture = Lecture.objects.get(pk=lecture_id)
        self.assertEqual(lecture.video_source, 'UPLOAD')
        with lecture.video_file.open('rb') as stored:
            self.assertEqual(stored.read(), self.video.read_bytes())
        Lecture.objects.filter(pk=lecture_id).update(metadata_status='READY', duration=1, duration_seconds=8)

    def encode(self, lecture_id):
        self.assertEqual(Lecture.objects.get(pk=lecture_id).metadata_status, 'READY')
        Lecture.objects.filter(pk=lecture_id).update(
            hls_status='READY', hls_dir=f'hls/{lecture_id}/fixture', hls_key='a' * 32, hls_renditions=[360],
        )

    def seed(self, **options):
        stdout = StringIO()
        call_command('seed_e2e', stdout=stdout, **options)
        lines = stdout.getvalue().splitlines()
        self.assertEqual(len(lines), 1)
        return json.loads(lines[0])

    def approved_student(self, grade='3'):
        lookups = Factory.lookups()
        profile = register_student(
            profile_model=GeneralSecondaryStudent, phone_field='personal_phone', student_type='SCHOOL',
            password=STRONG_PASSWORD,
            validated_data=dict(
                first_name='Ali', second_name='M', third_name='A', last_name='Hassan', age=17, gender='M',
                nationality=lookups['nationality'], governorate=lookups['governorate'],
                academic_grade=grade, education_system=lookups['system'], school_name='School',
                personal_phone=Factory.phone(), father_phone=Factory.phone(), mother_phone=Factory.phone(),
                guardian_occupation='Engineer', preferred_contact_day='sun', preferred_contact_time=lookups['slot'],
                birth_certificate=image_upload(), national_id_card=image_upload(),
            ),
        )
        approve_student(profile, Factory.staff())
        return profile

    def test_rerun_preserves_ids_and_does_not_retranscode_ready_upload(self):
        first = self.seed(video=self.video)
        self.assertEqual(set(first), {'course_id', 'module_id', 'lecture_id', 'exam_id', 'checkpoint', 'exam'})
        self.assertEqual(first, self.seed())
        self.assertEqual([m.objects.count() for m in (Course, CourseModule, Lecture, Assessment, Question,
                                                     LectureCheckpoint, ContentPlacement)], [1, 1, 1, 1, 3, 1, 3])
        self.metadata.assert_called_once_with(first['lecture_id'])
        self.transcode.assert_called_once_with(first['lecture_id'])

    @override_settings(DEBUG=False)
    def test_refuses_with_debug_off(self):
        with self.assertRaisesMessage(CommandError, 'DEBUG is False'):
            self.seed(video=self.video, reset=True)
        self.assertFalse(Course.objects.exists())

    def test_refuses_on_deployed_stack(self):
        with mock.patch.dict(os.environ, {'DEPLOY_CLIENT_SLUG': 'deployed'}):
            with self.assertRaisesMessage(CommandError, 'DEPLOY_CLIENT_SLUG'):
                self.seed(video=self.video)
        self.assertFalse(Course.objects.exists())

    def test_requires_video_for_an_unready_lecture_and_retries_in_place(self):
        with self.assertRaisesMessage(CommandError, '--video'):
            self.seed()
        first = self.seed(video=self.video)
        old_upload = Lecture.objects.get(pk=first['lecture_id']).video_file
        Lecture.objects.filter(pk=first['lecture_id']).update(hls_dir='')
        with self.assertRaisesMessage(CommandError, '--video'):
            self.seed()
        with self.captureOnCommitCallbacks(execute=True):
            self.assertEqual(first, self.seed(video=self.video))
        self.assertFalse(old_upload.storage.exists(old_upload.name))
        self.assertEqual(self.transcode.call_count, 2)

    def test_fails_without_hls_readiness(self):
        self.transcode.side_effect = lambda pk: Lecture.objects.filter(pk=pk).update(hls_status='FAILED')
        with self.assertRaisesMessage(CommandError, 'HLS'):
            self.seed(video=self.video)
        self.assertFalse(Course.objects.exists())

    def test_reset_recreates_only_owned_content(self):
        other = Factory.course(title='E2E smoke course', price='90')
        unrelated = Factory.question('MCQ')
        first = self.seed(video=self.video)
        with self.captureOnCommitCallbacks(execute=True):
            second = self.seed(video=self.video, reset=True)
        for key in ('course_id', 'module_id', 'lecture_id', 'exam_id'):
            self.assertNotEqual(first[key], second[key])
        self.assertNotEqual(first['checkpoint']['id'], second['checkpoint']['id'])
        other.refresh_from_db()
        self.assertEqual(other.price, 90)
        self.assertTrue(Question.objects.filter(pk=unrelated.pk).exists())
        self.assertEqual(Question.objects.count(), 4)
        self.assertEqual(LectureCheckpoint.objects.count(), 1)
        self.assertEqual(self.transcode.call_count, 2)

    def test_reset_can_reuse_the_existing_ready_upload(self):
        first = self.seed(video=self.video)
        source = Lecture.objects.get(pk=first['lecture_id']).video_file.name
        with self.captureOnCommitCallbacks(execute=True):
            second = self.seed(reset=True)
        lecture = Lecture.objects.get(pk=second['lecture_id'])
        self.assertNotEqual(first['lecture_id'], lecture.pk)
        self.assertEqual(lecture.video_file.name, source)
        self.assertTrue(lecture.video_file.storage.exists(source))
        self.transcode.assert_called_with(lecture.pk)

    def test_reset_preserves_unowned_cart_item(self):
        first = self.seed(video=self.video)
        cart = Cart.objects.create(user=self.approved_student().user)
        item = CartItem.objects.create(cart=cart, course_id=first['course_id'])
        with self.assertRaises(CommandError):
            self.seed(video=self.video, reset=True)
        item.refresh_from_db()
        self.assertEqual(item.course_id, first['course_id'])
        self.assertEqual(first, self.seed())

    def test_checkpoint_is_single_choice_at_two_seconds(self):
        result = self.seed(video=self.video)
        checkpoint = LectureCheckpoint.objects.get(lecture_id=result['lecture_id'])
        self.assertEqual(checkpoint.at_seconds, 2)
        self.assertTrue(checkpoint.is_active)
        self.assertEqual(checkpoint.question.question_type, 'MCQ')
        self.assertEqual(checkpoint.question.choices.count(), 3)
        self.assertEqual(result['checkpoint'], {
            'id': checkpoint.pk, 'at_seconds': 2, 'prompt': checkpoint.question.text,
            'correct': checkpoint.question.choices.get(is_correct=True).text,
        })

    def test_catalogue_and_checkout_work_for_every_general_secondary_grade(self):
        result = self.seed(video=self.video)
        for grade in ('1', '2', '3'):
            with self.subTest(grade=grade):
                client = self.auth(self.approved_student(grade).user)
                listing = client.get('/api/courses/')
                self.assertEqual(listing.status_code, 200, listing.data)
                courses = listing.data['results'] if isinstance(listing.data, dict) else listing.data
                course, = [row for row in courses if row['id'] == result['course_id']]
                self.assertEqual(course['price'], '150.00')
                self.assertFalse(course['is_free'])
                cart = client.post('/api/payments/cart/items/', {'course_id': course['id']}, format='json')
                self.assertEqual(cart.status_code, 201, cart.data)
                self.assertEqual(cart.data['total'], '150.00')
                checkout = client.post('/api/payments/checkout/', {'payment_method': 'INSTAPAY'}, format='json')
                self.assertEqual(checkout.status_code, 201, checkout.data)
                self.assertEqual(checkout.data['total_amount'], '150.00')
                self.assertEqual(checkout.data['items'][0]['course_id'], course['id'])

    def test_exam_auto_grades_and_parent_sees_the_score(self):
        result = self.seed(video=self.video)
        profile = self.approved_student()
        course_id, exam_id = result['course_id'], result['exam_id']
        exam = Assessment.objects.get(pk=exam_id)
        self.assertEqual(exam.assessment_type, 'EXAM')
        self.assertEqual(exam.time_limit, 10)
        self.assertGreaterEqual(exam.max_attempts, 2)
        Enrollment.objects.create(user=profile.user, course_id=course_id)
        client = self.auth(profile.user)
        exam_url = f'/api/courses/{course_id}/assessments/{exam_id}/'
        self.assertEqual(client.post(exam_url + 'start/').status_code, 201)
        questions = [link.question for link in exam.assessment_questions.all()]
        self.assertEqual(len(questions), 2)
        answers = {}
        expected = []
        for question in questions:
            self.assertEqual(question.question_type, 'MCQ')
            self.assertEqual(question.choices.count(), 3)
            correct = question.choices.get(is_correct=True)
            answers[str(question.pk)] = {'selected_choice_ids': [correct.pk]}
            expected.append({'prompt': question.text, 'correct': correct.text})
        self.assertEqual(result['exam'], expected)
        submission = client.post(exam_url + 'submit/', {'answers': answers}, format='json')
        self.assertEqual(submission.status_code, 201, submission.data)
        self.assertEqual(submission.data['score_pct'], 100)
        self.assertEqual(submission.data['marks_awarded'], submission.data['total_marks'])
        attempt = AssessmentAttempt.objects.get(pk=submission.data['id'])
        self.assertEqual(attempt.review_status, AssessmentAttempt.REVIEW_AUTO)
        self.assertFalse(attempt.answer_reviews.exists())
        parent = profile.parent_links.get(relation='FATHER').parent
        dashboard = self.auth(parent).get('/api/parent/dashboard/')
        self.assertEqual(dashboard.status_code, 200, dashboard.data)
        score, = dashboard.data['students'][0]['assessment_scores']
        self.assertEqual((score['assessment_id'], score['type'], score['final_pct']), (exam_id, 'EXAM', 100))
