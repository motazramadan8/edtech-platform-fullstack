"""One state machine for VStream videos, shared by the webhook and the reconcile task (design 6.2, 6.3).

UPLOADING -> PROCESSING -> READY | FAILED, monotonic: READY is never downgraded (only `video.deleted` ends it),
DELETED is final, FAILED may become READY (a reprocess succeeded) but goes back to PROCESSING only on authoritative
information (a status poll) or a strictly newer event. Nothing here deletes a row."""
import datetime as dt
import logging

from django.db import IntegrityError, transaction
from django.db.models import Exists, OuterRef, Q
from django.utils import timezone

from .models import (
    ABANDONED, DELETED, FAILED, NON_FINAL, PROCESSING, READY, RESULT_APPLIED, RESULT_DUPLICATE, RESULT_IGNORED,
    RESULT_REJECTED, UPLOADING, VStreamUsageSnapshot, VStreamVideo, VStreamWebhookEvent,
)

logger = logging.getLogger(__name__)

# VStream's own `status` words (status endpoint / video object) -> ours.
REMOTE_STATUS = {'uploading': UPLOADING, 'uploaded': PROCESSING, 'queued': PROCESSING, 'processing': PROCESSING,
                 'active': READY, 'ready': READY, 'failed': FAILED, 'deleted': DELETED}
# Webhook event -> the status it announces (security.event and unknown events change nothing).
EVENT_STATUS = {'video.uploaded': PROCESSING, 'video.ready': READY, 'video.failed': FAILED, 'video.deleted': DELETED}
ABANDON_AFTER = dt.timedelta(hours=24)
MIN_AGE_FOR_POLL = dt.timedelta(minutes=2)
# Waits between the tries to put a READY video on its lecture. Each stays under the broker's one hour visibility timeout.
ATTACH_GAPS = tuple(dt.timedelta(minutes=m) for m in (1, 5, 15, 30))
MAX_ATTACH_TRIES = len(ATTACH_GAPS) + 1
EARLY = dt.timedelta(seconds=5)      # a queued try may run a moment before its time (clocks, rounding)


def _ts(value):
    """A unix time or ISO string -> aware datetime, else None."""
    if value in (None, ''):
        return None
    try:
        if isinstance(value, (int, float)):
            return dt.datetime.fromtimestamp(value, dt.timezone.utc)
        parsed = dt.datetime.fromisoformat(str(value).replace('Z', '+00:00'))
        return parsed if timezone.is_aware(parsed) else timezone.make_aware(parsed, dt.timezone.utc)
    except (ValueError, OverflowError, OSError):
        return None


def _allowed(video, new, *, at, authoritative):
    cur = video.status
    if cur == DELETED:
        return False
    if new == DELETED:
        return True
    if cur == READY:
        return False                       # never downgraded
    if new == READY:
        return True
    if cur == ABANDONED:
        return new != ABANDONED
    if cur == FAILED:
        if new == FAILED:
            return True
        return authoritative or (at is not None and video.last_event_at is not None and at > video.last_event_at)
    if cur == PROCESSING:
        return new in (PROCESSING, FAILED)
    return new in (UPLOADING, PROCESSING, FAILED)      # cur == UPLOADING


def _fill(video, data):
    """Copy the descriptive fields a payload carries (only those present)."""
    if not isinstance(data, dict):
        return
    title = data.get('title')
    if isinstance(title, str) and title:
        video.title = title[:255]
    duration = data.get('duration_seconds')
    if isinstance(duration, (int, float)) and duration >= 0:
        video.duration_seconds = int(duration)
    size = data.get('size_bytes')
    if isinstance(size, int) and size >= 0:
        video.size_bytes = size
    if isinstance(data.get('renditions'), list):
        video.renditions = data['renditions']
    thumb = data.get('thumbnail_url')
    if isinstance(thumb, str):
        video.thumbnail_url = thumb[:500]
    stage = data.get('pipeline_stage') or data.get('stage')
    if isinstance(stage, str):
        video.pipeline_stage = stage[:20]
    progress = data.get('progress')
    if isinstance(progress, (int, float)):
        video.progress = max(0, min(100, int(progress)))


