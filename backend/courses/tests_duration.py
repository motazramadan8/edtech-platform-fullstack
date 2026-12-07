"""Real lecture length (design audit finding #1, fix plan PR 6): a probed length always sets the minutes, a missing
ffprobe is logged, the backfill command corrects old rows, and an external video's reported length sets them too."""
from io import StringIO
from unittest import mock

from django.core.files.base import ContentFile
from django.core.management import call_command

from core.testing import BaseAPITest, Factory
from courses.models import Lecture
from courses.tasks import extract_video_metadata, minutes_for


def _upload(**kw):
    lec = Factory.lecture(title='Upload', video_source='UPLOAD', video_url='', video_provider='', external_video_id='', **kw)
    lec.video_file.save('clip.mp4', ContentFile(b'fake-mp4'), save=False)
    Lecture.objects.filter(pk=lec.pk).update(video_file=lec.video_file.name)
    return Lecture.objects.get(pk=lec.pk)


def _info(seconds):
    return {'format': {'duration': str(seconds)}, 'streams': [{'codec_type': 'video', 'width': 1280, 'height': 720}]}


class MinutesForTests(BaseAPITest):
    def test_rounded_whole_minutes_at_least_one(self):
        self.assertEqual([minutes_for(s) for s in (1, 29, 60, 89, 91, 1919.6, 3600)], [1, 1, 1, 1, 2, 32, 60])


class ProbeTests(BaseAPITest):
    def test_the_real_length_replaces_a_hand_typed_estimate(self):
        lec = _upload(duration=32)  # typed "32 min" for a one-minute clip: the owner's report
        with mock.patch('courses.tasks._probe', return_value=_info(60.04)):
            extract_video_metadata.delay(lec.pk)
        lec.refresh_from_db()
        self.assertEqual((lec.duration_seconds, lec.duration, lec.metadata_status), (60, 1, 'READY'))
        self.assertEqual((lec.video_width, lec.video_height), (1280, 720))

    def test_empty_minutes_are_filled_too(self):
        lec = _upload()
        with mock.patch('courses.tasks._probe', return_value=_info(1500)):
            extract_video_metadata.delay(lec.pk)
        lec.refresh_from_db()
        self.assertEqual((lec.duration_seconds, lec.duration), (1500, 25))

    def test_without_ffprobe_the_minutes_stay_and_a_warning_is_logged(self):
        lec = _upload(duration=32)
        with mock.patch('courses.tasks.shutil.which', return_value=None), self.assertLogs('courses.tasks', 'WARNING') as logs:
            extract_video_metadata.delay(lec.pk)
        lec.refresh_from_db()
        self.assertEqual((lec.duration_seconds, lec.duration), (None, 32))
        self.assertIn('ffprobe not installed', logs.output[0])


class BackfillTests(BaseAPITest):
    def test_minutes_follow_a_known_length_and_unknown_uploads_are_queued(self):
        known = _upload(duration=32)
        Lecture.objects.filter(pk=known.pk).update(duration_seconds=60, metadata_status='READY')
        right = _upload(duration=5)
        Lecture.objects.filter(pk=right.pk).update(duration_seconds=300, metadata_status='READY')
        skipped = _upload(duration=12)   # probed while ffprobe was missing: READY, no length
        Lecture.objects.filter(pk=skipped.pk).update(metadata_status='READY')
        typed = Factory.lecture(duration=40)  # external, length never reported: the typed minutes stay
        out = StringIO()
        with mock.patch('courses.management.commands.backfill_media_metadata.extract_video_metadata') as task:
            call_command('backfill_media_metadata', stdout=out)
        self.assertEqual(sorted(c.args[0] for c in task.delay.call_args_list), [skipped.pk])
        self.assertEqual(Lecture.objects.get(pk=known.pk).duration, 1)
        self.assertEqual(Lecture.objects.get(pk=right.pk).duration, 5)
        self.assertEqual(Lecture.objects.get(pk=typed.pk).duration, 40)
        self.assertIn('lecture minutes corrected=1', out.getvalue())
        with mock.patch('courses.management.commands.backfill_media_metadata.extract_video_metadata'):
            call_command('backfill_media_metadata', stdout=(again := StringIO()))
        self.assertIn('lecture minutes corrected=0', again.getvalue())

    def test_reprobe_queues_every_upload(self):
        a = _upload(duration=32)
        Lecture.objects.filter(pk=a.pk).update(duration_seconds=1920, metadata_status='READY')  # a seeded length
        b = _upload()
        Factory.lecture()  # external: never probed
        with mock.patch('courses.management.commands.backfill_media_metadata.extract_video_metadata') as task:
            call_command('backfill_media_metadata', '--reprobe', stdout=StringIO())
        self.assertEqual(sorted(c.args[0] for c in task.delay.call_args_list), sorted([a.pk, b.pk]))
