"""Encrypted HLS streaming: renditions, per-user playback tokens, playlist rewriting, key access."""
import os
import shutil
import subprocess
import tempfile
import time
from unittest import mock, skipUnless

from django.core.files.base import ContentFile
from django.core.files.storage import default_storage

from core.testing import BaseAPITest, Factory
from courses import hls
from courses.models import Lecture

MASTER = ('#EXTM3U\n#EXT-X-VERSION:6\n#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=480x360\n360/index.m3u8\n'
          '#EXT-X-STREAM-INF:BANDWIDTH=1500000,RESOLUTION=640x480\n480/index.m3u8\n')
VARIANT = ('#EXTM3U\n#EXT-X-VERSION:6\n#EXT-X-TARGETDURATION:6\n#EXT-X-PLAYLIST-TYPE:VOD\n'
           '#EXT-X-KEY:METHOD=AES-128,URI="key"\n#EXTINF:6.0,\nseg_00000.ts\n#EXTINF:2.0,\nseg_00001.ts\n#EXT-X-ENDLIST\n')


class RenditionTests(BaseAPITest):
    def test_never_upscales(self):
        self.assertEqual([r[0] for r in hls.renditions_for(1080)], [360, 480, 720, 1080])
        self.assertEqual([r[0] for r in hls.renditions_for(720)], [360, 480, 720])
        self.assertEqual([r[0] for r in hls.renditions_for(2160)], [360, 480, 720, 1080])
        self.assertEqual([r[0] for r in hls.renditions_for(241)], [240])  # tiny source keeps its size

    def test_command_maps_audio_only_when_present(self):
        rungs = hls.renditions_for(480)
        with_audio = ' '.join(hls.ffmpeg_command('in.mp4', '/o', '/k', rungs, True))
        without = ' '.join(hls.ffmpeg_command('in.mp4', '/o', '/k', rungs, False))
        self.assertIn('v:0,a:0,name:360 v:1,a:1,name:480', with_audio)
        self.assertIn('v:0,name:360 v:1,name:480', without)
        self.assertNotIn('0:a:0', without)
        self.assertIn('-hls_key_info_file /k', with_audio)


class StreamFixture(BaseAPITest):
    """A READY encrypted stream placed in a free course + an approved student."""
    def setUp(self):
        super().setUp()
        # hls.js loads playlists/keys with XHR: browsers always send this header (tracking.protection).
        self.client.defaults['HTTP_SEC_FETCH_MODE'] = 'cors'
        self.course = Factory.course(price='0')
        self.lecture = Factory.lecture(title='Streamed', video_source='UPLOAD', video_url='', video_provider='',
                                       external_video_id='')
        self.lecture.video_file.save('orig.mp4', ContentFile(b'fake-mp4'), save=False)
        hls_dir = hls.new_hls_dir(self.lecture.pk)
        default_storage.save(f'{hls_dir}/master.m3u8', ContentFile(MASTER.encode()))
        for h in (360, 480):
            default_storage.save(f'{hls_dir}/{h}/index.m3u8', ContentFile(VARIANT.encode()))
        Lecture.objects.filter(pk=self.lecture.pk).update(
            video_file=self.lecture.video_file.name, hls_status='READY', hls_dir=hls_dir,
            hls_key='00112233445566778899aabbccddeeff', hls_renditions=[360, 480])
        Factory.place(self.lecture, course=self.course)
        self.student = Factory.school_student()

    def _video(self, user=None):
        c = self.auth(user or self.student)
        resp = c.get(f'/api/courses/{self.course.pk}/lectures/{self.lecture.pk}/')
        self.assertEqual(resp.status_code, 200, resp.content)
        return resp.data

    def _path(self, url):
        return url.split('testserver', 1)[1]