def _transition(video, new, data, *, at, authoritative, now):
    """Apply status `new` and the payload's fields to a LOCKED row. Returns True when the status or a field changed."""
    before = (video.status, video.title, video.duration_seconds, video.progress, video.failed_reason)
    if _allowed(video, new, at=at, authoritative=authoritative):
        video.status = new
        if new == READY:
            video.progress = 100
            video.failed_reason = ''
            video.ready_at = video.ready_at or now
            from . import upload
            video.attach_over = upload.digest_of(video.target_lecture_id)
        elif new == FAILED:
            reason = (data or {}).get('failed_reason') or (data or {}).get('reason')
            if isinstance(reason, str) and reason:
                video.failed_reason = reason[:2000]
        _fill(video, data)
    elif video.status != DELETED and new in (video.status,):
        _fill(video, data)
    if at is not None and (video.last_event_at is None or at > video.last_event_at):
        video.last_event_at = at
    changed = before != (video.status, video.title, video.duration_seconds, video.progress, video.failed_reason)
    return changed


def _attach(video, *, now, retry=False):
    """READY -> the lecture this upload was for takes the video (vstream.upload.attach_ready). Never raises into the
    webhook or the reconcile run (VStream would send the event again and again). A failure is counted on the row and
    tried again after each of ATTACH_GAPS; after the last one it is an error in the log (Sentry) and staff see it."""
    if video is None or video.status != READY:
        return
    if video.attached_at is None and video.attach_failures \
            and not (video.attach_retry_at and video.attach_retry_at <= now + EARLY):
        return                    # used up (staff decide), or a message of an earlier try: the next one has its own
    from . import upload
    try:
        upload.attach_ready(video, retry=retry or video.attach_failures > 0)
    except Exception as exc:   # noqa: BLE001 - a lecture problem must not turn a delivery into a 500
        try:
            _attach_failed(video, exc, now=now)
        except Exception:   # noqa: BLE001 - the failure could not even be counted (the database is away)
            logger.exception('vstream: a failed attach could not be recorded (video %s)', video.pk)


def _attach_failed(video, exc, *, now):
    from . import upload
    failures = video.attach_failures + 1
    by_staff = isinstance(exc, upload.LectureChanged)
    if by_staff or isinstance(exc, upload.LectureUnknown):    # trying again by itself will not help
        failures = max(failures, MAX_ATTACH_TRIES)
    retry_at = now + ATTACH_GAPS[failures - 1] if failures < MAX_ATTACH_TRIES else None
    # counted in the database: of two runs that failed at once one counts, queues the next try and alerts
    if not VStreamVideo.objects.filter(pk=video.pk, status=READY, attached_at__isnull=True,
                                       attach_failures=video.attach_failures) \
            .update(attach_failures=failures, attach_retry_at=retry_at):
        if video.attached_at is not None:
            logger.error('vstream: updating the lecture of video %s failed', video.pk, exc_info=exc)
        return
    if by_staff:
        logger.warning('vstream: video %s was not put on lecture %s: staff changed its video since',
                       video.pk, video.target_lecture_id)
    elif retry_at is None:
        logger.error('vstream: video %s is ready but could not be put on lecture %s, no more tries', video.pk,
                     video.target_lecture_id, exc_info=exc)
    else:
        logger.warning('vstream: putting video %s on lecture %s failed (try %s), next try at %s', video.pk,
                       video.target_lecture_id, failures, retry_at.isoformat(), exc_info=exc)
        # robust: with no broker the failure is logged as an error, and the worker resumes once it has one again
        transaction.on_commit(lambda: _queue(video.pk, retry_at), robust=True)


def _queue(video_id, at):
    from .tasks import retry_attach as task
    task.apply_async(args=[video_id], eta=at)


def retry_attach(video, *, now=None):
    _attach(video, now=now or timezone.now(), retry=True)


