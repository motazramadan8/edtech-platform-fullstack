from django.apps import AppConfig


class SpeakingConfigApp(AppConfig):
    """AI review of a student's recorded speaking answer (docs/AI_SPEAKING_LMS.md).
    Every endpoint is behind the signed feature `ai_speaking` (which needs `exams`); with it OFF nothing changes."""
    default_auto_field = 'django.db.models.BigAutoField'
    name = 'speaking'