class PlaybackTests(StreamFixture):
    def test_ready_stream_hides_the_original_file(self):
        data = self._video()
        self.assertIsNone(data['video_file'])
        self.assertIsNone(data['video']['url'])
        self.assertTrue(data['video']['hls'].endswith('/master.m3u8'))
        self.assertEqual(data['video']['qualities'], [360, 480])

    def test_processing_falls_back_to_the_original(self):
        Lecture.objects.filter(pk=self.lecture.pk).update(hls_status='PROCESSING')
        data = self._video()
        self.assertIsNone(data['video']['hls'])
        self.assertIn('/api/media/f/', data['video']['url'])
        self.assertEqual(data['video']['stream_status'], 'PROCESSING')

    def test_playlists_and_key(self):
        master_url = self._path(self._video()['video']['hls'])
        self.client.force_authenticate(user=None)  # the player sends no JWT
        master = self.client.get(master_url)
        self.assertEqual(master.status_code, 200)
        self.assertEqual(master['Cache-Control'], 'no-store, private')
        body = master.content.decode()
        self.assertIn('\n360.m3u8\n', body)
        self.assertNotIn('index.m3u8', body)

        base = master_url.rsplit('/', 1)[0]
        variant = self.client.get(f'{base}/480.m3u8').content.decode()
        self.assertIn('URI="key"', variant)
        segs = [l for l in variant.splitlines() if l and not l.startswith('#')]
        self.assertEqual(len(segs), 2)
        self.assertTrue(all('/api/media/f/' in s for s in segs))
        self.assertEqual(self.client.get(f'{base}/720.m3u8').status_code, 404)  # not a rendition

        key = self.client.get(f'{base}/key')
        self.assertEqual(key.status_code, 200)
        self.assertEqual(key.content, bytes.fromhex('00112233445566778899aabbccddeeff'))

    def test_segment_is_served_as_mpeg_ts(self):
        Lecture.objects.filter(pk=self.lecture.pk)
        hls_dir = Lecture.objects.get(pk=self.lecture.pk).hls_dir
        default_storage.save(f'{hls_dir}/480/seg_00000.ts', ContentFile(b'\x00' * 188))
        base = self._path(self._video()['video']['hls']).rsplit('/', 1)[0]
        self.client.force_authenticate(user=None)
        seg_url = next(l for l in self.client.get(f'{base}/480.m3u8').content.decode().splitlines()
                       if l.startswith('http'))
        resp = self.client.get(self._path(seg_url))
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp['Content-Type'], 'video/mp2t')

    def test_key_refused_after_suspension_or_lost_access(self):
        base = self._path(self._video()['video']['hls']).rsplit('/', 1)[0]
        self.client.force_authenticate(user=None)
        self.student.is_suspended = True
        self.student.save(update_fields=['is_suspended'])
        self.assertEqual(self.client.get(f'{base}/key').status_code, 404)
        self.assertEqual(self.client.get(f'{base}/master.m3u8').status_code, 404)

    def test_paid_course_needs_enrollment(self):
        self.course.price = 100
        self.course.save(update_fields=['price'])
        token = hls.make_token(Lecture.objects.get(pk=self.lecture.pk), self.student, self.course.pk)
        self.assertEqual(self.client.get(f'/api/courses/hls/{token}/key').status_code, 404)

    def test_replaced_stream_and_tampered_or_expired_tokens(self):
        base = self._path(self._video()['video']['hls']).rsplit('/', 1)[0]
        self.client.force_authenticate(user=None)
        self.assertEqual(self.client.get(base.replace('/hls/', '/hls/x') + '/key').status_code, 404)
        with mock.patch('courses.hls.time.time', return_value=time.time() + 10 ** 6):
            self.assertEqual(self.client.get(f'{base}/key').status_code, 404)
        Lecture.objects.filter(pk=self.lecture.pk).update(hls_dir='courses/hls/x/new')
        self.assertEqual(self.client.get(f'{base}/key').status_code, 404)

    def test_switching_away_from_upload_clears_the_stream(self):
        from courses.tasks import clear_hls
        lecture = Lecture.objects.get(pk=self.lecture.pk)
        old_dir = lecture.hls_dir
        clear_hls(lecture)
        lecture.refresh_from_db()
        self.assertEqual((lecture.hls_status, lecture.hls_dir, lecture.hls_key), ('NONE', '', ''))
        self.assertFalse(default_storage.exists(f'{old_dir}/master.m3u8'))

    def test_a_copy_keeps_the_stream_when_the_originals_video_goes_or_is_replaced(self):
        from courses.tasks import clear_hls, transcode_lecture_hls
        from courses.tree import duplicate_entity
        old_dir = self.lecture_dir()
        copy = duplicate_entity('lecture', self.lecture.pk)
        self.assertEqual(copy.hls_dir, old_dir)
        with mock.patch('shutil.which', return_value='/x/ffmpeg'), mock.patch('courses.tasks._probe'), \
                mock.patch('courses.hls.upload_dir'), \
                mock.patch('courses.hls.transcode', return_value=(tempfile.mkdtemp(), 'out', 'ab' * 16, [360])):
            transcode_lecture_hls.apply(args=[self.lecture.pk], throw=True)       # a new video on the original
        self.assertNotEqual(self.lecture_dir(), old_dir)
        self.assertTrue(default_storage.exists(f'{old_dir}/master.m3u8'))
        Lecture.objects.filter(pk=self.lecture.pk).update(hls_dir=old_dir)
        clear_hls(Lecture.objects.get(pk=self.lecture.pk))                        # the original leaves "upload"
        self.assertTrue(default_storage.exists(f'{old_dir}/master.m3u8'), 'the copy still plays it')
        clear_hls(Lecture.objects.get(pk=copy.pk))                                # the last one: now it goes
        self.assertFalse(default_storage.exists(f'{old_dir}/master.m3u8'))

    def lecture_dir(self):
        return Lecture.objects.values_list('hls_dir', flat=True).get(pk=self.lecture.pk)


