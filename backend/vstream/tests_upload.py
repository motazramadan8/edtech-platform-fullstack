"""PR-V4: the staff upload session, attach on READY, status, reprocess, remove. Fake client only: no network, no secret."""
import datetime as dt
from unittest import mock

from django.test import override_settings
from django.utils import timezone

from core.testing import Factory
from courses.models import Lecture
from vstream import client as vc
from vstream import services, tasks, upload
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


class AttachRetryTests(_Upload):
    """A READY video whose lecture did not take it: tried again, then shown to staff and logged as an error. Before this
    the failure was only logged and no run ever looked at a READY video again."""
    SAVE = 'courses.models.Lecture.save'

    def broken(self, exc=RuntimeError('lecture is stuck')):
        return mock.patch(self.SAVE, side_effect=exc)

    def fail_once(self):
        v = self.upload()
        with self.broken(), self.assertLogs('vstream.services', 'WARNING'):
            self.ready(v)                        # asserts that VStream still gets its 200
        self.assertEqual((v.status, v.attached_at, v.attach_failures), ('READY', None, 1))
        self.assertNotEqual(self.playing()[1], v.pk)
        return v

    def run_at(self, minutes):
        """The reconcile run, `minutes` from now."""
        return services.reconcile(self.fake, now=timezone.now() + dt.timedelta(minutes=minutes))

    def state(self):
        body = self.auth(self.staff).get(f'/api/dashboard/studio/lectures/{self.lecture.pk}/').json()
        return body['vstream']['attach']

    def use_up(self, v):
        """Every automatic try fails. Returns the records of the error level."""
        with self.broken(), self.assertLogs('vstream.services', 'WARNING') as logs:
            for minutes in (2, 10, 30, 70, 200, 500):
                self.run_at(minutes)
        v.refresh_from_db()
        return [r for r in logs.records if r.levelname == 'ERROR']

    def ready_untried(self, v, at, event_id='evt_died'):
        """READY arrived and the process died before the attach (the event row is stored)."""
        self.fake.finish(v.uuid)
        with mock.patch('vstream.services._attach'):
            self.deliver('video.ready', v.uuid, event_id=event_id)
        VStreamVideo.objects.filter(pk=v.pk).update(ready_at=at)

    def patch_lecture(self, **body):
        r = self.auth(self.staff).patch(f'/api/dashboard/library/lectures/{self.lecture.pk}/', body, format='json')
        self.assertEqual(r.status_code, 200, r.content)

    def due(self, v, **delta):
        VStreamVideo.objects.filter(pk=v.pk).update(attach_retry_at=timezone.now() + dt.timedelta(**delta))
        v.refresh_from_db()

    def test_a_failure_is_tried_again_by_the_next_run_and_works(self):
        v = self.fail_once()
        self.assertEqual(self.state(), 'retrying')
        self.run_at(0)                           # not due yet
        self.assertNotEqual(self.playing()[0], 'VSTREAM')
        self.run_at(2)
        self.assertEqual(self.playing(), ('VSTREAM', v.pk))
        self.assertIsNone(self.state())
        with mock.patch('vstream.upload.attach_ready') as again:
            self.run_at(500)
        again.assert_not_called()

    def test_the_failed_try_queues_the_next_one_for_the_worker(self):
        v = self.upload()
        with self.broken(), mock.patch('vstream.tasks.retry_attach.apply_async') as queued, \
                self.captureOnCommitCallbacks(execute=True), self.assertLogs('vstream.services', 'WARNING'):
            self.ready(v)
        queued.assert_called_once_with(args=[v.pk], eta=v.attach_retry_at)
        tasks.retry_attach(v.pk)                 # too early: nothing
        self.assertNotEqual(self.playing()[0], 'VSTREAM')
        VStreamVideo.objects.filter(pk=v.pk).update(attach_retry_at=timezone.now())
        with OFF:
            tasks.retry_attach(v.pk)             # the feature is off: nothing
        self.assertNotEqual(self.playing()[0], 'VSTREAM')
        tasks.retry_attach(v.pk)
        tasks.retry_attach(v.pk)
        tasks.retry_attach(999999)
        self.assertEqual(self.playing(), ('VSTREAM', v.pk))

    def test_a_dead_broker_does_not_break_the_webhook(self):
        v = self.upload()
        with self.broken(), mock.patch('vstream.tasks.retry_attach.apply_async', side_effect=OSError('no broker')), \
                self.assertLogs('vstream.services', 'WARNING'), self.assertLogs('django', 'ERROR'), \
                self.captureOnCommitCallbacks(execute=True):
            self.ready(v)
        self.assertEqual(v.attach_failures, 1)

    def test_after_the_last_try_one_error_is_logged_and_staff_try_again_by_hand(self):
        v = self.fail_once()
        errors = self.use_up(v)
        self.assertEqual(len(errors), 1)
        self.assertIn('could not be put on lecture', errors[0].getMessage())
        self.assertIsNotNone(errors[0].exc_info)
        self.assertEqual((v.status, v.attach_failures, v.attach_retry_at), ('READY', services.MAX_ATTACH_TRIES, None))
        self.assertEqual(self.state(), 'failed')
        url = f'/api/vstream/videos/{v.uuid}/reprocess/'
        self.assertEqual(self.auth(Factory.staff(roles=('Student Affairs',))).post(url, {}, format='json').status_code, 403)
        with self.broken(), self.assertLogs('vstream.upload', 'ERROR'):
            r = self.auth(self.staff).post(url, {}, format='json')
        self.assertEqual((r.status_code, r.json()['code']), (503, 'attach_failed'))
        self.assertNotIn('stuck', r.content.decode())
        self.assertEqual(self.state(), 'failed')
        with mock.patch.object(self.fake, 'reprocess_video') as remote:
            r = self.auth(self.staff).post(url, {}, format='json')
        remote.assert_not_called()               # the video is fine: nothing is encoded again
        self.assertEqual((r.status_code, r.json()['status']), (200, 'READY'), r.content)
        self.assertEqual(self.playing(), ('VSTREAM', v.pk))
        self.assertIsNone(self.state())
        self.assertEqual(self.auth(self.staff).post(url, {}, format='json').status_code, 409)

    def test_a_ready_video_that_was_never_tried_is_picked_up(self):
        """The process died between READY and the attach: nothing was counted."""
        v = self.upload()
        ago = timezone.now() - dt.timedelta(minutes=10)
        self.ready_untried(v, ago)
        self.assertEqual(self.state(), 'failed')  # nothing is queued for it: no promise
        self.run_at(0)
        self.assertEqual(self.playing(), ('VSTREAM', v.pk))

    def test_a_video_replaced_or_a_lecture_deleted_meanwhile_is_left_alone(self):
        first = self.fail_once()
        second = self.upload()
        self.run_at(2)
        self.assertEqual(self.playing(), ('NONE', None))
        self.ready(second)
        self.run_at(500)
        self.assertEqual(self.playing(), ('VSTREAM', second.pk))
        first.refresh_from_db()
        self.assertEqual((first.attached_at, first.attach_failures), (None, 1))
        third = self.fail_once()
        Lecture.objects.filter(pk=self.lecture.pk).delete()
        with self.assertNoLogs('vstream', 'WARNING'):
            self.run_at(500)
            tasks.retry_attach(third.pk)
        self.assertEqual(VStreamVideo.objects.count(), 3)

    def test_a_video_removed_meanwhile_is_not_attached_by_a_run_that_read_it_before(self):
        v = self.fail_once()
        VStreamVideo.objects.filter(pk=v.pk).update(attach_retry_at=timezone.now())
        read_before = VStreamVideo.objects.get(pk=v.pk)
        upload.remove(v, self.staff)
        services.retry_attach(read_before)
        self.assertEqual(self.playing(), ('NONE', None))

    def test_a_late_try_does_not_undo_another_video_staff_chose_since(self):
        v = self.fail_once()
        yt = {'video_source': 'EXTERNAL', 'video_url': 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'}
        self.patch_lecture(**yt)
        with self.assertLogs('vstream.services', 'WARNING') as logs:
            self.run_at(2)
            self.run_at(500)
        self.assertEqual([r.levelname for r in logs.records], ['WARNING'])   # their choice, not a fault: no alert
        self.assertEqual((self.playing()[0], self.state()), ('EXTERNAL', 'failed'))
        self.assertEqual(self.auth(self.staff).post(f'/api/vstream/videos/{v.uuid}/reprocess/', {}, format='json').status_code, 200)
        self.assertEqual(self.playing(), ('VSTREAM', v.pk))

    def test_two_runs_at_once_count_queue_and_attach_one_time(self):
        v = self.fail_once()
        VStreamVideo.objects.filter(pk=v.pk).update(attach_retry_at=timezone.now())
        a, b = VStreamVideo.objects.get(pk=v.pk), VStreamVideo.objects.get(pk=v.pk)   # both read the row before either wrote
        with self.broken(), self.assertLogs('vstream.services', 'WARNING') as logs:
            services.retry_attach(a)
            services.retry_attach(b)
        self.assertEqual(len(logs.records), 1)
        v.refresh_from_db()
        self.assertEqual(v.attach_failures, 2)
        VStreamVideo.objects.filter(pk=v.pk).update(attach_retry_at=timezone.now())
        a, b = VStreamVideo.objects.get(pk=v.pk), VStreamVideo.objects.get(pk=v.pk)
        with mock.patch('vstream.upload.log_event') as attached, self.assertNoLogs('vstream', 'WARNING'):
            services.retry_attach(a)
            services.retry_attach(b)
        attached.assert_called_once()
        self.assertEqual(self.playing(), ('VSTREAM', v.pk))

    def test_old_files_that_cannot_be_removed_do_not_count_as_a_failed_attach(self):
        v = self.upload()
        with mock.patch('courses.tasks.clear_hls', side_effect=OSError('disk')), self.assertLogs('vstream.upload', 'ERROR'):
            self.ready(v)
        self.assertEqual((self.playing(), v.attach_failures, self.state()), (('VSTREAM', v.pk), 0, None))

    def test_a_lost_message_is_made_up_for_from_the_row(self):
        """Redis restarted: every queued try is gone. The worker asks for the resume when it connects again."""
        v = self.fail_once()
        self.due(v, minutes=10)
        with mock.patch('vstream.tasks.retry_attach.apply_async') as queued:
            tasks.resume_attach_retries()                       # not due yet: queued again for its own time
        queued.assert_called_once_with(args=[v.pk], eta=v.attach_retry_at)
        self.due(v, minutes=-30)
        with OFF:
            tasks.resume_attach_retries()
        self.assertNotEqual(self.playing()[0], 'VSTREAM')
        tasks.resume_attach_retries()
        self.assertEqual(self.playing(), ('VSTREAM', v.pk))

    def test_a_resume_also_takes_a_video_never_tried(self):
        v = self.upload()
        self.ready_untried(v, timezone.now() - dt.timedelta(minutes=10))
        tasks.resume_attach_retries()
        self.assertEqual(self.playing(), ('VSTREAM', v.pk))

    def test_the_worker_asks_for_the_resume_on_every_connection(self):
        from kombu.utils.imports import symbol_by_name
        from project.celery import app
        step = next(c for c in map(symbol_by_name, app.steps['consumer']) if c.__name__ == 'ResumeAttach')
        with mock.patch('vstream.tasks.resume_attach_retries.apply_async') as asked:
            one = step(mock.Mock())
            one.start(mock.Mock())
            one.start(mock.Mock())                              # Redis came back
            self.assertEqual(asked.call_count, 2)
            with OFF, self.assertNumQueries(0):                 # the task asks the feature, not the main process
                one.start(mock.Mock())
            self.assertEqual(asked.call_count, 3)
            asked.side_effect = OSError('no broker')
            with self.assertLogs('vstream.worker', 'ERROR'):
                one.start(mock.Mock())                          # the worker still starts

    def test_a_task_that_finds_no_database_comes_back(self):
        from celery.exceptions import Retry
        from django.db import OperationalError
        v = self.fail_once()
        for task, args in ((tasks.resume_attach_retries, []), (tasks.retry_attach, [v.pk])):
            for before, wait in ((0, 30), (3, 240), (50, 600)):
                with mock.patch('vstream.tasks.connection.cursor', side_effect=OperationalError('starting up')), \
                        mock.patch.object(task, 'apply_async') as again, self.assertLogs('vstream.tasks', 'WARNING'):
                    task.push_request(args=args, kwargs={}, retries=before, called_directly=False, is_eager=False, id='t')
                    try:
                        with self.assertRaises(Retry) as raised:
                            task.run(*args)
                    finally:
                        task.pop_request()
                self.assertEqual(raised.exception.when, wait)

    def test_an_overdue_try_is_not_promised(self):
        v = self.fail_once()
        self.assertEqual(self.state(), 'retrying')
        self.due(v, minutes=-3)
        self.assertEqual(self.state(), 'failed')
        r = self.auth(self.staff).post(f'/api/vstream/videos/{v.uuid}/reprocess/', {}, format='json')
        self.assertEqual((r.status_code, self.playing()), (200, ('VSTREAM', v.pk)))

    def test_the_same_event_sent_again_finishes_an_attach_that_never_ran(self):
        v = self.upload()
        self.ready_untried(v, timezone.now())
        r, _b, _h = self.deliver('video.ready', v.uuid, event_id='evt_died')
        self.assertEqual(r.json(), {'ok': True, 'result': 'duplicate'})
        self.assertEqual(self.playing(), ('VSTREAM', v.pk))

    def test_a_removal_by_staff_ends_the_tries(self):
        yt = {'video_source': 'EXTERNAL', 'video_url': 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'}
        for how in ('library', 'studio'):
            with self.subTest(how=how):
                if how == 'library':
                    self.patch_lecture(**yt)
                else:
                    old = self.upload()
                    self.ready(old)
                v = self.fail_once()
                if how == 'library':
                    self.patch_lecture(video_source='NONE')
                else:
                    self.assertEqual(self.auth(self.staff).delete(f'/api/vstream/videos/{old.uuid}/').status_code, 200)
                self.due(v, minutes=-1)
                with self.assertLogs('vstream.services', 'WARNING') as logs:
                    tasks.retry_attach(v.pk)
                self.assertEqual([r.levelname for r in logs.records], ['WARNING'])
                self.assertEqual((self.playing(), self.state()), (('NONE', None), 'failed'))

    def test_an_edit_that_leaves_the_video_alone_does_not_end_the_tries(self):
        self.patch_lecture(video_source='EXTERNAL', video_url='https://www.youtube.com/watch?v=dQw4w9WgXcQ')
        v = self.fail_once()
        self.patch_lecture(title='Another name', description='New words')
        self.due(v, minutes=-1)
        tasks.retry_attach(v.pk)
        self.assertEqual(self.playing(), ('VSTREAM', v.pk))

    def test_tries_that_end_without_a_staff_change_always_alert(self):
        v = self.fail_once()
        VStreamVideo.objects.filter(pk=v.pk).update(attach_over='', attach_retry_at=timezone.now())   # no record of the video then
        with self.assertLogs('vstream.services', 'ERROR') as logs:
            tasks.retry_attach(v.pk)
        self.assertEqual(len(logs.records), 1)
        self.assertEqual((self.playing()[0], self.state()), ('NONE', 'failed'))

    def test_a_message_that_runs_a_moment_early_still_tries(self):
        v = self.fail_once()
        self.due(v, seconds=2)
        tasks.retry_attach(v.pk)
        self.assertEqual(self.playing(), ('VSTREAM', v.pk))
