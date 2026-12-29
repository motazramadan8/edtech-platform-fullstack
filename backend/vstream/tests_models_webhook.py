"""PR-V3: tables, webhook, state machine, reconcile, usage snapshot, staff reads. Fake client only: no network, no secret."""
import datetime as dt
import json
import time

from django.core.cache import cache
from django.test import TestCase, override_settings
from django.utils import timezone

from core.testing import BaseAPITest, Factory
from interactive.testing import features
from vstream import client as vc
from vstream import services, signing, tasks
from vstream.models import (
    KeptForever, VStreamPlaybackGrant, VStreamUsageSnapshot, VStreamVideo, VStreamWebhookEvent,
)

ON = features('lecture_studio', 'vstream_video')
OFF = features('lecture_studio')


def cfg(fake):
    return {'API_KEY': 'k', 'LIBRARY_UUID': fake.library_uuid, 'SIGNING_KEY_ID': 'kid', 'SIGNING_SECRET': 's',
            'WEBHOOK_SECRET': fake.webhook_secret, 'API_BASE': ''}


class _Base(BaseAPITest):
    URL = '/api/vstream/webhook/'

    def setUp(self):
        super().setUp()
        self.fake = vc.FakeVStreamClient()
        o = override_settings(VSTREAM=cfg(self.fake))
        o.enable()
        self.addCleanup(o.disable)
        for patch in (ON,):
            patch.start()
            self.addCleanup(patch.stop)

    def video(self, status='PROCESSING', **kw):
        remote = self.fake.create_upload_session(title='T', original_filename='a.mp4', size_bytes=10)['video']['uuid']
        return VStreamVideo.objects.create(uuid=remote, library_uuid=self.fake.library_uuid, status=status,
                                         **{'title': 'T', **kw})

    def post(self, body, header):
        return self.client.post(self.URL, data=body, content_type='application/json', HTTP_X_VSTREAM_SIGNATURE=header)

    def deliver(self, event, video_uuid, **kw):
        body, header = self.fake.emit_webhook(event, video_uuid, **kw)
        return self.post(body, header), body, header


