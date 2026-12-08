from django.apps import AppConfig


class NotificationsConfig(AppConfig):
    """In-app notifications for students (v2 bell; API only). Kinds and producers: notifications/services.py."""
    default_auto_field = 'django.db.models.BigAutoField'
    name = 'notifications'
    verbose_name = 'الإشعارات'
