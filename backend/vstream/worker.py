"""A step of the Celery worker (added in project/celery.py). Production Redis keeps nothing over a restart and there is no
beat, so the queued tries to put a READY video on its lecture can be lost; the rows know them.

`start` runs each time the worker connects to the broker: when it starts, and when Redis comes back (the `worker_ready`
signal comes only once per process). It only queues a task, on every server: the task itself asks the
feature. That needs the database, which must not be used in the worker's main process (it forks) and may not be up yet."""
import logging

from celery import bootsteps
from celery.worker.consumer.tasks import Tasks

logger = logging.getLogger(__name__)


class ResumeAttach(bootsteps.StartStopStep):
    requires = (Tasks,)

    def start(self, consumer):
        try:
            from .tasks import resume_attach_retries
            resume_attach_retries.apply_async()
        except Exception:   # noqa: BLE001 - the worker must start whatever happens here
            logger.exception('vstream: the tries that wait for their lecture could not be queued again')