class WebhookSignatureTests(_Base):
    def test_good_signature_applies_and_stores_the_event(self):
        v = self.video()
        self.fake.finish(v.uuid)
        r, _b, _h = self.deliver('video.ready', v.uuid, event_id='evt_1')
        self.assertEqual((r.status_code, r.json()), (200, {'ok': True, 'result': 'applied'}))
        v.refresh_from_db()
        self.assertEqual((v.status, v.duration_seconds, v.progress), ('READY', 120, 100))
        self.assertIsNotNone(v.ready_at)
        self.assertEqual(VStreamWebhookEvent.objects.get(event_id='evt_1').result, 'applied')

    def test_bad_signature_is_401_and_stores_nothing(self):
        v = self.video()
        body, _ = self.fake.emit_webhook('video.ready', v.uuid)
        _, header = self.fake.emit_webhook('video.ready', v.uuid, secret='whsec_other')
        r = self.post(body, header)
        self.assertEqual(r.status_code, 401)
        self.assertEqual(VStreamWebhookEvent.objects.count(), 0)
        v.refresh_from_db()
        self.assertEqual(v.status, 'PROCESSING')

    def test_tampered_body_missing_and_malformed_header(self):
        v = self.video()
        body, header = self.fake.emit_webhook('video.ready', v.uuid)
        self.assertEqual(self.post(body + b' ', header).status_code, 401)
        self.assertEqual(self.client.post(self.URL, data=body, content_type='application/json').status_code, 401)
        self.assertEqual(self.post(body, 't=1, v1=abc').status_code, 401)
        self.assertEqual(VStreamWebhookEvent.objects.count(), 0)

    def test_stale_and_future_signature_refused(self):
        v = self.video()
        for now in (time.time() - 301, time.time() + 120):
            body, header = self.fake.emit_webhook('video.ready', v.uuid, now=now)
            self.assertEqual(self.post(body, header).status_code, 401)
        self.assertEqual(VStreamWebhookEvent.objects.count(), 0)

    def test_signed_event_of_another_library_changes_nothing(self):
        v = self.video()
        r, _b, _h = self.deliver('video.ready', v.uuid, library_uuid='00000000-0000-4000-8000-0000000000bb', event_id='evt_o')
        self.assertEqual((r.status_code, r.json()['result']), (200, 'rejected'))   # 2xx: VStream must not retry it
        v.refresh_from_db()
        self.assertEqual(v.status, 'PROCESSING')
        self.assertEqual(VStreamWebhookEvent.objects.get(event_id='evt_o').result, 'rejected')

    def test_replayed_delivery_is_a_duplicate_with_no_second_effect(self):
        v = self.video()
        _r, body, header = self.deliver('video.ready', v.uuid, event_id='evt_r')
        VStreamVideo.objects.filter(pk=v.pk).update(title='edited')
        r = self.post(body, header)
        self.assertEqual((r.status_code, r.json()['result']), (200, 'duplicate'))
        self.assertEqual(VStreamWebhookEvent.objects.filter(event_id='evt_r').count(), 1)
        v.refresh_from_db()
        self.assertEqual(v.title, 'edited')

    def test_unknown_video_and_security_event_are_kept_but_ignored(self):
        r, *_ = self.deliver('video.ready', '11111111-1111-4111-8111-111111111111', event_id='evt_u')
        self.assertEqual(r.json()['result'], 'ignored')
        v = self.video()
        r, *_ = self.deliver('security.event', v.uuid, event_id='evt_s')
        self.assertEqual(r.json()['result'], 'ignored')
        v.refresh_from_db()
        self.assertEqual(v.status, 'PROCESSING')
        self.assertEqual(VStreamWebhookEvent.objects.count(), 2)

    def test_non_json_body_with_a_valid_signature_is_400_and_no_id_is_rejected(self):
        raw = b'not json'
        self.assertEqual(self.post(raw, signing.sign_webhook(raw, self.fake.webhook_secret)).status_code, 400)
        raw = json.dumps({'event': 'video.ready', 'library_uuid': self.fake.library_uuid}).encode()
        r = self.post(raw, signing.sign_webhook(raw, self.fake.webhook_secret))
        self.assertEqual(r.json()['result'], 'rejected')
        self.assertEqual(VStreamWebhookEvent.objects.count(), 0)

    def test_get_is_405_and_no_secret_in_any_answer(self):
        self.assertEqual(self.client.get(self.URL).status_code, 405)
        v = self.video()
        r, *_ = self.deliver('video.ready', v.uuid)
        self.assertNotIn(self.fake.webhook_secret, r.content.decode())


class StateMachineTests(_Base):
    def test_ready_is_never_downgraded_by_a_late_failed_or_uploaded(self):
        v = self.video()
        self.deliver('video.ready', v.uuid, event_id='evt_a')
        self.deliver('video.failed', v.uuid, event_id='evt_b')
        self.deliver('video.uploaded', v.uuid, event_id='evt_c')
        v.refresh_from_db()
        self.assertEqual(v.status, 'READY')
        self.assertEqual(VStreamWebhookEvent.objects.count(), 3)    # all stored, the row did not move

    def test_out_of_order_uploaded_after_processing_keeps_processing(self):
        v = self.video(status='PROCESSING')
        self.deliver('video.uploaded', v.uuid, event_id='evt_a')
        v.refresh_from_db()
        self.assertEqual(v.status, 'PROCESSING')

    def test_uploading_moves_forward_and_failed_records_the_reason(self):
        v = self.video(status='UPLOADING')
        self.deliver('video.uploaded', v.uuid, event_id='evt_a')
        v.refresh_from_db()
        self.assertEqual(v.status, 'PROCESSING')
        body = json.dumps({'id': 'evt_f', 'event': 'video.failed', 'created_at': int(time.time()),
                           'library_uuid': self.fake.library_uuid,
                           'data': {'video_uuid': v.uuid, 'failed_reason': 'unsupported codec'}}).encode()
        self.post(body, signing.sign_webhook(body, self.fake.webhook_secret))
        v.refresh_from_db()
        self.assertEqual((v.status, v.failed_reason), ('FAILED', 'unsupported codec'))

    def test_ready_after_failed_recovers_and_deleted_is_final(self):
        v = self.video(status='FAILED', failed_reason='x')
        self.deliver('video.ready', v.uuid, event_id='evt_a')
        v.refresh_from_db()
        self.assertEqual((v.status, v.failed_reason), ('READY', ''))
        self.deliver('video.deleted', v.uuid, event_id='evt_b')
        self.deliver('video.ready', v.uuid, event_id='evt_c')
        v.refresh_from_db()
        self.assertEqual(v.status, 'DELETED')
        self.assertTrue(VStreamVideo.objects.filter(pk=v.pk).exists())   # the row stays

    def test_abandoned_can_still_become_ready(self):
        v = self.video(status='ABANDONED')
        self.deliver('video.ready', v.uuid, event_id='evt_a')
        v.refresh_from_db()
        self.assertEqual(v.status, 'READY')


