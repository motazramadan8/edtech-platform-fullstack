"""Periodic VStream work (Celery). Both tasks are gated at run time by the signed feature (OFF: one log line, nothing
changes) and never raise into the worker for a VStream outage."""
import logging

from celery import shared_task

from core.feature_entitlements import feature_task

from . import factory, services

logger = logging.getLogger(__name__)


@shared_task(name='vstream.tasks.reconcile_videos')
@feature_task('vstream_video')
def reconcile_videos():
    """Every ~5 minutes: poll the status of videos still UPLOADING / PROCESSING (a lost webhook), mark day-old
    uploads ABANDONED (row kept)."""
    client = factory.get_client()
    if client is None:
        return None
    return services.reconcile(client)


@shared_task(name='vstream.tasks.snapshot_usage')
@feature_task('vstream_video')
def snapshot_usage():
    """Daily (00:30 UTC): store the library usage (idempotent per library + day, never purged)."""
    from . import client as vc
    client = factory.get_client()
    if client is None:
        return None
    try:
        return services.snapshot_usage(client)
    except vc.VStreamError as exc:
        logger.warning('vstream usage snapshot failed (%s); the next run retries', type(exc).__name__)
        return None
