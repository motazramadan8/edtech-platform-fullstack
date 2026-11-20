"""Background tasks (Celery). Expensive work never runs in save() or the request cycle."""
import json
import logging
import shutil
import subprocess
import tempfile

from celery import shared_task

logger = logging.getLogger(__name__)


def _probe(path):
    ffprobe = shutil.which('ffprobe')
    if not ffprobe:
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
            if duration and not lecture.duration:
                fields['duration'] = max(1, int(round(duration / 60)))
        Lecture.objects.filter(pk=lecture_id).update(**fields)
    except Exception as exc:  # pragma: no cover - depends on ffprobe/storage
        logger.warning('video metadata extraction failed for lecture %s: %s', lecture_id, exc)
        Lecture.objects.filter(pk=lecture_id).update(metadata_status='FAILED')
        raise self.retry(exc=exc)


def schedule_video_metadata(lecture):
    """Queue metadata extraction after the surrounding transaction commits."""
    from django.db import transaction
    if lecture.video_source == 'UPLOAD' and lecture.video_file:
        type(lecture).objects.filter(pk=lecture.pk).update(metadata_status='PENDING')
        transaction.on_commit(lambda: extract_video_metadata.delay(lecture.pk))
