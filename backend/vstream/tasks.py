"""Periodic VStream work (Celery). Both tasks check the signed feature when they RUN (OFF: one log line, nothing
changes; not `feature_task`, whose walker rule waits for the module's gating PR) and never raise into the worker for a VStream outage."""
import logging

from celery import shared_task

from core.feature_entitlements import is_feature_enabled

from . import factory, services
from .models import VStreamVideo

logger = logging.getLogger(__name__)


def _off():
    if is_feature_enabled('vstream_video'):
        return False
    logger.info('vstream task skipped: feature vstream_video is OFF (nothing changed)')
    return True


@shared_task(name='vstream.tasks.reconcile_videos')
def reconcile_videos():
    """Every ~5 minutes: poll the status of videos still UPLOADING / PROCESSING (a lost webhook), mark day-old
    uploads ABANDONED (row kept), and try again to put READY videos on their lecture where that failed."""
    if _off():
        return None
    client = factory.get_client()
    if client is None:
        return None
    return services.reconcile(client)


@shared_task(name='vstream.tasks.retry_attach')
def retry_attach(video_id):
    """One more try to put a READY video on its lecture, queued by the try that failed (services.ATTACH_GAPS), so it
    needs only the worker. `reconcile_videos` picks up what a lost message leaves behind. Never calls VStream."""
    if _off():
        return
    services.retry_attach(VStreamVideo.objects.filter(pk=video_id).first())


@shared_task(name='vstream.tasks.snapshot_usage')
def snapshot_usage():
    """Daily (00:30 UTC): store the library usage (idempotent per library + day, never purged)."""
    from . import client as vc
    if _off():
        return None
    client = factory.get_client()
    if client is None:
        return None
    try:
        return services.snapshot_usage(client)
    except vc.VStreamError as exc:
        logger.warning('vstream usage snapshot failed (%s); the next run retries', type(exc).__name__)
        return None
