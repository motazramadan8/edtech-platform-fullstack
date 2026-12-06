from django.apps import AppConfig


class ObservabilityConfig(AppConfig):
    """Aggregate-only metrics for the internal stats endpoint (observability/views.py). No models."""
    default_auto_field = 'django.db.models.BigAutoField'
    name = 'observability'

    def ready(self):
        from django.core.signals import got_request_exception

        from observability import metrics
        got_request_exception.connect(metrics.note_exception, dispatch_uid='observability.note_exception')
        from celery.signals import task_failure
        task_failure.connect(metrics.note_task_failure, weak=False, dispatch_uid='observability.task_failure')
