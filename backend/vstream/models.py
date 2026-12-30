"""VStream tables (docs/VSTREAM_VIDEO.md). KEEP FOREVER (Supervisor 24 Dec 15:44, design 6.2/11): nothing in the code
base deletes a row of these tables: no purge, no TTL, no cascade from a lecture or a user (every foreign key is
SET_NULL, never CASCADE), `delete()` and `QuerySet.delete()` raise `KeptForever`. A cleanup needs the Supervisor AND the
owner and is then a hand-written migration or shell session, not a code path."""
from django.conf import settings
from django.db import models

UPLOADING, PROCESSING, READY, FAILED, ABANDONED, DELETED = (
    'UPLOADING', 'PROCESSING', 'READY', 'FAILED', 'ABANDONED', 'DELETED')
STATUS_CHOICES = [(UPLOADING, 'قيد الرفع'), (PROCESSING, 'قيد المعالجة'), (READY, 'جاهز'), (FAILED, 'فشل'),
                  (ABANDONED, 'متروك'), (DELETED, 'محذوف')]
NON_FINAL = (UPLOADING, PROCESSING)    # the reconcile task polls these

RESULT_APPLIED, RESULT_DUPLICATE, RESULT_IGNORED, RESULT_REJECTED = 'applied', 'duplicate', 'ignored', 'rejected'
RESULT_CHOICES = [(RESULT_APPLIED, 'applied'), (RESULT_DUPLICATE, 'duplicate'), (RESULT_IGNORED, 'ignored'),
                  (RESULT_REJECTED, 'rejected')]


class KeptForever(Exception):
    """Raised by any attempt to delete a VStream row. These rows are history (usage, webhooks, grants, videos)."""


class KeepQuerySet(models.QuerySet):
    def delete(self):
        raise KeptForever(f'{self.model.__name__} rows are kept forever (docs/VSTREAM_VIDEO.md)')

    delete.queryset_only = True


class KeepForever(models.Model):
    objects = KeepQuerySet.as_manager()

    class Meta:
        abstract = True

    def delete(self, *args, **kwargs):
        raise KeptForever(f'{type(self).__name__} rows are kept forever (docs/VSTREAM_VIDEO.md)')


class VStreamVideo(KeepForever):
    uuid = models.CharField(max_length=36, unique=True)
    library_uuid = models.CharField(max_length=36, blank=True, default='')
    title = models.CharField(max_length=255, blank=True, default='')
    status = models.CharField(max_length=12, choices=STATUS_CHOICES, default=UPLOADING)
    pipeline_stage = models.CharField(max_length=20, blank=True, default='')
    progress = models.PositiveSmallIntegerField(default=0)
    failed_reason = models.TextField(blank=True, default='')
    duration_seconds = models.PositiveIntegerField(null=True, blank=True)
    size_bytes = models.BigIntegerField(null=True, blank=True)
    renditions = models.JSONField(default=list, blank=True)
    thumbnail_url = models.URLField(max_length=500, blank=True, default='')
    drm_scheme = models.CharField(max_length=30, blank=True, default='')
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL,
                                   related_name='+')
    # PR-V4: the lecture this upload is FOR. A plain id, not a foreign key (nothing may cascade into these rows); the
    # lecture takes the video only once it is READY (vstream.upload.attach_ready), so an abandoned upload never
    # replaces a working video.
    target_lecture_id = models.BigIntegerField(null=True, blank=True, db_index=True)
    original_filename = models.CharField(max_length=255, blank=True, default='', db_default='')
    # when the lecture took this video: it happens once, a later event never takes back a lecture staff changed since
    attached_at = models.DateTimeField(null=True, blank=True)
    # tries to put the READY video on its lecture that failed, and when the next one is due (null after the last:
    # vstream.services.ATTACH_GAPS); from then on staff try again by hand. `attach_over`: a digest of the video the lecture
    # had when this one became READY (vstream.upload.video_digest; '' = unknown): a late try must not undo a staff change
    attach_failures = models.PositiveSmallIntegerField(default=0, db_default=0)
    attach_retry_at = models.DateTimeField(null=True, blank=True)
    attach_over = models.CharField(max_length=64, blank=True, default='', db_default='')
    created_at = models.DateTimeField(auto_now_add=True)
    ready_at = models.DateTimeField(null=True, blank=True)
    last_event_at = models.DateTimeField(null=True, blank=True)
    last_synced_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ['-created_at', '-id']
        indexes = [models.Index(fields=['status', 'last_synced_at'], name='vstream_video_status_sync')]

    def __str__(self):
        return f'{self.title or self.uuid} [{self.status}]'


class VStreamWebhookEvent(KeepForever):
    """One signed delivery, stored by its unique `evt_*` id (replay-safe). No foreign key: an event for a video we
    do not know is kept too."""
    event_id = models.CharField(max_length=100, unique=True)
    event = models.CharField(max_length=60, blank=True, default='')
    video_uuid = models.CharField(max_length=36, blank=True, default='', db_index=True)
    library_uuid = models.CharField(max_length=36, blank=True, default='')
    created_at_remote = models.DateTimeField(null=True, blank=True)
    received_at = models.DateTimeField(auto_now_add=True)
    payload = models.JSONField(default=dict, blank=True)
    result = models.CharField(max_length=10, choices=RESULT_CHOICES, default=RESULT_APPLIED)

    class Meta:
        ordering = ['-received_at', '-id']

    def __str__(self):
        return f'{self.event_id} {self.event} {self.result}'


class VStreamPlaybackGrant(KeepForever):
    """Who asked to play which video, when (no token text). Append-only. `user` / `lecture` are SET_NULL so deleting
    either never drops the row; `user_ref` / `lecture_ref` keep their ids for the audit trail."""
    user = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL,
                             related_name='+')
    lecture = models.ForeignKey('courses.Lecture', null=True, blank=True, on_delete=models.SET_NULL, related_name='+')
    user_ref = models.BigIntegerField(null=True, blank=True)
    lecture_ref = models.BigIntegerField(null=True, blank=True)
    video_uuid = models.CharField(max_length=36)
    issued_at = models.DateTimeField()
    expires_at = models.DateTimeField()

    class Meta:
        ordering = ['-issued_at', '-id']
        indexes = [models.Index(fields=['user', 'issued_at'], name='vstream_grant_user_issued')]


class VStreamUsageSnapshot(KeepForever):
    """One row per library and UTC day (idempotent upsert by the reconcile task); never purged, no TTL."""
    library_uuid = models.CharField(max_length=36)
    date = models.DateField()
    storage_bytes = models.BigIntegerField(default=0)
    bandwidth_bytes_day = models.BigIntegerField(default=0)
    views_day = models.PositiveIntegerField(default=0)
    play_seconds_total = models.BigIntegerField(default=0)
    videos_count = models.PositiveIntegerField(default=0)
    raw_json = models.JSONField(default=dict, blank=True)
    fetched_at = models.DateTimeField()

    class Meta:
        ordering = ['-date']
        constraints = [models.UniqueConstraint(fields=['library_uuid', 'date'], name='vstream_usage_lib_date_uniq')]
