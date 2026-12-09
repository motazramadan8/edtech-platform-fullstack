"""Copy existing local media (uploads and HLS output) into the configured bucket: AWS S3 or Cloudflare R2.

Object keys are the FileField names (and courses/hls/<lecture>/<version>/... for streams), so database rows stay
valid without any change. Safe by design:
  * --dry-run touches nothing. With a bucket configured it also reports, per file, copy / ok / differs.
  * Idempotent and resumable: an object that already matches the local file (size, and ETag = MD5 or the
    multipart MD5) is skipped; a missing or different one is (re)uploaded. Uploads are whole-object, so an
    interrupted run leaves no partial objects: rerun it.
  * Every upload is read back (HEAD) and verified the same way.
  * Never deletes or changes a local file or a database row, and never deletes an object in the bucket.
  * --verify-only uploads nothing and fails if any file is missing or different in the bucket (the check
    before flipping MEDIA_BACKEND).

Public prefixes (thumbnails/branding) go to the PUBLIC storage, everything else to PRIVATE.

Usage (MEDIA_BACKEND=s3 or r2 and its env names set; docs/MEDIA_STORAGE_ARCHITECTURE.md §6):
    python manage.py migrate_media_to_bucket --dry-run
    python manage.py migrate_media_to_bucket --source /app/media
    python manage.py migrate_media_to_bucket --verify-only
"""
import hashlib
import os

from botocore.exceptions import ClientError
from django.conf import settings
from django.core.files.storage import storages
from django.core.management.base import BaseCommand, CommandError

from media_access.storage import PUBLIC_PREFIXES
from media_access.storage_settings import REMOTE_BACKENDS

MB = 1024 * 1024
# Above this a file goes up in parts of MULTIPART_CHUNK (single PUTs are limited to ~5 GB on S3 and R2).
SINGLE_PUT_LIMIT = 4 * 1024 * MB
MULTIPART_CHUNK = 64 * MB
# Part sizes an existing multipart object may have been uploaded with: ours, and boto3's 8 MB default (what Django's
# storage uses for files above 8 MB).
KNOWN_PART_SIZES = (MULTIPART_CHUNK, 8 * MB)


def _md5_hex(path):
    h = hashlib.md5(usedforsecurity=False)
    with open(path, 'rb') as fh:
        for block in iter(lambda: fh.read(MB), b''):
            h.update(block)
    return h.hexdigest()


def _multipart_etag(path, part_size):
    digests = []
    with open(path, 'rb') as fh:
        for part in iter(lambda: fh.read(part_size), b''):
            digests.append(hashlib.md5(part, usedforsecurity=False).digest())
    return f'{hashlib.md5(b"".join(digests), usedforsecurity=False).hexdigest()}-{len(digests)}'


def etag_matches(path, etag):
    """True when `etag` (quotes stripped) is the S3/R2 ETag of the local file's bytes."""
    etag = (etag or '').strip('"')
    if '-' not in etag:
        return etag == _md5_hex(path)
    return any(etag == _multipart_etag(path, size) for size in KNOWN_PART_SIZES)


class Bucket:
    """The few object operations the copy needs, on a django-storages S3Storage (S3 or R2)."""

    def __init__(self, storage):
        self.storage = storage
        self.client = storage.connection.meta.client
        self.bucket = storage.bucket_name

    def key(self, name):
        return self.storage._normalize_name(name)

    def head(self, name):
        """(size, etag) of the object, or None when it does not exist."""
        try:
            meta = self.client.head_object(Bucket=self.bucket, Key=self.key(name))
        except ClientError as err:
            if err.response.get('ResponseMetadata', {}).get('HTTPStatusCode') == 404 or \
                    err.response.get('Error', {}).get('Code') in ('404', 'NoSuchKey', 'NotFound'):
                return None
            raise
        return meta['ContentLength'], meta.get('ETag', '')

    def put(self, name, path, size):
        # Content-Type / Cache-Control exactly as an upload through Django would write them.
        params = self.storage._get_write_parameters(self.key(name))
        if size <= SINGLE_PUT_LIMIT:
            with open(path, 'rb') as fh:
                self.client.put_object(Bucket=self.bucket, Key=self.key(name), Body=fh, **params)
            return
        from boto3.s3.transfer import TransferConfig
        cfg = TransferConfig(multipart_threshold=SINGLE_PUT_LIMIT, multipart_chunksize=MULTIPART_CHUNK)
        self.client.upload_file(path, self.bucket, self.key(name), ExtraArgs=params, Config=cfg)


