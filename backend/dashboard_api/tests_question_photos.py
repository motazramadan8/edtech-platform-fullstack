"""The question photo contract the staff editors rely on: a multipart PATCH of `image` sets it, an empty value
removes it, a file that is not a picture is refused with a message under `image`, and an edit that does not send an
image leaves it as it is. The staff studio payload carries the photo, and the learner payload shows it."""
from unittest import mock

from django.contrib import admin

from core.testing import BaseAPITest, Factory, image_upload, pdf_upload
from courses.models import AssessmentQuestion, Question
from courses.serializers import serialize_student_question
from interactive.models import LectureCheckpoint
from interactive.services import student_question_payload
from interactive.studio_views import staff_checkpoint_payload
from interactive.testing import ALL, features

BANK = '/api/dashboard/library/questions/'


class QuestionPhotoTests(BaseAPITest):
    def setUp(self):
        super().setUp()
        self.admin = Factory.staff(superuser=True)
        self.q = Factory.question('MCQ', correct=(0,), n_choices=3)
        self.auth(self.admin)
        self.url = f'{BANK}{self.q.id}/'

    def test_set_photo_then_keep_it_on_a_json_edit(self):
        res = self.client.patch(self.url, {'image': image_upload('q.png')}, format='multipart')
        self.assertEqual(res.status_code, 200, res.content)
        self.assertTrue(res.data['image_url'])
        self.assertNotIn('image', res.data)   # write-only: staff get the signed url
        res = self.client.patch(self.url, {'text': 'Reworded'}, format='json')   # a client that sends no image
        self.assertEqual(res.status_code, 200, res.content)
        self.assertTrue(res.data['image_url'])
        self.assertEqual(self.client.get(self.url).data['text'], 'Reworded')

    def test_empty_value_removes_the_photo(self):
        self.client.patch(self.url, {'image': image_upload()}, format='multipart')
        res = self.client.patch(self.url, {'image': ''}, format='multipart')
        self.assertEqual(res.status_code, 200, res.content)
        self.assertIsNone(res.data['image_url'])
        self.q.refresh_from_db()
        self.assertFalse(self.q.image)

    def test_a_file_that_is_not_a_picture_is_refused_under_image(self):
        res = self.client.patch(self.url, {'image': pdf_upload()}, format='multipart')
        self.assertEqual(res.status_code, 400)
        self.assertIn('image', res.data)
        self.q.refresh_from_db()
        self.assertFalse(self.q.image)

    def test_photo_alone_leaves_the_choices_untouched(self):
        before = list(self.q.choices.order_by('order').values_list('id', 'text', 'is_correct'))
        self.client.patch(self.url, {'image': image_upload()}, format='multipart')
        self.assertEqual(list(self.q.choices.order_by('order').values_list('id', 'text', 'is_correct')), before)

    def test_question_without_photo_has_null_url(self):
        self.assertIsNone(self.client.get(self.url).data['image_url'])

    def test_studio_payload_and_learner_payload_carry_the_photo(self):
        cp = LectureCheckpoint.objects.create(lecture=Factory.lecture(duration_seconds=600), at_seconds=10, question=self.q)
        self.assertIsNone(staff_checkpoint_payload(cp)['question']['image_url'])
        self.client.patch(self.url, {'image': image_upload()}, format='multipart')
        cp = LectureCheckpoint.objects.get(pk=cp.pk)
        self.assertTrue(staff_checkpoint_payload(cp)['question']['image_url'])
        self.assertTrue(student_question_payload(cp.question, None)['image'])

    def test_studio_answers_with_an_absolute_photo_address(self):
        """The dashboard is another origin than the API, so a path alone would be a broken picture."""
        lecture = Factory.lecture(duration_seconds=600)
        self.client.patch(self.url, {'image': image_upload()}, format='multipart')
        url = f'/api/dashboard/studio/lectures/{lecture.pk}/checkpoints/'
        with features(*ALL):
            made = self.client.post(url, {'at_seconds': 10, 'question': self.q.pk, 'on_wrong': 'retry'}, format='json')
            self.assertEqual(made.status_code, 201, made.content)
            edited = self.client.patch(f"{url}{made.data['id']}/", {'at_seconds': 20}, format='json')
            listed = self.client.get(url)
        for data in (made.data, edited.data, listed.data[0]):
            self.assertTrue(data['question']['image_url'].startswith('http://testserver/api/media/f/'), data)


