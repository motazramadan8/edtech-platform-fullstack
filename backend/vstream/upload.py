"""Staff upload to VStream (design 7, PR-V4): validate, open a TUS session, attach on READY, reprocess, remove.

Rules, all from the Supervisor's answers (24 Dec 15:44): mp4 / mov / mkv / webm, up to 4 GB; the storage warning is a
setting that is OFF by default (the quota is not in the panel yet); one lecture per video; Basic DRM comes from the
library, never chosen here. The library key stays on the server: nothing here returns it, and the ticket carries only
the four fields the browser needs. No row is ever deleted (models.KeepForever): "delete" marks the row DELETED."""
import datetime as dt
import hashlib
import logging
import re
from dataclasses import dataclass

from django.conf import settings
from django.db import transaction
from django.utils import timezone

from accounts.security_log import log_event

from . import client as vc
from .models import ABANDONED, DELETED, FAILED, NON_FINAL, PROCESSING, READY, UPLOADING, VStreamVideo, VStreamUsageSnapshot

logger = logging.getLogger(__name__)

ALLOWED_EXTENSIONS = ('mp4', 'mov', 'mkv', 'webm')
MAX_SIZE_BYTES = 4 * 1024 ** 3          # 4 GB (Supervisor answer); the browser sends 10 MiB chunks, so this is a cap, not a buffer
MAX_FILENAME = 255
SESSION_LIFETIME = dt.timedelta(hours=24)   # how long we keep an UPLOADING row open (services.ABANDON_AFTER); VStream's own expiry is unknown
STATUS_POLL_AFTER = dt.timedelta(seconds=30)
ATTACH_LATE = dt.timedelta(minutes=2)       # a READY video not on its lecture this long after it was due: say so
_SHA256 = re.compile(r'^[0-9a-fA-F]{64}$')
_BAD_NAME = re.compile(r'[\x00-\x1f\x7f/\\]')


class UploadError(Exception):
    """A refusal with a machine code (the dashboard maps it to a message) and the HTTP status to answer."""

    def __init__(self, code, detail, http=400, **extra):
        super().__init__(detail)
        self.code, self.detail, self.http, self.extra = code, detail, http, extra


class LectureChanged(Exception):
    """Staff changed or removed the lecture's video after this one became ready: a late try must not undo that by itself."""


class LectureUnknown(Exception):
    """What the lecture played when this video became ready was not recorded: a late try could undo a staff change."""


def video_digest(lecture):
    """What the lecture plays, as a digest to compare later: only the fields that choose the video, so a new title or
    a finished transcode changes nothing."""
    parts = (lecture.video_source, lecture.vstream_video_id or '', lecture.video_url or '',
             (lecture.video_file.name if lecture.video_file else '') or '')
    return hashlib.sha256('\n'.join(map(str, parts)).encode()).hexdigest()


def digest_of(lecture_id):
    from courses.models import Lecture
    lecture = Lecture.objects.filter(pk=lecture_id).first() if lecture_id else None
    return video_digest(lecture) if lecture else ''


@dataclass
class Checked:
    filename: str
    size_bytes: int
    sha256: str | None


def validate_request(filename, size_bytes, sha256=None):
    """The validation matrix. `size_bytes` must be a real integer (a bool or a float is refused)."""
    name = filename if isinstance(filename, str) else ''
    name = name.strip()
    if not name:
        raise UploadError('filename_required', 'اسم الملف مطلوب.')
    if len(name) > MAX_FILENAME or _BAD_NAME.search(name):
        raise UploadError('filename_invalid', 'اسم الملف غير صالح. غيّر اسمه وجرّب تاني.')
    ext = name.rsplit('.', 1)[-1].lower() if '.' in name else ''
    if ext not in ALLOWED_EXTENSIONS:
        raise UploadError('extension_not_allowed', 'نوع الملف غير مدعوم. المسموح: MP4 أو MOV أو MKV أو WEBM.')
    if type(size_bytes) is not int or size_bytes <= 0:
        raise UploadError('size_invalid', 'حجم الملف غير صالح.')
    if size_bytes > MAX_SIZE_BYTES:
        raise UploadError('too_large', 'الملف أكبر من الحد المسموح (4 جيجابايت).', http=413)
    digest = None
    if sha256 not in (None, ''):
        if not isinstance(sha256, str) or not _SHA256.match(sha256):
            raise UploadError('checksum_invalid', 'بصمة الملف (sha256) غير صالحة.')
        digest = sha256.lower()
    return Checked(name, size_bytes, digest)


