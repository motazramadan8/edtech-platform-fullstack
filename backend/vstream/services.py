"""One state machine for VStream videos, shared by the webhook and the reconcile task (design 6.2, 6.3).

UPLOADING -> PROCESSING -> READY | FAILED, monotonic: READY is never downgraded (only `video.deleted` ends it),
DELETED is final, FAILED may become READY (a reprocess succeeded) but goes back to PROCESSING only on authoritative
information (a status poll) or a strictly newer event. Nothing here deletes a row."""
import datetime as dt
import logging

from django.db import IntegrityError, transaction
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


def _attach(video):
    """READY -> the lecture this upload was for takes the video (vstream.upload.attach_ready). Never raises into the
    webhook or the reconcile run: a failure is logged and the next poll or event retries (attach is idempotent)."""
    if video is None or video.status != READY:
        return
    try:
        from . import upload
        upload.attach_ready(video)
    except Exception:   # noqa: BLE001 - a lecture problem must not turn a delivery into a 500 (VStream would retry)
        logger.exception('vstream: attaching a ready video to its lecture failed')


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
    _attach(video)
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
        _attach(video)
    return result, video


def reconcile(client, *, now=None, limit=500):
    """Poll `get_status` for non-final videos older than 2 minutes and apply it; mark UPLOADING videos older than 24 h
    ABANDONED (row kept). One failing call (404 = gone, a transient error) never stops the others. Returns counts."""
    from . import client as vc
    now = now or timezone.now()
    counts = {'polled': 0, 'updated': 0, 'abandoned': 0, 'deleted': 0, 'errors': 0}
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
