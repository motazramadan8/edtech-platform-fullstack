"""PR-V4: the staff upload session, attach on READY, status, reprocess, remove. Fake client only: no network, no secret."""
from unittest import mock

from django.test import override_settings

from core.testing import Factory
from courses.models import Lecture
from vstream import client as vc
from vstream import upload
from vstream.models import VStreamUsageSnapshot, VStreamVideo
from vstream.tests_models_webhook import OFF, _Base, cfg

GB = 1024 ** 3


class _Upload(_Base):
    SESSION = '/api/vstream/upload-session/'

    def setUp(self):
        super().setUp()
        p = mock.patch('vstream.factory.get_client', return_value=self.fake)
        p.start()
        self.addCleanup(p.stop)
        self.staff = Factory.staff(roles=('Content Manager',))
        self.lecture = Lecture.objects.create(title='Lesson 1')

    def open(self, user=None, **kw):
        body = {'lecture_id': self.lecture.pk, 'filename': 'a.mp4', 'size_bytes': 1000, **kw}
        return self.auth(user or self.staff).post(self.SESSION, body, format='json')

    def upload(self, **kw):
        r = self.open(**kw)
        self.assertEqual(r.status_code, 201, r.content)
        return VStreamVideo.objects.get(uuid=r.json()['video_uuid'])

    def ready(self, video, **kw):
        self.fake.finish(video.uuid)
        r, _b, _h = self.deliver('video.ready', video.uuid, **kw)
        self.assertEqual(r.status_code, 200)
        video.refresh_from_db()
        self.lecture.refresh_from_db()

    def playing(self):
        self.lecture.refresh_from_db()
        return self.lecture.video_source, self.lecture.vstream_video_id


class SessionTests(_Upload):
    def test_the_ticket_has_four_fields_and_no_secret(self):
        r = self.open()
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(set(r.json()), {'video_uuid', 'tus_upload_url', 'tus_metadata', 'expires'})
        for secret in (self.fake.webhook_secret, 'API_KEY', 'SIGNING'):
            self.assertNotIn(secret, r.content.decode())
        v = VStreamVideo.objects.get()
        self.assertEqual((v.status, v.target_lecture_id, v.size_bytes, v.created_by), ('UPLOADING', self.lecture.pk, 1000, self.staff))
        self.assertNotEqual(self.playing()[0], 'VSTREAM')   # nothing changes for students until it is ready

    def test_what_is_refused(self):
        for body, code, status in (
                ({'filename': ''}, 'filename_required', 400), ({'filename': 'a/b.mp4'}, 'filename_invalid', 400),
                ({'filename': 'a.exe'}, 'extension_not_allowed', 400), ({'filename': 'mp4'}, 'extension_not_allowed', 400),
                ({'size_bytes': 0}, 'size_invalid', 400), ({'size_bytes': True}, 'size_invalid', 400),
                ({'size_bytes': '1000'}, 'size_invalid', 400), ({'size_bytes': 4 * GB + 1}, 'too_large', 413),
                ({'sha256': 'xyz'}, 'checksum_invalid', 400)):
            with self.subTest(body=body):
                r = self.open(**body)
                self.assertEqual((r.status_code, r.json().get('code')), (status, code))
        self.assertEqual(VStreamVideo.objects.count(), 0)
        for name in ('a.MP4', 'b.mov', 'c.mkv', 'd.webm'):
            self.assertEqual(self.open(filename=name, size_bytes=4 * GB).status_code, 201, name)

    def test_who_may_upload(self):
        self.assertIn(self.open(user=Factory.school_student()).status_code, (401, 403))
        self.assertEqual(self.open(user=Factory.staff(roles=('Student Affairs',))).status_code, 403)
        self.client.force_authenticate(None)
        self.assertIn(self.client.post(self.SESSION, {}, format='json').status_code, (401, 403))
        with OFF:
            self.assertEqual(self.open().status_code, 404)
        self.assertEqual(self.open(lecture_id=999999).status_code, 404)

    def test_provider_problems_are_plain_refusals(self):
        for exc, status, code in ((vc.KeyRejected('k', status=401), 502, 'key_rejected'), (vc.RateLimited(retry_after=7), 429, 'rate_limited'),
                                  (vc.Timeout('https://secret.example/x'), 503, 'unavailable'), (vc.Rejected('no', status=422), 400, 'rejected')):
            with self.subTest(code=code):
                self.fake.fail_next(exc)
                r = self.open()
                self.assertEqual((r.status_code, r.json()['code']), (status, code))
                self.assertNotIn('secret.example', r.content.decode())
        self.assertEqual(VStreamVideo.objects.count(), 0)
        with mock.patch('vstream.factory.get_client', return_value=None):
            self.assertEqual((self.open().status_code, self.open().json()['code']), (503, 'not_configured'))

    def test_a_second_upload_replaces_an_unfinished_one_but_not_one_being_processed(self):
        first = self.upload()
        second = self.upload()
        first.refresh_from_db()
        self.assertEqual((first.status, second.status), ('ABANDONED', 'UPLOADING'))
        VStreamVideo.objects.filter(pk=second.pk).update(status='PROCESSING')
        r = self.open()
        self.assertEqual((r.status_code, r.json()['code']), (409, 'processing'))


