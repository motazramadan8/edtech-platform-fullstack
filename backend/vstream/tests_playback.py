"""Who gets a player address, what the token says, and that nothing secret leaves (PR-V5)."""
import datetime
from unittest import mock

from django.conf import settings
from django.core.cache import cache
from django.test import override_settings
from django.utils import timezone

from accounts.access import display_name
from core.testing import STRONG_PASSWORD, BaseAPITest, Factory, image_upload
from core.feature_flags import flags
from interactive.testing import features
from payments.models import Enrollment
from vstream import client as vc
from vstream.models import VStreamPlaybackGrant, VStreamVideo
from .playback import TicketThrottle

LIB, UUID, SECRET = 'lib-test', 'vid-test', 'vsk_test_secret'
CFG = {**settings.VSTREAM, 'API_KEY': SECRET, 'LIBRARY_UUID': LIB, 'ALLOWED_DOMAIN': 'school.test'}


@override_settings(VSTREAM=CFG, VSTREAM_MODE='')
class PlaybackTests(BaseAPITest):
    def setUp(self):
        super().setUp()
        self.fake = vc.FakeVStreamClient()
        p = mock.patch('vstream.factory.get_client', return_value=self.fake)
        p.start()
        self.addCleanup(p.stop)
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
        self.assertIn(f'/player/{UUID}', r.data['embed_url'])
        self.assertEqual(self.fake.playback_calls, [{
            'video_uuid': UUID, 'viewer_id': f'lms-u{self.student.pk}', 'allowed_domain': 'school.test',
            'ttl_seconds': 900,
            'watermark_text': ' · '.join(p for p in (display_name(self.student), self.student.phone_number, timezone.localdate().strftime('%d/%m/%Y')) if p)}])
        self.assertNotIn(SECRET, r.content.decode())
        grant = VStreamPlaybackGrant.objects.get()
        self.assertEqual((grant.user_ref, grant.lecture_ref, grant.video_uuid), (self.student.pk, self.lecture.pk, UUID))

    def test_a_student_who_registered_is_named_in_the_watermark(self):
        """Registration writes the name on the student profile only; the account's full_name stays empty."""
        from students.models import GeneralSecondaryStudent
        from students.services import approve_student
        lk = Factory.lookups()
        r = self.client.post('/api/students/general/register/', {
            'first_name': 'Ali', 'second_name': 'M', 'third_name': 'A', 'last_name': 'Hassan', 'age': 17, 'gender': 'M',
            'nationality': lk['nationality'].pk, 'governorate': lk['governorate'].pk, 'academic_grade': '3',
            'education_system': lk['system'].pk, 'school_name': 'S', 'personal_phone': '01005550001',
            'father_phone': '01005550002', 'mother_phone': '01005550003', 'guardian_occupation': 'x',
            'preferred_contact_day': 'sun', 'preferred_contact_time': lk['slot'].pk, 'accept_terms': 'true',
            'password': STRONG_PASSWORD, 'confirm_password': STRONG_PASSWORD,
            'birth_certificate': image_upload(), 'national_id_card': image_upload()}, format='multipart')
        self.assertEqual(r.status_code, 201, r.content)
        profile = GeneralSecondaryStudent.objects.get(personal_phone='01005550001')
        approve_student(profile, Factory.staff())
        self.assertEqual(profile.user.full_name, '')
        Enrollment.objects.create(user=profile.user, course=self.course)
        self.assertEqual(self.get(profile.user).status_code, 200)
        self.assertEqual(self.fake.playback_calls[-1]['watermark_text'],
                         f"Ali Hassan · 01005550001 · {timezone.localdate().strftime('%d/%m/%Y')}")

    def test_the_watermark_fits_a_phone_whole_words_of_the_name_then_phone_and_date(self):
        from types import SimpleNamespace as Person
        from .playback import _watermark_of
        for name, shown in (('Mona Ali', 'Mona Ali'), ('Abdelrahman Mohamed Elsayed Ibrahim', 'Abdelrahman Mohamed'),
                            ('x' * 40, 'x' * 20), ('  ', None)):
            text = _watermark_of(Person(user_type='ADMIN', full_name=name, phone_number='01000000001'))
            end = f"01000000001 · {timezone.localdate().strftime('%d/%m/%Y')}"
            self.assertEqual(text, f'{shown} · {end}' if shown else end)

    def test_a_student_on_www_gets_a_token_for_www(self):
        Enrollment.objects.create(user=self.student, course=self.course)
        with features('vstream_video', 'lecture_studio'), \
                override_settings(VSTREAM={**CFG, 'ALLOWED_DOMAIN': 'school.test, www.school.test'}):
            for origin in ('https://www.school.test', 'https://other.test', ''):
                self.assertEqual(self.auth(self.student).get(self.url, HTTP_ORIGIN=origin).status_code, 200)
        self.assertEqual([c['allowed_domain'] for c in self.fake.playback_calls],
                         ['www.school.test', 'school.test', 'school.test'])

    @flags(course_access_duration=True)
    def test_access_that_ends_sooner_shortens_the_token(self):
        Enrollment.objects.create(user=self.student, course=self.course,
                                  expires_at=timezone.now() + datetime.timedelta(minutes=5))
        r = self.get()
        self.assertEqual(r.status_code, 200, r.content)
        self.assertLessEqual(self.fake.playback_calls[0]['ttl_seconds'], 300)

    @flags(course_access_duration=False)
    def test_with_access_periods_off_an_old_end_date_ends_nothing(self):
        Enrollment.objects.create(user=self.student, course=self.course,
                                  expires_at=timezone.now() - datetime.timedelta(days=5))
        self.assertEqual(self.get().status_code, 200)
        self.assertEqual(self.fake.playback_calls[0]['ttl_seconds'], 900)

    def test_one_viewer_cannot_use_up_the_servers_key(self):
        Enrollment.objects.create(user=self.student, course=self.course)
        cache.clear()
        self.addCleanup(cache.clear)
        with mock.patch.object(TicketThrottle, 'rate', '3/min', create=True):
            self.assertEqual([self.get().status_code for _ in range(5)], [200, 200, 200, 429, 429])
        self.assertEqual(len(self.fake.playback_calls), 3)

    def test_the_page_draws_its_own_watermark_unless_vstream_confirms_the_exact_text(self):
        Enrollment.objects.create(user=self.student, course=self.course)
        self.assertIs(self.get().data['watermarked'], True)
        real = self.fake.create_playback_token
        for claims in ({}, {'wmk': ''}, {'wmk': 'someone else'}, None, 'x'):
            with mock.patch.object(self.fake, 'create_playback_token',
                                   lambda *a, c=claims, **k: {**real(*a, **k), 'claims': c}):
                self.assertIs(self.get().data['watermarked'], False, claims)

    def test_staff_watching_as_a_student_are_watermarked_too(self):
        staff = Factory.staff(superuser=True)
        r = self.get(staff)
        self.assertEqual(r.status_code, 200, r.content)
        self.assertIn(staff.phone_number, self.fake.playback_calls[0]['watermark_text'])

    def test_nobody_else_gets_one(self):
        self.assertEqual(self.get().status_code, 403)   # not enrolled, like the lecture itself
        with features('vstream_video', 'lecture_studio'):
            self.client.force_authenticate(None)
            self.assertIn(self.client.get(self.url).status_code, (401, 403))
        Enrollment.objects.create(user=self.student, course=self.course)
        with features():
            self.assertEqual(self.auth(self.student).get(self.url).status_code, 404)
        self.assertFalse(VStreamPlaybackGrant.objects.exists())

    def test_when_vstream_says_wait_the_page_is_told_how_long(self):
        Enrollment.objects.create(user=self.student, course=self.course)
        with mock.patch.object(self.fake, 'create_playback_token', mock.Mock(side_effect=vc.RateLimited(retry_after=7))):
            r = self.get()
        self.assertEqual((r.status_code, r['Retry-After'], r.data['retry_after']), (503, '7', 7))
        with mock.patch.object(self.fake, 'create_playback_token', mock.Mock(side_effect=vc.Unavailable('down'))):
            r = self.get()
        self.assertFalse(r.has_header('Retry-After'))
        self.assertNotIn('retry_after', r.data)

    def test_a_long_lecture_gets_a_short_token(self):
        Enrollment.objects.create(user=self.student, course=self.course)
        VStreamVideo.objects.filter(pk=self.video.pk).update(duration_seconds=4 * 3600)
        self.assertEqual(self.get().status_code, 200)
        self.assertEqual(self.fake.playback_calls[0]['ttl_seconds'], 900)

    def test_no_token_while_it_is_not_ready_or_not_set_up(self):
        Enrollment.objects.create(user=self.student, course=self.course)
        VStreamVideo.objects.filter(pk=self.video.pk).update(status='PROCESSING')
        self.assertEqual(self.get().data, {'status': 'PROCESSING'})
        VStreamVideo.objects.filter(pk=self.video.pk).update(status='READY')
        with override_settings(VSTREAM={**CFG, 'ALLOWED_DOMAIN': ''}):
            self.assertEqual(self.get().status_code, 503)
        for answer, status in ((lambda *a, **k: {'url': 'x'}, 502), (mock.Mock(side_effect=vc.Unavailable('down')), 503)):
            with mock.patch.object(self.fake, 'create_playback_token', answer):
                self.assertEqual(self.get().status_code, status)
        self.assertFalse(VStreamPlaybackGrant.objects.exists())