@skipUnless(shutil.which('ffmpeg') and shutil.which('ffprobe'), 'ffmpeg not installed')
class RealTranscodeTests(BaseAPITest):
    def test_transcodes_to_encrypted_renditions(self):
        from courses.tasks import _probe
        work = tempfile.mkdtemp()
        try:
            src = os.path.join(work, 'src.mp4')
            subprocess.run(['ffmpeg', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=854x480:rate=24',
                            '-f', 'lavfi', '-i', 'sine=frequency=440', '-t', '8', '-pix_fmt', 'yuv420p',
                            '-shortest', src], check=True)
            out_work, out_dir, key_hex, heights = hls.transcode(src, _probe(src))
            try:
                self.assertEqual(heights, [360, 480])
                self.assertEqual(len(bytes.fromhex(key_hex)), 16)
                master = open(os.path.join(out_dir, 'master.m3u8')).read()
                self.assertIn('360/index.m3u8', master)
                self.assertIn('RESOLUTION=854x480', master)
                variant = open(os.path.join(out_dir, '480', 'index.m3u8')).read()
                self.assertIn('METHOD=AES-128,URI="key"', variant)
                seg = open(os.path.join(out_dir, '480', 'seg_00000.ts'), 'rb').read(1)
                self.assertNotEqual(seg, b'\x47')  # MPEG-TS sync byte would mean plaintext
                self.assertFalse(any(f.endswith('.key') for _, _, fs in os.walk(out_dir) for f in fs))
            finally:
                hls.cleanup(out_work)
        finally:
            shutil.rmtree(work, ignore_errors=True)


class ContentProtectionTests(StreamFixture):
    """Download managers (IDM, ffmpeg, yt-dlp…) fetch the stream outside the page: refused + flagged."""

    def _key_url(self):
        master_url = self._path(self._video()['video']['hls'])
        self.client.force_authenticate(user=None)
        return master_url.rsplit('/', 1)[0] + '/key', master_url

    def test_non_browser_requests_are_refused_and_flag_the_student(self):
        from tracking.models import BehaviorEvent
        key_url, master_url = self._key_url()
        del self.client.defaults['HTTP_SEC_FETCH_MODE']
        self.assertEqual(self.client.get(key_url).status_code, 403)                       # IDM / ffmpeg / curl
        self.assertEqual(self.client.get(master_url, HTTP_SEC_FETCH_MODE='navigate').status_code, 403)  # yt-dlp
        flags = BehaviorEvent.objects.filter(user=self.student, event_type='download_tool_detected')
        self.assertEqual(flags.count(), 1)  # throttled to one row per minute
        status = self.auth(self.student).get('/api/tracking/protection/').data
        self.assertTrue(status['download_tool'])

    def test_browsers_and_native_ios_player_are_allowed(self):
        key_url, _ = self._key_url()
        del self.client.defaults['HTTP_SEC_FETCH_MODE']
        self.assertEqual(self.client.get(key_url, HTTP_USER_AGENT='AppleCoreMedia/1.0.0.21E236 (iPhone)').status_code, 200)
        self.assertEqual(self.client.get(key_url, HTTP_ORIGIN='https://example.com').status_code, 200)  # pre-Sec-Fetch
        self.assertEqual(self.client.get(key_url, HTTP_SEC_FETCH_MODE='same-origin').status_code, 200)
        self.assertFalse(self.auth(self.student).get('/api/tracking/protection/').data['download_tool'])

    def test_bad_tokens_still_404_without_flagging(self):
        from tracking.models import BehaviorEvent
        del self.client.defaults['HTTP_SEC_FETCH_MODE']
        self.assertEqual(self.client.get('/api/courses/hls/not-a-token/key').status_code, 404)
        self.assertFalse(BehaviorEvent.objects.filter(event_type='download_tool_detected').exists())

    def test_can_be_disabled(self):
        from core.feature_flags import flags
        key_url, _ = self._key_url()
        del self.client.defaults['HTTP_SEC_FETCH_MODE']
        with flags(content_protection=False):
            self.assertEqual(self.client.get(key_url).status_code, 200)