def unattached():
    """READY videos whose lecture did not take them and that are still to be tried: a try is planned, or none was
    recorded (the process died in between). Not those a newer upload replaced or whose lecture is gone."""
    from courses.models import Lecture
    newer = VStreamVideo.objects.filter(target_lecture_id=OuterRef('target_lecture_id'), pk__gt=OuterRef('pk'))
    return (VStreamVideo.objects.filter(status=READY, attached_at__isnull=True, ready_at__isnull=False)
            .filter(Q(attach_retry_at__isnull=False) | Q(attach_failures=0))
            .filter(Exists(Lecture.objects.filter(pk=OuterRef('target_lecture_id'))), ~Exists(newer))
            .order_by('id'))


def resume_attach_retries(*, now=None):
    """The rows are the truth, the queue is not (Redis keeps nothing over a restart): try what is due, queue the rest
    again. Queueing a try twice is harmless (_attach_failed counts it once)."""
    now = now or timezone.now()
    for video in list(unattached()):
        due = video.attach_retry_at or video.ready_at + MIN_AGE_FOR_POLL
        if due <= now:
            retry_attach(video, now=now)
        else:
            _queue(video.pk, due)


def apply_status(video_uuid, remote_status, data=None, *, now=None):
    """Apply a polled status (`get_status`) to the local row: the reconcile path and the webhook share `_transition`.
    `remote_status` is VStream's word ('active', 'processing', ...). Returns the row, or None when unknown/unmapped."""
    new = REMOTE_STATUS.get(str(remote_status or '').lower())
    now = now or timezone.now()
    if new is None:
        logger.warning('vstream: unmapped remote status %r for a video', remote_status)
        return None
    with transaction.atomic():
        video = VStreamVideo.objects.select_for_update().filter(uuid=video_uuid).first()
        if video is None:
            return None
        _transition(video, new, data or {}, at=None, authoritative=True, now=now)
        video.last_synced_at = now
        video.save()
    _attach(video, now=now)
    return video


def apply_event(body, *, expected_library, now=None):
    """Store and apply one VERIFIED webhook body (a dict). Returns (result, video_or_None). Idempotent by `id`:
    a repeated id is a no-op ('duplicate'). Events of another library or without an id are 'rejected' / 'ignored'.
    The caller has already checked the signature; nothing here trusts the body for anything but its own video."""
    now = now or timezone.now()
    event_id = str(body.get('id') or '')[:100]
    event = str(body.get('event') or '')[:60]
    data = body.get('data') if isinstance(body.get('data'), dict) else {}
    video_uuid = str(data.get('video_uuid') or '')[:36]
    library = str(body.get('library_uuid') or '')[:36]
    if not event_id:
        return RESULT_REJECTED, None            # nothing to dedupe on: refuse, store nothing
    if VStreamWebhookEvent.objects.filter(event_id=event_id).exists():
        if library == expected_library:          # sent again because we died before answering: finish what was left
            retry_attach(VStreamVideo.objects.filter(uuid=video_uuid, status=READY, attached_at__isnull=True).first(), now=now)
        return RESULT_DUPLICATE, None
    result = RESULT_APPLIED
    video = None
    if library != expected_library:
        result = RESULT_REJECTED                 # one library per client: a signed event for another one changes nothing
    else:
        new = EVENT_STATUS.get(event)
        if new is None:
            result = RESULT_IGNORED              # security.event and future events: kept, never change a lecture
        else:
            video = VStreamVideo.objects.filter(uuid=video_uuid).first() if video_uuid else None
            if video is None:
                result = RESULT_IGNORED          # not our video (or never registered here)
    try:
        with transaction.atomic():
            row = VStreamWebhookEvent.objects.create(
                event_id=event_id, event=event, video_uuid=video_uuid, library_uuid=library,
                created_at_remote=_ts(body.get('created_at')), payload=body, result=result)
            if result == RESULT_APPLIED:
                locked = VStreamVideo.objects.select_for_update().get(pk=video.pk)
                _transition(locked, EVENT_STATUS[event], data, at=row.created_at_remote or now, authoritative=False,
                            now=now)
                locked.save()
                video = locked
    except IntegrityError:                       # a concurrent delivery of the same id won the insert
        return RESULT_DUPLICATE, None
    if result == RESULT_APPLIED:
        _attach(video, now=now)
    return result, video