class ReconcileTests(_Base):
    def old(self, **kw):
        v = self.video(**kw)
        VStreamVideo.objects.filter(pk=v.pk).update(created_at=timezone.now() - dt.timedelta(minutes=10))
        return v

    def test_lost_webhook_is_recovered_by_reconcile(self):
        v = self.old(status='PROCESSING')
        self.fake.finish(v.uuid, duration_seconds=90)     # VStream finished; we never got the webhook
        counts = services.reconcile(self.fake)
        v.refresh_from_db()
        self.assertEqual((v.status, v.duration_seconds, counts['updated']), ('READY', 90, 1))
        self.assertIsNotNone(v.last_synced_at)

    def test_failed_remote_and_still_processing(self):
        a, b = self.old(), self.old()
        self.fake.finish(a.uuid, status='failed', failed_reason='bad file')
        services.reconcile(self.fake)
        a.refresh_from_db()
        b.refresh_from_db()
        self.assertEqual((a.status, a.failed_reason, b.status), ('FAILED', 'bad file', 'PROCESSING'))

    def test_young_and_final_videos_are_not_polled(self):
        self.video()                       # created just now
        self.old(status='READY')
        services.reconcile(self.fake)
        self.assertEqual([c for c in self.fake.calls if c[0] == 'get_status'], [])

    def test_ready_row_is_not_downgraded_by_a_stale_poll(self):
        v = self.old(status='PROCESSING')
        services.apply_status(v.uuid, 'active')
        services.apply_status(v.uuid, 'processing')
        v.refresh_from_db()
        self.assertEqual(v.status, 'READY')

    def test_remote_404_marks_deleted_and_errors_do_not_stop_the_run(self):
        gone, ok = self.old(), self.old()
        del self.fake.videos[gone.uuid]
        self.fake.finish(ok.uuid)
        self.fake.fail_next(vc.Unavailable('x'))        # the first poll fails, the second still runs
        counts = services.reconcile(self.fake)
        self.assertEqual((counts['errors'], counts['polled']), (1, 2))
        services.reconcile(self.fake)
        gone.refresh_from_db()
        ok.refresh_from_db()
        self.assertEqual((gone.status, ok.status), ('DELETED', 'READY'))

    def test_rate_limit_stops_the_run_for_the_next_one(self):
        self.old(), self.old()
        self.fake.fail_with = vc.RateLimited()
        counts = services.reconcile(self.fake)
        self.assertEqual((counts['polled'], counts['errors']), (1, 1))

    def test_day_old_upload_is_abandoned_and_kept(self):
        v = self.old(status='UPLOADING')
        VStreamVideo.objects.filter(pk=v.pk).update(created_at=timezone.now() - dt.timedelta(hours=25))
        self.fake.videos[v.uuid]['status'] = 'uploading'
        counts = services.reconcile(self.fake)
        v.refresh_from_db()
        self.assertEqual((v.status, counts['abandoned']), ('ABANDONED', 1))

    def test_tasks_run_with_the_fake_client_and_skip_while_off(self):
        from unittest import mock
        v = self.old()
        self.fake.finish(v.uuid)
        with mock.patch('vstream.factory.get_client', return_value=self.fake):
            self.assertEqual(tasks.reconcile_videos()['updated'], 1)
            self.assertGreaterEqual(tasks.snapshot_usage(), 1)
        from core import feature_entitlements as fe
        with mock.patch.object(fe, 'enabled_features', new=lambda: frozenset({'lecture_studio'})), \
                mock.patch('vstream.factory.get_client', return_value=self.fake):
            self.assertIsNone(tasks.reconcile_videos())
            self.assertIsNone(tasks.snapshot_usage())

    def test_no_client_means_nothing_happens(self):
        from unittest import mock
        with mock.patch('vstream.factory.get_client', return_value=None):
            self.assertIsNone(tasks.reconcile_videos())
            self.assertIsNone(tasks.snapshot_usage())

    def test_snapshot_failure_is_swallowed(self):
        from unittest import mock
        self.fake.fail_with = vc.Unavailable('down')
        with mock.patch('vstream.factory.get_client', return_value=self.fake):
            self.assertIsNone(tasks.snapshot_usage())
        self.assertEqual(VStreamUsageSnapshot.objects.count(), 0)


