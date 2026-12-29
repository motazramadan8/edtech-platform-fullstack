"""Speaking questions: the per-question config, the student's recordings (attempts) and the per-client settings.

The audio itself is never stored here: it goes to the reviewer service (speaking/client.py), which keeps it.
Nothing here changes a `courses` table: an attempt names its question by id, like AnswerReview does.
"""
from django.conf import settings
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models

CRITERIA = ('accuracy', 'fluency', 'completeness')   # prosody is not in V1

STATUS_PENDING, STATUS_READY, STATUS_FAILED = 'pending', 'ready', 'failed'
STATUS_CHOICES = [(STATUS_PENDING, 'قيد المراجعة'), (STATUS_READY, 'جاهز'), (STATUS_FAILED, 'فشل')]

POLICY_REMOVE, POLICY_ZERO, POLICY_TEACHER = 'remove_from_total', 'zero', 'teacher_decides'
POLICY_CHOICES = [(POLICY_REMOVE, 'يُحذف من المجموع'), (POLICY_ZERO, 'صفر'), (POLICY_TEACHER, 'المعلم يقرر')]


def default_criteria_points():
    return {'accuracy': 0, 'fluency': 0, 'completeness': 0}


class SpeakingConfig(models.Model):
    question = models.OneToOneField('courses.Question', on_delete=models.CASCADE, related_name='speaking_config')
    reference_text = models.TextField(max_length=2000, verbose_name='النص المطلوب قراءته')
    language = models.CharField(max_length=16, default='en-US')
    max_recording_seconds = models.PositiveSmallIntegerField(
        default=30, validators=[MinValueValidator(5), MaxValueValidator(30)], verbose_name='أقصى مدة تسجيل (ثانية)')
    max_attempts = models.PositiveSmallIntegerField(default=2, validators=[MinValueValidator(1)],
                                                    verbose_name='أقصى عدد محاولات')
    # {accuracy, fluency, completeness}: points the teacher gives each criterion; their sum is the question's marks.
    criteria_points = models.JSONField(default=default_criteria_points)

    class Meta:
        verbose_name = 'إعدادات سؤال نطق'
        verbose_name_plural = 'إعدادات أسئلة النطق'

    def __str__(self):
        return f'speaking config of question {self.question_id}'


class PronunciationGuide(models.Model):
    """How a SPEAKING question's sentence is read well (flag `pronunciation_reference`, docs/PRONUNCIATION_GUIDE.md): the
    teacher's recording, marks between words, and notes on words. Every part is optional."""
    SHOW_CHOICES = [('BEFORE', 'قبل التسجيل وفي النتيجة'), ('RESULT', 'في النتيجة فقط'),
                    ('WITH_DETAILS', 'مع تفاصيل إجابات الامتحان')]
    question = models.OneToOneField('courses.Question', on_delete=models.CASCADE, related_name='pronunciation_guide')
    # {marks: [{after, mark}], notes: [{index, hint, ipa, syllables, stress}], count_in_fluency}: speaking/rhythm.py
    rhythm = models.JSONField(default=dict, blank=True)
    # The words the marks and the recording belong to. When the question's text changes, they no longer fit.
    words = models.JSONField(default=list, blank=True)
    show_when = models.CharField(max_length=12, choices=SHOW_CHOICES, default='BEFORE')
    audio_path = models.CharField(max_length=255, blank=True)   # private storage, never publicly served
    audio_words = models.JSONField(default=list, blank=True)    # the words that were read in it
    audio_seconds = models.FloatField(null=True, blank=True)
    # The teacher saying single words: {word as rhythm.word_key: {path, seconds}}. By word and not by place, so it stays
    # right when the sentence is edited, and serves every place the word stands in.
    word_audio = models.JSONField(default=dict, db_default=models.Value({}, models.JSONField()), blank=True)
    updated_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, related_name='+')
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = 'النطق الصحيح لسؤال'
        verbose_name_plural = 'النطق الصحيح للأسئلة'


class SpeakingAttempt(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='speaking_attempts')
    course = models.ForeignKey('courses.Course', on_delete=models.SET_NULL, null=True, blank=True, related_name='+')
    assessment = models.ForeignKey('courses.Assessment', on_delete=models.PROTECT, related_name='speaking_attempts')
    question_id = models.PositiveIntegerField()
    attempt_no = models.PositiveSmallIntegerField()
    # Random id the student app gives each recording: the same id again is a resend, a new id is a new take.
    take_id = models.CharField(max_length=64, blank=True, default='', db_default='')
    # The reviewer's job id (a UUID string); empty until the service accepted the upload.
    remote_id = models.CharField(max_length=64, blank=True, default='', db_index=True)
    # Idempotency key sent to the service as attempt_id: u<user>-a<assessment>-q<question>-n<no>.
    attempt_key = models.CharField(max_length=128, unique=True)
    status = models.CharField(max_length=8, choices=STATUS_CHOICES, default=STATUS_PENDING, db_index=True)
    # Normalised: {scores: {criterion: 0..1}, points: {criterion: points}, transcript, evaluation, word_errors}.
    result = models.JSONField(default=dict, blank=True)
    error = models.CharField(max_length=500, blank=True, default='')
    # Private copy of the audio until the service has accepted it and its result is in (speaking/services.py).
    audio_path = models.CharField(max_length=255, blank=True, default='')
    recording_seconds = models.PositiveSmallIntegerField(default=0)
    # The exam attempt this recording was submitted with (null until then). Not a FK cascade: history is kept.
    exam_attempt = models.ForeignKey('courses.AssessmentAttempt', on_delete=models.SET_NULL, null=True, blank=True,
                                     related_name='+')
    # A teacher's per-criterion override of the AI points, null when none.
    override_points = models.JSONField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['user_id', 'assessment_id', 'question_id', 'attempt_no']
        indexes = [models.Index(fields=['user', 'assessment', 'question_id'], name='speaking_attempt_uq_idx')]

    def __str__(self):
        return self.attempt_key


class MinutesRefusal(models.Model):
    """The service refused a student's recording because of minutes. Kept because the balance alone does not show it at
    submit: the service also refuses while earlier recordings hold minutes or when the academy's pool is empty.
    Written by the server only; at submit it makes an unrecorded question follow the out-of-minutes policy."""
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='+')
    assessment = models.ForeignKey('courses.Assessment', on_delete=models.CASCADE, related_name='+')
    question_id = models.PositiveIntegerField()
    code = models.CharField(max_length=64, blank=True, default='')   # the service's own code (whose minutes)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        indexes = [models.Index(fields=['user', 'assessment', 'question_id'], name='speaking_refusal_idx')]

    def __str__(self):
        return f'u{self.user_id}-a{self.assessment_id}-q{self.question_id} {self.code}'


class SpeakingSettings(models.Model):
    """One row per client (pk=1; use SpeakingSettings.load())."""
    default_student_minutes = models.PositiveIntegerField(default=20, validators=[MinValueValidator(1)])
    show_usage_page = models.BooleanField(default=True)
    out_of_minutes_policy = models.CharField(max_length=20, choices=POLICY_CHOICES, default=POLICY_REMOVE)

    class Meta:
        verbose_name = 'إعدادات النطق'
        verbose_name_plural = 'إعدادات النطق'

    @classmethod
    def load(cls):
        row, _ = cls.objects.get_or_create(pk=1)
        return row
