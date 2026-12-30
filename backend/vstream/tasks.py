"""Periodic VStream work (Celery). Both tasks check the signed feature when they RUN (OFF: one log line, nothing
changes; not `feature_task`, whose walker rule waits for the module's gating PR) and never raise into the worker for a VStream outage."""
import logging

from celery import shared_task
from django.db import InterfaceError, OperationalError, connection

from core.feature_entitlements import is_feature_enabled

from . import factory, services
from .models import VStreamVideo

logger = logging.getLogger(__name__)


def _off():
    if is_feature_enabled('vstream_video'):
        return False
    logger.info('vstream task skipped: feature vstream_video is OFF (nothing changed)')
    return True


def _ask_database():
    """Raises when it does not answer, also over a connection that was open and has died."""
    with connection.cursor() as cursor:
        cursor.execute('SELECT 1')


def _database_away(task, exc):
    """After a reboot the worker can be up before PostgreSQL. The database is asked before the feature, which reads
    as OFF without a database: the task would end as if there were nothing to do. Again after 30 s, up to 10 minutes."""
    if task.request.is_eager:     # no worker: a retry would run at once, inside this call
        raise exc
    wait = min(30 * 2 ** min(task.request.retries, 5), 600)
    logger.warning('vstream: %s waits for the database, again in %s s', task.name, wait)
    raise task.retry(exc=exc, countdown=wait)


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


@shared_task(bind=True, max_retries=None, name='vstream.tasks.retry_attach')
def retry_attach(self, video_id):
    """One more try to put a READY video on its lecture, queued by the try that failed (services.ATTACH_GAPS), so it
    needs only the worker. A lost message is made up for by `resume_attach_retries`. Never calls VStream."""
    try:
        _ask_database()
        if _off():
            return
        services.retry_attach(VStreamVideo.objects.filter(pk=video_id).first())
    except (OperationalError, InterfaceError) as exc:
        _database_away(self, exc)


@shared_task(bind=True, max_retries=None, name='vstream.tasks.resume_attach_retries')
def resume_attach_retries(self):
    """Queue again, from the rows, the tries whose messages Redis lost. The worker asks for it each time it connects to
    the broker (vstream/worker.py). Never calls VStream."""
    try:
        _ask_database()
        if _off():
            return
        services.resume_attach_retries()
    except (OperationalError, InterfaceError) as exc:
        _database_away(self, exc)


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
