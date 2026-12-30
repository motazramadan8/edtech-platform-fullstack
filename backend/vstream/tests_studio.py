"""The studio's lecture payload while `vstream_video` is on: what the upload panel shows after a reload."""
from unittest import mock

from django.core.cache import cache
from django.utils import timezone

from vstream import client as vc
from vstream import upload
from vstream.models import VStreamVideo
from vstream.tests_upload import _Upload


class StudioPayloadTests(_Upload):
    def studio(self):
        r = self.auth(self.staff).get(f'/api/dashboard/studio/lectures/{self.lecture.pk}/')
        self.assertEqual(r.status_code, 200, r.content)
        return r.json()

    def test_the_latest_upload_and_what_plays(self):
        body = self.studio()
        self.assertIsNone(body['vstream'])
        self.assertFalse(body['has_video'])
        first = self.upload()
        self.assertEqual((self.studio()['vstream']['status'], self.studio()['vstream']['playing']), ('UPLOADING', None))
        self.ready(first)
        body = self.studio()
        self.assertEqual((body['has_video'], body['vstream']['uuid'], body['vstream']['playing']), (True, first.uuid, first.uuid))
        # a failed replacement is shown, and the one that plays keeps its own uuid (what "remove" removes)
        second = self.upload()
        VStreamVideo.objects.filter(pk=second.pk).update(status='FAILED', failed_reason='bad codec')
        self.assertEqual(self.studio()['vstream'], {'uuid': second.uuid, 'status': 'FAILED', 'progress': second.progress,
                                                    'failed_reason': 'bad codec', 'playing': first.uuid, 'attach': None})
        VStreamVideo.objects.filter(pk=second.pk).update(status='DELETED')
        self.assertEqual(self.studio()['vstream']['uuid'], first.uuid)
        self.assertEqual(self.auth(self.staff).delete(f'/api/vstream/videos/{first.uuid}/').status_code, 200)
        body = self.studio()
        self.assertEqual((body['vstream'], body['has_video'], body['video_source']), (None, False, 'NONE'))

    def test_a_local_demo_upload_becomes_ready_and_plays(self):
        """Every request of a demo server gets a NEW Demo client: the upload must still be known to the next one."""
        cache.clear()
        with mock.patch('vstream.factory.get_client', side_effect=vc.DemoVStreamClient), \
                mock.patch('vstream.client.demo_mode', return_value=True):
            first, second = self.open().json(), self.open(size_bytes=5).json()
            self.assertNotEqual(first['video_uuid'], second['video_uuid'])
            self.assertTrue(second['tus_upload_url'].endswith(f"/api/vstream/demo-tus/{second['video_uuid']}/"))
            video = VStreamVideo.objects.get(uuid=second['video_uuid'])
            self.assertEqual(upload.refresh(video, force=True).status, 'UPLOADING')   # nothing received yet
            r = self.client.patch(second['tus_upload_url'], data=b'12345', content_type='application/offset+octet-stream',
                                  headers={'Upload-Offset': '0'})
            self.assertEqual(r.status_code, 204)
            VStreamVideo.objects.filter(pk=video.pk).update(last_synced_at=timezone.now() - upload.STATUS_POLL_AFTER)
            body = self.auth(self.staff).get(f"/api/vstream/upload-status/{second['video_uuid']}/").json()
        self.assertEqual((body['status'], body['duration_seconds'], body['attached']), ('READY', 300, True))
