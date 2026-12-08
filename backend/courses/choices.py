from .question_types import QUESTION_TYPE_CHOICES  # noqa: F401  (single source of truth)

ASSESSMENT_TYPE_CHOICES = [
    ('EXAM', 'امتحان'),
    ('QUIZ', 'اختبار قصير'),
]

DIFFICULTY_CHOICES = [
    ('EASY', 'سهل'),
    ('MEDIUM', 'متوسط'),
    ('HARD', 'صعب'),
]

REVEAL_ANSWERS_CHOICES = [
    ('AFTER_SUBMIT', 'بعد التسليم'),
    ('NEVER', 'لا تظهر'),
]

VIDEO_SOURCE_CHOICES = [
    ('NONE', 'بدون فيديو'),
    ('UPLOAD', 'فيديو مرفوع'),
    ('EXTERNAL', 'رابط خارجي'),
]

VIDEO_PROVIDER_CHOICES = [
    ('', '—'),
    ('YOUTUBE', 'YouTube'),
    ('VIMEO', 'Vimeo'),  # retired: kept valid for existing rows, refused for new links (courses/video.py)
    ('OTHER', 'Other URL'),
]

METADATA_STATUS_CHOICES = [
    ('NA', 'Not applicable'),
    ('PENDING', 'Pending'),
    ('READY', 'Ready'),
    ('FAILED', 'Failed'),
]