class QuestionImageAltTests(BaseAPITest):
    """The picture's description: written with a new picture or later, carried wherever the picture is, gone with it."""

    def setUp(self):
        super().setUp()
        self.q = Factory.question('MCQ', correct=(0,), n_choices=3)
        self.auth(Factory.staff(superuser=True))
        self.url = f'{BANK}{self.q.id}/'

    def _with_picture(self, alt='A red bus'):
        res = self.client.patch(self.url, {'image': image_upload(), 'image_alt': alt}, format='multipart')
        self.assertEqual(res.status_code, 200, res.content)
        self.q.refresh_from_db()
        return res

    def test_written_with_the_picture_trimmed_kept_and_changed(self):
        self.assertEqual(self.client.get(self.url).data['image_alt'], '')
        res = self._with_picture('  A red bus  ')
        self.assertEqual(res.data['image_alt'], 'A red bus')
        res = self.client.patch(self.url, {'text': 'Reworded'}, format='json')
        self.assertEqual(res.data['image_alt'], 'A red bus')
        res = self.client.patch(self.url, {'image_alt': 'A bus'}, format='json')
        self.assertEqual((res.data['image_alt'], bool(res.data['image_url'])), ('A bus', True))

    def test_another_picture_does_not_keep_the_old_description(self):
        for url in (self.url, f'/api/dashboard/questions/{self.q.id}/'):   # the second: the old course editor
            self._with_picture()
            res = self.client.patch(url, {'image': image_upload()}, format='multipart')
            self.assertEqual((res.status_code, res.data['image_alt']), (200, ''), res.content)

    def test_a_refused_picture_changes_nothing(self):
        self._with_picture()
        before = (self.q.image.name, self.q.image_alt)
        res = self.client.patch(self.url, {'image': pdf_upload(), 'image_alt': 'A cat'}, format='multipart')
        self.assertEqual(res.status_code, 400)
        self.q.refresh_from_db()
        self.assertEqual((self.q.image.name, self.q.image_alt), before)

    def test_limit_is_200_after_trimming(self):
        self.assertEqual(self.client.patch(self.url, {'image_alt': f' {"x" * 200} '}, format='json').status_code, 200)
        for url in (self.url, f'/api/dashboard/questions/{self.q.id}/'):
            res = self.client.patch(url, {'image_alt': 'y' * 201}, format='json')
            self.assertEqual(res.status_code, 400)
            self.assertIn('image_alt', res.data)
        self.q.refresh_from_db()
        self.assertEqual(self.q.image_alt, 'x' * 200)

    def test_removing_the_picture_clears_it(self):
        self._with_picture()
        # even when the same request still carries the old text
        res = self.client.patch(self.url, {'image': '', 'image_alt': 'A red bus'}, format='multipart')
        self.assertEqual((res.status_code, res.data['image_alt']), (200, ''))
        self._with_picture()
        res = self.client.patch(f'/api/dashboard/questions/{self.q.id}/', {'image': None}, format='json')
        self.assertEqual((res.status_code, res.data['image_alt']), (200, ''), res.content)
        self.q.refresh_from_db()
        self.assertEqual(self.q.image_alt, '')

    def test_admin_form_clears_it_with_the_picture(self):
        self._with_picture()
        form_class = admin.site._registry[Question].get_form(mock.Mock(user=Factory.staff(superuser=True)))
        data = {'question_type': 'MCQ', 'text': 'Q', 'difficulty': 'MEDIUM', 'default_marks': '1', 'is_active': 'on',
                'created_at_0': '2026-01-01', 'created_at_1': '10:00', 'image_alt': 'A red bus'}
        for extra, expected in (({}, 'A red bus'), ({'image-clear': 'on'}, '')):
            form = form_class(data | extra, {}, instance=Question.objects.get(pk=self.q.pk))
            self.assertTrue(form.is_valid(), form.errors)
            self.assertEqual(form.cleaned_data['image_alt'], expected)

    def test_studio_and_learner_payloads_carry_it_learners_only_with_a_picture(self):
        cp = LectureCheckpoint.objects.create(lecture=Factory.lecture(duration_seconds=600), at_seconds=10, question=self.q)
        link = Factory.assessment([(self.q, 1)]).assessment_questions.get()
        Question.objects.filter(pk=self.q.pk).update(image_alt='A red bus')   # saved, its picture is not there yet
        for alt in ('', 'A red bus'):
            cp = LectureCheckpoint.objects.get(pk=cp.pk)
            link = AssessmentQuestion.objects.get(pk=link.pk)
            self.assertEqual(staff_checkpoint_payload(cp)['question']['image_alt'], 'A red bus')
            self.assertEqual(student_question_payload(cp.question, None)['image_alt'], alt)
            self.assertEqual(serialize_student_question(link, None)['image_alt'], alt)
            self._with_picture()