def reconcile(client, *, now=None, limit=500):
    """Poll `get_status` for non-final videos older than 2 minutes and apply it; mark UPLOADING videos older than 24 h
    ABANDONED (row kept). First try again the READY videos whose lecture did not take them. One failing call (404 = gone,
    a transient error) never stops the others. Returns counts."""
    from . import client as vc
    now = now or timezone.now()
    counts = {'polled': 0, 'updated': 0, 'abandoned': 0, 'deleted': 0, 'errors': 0}
    due = Q(attach_retry_at__lte=now) | Q(attach_failures=0, ready_at__lte=now - MIN_AGE_FOR_POLL)
    for video in list(unattached().filter(due)[:limit]):
        retry_attach(video, now=now)
    pending = (VStreamVideo.objects.filter(status__in=NON_FINAL, created_at__lte=now - MIN_AGE_FOR_POLL)
               .order_by('last_synced_at', 'id')[:limit])
    for video in list(pending):
        counts['polled'] += 1
        try:
            remote = client.get_status(video.uuid)
        except vc.NotFound:
            apply_status(video.uuid, 'deleted', now=now)
            counts['deleted'] += 1
            continue
        except vc.RateLimited:
            counts['errors'] += 1
            break                                # back off: the next run continues
        except vc.VStreamError:
            counts['errors'] += 1
            continue
        before = video.status
        updated = apply_status(video.uuid, remote.get('status'), remote, now=now)
        if updated is not None and updated.status != before:
            counts['updated'] += 1
            if updated.status == READY:          # the status answer is thin: read the details once, now it is ready
                try:
                    apply_status(video.uuid, 'active', client.get_video(video.uuid), now=now)
                except vc.VStreamError:
                    counts['errors'] += 1        # the next run does not retry (final); the video endpoint stays open
    stale = VStreamVideo.objects.filter(status=UPLOADING, created_at__lte=now - ABANDON_AFTER)
    for video in list(stale):
        if VStreamVideo.objects.filter(pk=video.pk, status=UPLOADING).update(status=ABANDONED):
            counts['abandoned'] += 1
    return counts


def snapshot_usage(client, *, today=None, now=None):
    """Write usage rows from `client.analytics()`: the trend's days (idempotent upsert by library + date: backfills
    missing days, refreshes the existing ones) and today's totals. Never deletes. Returns the number of rows written."""
    now = now or timezone.now()
    today = today or now.astimezone(dt.timezone.utc).date()
    data = client.analytics() or {}
    library = getattr(client, 'library_uuid', '') or ''
    totals = {
        'storage_bytes': int(data.get('storage_bytes') or 0),
        'play_seconds_total': int(data.get('play_duration_seconds') or 0),
        'videos_count': VStreamVideo.objects.exclude(status=DELETED).count(),
    }
    days = {}
    for item in data.get('bandwidth_trend_daily') or []:
        try:
            day = dt.date.fromisoformat(str(item.get('date'))[:10])
        except ValueError:
            continue
        days[day] = (int(item.get('bandwidth_bytes') or 0), int(item.get('views') or 0))
    written = 0
    for day, (bandwidth, views) in days.items():
        # a trend day: its traffic; the totals (storage, play time, count) belong to "now", so only today's row takes them
        defaults = {'bandwidth_bytes_day': bandwidth, 'views_day': views, 'fetched_at': now}
        if day == today:
            defaults.update(totals, raw_json=data)
        row, created = VStreamUsageSnapshot.objects.get_or_create(
            library_uuid=library, date=day, defaults={**totals_zero(), **defaults})
        if not created:
            for key, value in defaults.items():
                setattr(row, key, value)
            row.save()
        written += 1
    if today not in days:                         # the trend has no row for today yet: record the totals alone
        row, created = VStreamUsageSnapshot.objects.get_or_create(
            library_uuid=library, date=today, defaults={**totals_zero(), **totals, 'raw_json': data, 'fetched_at': now})
        if not created:
            for key, value in {**totals, 'raw_json': data, 'fetched_at': now}.items():
                setattr(row, key, value)
            row.save()
        written += 1
    return written


def totals_zero():
    return {'storage_bytes': 0, 'play_seconds_total': 0, 'videos_count': 0}