class LectureProgressTests(StreamFixture):

    def test_opening_a_lecture_counts_toward_completion(self):
        from accounts.parent_views import learning_analytics
        from courses.models import LectureProgress
        self._video()
        self._video()
        row = LectureProgress.objects.get(user=self.student, lecture=self.lecture)
        self.assertEqual((row.course_id, row.open_count), (self.course.pk, 2))
        progress = {c['course_id']: c for c in learning_analytics(self.student)['course_progress']}
        self.assertEqual(progress[self.course.pk]['lectures_watched'], 1)
        self.assertEqual(progress[self.course.pk]['completion_pct'], 100.0)

    def test_staff_previews_are_not_recorded(self):
        from accounts.roles import ROLE_ADMINISTRATOR
        from courses.models import LectureProgress
        self._video(Factory.staff(roles=[ROLE_ADMINISTRATOR]))
        self.assertFalse(LectureProgress.objects.exists())


class SignedUrlLifetimeTests(StreamFixture):
    """SEC-7: signed video URLs live one hour; the player renews them through the playback endpoint."""

    def test_default_lifetime_is_one_hour(self):
        root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        with open(os.path.join(root, 'project', 'settings.py'), encoding='utf-8') as fh:
            self.assertIn("int(config('MEDIA_VIDEO_SIGNED_URL_TTL', default='').strip() or 3600)", fh.read())
        with open(os.path.join(root, '.env.prod.example'), encoding='utf-8') as fh:
            self.assertIn('\nMEDIA_VIDEO_SIGNED_URL_TTL=3600\n', fh.read())

    def test_token_segments_and_key_expire_after_the_ttl(self):
        hls_dir = Lecture.objects.get(pk=self.lecture.pk).hls_dir
        default_storage.save(f'{hls_dir}/480/seg_00000.ts', ContentFile(b'\x00' * 188))
        now = time.time()
        with self.settings(MEDIA_VIDEO_SIGNED_URL_TTL=3600):
            with mock.patch('time.time', return_value=now):
                base = self._path(self._video()['video']['hls']).rsplit('/', 1)[0]
                self.client.force_authenticate(user=None)
                seg = next(l for l in self.client.get(f'{base}/480.m3u8').content.decode().splitlines()
                           if l.startswith('http'))
            with mock.patch('time.time', return_value=now + 3590):  # inside the hour
                self.assertEqual(self.client.get(f'{base}/key').status_code, 200)
                self.assertEqual(self.client.get(self._path(seg)).status_code, 200)
            with mock.patch('time.time', return_value=now + 3610):  # past it: every URL of that grant is refused
                for path in (f'{base}/master.m3u8', f'{base}/480.m3u8', f'{base}/key', self._path(seg)):
                    self.assertEqual(self.client.get(path).status_code, 404, path)