class UsageSnapshotTests(_Base):
    def test_idempotent_per_library_and_day_and_backfills(self):
        demo = vc.DemoVStreamClient()
        today = dt.date(2026, 12, 30)
        now = timezone.make_aware(dt.datetime(2026, 12, 30, 0, 30))
        first = services.snapshot_usage(demo, today=today, now=now)
        count = VStreamUsageSnapshot.objects.count()
        self.assertEqual(first, 30)             # the demo trend has 30 days, today is one of them
        services.snapshot_usage(demo, today=today, now=now)
        self.assertEqual(VStreamUsageSnapshot.objects.count(), count)
        row = VStreamUsageSnapshot.objects.get(date=today)
        self.assertEqual((row.storage_bytes, row.play_seconds_total), (150_000_000, 90_000))
        self.assertEqual(row.raw_json['views_count'], demo.analytics()['views_count'])
        self.assertEqual(VStreamUsageSnapshot.objects.get(date=dt.date(2026, 12, 2)).bandwidth_bytes_day, 3_000_000_000)

    def test_a_second_run_refreshes_today_without_a_duplicate(self):
        self.fake.create_upload_session(title='a', original_filename='a.mp4', size_bytes=500)
        services.snapshot_usage(self.fake, today=dt.date(2026, 12, 30))
        self.fake.create_upload_session(title='b', original_filename='b.mp4', size_bytes=700)
        services.snapshot_usage(self.fake, today=dt.date(2026, 12, 30))
        row = VStreamUsageSnapshot.objects.get()
        self.assertEqual(row.storage_bytes, 1200)

    def test_unique_per_library_and_date(self):
        from django.db import IntegrityError, transaction
        now = timezone.now()
        VStreamUsageSnapshot.objects.create(library_uuid='L', date=dt.date(2026, 1, 1), fetched_at=now)
        with self.assertRaises(IntegrityError), transaction.atomic():
            VStreamUsageSnapshot.objects.create(library_uuid='L', date=dt.date(2026, 1, 1), fetched_at=now)