def storage_warning():
    """None, or {used_bytes, quota_bytes, percent} when the latest usage snapshot is at or above the warn threshold.
    Both settings are OFF (0) by default: the client's quota is not in the VStream panel yet."""
    cfg = getattr(settings, 'VSTREAM', {}) or {}
    quota, pct = int(cfg.get('STORAGE_QUOTA_BYTES') or 0), int(cfg.get('STORAGE_WARN_PERCENT') or 0)
    if quota <= 0 or pct <= 0:
        return None
    row = VStreamUsageSnapshot.objects.order_by('-date').first()
    if row is None or row.storage_bytes * 100 < quota * pct:
        return None
    return {'used_bytes': row.storage_bytes, 'quota_bytes': quota, 'percent': round(row.storage_bytes * 100 / quota)}


def _client(client=None):
    if client is not None:
        return client
    from . import factory
    got = factory.get_client()
    if got is None:
        raise UploadError('not_configured', 'VStream غير مُعدّ على هذا الخادم. كلّم الدعم الفني.', http=503)
    return got


def _remote_failure(exc):
    """Map a client error to a refusal. Never leaks the client's text (it could carry a url)."""
    if isinstance(exc, vc.KeyRejected):
        return UploadError('key_rejected', 'VStream رفض مفتاح المكتبة. كلّم الدعم الفني.', http=502)
    if isinstance(exc, vc.RateLimited):
        return UploadError('rate_limited', 'الطلبات كتير دلوقتي. استنى شوية وجرّب تاني.', http=429,
                           retry_after=getattr(exc, 'retry_after', 60))
    if isinstance(exc, vc.NotFound):
        return UploadError('video_gone', 'الفيديو مش موجود على VStream.', http=404)
    if isinstance(exc, vc.Rejected):
        return UploadError('rejected', 'VStream رفض الطلب. راجع الملف وجرّب تاني.', http=400)
    return UploadError('unavailable', 'VStream مش متاح دلوقتي. جرّب بعد شوية.', http=503)


def _expires(session, now):
    raw = session.get('expires_at') or session.get('expires') if isinstance(session, dict) else None
    from .services import _ts
    return _ts(raw) or now + SESSION_LIFETIME


def create_session(lecture, user, filename, size_bytes, sha256=None, *, client=None, now=None):
    """Validate, open the TUS session at VStream and store an UPLOADING row for `lecture`. Returns (video, session)
    where `session` is the raw client answer: the CALLER builds the ticket from it (VStreamVideoStorage.begin_upload)."""
    now = now or timezone.now()
    checked = validate_request(filename, size_bytes, sha256)
    client = _client(client)
    busy = VStreamVideo.objects.filter(target_lecture_id=lecture.pk, status=PROCESSING).first()
    if busy is not None:
        raise UploadError('processing', 'في فيديو بيتعالج للمحاضرة دي. استنى لما يخلص.', http=409)
    try:
        session = client.create_upload_session(
            title=lecture.title[:200], original_filename=checked.filename, size_bytes=checked.size_bytes,
            checksum_sha256=checked.sha256)
    except vc.VStreamError as exc:
        raise _remote_failure(exc) from None
    video_uuid = str(((session.get('video') or {}).get('uuid')) or '') if isinstance(session, dict) else ''
    tus_url = session.get('tus_upload_url') if isinstance(session, dict) else None
    if not tus_url:   # their answer's field names are not documented: say which names came, never the values
        logger.warning('vstream upload session: no tus_upload_url (fields: %s)',
                       sorted(session) if isinstance(session, dict) else type(session).__name__)
    if not video_uuid or not isinstance(tus_url, str) or not tus_url:
        logger.warning('vstream: upload session answer had no video or tus url')
        raise UploadError('unavailable', 'VStream مش متاح دلوقتي. جرّب بعد شوية.', http=503)
    with transaction.atomic():
        # an earlier, unfinished upload for this lecture is replaced by this one: kept as ABANDONED, never deleted
        VStreamVideo.objects.filter(target_lecture_id=lecture.pk, status=UPLOADING).update(status=ABANDONED)
        video = VStreamVideo.objects.create(
            uuid=video_uuid, library_uuid=getattr(client, 'library_uuid', '') or '', title=lecture.title[:255],
            status=UPLOADING, size_bytes=checked.size_bytes, created_by=user, target_lecture_id=lecture.pk,
            original_filename=checked.filename[:255], last_synced_at=now)
    log_event('vstream_upload_session', user=user, lecture=lecture.pk, video=video.pk, size=checked.size_bytes)
    session = dict(session)
    session['_expires'] = _expires(session, now)
    return video, session


