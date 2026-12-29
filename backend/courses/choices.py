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

# When a student (and the parent) sees more than the grade of a submitted exam (courses.results_detail).
RESULTS_DETAIL_CHOICES = [
    ('IMMEDIATE', 'فور التسليم'),
    ('AFTER_DATE', 'بعد موعد محدد'),
    ('ON_RELEASE', 'عندما ينشرها المدرس'),
]

REVEAL_ANSWERS_CHOICES = [
    ('AFTER_SUBMIT', 'بعد التسليم'),
    ('NEVER', 'لا تظهر'),
]

VIDEO_SOURCE_CHOICES = [
    ('NONE', 'بدون فيديو'),
    ('UPLOAD', 'فيديو مرفوع'),
    ('EXTERNAL', 'رابط خارجي'),
    ('VSTREAM', 'فيديو VStream'),   # PR-V4: only ever set by the staff upload while the signed feature vstream_video is on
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
