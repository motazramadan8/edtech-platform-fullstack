"""Copy existing local media files into S3, preserving object keys (= FileField names).

Safe by design:
  * --dry-run lists what would be copied, touches nothing.
  * Idempotent: objects already present with the same size are skipped.
  * Never deletes or modifies local files and never changes database rows
    (keys are identical, so FileField values stay valid).
  * Rollback = set MEDIA_BACKEND=local again; local files are untouched.

Public prefixes (thumbnails/branding) go to the PUBLIC storage, everything else to PRIVATE.

Usage (with MEDIA_BACKEND=s3 and AWS_* configured):
    python manage.py migrate_media_to_s3 --dry-run
    python manage.py migrate_media_to_s3 --source /app/media
"""
import os

from django.conf import settings
from django.core.files import File
from django.core.files.storage import storages
from django.core.management.base import BaseCommand, CommandError

from media_access.storage import PUBLIC_PREFIXES


class Command(BaseCommand):
    help = 'Copy local media files to the configured S3 buckets (idempotent, non-destructive).'

    def add_arguments(self, parser):
        parser.add_argument('--source', default=str(settings.MEDIA_ROOT), help='Local media root to read from.')
        parser.add_argument('--dry-run', action='store_true')

    def handle(self, *args, source, dry_run, **options):
        if settings.MEDIA_BACKEND != 's3' and not dry_run:
            raise CommandError('Set MEDIA_BACKEND=s3 (and AWS_* settings) before migrating, or use --dry-run.')
        if not os.path.isdir(source):
            raise CommandError(f'Source directory not found: {source}')
        private, public = storages['default'], storages['public']
        copied = skipped = failed = 0
        for root, _dirs, files in os.walk(source):
            for filename in files:
                path = os.path.join(root, filename)
                key = os.path.relpath(path, source).replace(os.sep, '/')
                target = public if key.startswith(PUBLIC_PREFIXES) else private
                label = 'public' if target is public else 'private'
                size = os.path.getsize(path)
                if dry_run:
                    self.stdout.write(f'[dry-run] {label:7} {key} ({size} bytes)')
                    continue
                try:
                    if target.exists(key) and target.size(key) == size:
                        skipped += 1
                        continue
                    with open(path, 'rb') as fh:
                        saved = target.save(key, File(fh))
                    if saved != key:  # storage renamed it: keys must match DB values
                        target.delete(saved)
                        raise CommandError(f'storage renamed {key} -> {saved}; check AWS_S3_FILE_OVERWRITE')
                    copied += 1
                except Exception as exc:  # report and continue; rerun is idempotent
                    failed += 1
                    self.stderr.write(f'FAILED {key}: {exc}')
        self.stdout.write(self.style.SUCCESS(f'copied={copied} skipped={skipped} failed={failed}'))
        if failed:
            raise CommandError('Some files failed; fix the cause and rerun (already-copied files are skipped).')
