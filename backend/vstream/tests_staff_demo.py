"""The studio's preview ticket, and the local demo's stand-in player and seeded lecture (PR-V5)."""
from unittest import mock

from django.conf import settings
from django.core.management import call_command
from django.test import override_settings
from django.utils import timezone

from core.testing import BaseAPITest, Factory
from courses.models import Lecture
from interactive.testing import features
from vstream import client as vc
from vstream.models import VStreamPlaybackGrant, VStreamVideo

CFG = {**settings.VSTREAM, 'API_KEY': 'vsk_test_secret', 'LIBRARY_UUID': 'lib-test', 'ALLOWED_DOMAIN': 'school.test',
       'STAFF_DOMAIN': 'dashboard.school.test:8443'}
ON = ('vstream_video', 'lecture_studio')


def _lecture(library='lib-test', status='READY'):
    video = VStreamVideo.objects.create(uuid='vid-test', library_uuid=library, title='v', status=status,
                                        duration_seconds=600)
    lecture = Factory.lecture()
    Lecture.objects.filter(pk=lecture.pk).update(video_source='VSTREAM', vstream_video=video, video_url='')
    return lecture


@override_settings(VSTREAM=CFG, VSTREAM_MODE='')
class StaffPreviewTests(BaseAPITest):
    def setUp(self):
        super().setUp()
        self.fake = vc.FakeVStreamClient()
        p = mock.patch('vstream.factory.get_client', return_value=self.fake)
        p.start()
        self.addCleanup(p.stop)
        self.lecture = _lecture()
        self.url = f'/api/vstream/lectures/{self.lecture.pk}/playback/'
        self.staff = Factory.staff(superuser=True)

    def test_staff_get_a_short_token_with_their_own_watermark(self):
        with features(*ON):
            r = self.auth(self.staff).get(self.url)
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r['Cache-Control'], 'no-store, private')
        call = self.fake.playback_calls[0]
        self.assertEqual((call['viewer_id'], call['allowed_domain']),
                         (f'lms-staff{self.staff.pk}', 'dashboard.school.test:8443'))
        for part in (self.staff.full_name, self.staff.phone_number, timezone.localdate().strftime('%d/%m/%Y')):
            self.assertIn(part, call['watermark_text'])
        self.assertIs(r.data['watermarked'], True)
        self.assertEqual(r.data['expires_in'], 600)
        self.assertEqual(call['ttl_seconds'], 600)   # short, although the video is longer
        self.assertEqual(VStreamPlaybackGrant.objects.get().user_ref, self.staff.pk)

    def site(self, setting, origin=None):
        with features(*ON), override_settings(VSTREAM={**CFG, 'STAFF_DOMAIN': setting}):
            r = self.auth(self.staff).get(self.url, **({'HTTP_ORIGIN': origin} if origin else {}))
        self.assertEqual(r.status_code, 200, r.content)
        return self.fake.playback_calls[-1]['allowed_domain']

    def test_the_origin_picks_one_of_the_listed_sites_else_the_first(self):
        both = ' dash.school.test ,, www.dash.school.test, localhost:5174 ,'
        for origin, site in (('https://www.dash.school.test', 'www.dash.school.test'),
                             ('HTTPS://WWW.Dash.School.Test:443', 'www.dash.school.test'),
                             ('http://www.dash.school.test:80', 'www.dash.school.test'),
                             ('http://localhost:5174', 'localhost:5174'),
                             ('https://www.dash.school.test:8443', 'dash.school.test'),
                             ('https://evil.test', 'dash.school.test'),
                             ('https://school.test', 'dash.school.test'),   # the student list is not the staff one
                             ('null', 'dash.school.test'), ('https://[bad', 'dash.school.test'),
                             (None, 'dash.school.test')):
            self.assertEqual(self.site(both, origin), site, origin)
        self.assertEqual(self.site('dashboard.school.test:8443', 'https://evil.test'), 'dashboard.school.test:8443')

    def test_a_list_of_empty_parts_is_no_setting(self):
        with features(*ON), override_settings(VSTREAM={**CFG, 'STAFF_DOMAIN': ' , ,'}):
            self.assertEqual(self.auth(self.staff).get(self.url).status_code, 503)

    def test_without_the_staff_domain_there_is_no_preview(self):
        with features(*ON), override_settings(VSTREAM={**CFG, 'STAFF_DOMAIN': ''}):
            r = self.auth(self.staff).get(self.url)
        self.assertEqual((r.status_code, r.data['code']), (503, 'not_configured'))
        self.assertFalse(VStreamPlaybackGrant.objects.exists())

    def test_students_and_an_off_feature_get_nothing(self):
        with features(*ON):
            self.assertEqual(self.auth(Factory.school_student()).get(self.url).status_code, 403)
        for keys in ((), ('lecture_studio',)):
            with features(*keys):
                self.assertEqual(self.auth(self.staff).get(self.url).status_code, 404)
        self.assertFalse(VStreamPlaybackGrant.objects.exists())

    def test_the_studio_payload_names_the_video_only_while_the_feature_is_on(self):
        url = f'/api/dashboard/studio/lectures/{self.lecture.pk}/'
        with features(*ON):
            self.assertEqual(self.auth(self.staff).get(url).data['preview'], {'kind': 'vstream', 'src': 'vid-test'})
        with features('lecture_studio'):
            self.assertIsNone(self.auth(self.staff).get(url).data['preview'])


@override_settings(VSTREAM={**CFG, 'ALLOWED_DOMAIN': '', 'STAFF_DOMAIN': ''}, VSTREAM_MODE='demo', DEBUG=True)
class DemoPlayerTests(BaseAPITest):
    def setUp(self):
        super().setUp()
        self.lecture = _lecture(library='00000000-0000-4000-8000-00000000de30')
        self.page = '/api/vstream/demo-player/vid-test/'

    def test_the_ticket_points_at_the_local_stand_in(self):
        with features(*ON):
            r = self.auth(Factory.staff(superuser=True)).get(f'/api/vstream/lectures/{self.lecture.pk}/playback/')
            self.assertEqual(r.status_code, 200, r.content)
            self.assertEqual(r.data['embed_url'], 'http://testserver' + self.page)
            self.client.force_authenticate(None)
            page = self.client.get(self.page)
        self.assertEqual(page.status_code, 200)
        self.assertNotIn('X-Frame-Options', page)
        self.assertIn("source: 'vstream-player'", page.content.decode())
        self.assertIn('event: event', page.content.decode())   # the real player's field name
        self.assertIn('duration = 600', page.content.decode())

    def test_no_page_outside_a_local_demo(self):
        with features(*ON):
            with override_settings(DEBUG=False):
                self.assertEqual(self.client.get(self.page).status_code, 404)
            with override_settings(VSTREAM_MODE=''):
                self.assertEqual(self.client.get(self.page).status_code, 404)
        with features():
            self.assertEqual(self.client.get(self.page).status_code, 404)

    def test_seed_demo_adds_a_playable_lecture_and_removes_it(self):
        with features(*ON):
            call_command('seed_demo', '--days', '7', verbosity=0, stdout=mock.MagicMock())
            seeded = Lecture.objects.get(title='Demo lecture: VStream player')
            self.assertTrue(seeded.is_active)
            self.assertEqual(seeded.vstream_video.status, 'READY')
        with features():
            call_command('seed_demo', '--days', '7', verbosity=0, stdout=mock.MagicMock())
            seeded.refresh_from_db()
            self.assertFalse(seeded.is_active)
            call_command('seed_demo', '--remove', stdout=mock.MagicMock())
        self.assertFalse(Lecture.objects.filter(pk=seeded.pk).exists())
