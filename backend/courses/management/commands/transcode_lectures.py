"""Queue encrypted HLS transcoding for uploaded lecture videos.

    python manage.py transcode_lectures            # every upload not READY yet (run once after deploying)
    python manage.py transcode_lectures --failed   # retry only FAILED ones
    python manage.py transcode_lectures --ids 4 9  # specific lectures (re-encodes even if READY)
"""
from django.core.management.base import BaseCommand

from courses.models import Lecture
from courses.tasks import transcode_lecture_hls


class Command(BaseCommand):
    help = 'Queue HLS transcoding for uploaded lecture videos.'

    def add_arguments(self, parser):
        parser.add_argument('--failed', action='store_true', help='only lectures whose last attempt failed')
        parser.add_argument('--ids', nargs='+', type=int, help='specific lecture ids (forces re-encode)')

    def handle(self, *args, failed=False, ids=None, **opts):
        qs = Lecture.objects.filter(video_source='UPLOAD').exclude(video_file='')
        if ids:
            qs = qs.filter(pk__in=ids)
        elif failed:
            qs = qs.filter(hls_status='FAILED')
        else:
            qs = qs.exclude(hls_status='READY')
        count = 0
        for pk in qs.values_list('pk', flat=True):
            Lecture.objects.filter(pk=pk).update(hls_status='PENDING')
            transcode_lecture_hls.delay(pk)
            count += 1
        self.stdout.write(self.style.SUCCESS(f'Queued {count} lecture(s) for HLS transcoding.'))