def latest_for(lecture):
    """What the studio shows for a lecture: its latest upload, or the video it plays when that one was removed; None when
    there is neither. `playing` is the uuid the lecture plays now: a failed or unfinished replacement is not it."""
    playing = lecture.vstream_video if lecture.video_source == 'VSTREAM' else None
    v = VStreamVideo.objects.filter(target_lecture_id=lecture.pk).order_by('-pk').first()
    if v is None or v.status == DELETED:
        v = playing
    return v and {'uuid': v.uuid, 'status': v.status, 'progress': v.progress, 'failed_reason': v.failed_reason,
                  'playing': playing.uuid if playing else None, 'attach': attach_state(v)}


def attach_state(video, *, now=None):
    """None, or why a READY video is not on its lecture: 'retrying' (a try is queued and not overdue) or 'failed' (nothing
    is promised: the tries are used up, overdue or were never made). Only meaningful for the lecture's latest upload."""
    if video.status != READY or not video.target_lecture_id or video.attached_at is not None:
        return None
    late = (now or timezone.now()) - ATTACH_LATE
    if video.attach_failures:
        return 'retrying' if video.attach_retry_at and video.attach_retry_at > late else 'failed'
    return 'failed' if video.ready_at and video.ready_at <= late else None


def attach_ready(video, *, retry=False):
    """READY video -> its lecture takes it (source VSTREAM, length from the video), ONCE per upload: after that staff may
    have chosen another video, and a repeated event must not undo it. Only the
    lecture's latest upload counts: an older one stays out even after the newer one failed or was deleted. A missing lecture or a video that is not READY changes nothing.
    `retry`: an automatic try some time after READY; it raises when the lecture's video is not (known to be) the one it
    had then.
    The lecture's earlier upload/HLS is cleared like any source change (the Library form does the same)."""
    if video is None or video.status != READY or not video.target_lecture_id:
        return None
    from courses.models import Lecture
    from courses.tasks import clear_hls, minutes_for
    with transaction.atomic():
        lecture = Lecture.objects.select_for_update().filter(pk=video.target_lecture_id).first()
        if lecture is None:
            return None
        if lecture.vstream_video_id == video.pk and lecture.video_source == 'VSTREAM':
            if video.duration_seconds and lecture.duration_seconds != video.duration_seconds:   # details came after the first READY
                lecture.duration_seconds = video.duration_seconds
                lecture.duration = minutes_for(video.duration_seconds)
                lecture.save(update_fields=['duration_seconds', 'duration', 'updated_at'])
            return lecture
        newer = VStreamVideo.objects.filter(target_lecture_id=lecture.pk, pk__gt=video.pk)   # deleted ones included
        if newer.exists():
            return None
        if retry and video.attached_at is None and video_digest(lecture) != video.attach_over:
            raise LectureChanged() if video.attach_over else LectureUnknown()
        # claimed in the database: two deliveries at once attach it one time, and never one removed meanwhile
        if not VStreamVideo.objects.filter(pk=video.pk, status=READY, attached_at__isnull=True) \
                .update(attached_at=timezone.now()):
            return None
        lecture.video_source = 'VSTREAM'
        lecture.vstream_video = video
        lecture.video_url, lecture.video_provider, lecture.external_video_id = '', '', ''
        lecture.video_file = None
        lecture.metadata_status = 'READY'
        if video.duration_seconds:
            lecture.duration_seconds = video.duration_seconds
            lecture.duration = minutes_for(video.duration_seconds)
        lecture.save()
    try:
        clear_hls(lecture)
    except Exception:   # noqa: BLE001 - the lecture has its new video already: only old files stay behind
        logger.exception('vstream: old renditions of lecture %s were not removed', lecture.pk)
    log_event('vstream_attached', lecture=lecture.pk, video=video.pk)
    return lecture


