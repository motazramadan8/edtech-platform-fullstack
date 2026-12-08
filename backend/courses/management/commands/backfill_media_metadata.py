from django.core.management.base import BaseCommand
from django.db.models import Q

from courses.models import Document, Lecture
from courses.tasks import extract_video_metadata, minutes_for
from media_access.signing import guess_type


class Command(BaseCommand):
    help = ('Fill Document size/type, queue video metadata extraction for uploads whose length is unknown, and make '
            'every lecture\'s minutes match its real length in seconds (idempotent).')

    def add_arguments(self, parser):
        parser.add_argument('--reprobe', action='store_true',
                            help='queue every upload again, even one with a known length (e.g. a length written by a '
                                 'seed script or an older probe)')

    def handle(self, *args, **options):
        docs = 0
        for doc in Document.objects.filter(file_size__isnull=True).exclude(file=''):
            try:
                Document.objects.filter(pk=doc.pk).update(file_size=doc.file.size, content_type=guess_type(doc.file.name))
                docs += 1
            except OSError as exc:
                self.stderr.write(f'document {doc.pk}: {exc}')
        lectures = 0
        # not probed yet, or probed while ffprobe was missing (READY without a length)
        uploads = Lecture.objects.filter(video_source='UPLOAD').exclude(video_file='')
        if not options.get('reprobe'):
            uploads = uploads.filter(~Q(metadata_status='READY') | Q(duration_seconds__isnull=True))
        for lec_id in uploads.values_list('id', flat=True):
            extract_video_metadata.delay(lec_id)
            lectures += 1
        # a hand-typed estimate never overrides a known real length (design audit finding #1)
        minutes = 0
        for lec_id, seconds, current in Lecture.objects.filter(duration_seconds__isnull=False) \
                .values_list('id', 'duration_seconds', 'duration'):
            if seconds and current != minutes_for(seconds):
                Lecture.objects.filter(pk=lec_id).update(duration=minutes_for(seconds))
                minutes += 1
        self.stdout.write(self.style.SUCCESS(
            f'documents updated={docs} video jobs queued={lectures} lecture minutes corrected={minutes}'))
