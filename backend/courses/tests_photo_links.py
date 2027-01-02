"""A question photo travels as a signed link that ends (MEDIA_SIGNED_URL_TTL). The page that got it can show the
question much later, so: the link really does end, asking again gives a working one, and the review after a submit
brings its own links (a timed exam sends its questions only while its sitting runs)."""
import time
from unittest import mock

from django.conf import settings

from core.testing import BaseAPITest, Factory, image_upload
from interactive.testing import ALL, features
from interactive.tests_student import _Setup


@features(*ALL)
class QuestionPhotoLinkTests(_Setup):
    def setUp(self):
        super().setUp()
        self.mcq.image = image_upload('q.png')
        self.mcq.save()
        self.client.force_authenticate(self.student)

    def link(self):
        return self.client.get(f'{self.base}/checkpoints/').data[0]['question']['image']

    def test_the_link_ends_and_asking_again_gives_a_working_one(self):
        old = self.link()
        self.assertEqual(self.client.get(old).status_code, 200)
        later = time.time() + settings.MEDIA_SIGNED_URL_TTL + 60
        with mock.patch('time.time', return_value=later):
            self.assertGreaterEqual(self.client.get(old).status_code, 400)
            self.client.force_authenticate(self.student)
            self.assertEqual(self.client.get(self.link()).status_code, 200)


class ExamReviewPhotoLinkTests(BaseAPITest):
    """A timed exam: once handed in its questions are not sent again, so the submit's review carries the links."""

    def setUp(self):
        super().setUp()
        self.with_photo, self.without = Factory.question('MCQ', correct=(1,)), Factory.question('MCQ', correct=(1,))
        self.with_photo.image = image_upload('q.png')
        self.with_photo.image_alt = 'A red bus'
        self.with_photo.save()
        self.exam = Factory.assessment([(self.with_photo, 1), (self.without, 1)])
        self.exam.time_limit = 60
        self.exam.save(update_fields=['time_limit'])
        course = Factory.course()
        Factory.place(self.exam, course=course)
        self.client = self.auth(Factory.school_student())
        self.base = f'/api/courses/{course.pk}/assessments/{self.exam.pk}'

    def test_the_review_after_a_submit_brings_working_links(self):
        self.client.post(f'{self.base}/start/', {}, format='json')
        later = time.time() + settings.MEDIA_SIGNED_URL_TTL + 60
        with mock.patch('time.time', return_value=later):
            answers = {str(q.pk): {'selected_choice_ids': [q.choices.first().pk]} for q in (self.with_photo, self.without)}
            res = self.client.post(f'{self.base}/submit/', {'answers': answers, 'duration_seconds': 5}, format='json')
            self.assertEqual(res.status_code, 201)
            rows = {row['question_id']: row for row in res.data['review']}
            self.assertEqual(self.client.get(rows[self.with_photo.pk]['image']).status_code, 200)
            self.assertEqual(rows[self.with_photo.pk]['image_alt'], 'A red bus')
        self.assertNotIn('image_alt', rows[self.without.pk])
        self.assertNotIn('image', rows[self.without.pk])   # additive: nothing new for a question without a photo
