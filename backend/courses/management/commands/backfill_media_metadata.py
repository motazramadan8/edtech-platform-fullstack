from django.core.management.base import BaseCommand

from courses.models import Document, Lecture
from courses.tasks import extract_video_metadata
from media_access.signing import guess_type


class Command(BaseCommand):
    help = 'Fill Document size/type and queue video metadata extraction for existing uploads (idempotent).'

    def handle(self, *args, **options):
        docs = 0
        for doc in Document.objects.filter(file_size__isnull=True).exclude(file=''):
            try:
                Document.objects.filter(pk=doc.pk).update(file_size=doc.file.size, content_type=guess_type(doc.file.name))
                docs += 1
            except OSError as exc:
                self.stderr.write(f'document {doc.pk}: {exc}')
        lectures = 0
        for lec_id in Lecture.objects.filter(video_source='UPLOAD').exclude(metadata_status='READY') \
                .values_list('id', flat=True):
            extract_video_metadata.delay(lec_id)
            lectures += 1
        self.stdout.write(self.style.SUCCESS(f'documents updated={docs} video jobs queued={lectures}'))