class KeepForeverTests(TestCase):
    """Usage, webhook, grant and video rows are never deleted (Supervisor 24 Dec 15:44: keep everything forever)."""

    def test_nothing_is_deletable_and_no_foreign_key_cascades(self):
        from django.db import models as m
        for model in (VStreamVideo, VStreamWebhookEvent, VStreamPlaybackGrant, VStreamUsageSnapshot):
            with self.subTest(model.__name__):
                for f in model._meta.get_fields():
                    if f.is_relation and f.concrete:
                        self.assertIs(f.remote_field.on_delete, m.SET_NULL, f.name)
                with self.assertRaises(KeptForever):
                    model.objects.all().delete()
                with self.assertRaises(KeptForever):
                    model.objects.filter(pk=1).delete()
        row = VStreamVideo.objects.create(uuid='u1')
        with self.assertRaises(KeptForever):
            row.delete()
        self.assertTrue(VStreamVideo.objects.filter(pk=row.pk).exists())

    def test_deleting_a_user_or_lecture_keeps_the_grant(self):
        user, lecture = Factory.staff(), Factory.lecture()
        now = timezone.now()
        grant = VStreamPlaybackGrant.objects.create(user=user, lecture=lecture, user_ref=user.pk, lecture_ref=lecture.pk,
                                                    video_uuid='u1', issued_at=now, expires_at=now)
        user_pk, lecture_pk = user.pk, lecture.pk
        lecture.delete()
        user.delete()
        grant.refresh_from_db()
        self.assertEqual((grant.user_id, grant.lecture_id, grant.user_ref, grant.lecture_ref),
                         (None, None, user_pk, lecture_pk))

    def test_no_code_path_deletes_vstream_rows(self):
        import pathlib
        root = pathlib.Path(__file__).resolve().parent
        for path in root.glob('*.py'):
            if path.name.startswith('tests') or path.name == 'models.py':
                continue
            self.assertNotIn('.delete(', path.read_text(), path.name)


class StaffReadTests(_Base):
    def setUp(self):
        super().setUp()
        self.staff = Factory.staff(roles=('Content Manager',))
        self.student = Factory.school_student()
        self.v = self.video(status='READY', title='Grammar 1')
        self.other = self.video(status='FAILED', title='Broken', failed_reason='codec')

    def test_staff_lists_filters_and_reads_one(self):
        self.auth(self.staff)
        r = self.client.get('/api/vstream/videos/')
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()['count'], 2)
        self.assertEqual([x['uuid'] for x in self.client.get('/api/vstream/videos/?status=failed').json()['results']],
                         [self.other.uuid])
        self.assertEqual(self.client.get('/api/vstream/videos/?search=gram').json()['count'], 1)
        one = self.client.get(f'/api/vstream/videos/{self.v.uuid}/')
        self.assertEqual((one.status_code, one.json()['status']), (200, 'READY'))
        self.assertEqual(self.client.get('/api/vstream/videos/nope/').status_code, 404)

    def test_no_secret_or_payload_fields_are_exposed(self):
        self.auth(self.staff)
        text = self.client.get(f'/api/vstream/videos/{self.v.uuid}/').content.decode()
        for needle in (self.fake.webhook_secret, 'payload', 'library_uuid'):
            self.assertNotIn(needle, text)

    def test_student_and_anonymous_refused_and_writes_not_allowed(self):
        for who in (None, self.student):
            self.client.force_authenticate(who)
            for url in ('/api/vstream/videos/', f'/api/vstream/videos/{self.v.uuid}/'):
                self.assertIn(self.client.get(url).status_code, (401, 403), (who, url))
        self.auth(self.staff)
        self.assertEqual(self.client.post('/api/vstream/videos/', {}, format='json').status_code, 405)
        # DELETE is the staff soft-delete since V4 (row kept, lectures detached); other write verbs stay refused
        self.assertEqual(self.client.put(f'/api/vstream/videos/{self.v.uuid}/', {}, format='json').status_code, 405)
        self.assertEqual(self.client.patch(f'/api/vstream/videos/{self.v.uuid}/', {}, format='json').status_code, 405)

    def test_feature_off_is_404_for_every_route_even_for_staff_and_a_signed_post(self):
        ON.stop()
        self.addCleanup(ON.start)
        with OFF:
            self.auth(self.staff)
            for url in ('/api/vstream/videos/', f'/api/vstream/videos/{self.v.uuid}/'):
                self.assertEqual(self.client.get(url).status_code, 404, url)
            body, header = self.fake.emit_webhook('video.ready', self.v.uuid)
            self.assertEqual(self.post(body, header).status_code, 404)
            self.client.force_authenticate(None)
            self.assertEqual(self.client.get('/api/vstream/videos/').status_code, 404)
        self.v.refresh_from_db()
        self.assertEqual(self.v.status, 'READY')
        self.assertEqual(VStreamWebhookEvent.objects.count(), 0)
