"""Background tasks (Celery). Expensive work never runs in save() or the request cycle."""
import json
import logging
import shutil
import subprocess
import tempfile

from celery import shared_task

logger = logging.getLogger(__name__)


def minutes_for(seconds):
    """The lecture's whole minutes (Lecture.duration) for a real length in seconds: rounded, at least 1."""
    return max(1, int(round(float(seconds) / 60)))


def _probe(path):
    ffprobe = shutil.which('ffprobe')
    if not ffprobe:
        logger.warning('ffprobe not installed: video length unknown for %s (install ffmpeg on the worker, then run '
                       'manage.py backfill_media_metadata)', path)
        return None
    out = subprocess.run(
        [ffprobe, '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', path],
        capture_output=True, timeout=120, check=True,
    )
    return json.loads(out.stdout or b'{}')


@shared_task(bind=True, max_retries=3, default_retry_delay=60)
def extract_video_metadata(self, lecture_id):
    from courses.models import Lecture
    lecture = Lecture.objects.filter(pk=lecture_id).first()
    if lecture is None or lecture.video_source != 'UPLOAD' or not lecture.video_file:
        return
    try:
        size = lecture.video_file.size
        info = None
        # Stream the object to a temp file (works for local and S3 storage).
        with tempfile.NamedTemporaryFile(suffix='.video') as tmp:
            with lecture.video_file.open('rb') as src:
                shutil.copyfileobj(src, tmp, length=4 * 1024 * 1024)
            tmp.flush()
            info = _probe(tmp.name)
        fields = {'video_size_bytes': size, 'metadata_status': 'READY'}
        if info:
            duration = float(info.get('format', {}).get('duration') or 0)
            video = next((s for s in info.get('streams', []) if s.get('codec_type') == 'video'), {})
            fields.update(duration_seconds=int(round(duration)) or None,
                          video_width=video.get('width'), video_height=video.get('height'))
            if duration:
                # the real length always wins over a hand-typed estimate (design audit finding #1)
                fields['duration'] = minutes_for(duration)
        Lecture.objects.filter(pk=lecture_id).update(**fields)
    except Exception as exc:  # pragma: no cover - depends on ffprobe/storage
        logger.warning('video metadata extraction failed for lecture %s: %s', lecture_id, exc)
        Lecture.objects.filter(pk=lecture_id).update(metadata_status='FAILED')
        raise self.retry(exc=exc)


@shared_task(bind=True, max_retries=2, default_retry_delay=300, acks_late=True)
def transcode_lecture_hls(self, lecture_id):
    """Upload → encrypted multi-quality HLS (see courses.hls). Idempotent per uploaded file."""
    from courses import hls
    from courses.models import Lecture
    lecture = Lecture.objects.filter(pk=lecture_id).first()
    if lecture is None or lecture.video_source != 'UPLOAD' or not lecture.video_file:
        return
    if not shutil.which('ffmpeg'):
        logger.warning('ffmpeg not installed; lecture %s stays on progressive playback', lecture_id)
        Lecture.objects.filter(pk=lecture_id).update(hls_status='FAILED')
        return
    source_name = lecture.video_file.name
    Lecture.objects.filter(pk=lecture_id).update(hls_status='PROCESSING')
    work = None
    try:
        with tempfile.NamedTemporaryFile(suffix='.video') as tmp:
            with lecture.video_file.open('rb') as src:
                shutil.copyfileobj(src, tmp, length=4 * 1024 * 1024)
            tmp.flush()
            work, out_dir, key_hex, heights = hls.transcode(tmp.name, _probe(tmp.name))
        new_dir = hls.new_hls_dir(lecture_id)
        hls.upload_dir(out_dir, new_dir)
        current = Lecture.objects.filter(pk=lecture_id).values('video_file', 'hls_dir').first()
        if current is None or current['video_file'] != source_name:
            hls.delete_dir(new_dir)  # the video was replaced meanwhile; that upload has its own task
            return
        Lecture.objects.filter(pk=lecture_id).update(
            hls_status='READY', hls_dir=new_dir, hls_key=key_hex, hls_renditions=heights)
        hls.delete_unused_dir(current['hls_dir'])
    except Exception as exc:  # pragma: no cover - depends on ffmpeg/storage
        logger.warning('HLS transcoding failed for lecture %s: %s', lecture_id, exc)
        Lecture.objects.filter(pk=lecture_id).update(hls_status='FAILED')
        raise self.retry(exc=exc)
    finally:
        if work:
            hls.cleanup(work)


def schedule_video_metadata(lecture):
    """Queue metadata extraction + HLS transcoding after the surrounding transaction commits."""
    from django.db import transaction
    if lecture.video_source == 'UPLOAD' and lecture.video_file:
        type(lecture).objects.filter(pk=lecture.pk).update(metadata_status='PENDING', hls_status='PENDING')
        transaction.on_commit(lambda: extract_video_metadata.delay(lecture.pk))
        transaction.on_commit(lambda: transcode_lecture_hls.delay(lecture.pk))


def clear_hls(lecture):
    """The lecture no longer streams an upload: forget the key and remove the old renditions."""
    from courses import hls
    if lecture.hls_dir or lecture.hls_status != 'NONE':
        old = lecture.hls_dir
        type(lecture).objects.filter(pk=lecture.pk).update(hls_status='NONE', hls_dir='', hls_key='',
                                                             hls_renditions=[])
        hls.delete_unused_dir(old)
