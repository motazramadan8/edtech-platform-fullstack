"""The question photo contract the staff editors rely on: a multipart PATCH of `image` alone sets it, an empty value
removes it, a file that is not a picture is refused with a message under `image`, and an edit that does not send an
image leaves it as it is. The staff studio payload carries the photo, and the learner payload shows it."""
from core.testing import BaseAPITest, Factory, image_upload, pdf_upload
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
