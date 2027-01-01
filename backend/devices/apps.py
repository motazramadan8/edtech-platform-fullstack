from django.apps import AppConfig


class DevicesConfig(AppConfig):
    """How many devices a student may use (signed feature `device_limit`, docs/DEVICE_LIMIT.md). With it OFF nothing here
    runs: no row is written at sign-in and every route answers 404."""
    default_auto_field = 'django.db.models.BigAutoField'
    name = 'devices'
