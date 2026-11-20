from django.core.management.base import BaseCommand

from courses.legacy_sync import sync_from_legacy


class Command(BaseCommand):
    help = 'Convert legacy course/module columns into ContentPlacement/AssessmentQuestion rows (idempotent).'

    def handle(self, *args, **options):
        sync_from_legacy()
        self.stdout.write(self.style.SUCCESS('Legacy structure synchronised.'))
