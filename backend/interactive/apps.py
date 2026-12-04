from django.apps import AppConfig


class InteractiveConfig(AppConfig):
    """Lecture chapters, in-video question checkpoints and the lecture studio (docs/design/interactive-lectures.md).
    Every endpoint is behind a signed feature flag: lecture_chapters, interactive_questions, lecture_studio."""
    default_auto_field = 'django.db.models.BigAutoField'
    name = 'interactive'