def refresh(video, client=None, *, now=None, force=False):
    """The status route's fallback (design 7.7): when the row was not synced for 30 s and is not final, read the truth
    from VStream once and apply it through the shared state machine. Errors are swallowed: the row's own data answers."""
    now = now or timezone.now()
    if video.status not in NON_FINAL and not force:
        return video
    if video.last_synced_at and now - video.last_synced_at < STATUS_POLL_AFTER and not force:
        return video
    from . import factory, services
    client = client or factory.get_client()
    if client is None:
        return video
    try:
        remote = client.get_status(video.uuid)
    except vc.NotFound:
        return services.apply_status(video.uuid, 'deleted', now=now) or video
    except vc.VStreamError:
        return video
    updated = services.apply_status(video.uuid, remote.get('status'), remote, now=now) or video
    if updated.status == READY and not updated.duration_seconds:
        try:
            updated = services.apply_status(video.uuid, 'active', client.get_video(video.uuid), now=now) or updated
        except vc.VStreamError:
            pass
    return updated


def reprocess(video, user, *, client=None, now=None):
    """The studio's "try again". A FAILED video: ask VStream to reprocess it; the row goes back to PROCESSING
    (authoritative, from the staff action). A READY one its lecture did not take: put it there now, VStream is not asked."""
    if attach_state(video):
        try:
            taken = attach_ready(video)
        except Exception:   # noqa: BLE001 - any cause: staff get a plain refusal, the log gets the cause
            logger.exception('vstream: putting video %s on its lecture failed again (staff)', video.pk)
            raise UploadError('attach_failed', 'الفيديو جاهز بس ماقدرناش نحطه على المحاضرة. كلّم الدعم الفني.', http=503) from None
        if taken is None:
            raise UploadError('not_failed', 'إعادة المعالجة متاحة للفيديو اللي فشلت معالجته بس.', http=409)
        log_event('vstream_attach_retry', user=user, lecture=taken.pk, video=video.pk)
        video.refresh_from_db()
        return video
    if video.status != FAILED:
        raise UploadError('not_failed', 'إعادة المعالجة متاحة للفيديو اللي فشلت معالجته بس.', http=409)
    client = _client(client)
    try:
        client.reprocess_video(video.uuid)
    except vc.VStreamError as exc:
        raise _remote_failure(exc) from None
    now = now or timezone.now()
    VStreamVideo.objects.filter(pk=video.pk, status=FAILED).update(status=PROCESSING, progress=0, failed_reason='',
                                                                   last_synced_at=now)
    video.refresh_from_db()
    log_event('vstream_reprocess', user=user, video=video.pk)
    return video


def remove(video, user, *, remote=False, client=None, now=None):
    """Staff delete: detach the video from its lectures and mark the row DELETED (kept). The VStream copy is deleted
    only when the staff member confirmed it a second time (`remote=True`). If VStream refuses, nothing changes here."""
    if remote:
        client = _client(client)
        try:
            client.delete_video(video.uuid)
        except vc.NotFound:
            pass
        except vc.VStreamError as exc:
            raise _remote_failure(exc) from None
    from courses.models import Lecture
    with transaction.atomic():
        detached = list(Lecture.objects.filter(vstream_video=video).values_list('pk', flat=True))
        # a lecture that plays something else by now only loses the link
        Lecture.objects.filter(vstream_video=video, video_source='VSTREAM').update(video_source='NONE', metadata_status='NA')
        Lecture.objects.filter(vstream_video=video).update(vstream_video=None)
        VStreamVideo.objects.filter(pk=video.pk).update(status=DELETED, last_synced_at=now or timezone.now())
    video.refresh_from_db()
    log_event('vstream_removed', user=user, video=video.pk, remote=bool(remote), lectures=len(detached))
    return video
