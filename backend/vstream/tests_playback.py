"""Who gets a player address, what the token says, and that nothing secret leaves (PR-V5)."""
import datetime
from urllib.parse import parse_qs, urlsplit

from django.conf import settings
from django.test import override_settings
from django.utils import timezone

from core.testing import BaseAPITest, Factory
from core.feature_flags import flags
from interactive.testing import features
from payments.models import Enrollment
from vstream import signing
from vstream.models import VStreamPlaybackGrant, VStreamVideo

LIB, UUID, SECRET = 'lib-test', 'vid-test', 'vss_test_secret'
CFG = {**settings.VSTREAM, 'API_KEY': 'vsk_test', 'LIBRARY_UUID': LIB, 'SIGNING_KEY_ID': 'vskid_test',
       'SIGNING_SECRET': SECRET, 'ALLOWED_DOMAIN': 'school.test', 'PLAYER_ORIGIN': 'https://player.test'}


@override_settings(VSTREAM=CFG, VSTREAM_MODE='')
class PlaybackTests(BaseAPITest):
    def setUp(self):
        super().setUp()
        self.video = VStreamVideo.objects.create(uuid=UUID, library_uuid=LIB, title='v', status='READY', duration_seconds=1800)
        self.lecture = Factory.lecture(duration_seconds=1800)
        type(self.lecture).objects.filter(pk=self.lecture.pk).update(video_source='VSTREAM', vstream_video=self.video, video_url='')
        self.course = Factory.course(price=100)
        Factory.place(self.lecture, course=self.course)
        self.student = Factory.school_student()
        self.url = f'/api/courses/{self.course.pk}/lectures/{self.lecture.pk}/vstream/'

    def get(self, user=None):
        with features('vstream_video', 'lecture_studio'):
            return self.auth(user or self.student).get(self.url)

    def test_an_enrolled_student_gets_a_token_for_this_video_site_and_name(self):
        Enrollment.objects.create(user=self.student, course=self.course)
        r = self.get()
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r['Cache-Control'], 'no-store, private')
        url = urlsplit(r.data['embed_url'])
        self.assertEqual((url.netloc, url.path), ('player.test', f'/player/{UUID}'))
        claims = signing.decode_token_claims(parse_qs(url.query)['token'][0])
        self.assertEqual((claims['lib'], claims['vid'], claims['sub'], claims['dom']),
                         (LIB, UUID, f'lms-u{self.student.pk}', 'school.test'))
        self.assertEqual(claims['wmk'], f'{self.student.full_name} {self.student.phone_number}'.strip())
        self.assertEqual(claims['exp'] - claims['iat'], 1800 + 900)
        for secret in (SECRET, 'vsk_test'):
            self.assertNotIn(secret, r.content.decode())
        grant = VStreamPlaybackGrant.objects.get()
        self.assertEqual((grant.user_ref, grant.lecture_ref, grant.video_uuid), (self.student.pk, self.lecture.pk, UUID))

    @flags(course_access_duration=True)
    def test_access_that_ends_sooner_shortens_the_token(self):
        Enrollment.objects.create(user=self.student, course=self.course,
                                  expires_at=timezone.now() + datetime.timedelta(minutes=5))
        r = self.get()
        self.assertEqual(r.status_code, 200, r.content)
        claims = signing.decode_token_claims(parse_qs(urlsplit(r.data['embed_url']).query)['token'][0])
        self.assertLessEqual(claims['exp'] - claims['iat'], 300)

    def test_nobody_else_gets_one(self):
        self.assertEqual(self.get().status_code, 403)   # not enrolled, like the lecture itself
        with features('vstream_video', 'lecture_studio'):
            self.client.force_authenticate(None)
            self.assertIn(self.client.get(self.url).status_code, (401, 403))
        Enrollment.objects.create(user=self.student, course=self.course)
        with features():
            self.assertEqual(self.auth(self.student).get(self.url).status_code, 404)
        self.assertFalse(VStreamPlaybackGrant.objects.exists())

    def test_no_token_while_it_is_not_ready_or_not_set_up(self):
        Enrollment.objects.create(user=self.student, course=self.course)
        VStreamVideo.objects.filter(pk=self.video.pk).update(status='PROCESSING')
        self.assertEqual(self.get().data, {'status': 'PROCESSING'})
        VStreamVideo.objects.filter(pk=self.video.pk).update(status='READY')
        with override_settings(VSTREAM={**CFG, 'ALLOWED_DOMAIN': ''}):
            self.assertEqual(self.get().status_code, 503)
        VStreamVideo.objects.filter(pk=self.video.pk).update(library_uuid='another')
        self.assertEqual(self.get().status_code, 404)
        self.assertFalse(VStreamPlaybackGrant.objects.exists())