class PlaybackRenewalTests(StreamFixture):
    """GET /api/courses/<c>/lectures/<l>/playback/: fresh URLs, the same checks as the lecture itself."""

    def url(self, course=None):
        return f'/api/courses/{(course or self.course).pk}/lectures/{self.lecture.pk}/playback/'

    def test_returns_only_fresh_video_urls_and_records_no_open(self):
        from courses.models import LectureProgress
        now = time.time()
        with mock.patch('time.time', return_value=now):
            first = self._video()['video']['hls']
        LectureProgress.objects.all().delete()
        with mock.patch('time.time', return_value=now + 3000):  # the player renews at ~50 min
            resp = self.auth(self.student).get(self.url())
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(set(resp.data), {'video'})
        self.assertEqual(resp['Cache-Control'], 'no-store, private')
        video = resp.data['video']
        self.assertEqual(set(video), {'source', 'provider', 'external_id', 'url', 'hls', 'qualities', 'stream_status', 'version'})
        self.assertIsNone(video['url'])  # the original file is still never handed out
        self.assertNotEqual(video['hls'], first)
        self.assertFalse(LectureProgress.objects.exists())  # renewing is not opening the lecture again
        # the renewed grant plays on after the first one has expired
        old_base = self._path(first).rsplit('/', 1)[0]
        new_base = self._path(video['hls']).rsplit('/', 1)[0]
        self.client.force_authenticate(user=None)
        with mock.patch('time.time', return_value=now + 3000 + 3500):
            self.assertEqual(self.client.get(f'{old_base}/key').status_code, 404)
            self.assertEqual(self.client.get(f'{new_base}/key').status_code, 200)
            self.assertEqual(self.client.get(f'{new_base}/480.m3u8').status_code, 200)

    def test_the_version_changes_with_the_video_and_never_with_the_signature(self):
        now = time.time()
        def video(at=0):
            with mock.patch('time.time', return_value=now + at):
                return self.auth(self.student).get(self.url()).data['video']
        first, renewed = video(), video(3000)
        self.assertNotEqual(first['hls'], renewed['hls'])
        self.assertTrue(first['version'])
        self.assertEqual(first['version'], renewed['version'])
        old = Lecture.objects.get(pk=self.lecture.pk)
        self.assertNotIn(old.hls_dir.rsplit('/', 1)[-1], first['version'])
        Lecture.objects.filter(pk=old.pk).update(hls_dir=f'{old.hls_dir}-new')          # a replaced upload, streamed
        self.assertNotEqual(video()['version'], first['version'])
        Lecture.objects.filter(pk=old.pk).update(hls_status='PROCESSING')               # its file while that is prepared
        waiting = video()
        Lecture.objects.filter(pk=old.pk).update(video_file='courses/lectures/other.mp4')
        self.assertNotEqual(video()['version'], waiting['version'])

    def test_processing_stream_renews_the_signed_file(self):
        Lecture.objects.filter(pk=self.lecture.pk).update(hls_status='PROCESSING')
        video = self.auth(self.student).get(self.url()).data['video']
        self.assertIsNone(video['hls'])
        self.assertIn('/api/media/f/', video['url'])

    def test_needs_sign_in(self):
        self.client.force_authenticate(user=None)
        self.assertEqual(self.client.get(self.url()).status_code, 401)

    def test_paid_course_refused_without_or_after_losing_the_enrollment(self):
        from payments.models import Enrollment
        self.course.price = 100
        self.course.save(update_fields=['price'])
        other = Factory.school_student()
        self.assertEqual(self.auth(other).get(self.url()).status_code, 403)  # another student, not enrolled
        Enrollment.objects.create(user=self.student, course=self.course)
        self.assertEqual(self.auth(self.student).get(self.url()).status_code, 200)
        Enrollment.objects.filter(user=self.student, course=self.course).delete()  # expired / revoked
        self.assertEqual(self.auth(self.student).get(self.url()).status_code, 403)
        self.assertEqual(self.auth(other).get(self.url()).status_code, 403)

    def test_unapproved_student_or_other_course_refused(self):
        self.assertEqual(self.auth(Factory.school_student(approved=False)).get(self.url()).status_code, 403)
        elsewhere = Factory.course(price='0', title='Other')
        self.assertEqual(self.auth(self.student).get(self.url(course=elsewhere)).status_code, 404)

    def test_hidden_lecture_refused(self):
        Lecture.objects.filter(pk=self.lecture.pk).update(is_active=False)
        self.assertEqual(self.auth(self.student).get(self.url()).status_code, 404)

    def test_throttled_per_viewer(self):
        from django.core.cache import cache
        from django.conf import settings as dj
        from courses.views import PlaybackRenewThrottle
        cache.clear()
        rates = {**dj.REST_FRAMEWORK['DEFAULT_THROTTLE_RATES'], 'media_sign': '2/min'}
        try:
            with mock.patch.object(PlaybackRenewThrottle, 'THROTTLE_RATES', rates):
                c = self.auth(self.student)
                self.assertEqual(c.get(self.url()).status_code, 200)
                self.assertEqual(c.get(self.url()).status_code, 200)
                self.assertEqual(c.get(self.url()).status_code, 429)
                # the lecture page itself is not throttled by it
                self.assertEqual(c.get(f'/api/courses/{self.course.pk}/lectures/{self.lecture.pk}/').status_code, 200)
        finally:
            cache.clear()