class Command(BaseCommand):
    help = ('Copy local media files (uploads and HLS output) to the configured S3 / R2 bucket: idempotent, '
            'resumable, verified by size and ETag, never deletes anything.')

    def add_arguments(self, parser):
        parser.add_argument('--source', default=str(settings.MEDIA_ROOT), help='Local media root to read from.')
        parser.add_argument('--dry-run', action='store_true', help='Report only; write nothing.')
        parser.add_argument('--verify-only', action='store_true',
                            help='Upload nothing; fail if any local file is missing or different in the bucket.')
        parser.add_argument('--size-only', action='store_true',
                            help='Compare sizes only (buckets whose ETag is not an MD5, e.g. S3 with SSE-KMS).')
        parser.add_argument('--prefix', default='', help='Only keys under this prefix, e.g. courses/hls/.')

    def handle(self, *args, source, dry_run, verify_only, size_only, prefix, **options):
        remote = settings.MEDIA_BACKEND in REMOTE_BACKENDS
        if not remote and not dry_run:
            raise CommandError('Set MEDIA_BACKEND=s3 or r2 (and its env names) before copying, or use --dry-run.')
        if not os.path.isdir(source):
            raise CommandError(f'Source directory not found: {source}')
        targets = {}
        if remote:
            targets = {'private': Bucket(storages['default']), 'public': Bucket(storages['public'])}

        counts = dict(copied=0, ok=0, missing=0, differs=0, failed=0)
        for key, path in self._files(source, prefix):
            label = 'public' if key.startswith(PUBLIC_PREFIXES) else 'private'
            size = os.path.getsize(path)
            if not remote:
                self.stdout.write(f'[dry-run] {label:7} {key} ({size} bytes)')
                continue
            bucket = targets[label]
            try:
                state = self._state(bucket, key, path, size, size_only)
                if state == 'ok':
                    counts['ok'] += 1
                    continue
                if dry_run or verify_only:
                    counts[state] += 1
                    self.stdout.write(f'{"[dry-run] " if dry_run else ""}{state:7} {label:7} {key} ({size} bytes)')
                    continue
                bucket.put(key, path, size)
                if self._state(bucket, key, path, size, size_only) != 'ok':
                    raise CommandError('the object read back does not match the local file')
                counts['copied'] += 1
                self.stdout.write(f'copied  {label:7} {key} ({size} bytes)')
            except Exception as exc:  # report and continue; a rerun skips what is already there
                counts['failed'] += 1
                self.stderr.write(f'FAILED {key}: {exc}')

        self.stdout.write(self.style.SUCCESS(' '.join(f'{k}={v}' for k, v in counts.items())))
        if counts['failed']:
            raise CommandError('Some files failed; fix the cause and rerun (verified objects are skipped).')
        if verify_only and (counts['missing'] or counts['differs']):
            raise CommandError('The bucket does not hold every local file yet: run the copy again.')

    @staticmethod
    def _files(source, prefix):
        for root, dirs, files in os.walk(source):
            dirs.sort()
            for filename in sorted(files):
                path = os.path.join(root, filename)
                key = os.path.relpath(path, source).replace(os.sep, '/')
                if key.startswith(prefix):
                    yield key, path

    @staticmethod
    def _state(bucket, key, path, size, size_only):
        head = bucket.head(key)
        if head is None:
            return 'missing'
        remote_size, etag = head
        if remote_size != size or not (size_only or etag_matches(path, etag)):
            return 'differs'
        return 'ok'