class AttachTests(_Upload):
    def test_ready_puts_the_video_on_its_lecture_once(self):
        Lecture.objects.filter(pk=self.lecture.pk).update(video_source='EXTERNAL', video_url='https://youtu.be/x')
        v = self.upload()
        self.ready(v)
        self.assertEqual(self.playing(), ('VSTREAM', v.pk))
        self.assertEqual((self.lecture.duration_seconds, self.lecture.video_url), (120, ''))
        self.lecture.full_clean()
        self.ready(v)
        self.assertEqual(self.playing(), ('VSTREAM', v.pk))

    def test_a_late_ready_event_does_not_take_back_a_lecture_staff_changed(self):
        v = self.upload()
        self.ready(v)
        Lecture.objects.filter(pk=self.lecture.pk).update(video_source='EXTERNAL', video_url='https://youtu.be/x', vstream_video=None)
        self.ready(v, event_id='evt_again')
        upload.refresh(v, self.fake, force=True)
        self.assertEqual(self.playing(), ('EXTERNAL', None))

    def test_an_older_upload_that_finishes_late_does_not_replace_the_newer_one(self):
        first, second = self.upload(), self.upload()
        self.ready(first)
        self.assertNotEqual(self.playing()[1], first.pk)
        self.ready(second)
        self.assertEqual(self.playing(), ('VSTREAM', second.pk))
        self.ready(first, event_id='evt_late')
        self.assertEqual(self.playing(), ('VSTREAM', second.pk))

    def test_a_replaced_upload_never_comes_back(self):
        for end in ('FAILED', 'DELETED'):
            for early in (True, False):   # the older one became ready before or only after the newer one ended
                with self.subTest(end=end, early=early):
                    Lecture.objects.filter(pk=self.lecture.pk).update(video_source='NONE', vstream_video=None)
                    VStreamVideo.objects.update(status='ABANDONED')
                    first, second = self.upload(), self.upload()
                    if early:
                        self.ready(first)
                    VStreamVideo.objects.filter(pk=second.pk).update(status=end)
                    self.ready(first)
                    self.assertEqual(self.playing(), ('NONE', None))

    def test_deleting_an_old_video_leaves_what_the_lecture_plays_now(self):
        for unlink in (True, False):   # False: a row whose link stayed although the source changed
            with self.subTest(unlink=unlink):
                v = self.upload()
                self.ready(v)
                yt = {'video_source': 'EXTERNAL', 'video_url': 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'}
                if unlink:
                    r = self.auth(self.staff).patch(f'/api/dashboard/library/lectures/{self.lecture.pk}/', yt, format='json')
                    self.assertEqual(r.status_code, 200, r.content)
                    self.assertEqual(self.playing(), ('EXTERNAL', None))
                else:
                    Lecture.objects.filter(pk=self.lecture.pk).update(**yt)
                self.assertEqual(self.auth(self.staff).delete(f'/api/vstream/videos/{v.uuid}/').status_code, 200)
                self.assertEqual(self.playing(), ('EXTERNAL', None))
                self.assertEqual(self.lecture.video_url, yt['video_url'])

    def test_a_deleted_lecture_or_a_failure_does_not_break_the_webhook(self):
        v = self.upload()
        Lecture.objects.filter(pk=self.lecture.pk).delete()
        self.fake.finish(v.uuid)
        r, _b, _h = self.deliver('video.ready', v.uuid)
        self.assertEqual(r.status_code, 200)
        v.refresh_from_db()
        self.assertEqual(v.status, 'READY')


class StatusReprocessRemoveTests(_Upload):
    def status(self, v):
        return self.auth(self.staff).get(f'/api/vstream/upload-status/{v.uuid}/')

    def test_status_asks_vstream_only_when_the_row_is_old_and_not_final(self):
        v = self.upload()
        self.fake.finish(v.uuid)
        self.assertEqual((self.status(v).json()['status'], self.status(v).json()['attached']), ('UPLOADING', False))
        VStreamVideo.objects.update(last_synced_at=None)
        body = self.status(v).json()
        self.assertEqual((body['status'], body['attached'], body['lecture_id']), ('READY', True, self.lecture.pk))
        self.assertNotIn('storage_warning', body)

    def test_the_storage_warning_is_off_until_a_quota_is_set(self):
        v = self.upload()
        VStreamUsageSnapshot.objects.create(library_uuid=self.fake.library_uuid, date='2026-12-24', storage_bytes=90,
                                            fetched_at='2026-12-24T00:00:00Z')
        self.assertNotIn('storage_warning', self.status(v).json())
        with override_settings(VSTREAM={**cfg(self.fake), 'STORAGE_QUOTA_BYTES': 100, 'STORAGE_WARN_PERCENT': 80}):
            self.assertEqual(self.status(v).json()['storage_warning'], {'used_bytes': 90, 'quota_bytes': 100, 'percent': 90})

    def test_reprocess_only_a_failed_video(self):
        v = self.upload()
        url = f'/api/vstream/videos/{v.uuid}/reprocess/'
        self.assertEqual(self.auth(self.staff).post(url, {}, format='json').status_code, 409)
        VStreamVideo.objects.update(status='FAILED', failed_reason='x')
        self.fake.finish(v.uuid, status='failed', failed_reason='x')
        r = self.auth(self.staff).post(url, {}, format='json')
        self.assertEqual((r.status_code, r.json()['status']), (200, 'PROCESSING'), r.content)

    def test_remove_keeps_the_row_and_the_remote_copy_unless_confirmed(self):
        v = self.upload()
        self.ready(v)
        url = f'/api/vstream/videos/{v.uuid}/'
        with mock.patch.object(self.fake, 'delete_video', wraps=self.fake.delete_video) as gone:
            r = self.auth(self.staff).delete(url)
            self.assertEqual((r.status_code, r.json()['status']), (200, 'DELETED'), r.content)
            gone.assert_not_called()
            self.assertEqual(self.playing(), ('NONE', None))
            self.ready(v, event_id='evt_after')      # DELETED is final
            self.assertEqual(self.playing(), ('NONE', None))
            again = self.upload()
            self.ready(again)
            self.auth(self.staff).delete(f'/api/vstream/videos/{again.uuid}/?remote=1')
            gone.assert_called_once_with(again.uuid)
        self.assertEqual(VStreamVideo.objects.count(), 2)

    def test_when_vstream_refuses_the_delete_nothing_changes(self):
        v = self.upload()
        self.ready(v)
        self.fake.fail_next(vc.Timeout('t'))
        r = self.auth(self.staff).delete(f'/api/vstream/videos/{v.uuid}/?remote=1')
        self.assertEqual(r.status_code, 503)
        self.assertEqual(self.playing(), ('VSTREAM', v.pk))

    def test_the_demo_upload_route_does_not_exist_on_a_real_server(self):
        v = self.upload()
        self.client.force_authenticate(None)
        for method in ('head', 'patch', 'options'):
            self.assertEqual(getattr(self.client, method)(f'/api/vstream/demo-tus/{v.uuid}/').status_code, 404, method)
