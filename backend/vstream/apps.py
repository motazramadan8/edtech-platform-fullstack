from django.apps import AppConfig


class VStreamConfigApp(AppConfig):
    """Videos hosted on VStream (docs/VSTREAM_VIDEO.md). Every route is behind the signed feature `vstream_video`
    (which needs `lecture_studio`); with it OFF nothing changes. No models yet (PR-V3)."""
    default_auto_field = 'django.db.models.BigAutoField'
    name = 'vstream'
