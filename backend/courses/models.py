"""LMS content domain.

Two distinct concepts (see docs/CONTENT_LIBRARY_ARCHITECTURE.md):

* **Library entities** — reusable, shared, always-latest content:
  `CourseModule` (a.k.a. Module/folder), `Lecture`, `Document`, `Assessment`,
  `Question` (+ `QuestionChoice`, `QuestionTopic`).
* **Structure** — where library entities appear:
  `ContentPlacement` places an entity either at a course's root or inside a
  library module. Module contents are shared: every course that places a module
  sees the module's (live) children.

Legacy columns (`CourseModule.course/parent/order`, `Lecture.module`, …,
`Question.assessment/order`, `Course.education_systems`) are kept, nullable and
read-only for rollback safety. New code never relies on them.
"""
from decimal import Decimal

from django.conf import settings
from django.core.exceptions import ValidationError
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models
from django.db.models import Q
from django.utils import timezone

from media_access.storage import public_storage
from settings_app.models import EducationSystem, EnglishLevel
from students.choices import ACADEMIC_GRADE_CHOICES

from .question_types import normalize_question_type
from .choices import (
    ASSESSMENT_TYPE_CHOICES, DIFFICULTY_CHOICES, METADATA_STATUS_CHOICES, QUESTION_TYPE_CHOICES,
    RESULTS_DETAIL_CHOICES, REVEAL_ANSWERS_CHOICES, VIDEO_PROVIDER_CHOICES, VIDEO_SOURCE_CHOICES,
)


class LibraryEntityMixin(models.Model):
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True,
        related_name='+', verbose_name='أنشئ بواسطة'
    )
    created_at = models.DateTimeField(default=timezone.now, verbose_name='تاريخ الإنشاء')
    updated_at = models.DateTimeField(auto_now=True, verbose_name='آخر تحديث')

    class Meta:
        abstract = True


class Course(models.Model):
    title = models.CharField(max_length=200, verbose_name='عنوان الكورس')
    description = models.TextField(blank=True, verbose_name='وصف الكورس')
    thumbnail = models.ImageField(upload_to='courses/thumbnails/', storage=public_storage,
                                  blank=True, null=True, verbose_name='صورة الكورس')
    price = models.DecimalField(
        max_digits=8, decimal_places=2, default=0, validators=[MinValueValidator(0)],
        verbose_name='السعر',
        help_text='اترك السعر 0 لجعل الكورس مجانياً ومتاحاً للجميع.'
    )
    # DEPRECATED (kept for rollback): audience is CourseAudience. Do not read in new code.
    education_systems = models.ManyToManyField(
        EducationSystem, blank=True, related_name='courses', verbose_name='الأنظمة التعليمية (قديم)'
    )
    is_for_all_systems = models.BooleanField(
        default=False,
        verbose_name='لجميع الأنظمة التعليمية',
        help_text='إذا كان مفعلاً، سيظهر الكورس لجميع المستخدمين بغض النظر عن نظامهم التعليمي'
    )
    english_level = models.ForeignKey(
        EnglishLevel, on_delete=models.SET_NULL, null=True, blank=True,
        related_name='courses', verbose_name='مستوى اللغة الإنجليزية'
    )
    is_active = models.BooleanField(default=True, verbose_name='نشط')
    # Access duration (both empty = lifetime, as before). Counted from the enrollment's approval; or a fixed end date
    # for everyone (end of term). Never both. Free courses are never time-limited.
    access_days = models.PositiveIntegerField(null=True, blank=True, validators=[MinValueValidator(1)],
                                              verbose_name='مدة الوصول (أيام)')
    access_until = models.DateField(null=True, blank=True, verbose_name='ينتهي الوصول في (تاريخ ثابت)')
    order = models.PositiveIntegerField(default=0, verbose_name='الترتيب')
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True,
        related_name='+', verbose_name='أنشئ بواسطة'
    )
    created_at = models.DateTimeField(auto_now_add=True, verbose_name='تاريخ الإنشاء')
    updated_at = models.DateTimeField(auto_now=True, verbose_name='آخر تحديث')

    class Meta:
        verbose_name = 'كورس'
        verbose_name_plural = 'الكورسات'
        ordering = ['order', 'title']
        permissions = [
            ('manage_all_content', 'Can edit any library content regardless of author'),
            ('publish_course', 'Can activate/deactivate courses'),
        ]

    def __str__(self):
        return self.title

    @property
    def is_free(self):
        return self.price is None or self.price <= 0

    @property
    def has_access_limit(self):
        from core.feature_flags import is_enabled
        return is_enabled('course_access_duration') and not self.is_free and bool(self.access_days or self.access_until)

    def access_end(self, start=None):
        """When access granted at `start` (default now) ends under this course's rule, or None for lifetime.
        A fixed end date means the end of that day (server time zone), the same for every student."""
        from core.feature_flags import is_enabled
        if self.is_free or not is_enabled('course_access_duration'):   # flag OFF: every enrollment is lifetime
            return None
        if self.access_until:
            from datetime import datetime, time
            return timezone.make_aware(datetime.combine(self.access_until, time(23, 59, 59)))
        if self.access_days:
            from datetime import timedelta
            return (start or timezone.now()) + timedelta(days=self.access_days)
        return None

    def access_closed(self):
        """A fixed end date that has passed: nobody can be granted or buy access any more (the teacher sets a new one)."""
        end = self.access_end()    # None while the flag is off, for a free course, or with no fixed date
        return bool(self.access_until and end is not None and end <= timezone.now())


class CourseAudience(models.Model):
    """An exact valid (education system, academic grade) target of a course.

    `academic_grade == ''` means "all grades of this education system".
    Using explicit rows (instead of two independent multi-selects) avoids
    generating invalid system×grade combinations.
    """
    course = models.ForeignKey(Course, on_delete=models.CASCADE, related_name='audiences', verbose_name='الكورس')
    education_system = models.ForeignKey(EducationSystem, on_delete=models.PROTECT, related_name='+',
                                         verbose_name='النظام التعليمي')
    academic_grade = models.CharField(max_length=2, blank=True, default='', choices=ACADEMIC_GRADE_CHOICES,
                                      verbose_name='الصف الدراسي')

    class Meta:
        verbose_name = 'جمهور الكورس'
        verbose_name_plural = 'جمهور الكورسات'
        constraints = [
            models.UniqueConstraint(fields=['course', 'education_system', 'academic_grade'],
                                    name='uniq_course_audience'),
        ]

    def __str__(self):
        return f'{self.course} → {self.education_system} / {self.academic_grade or "الكل"}'


class CourseModule(LibraryEntityMixin):
    """Library Module (folder). Its children are ContentPlacements with parent_module=self."""
    # DEPRECATED legacy structure columns (pre-library). Kept for rollback; not used.
    course = models.ForeignKey(Course, on_delete=models.SET_NULL, null=True, blank=True,
                               related_name='modules', verbose_name='الكورس (قديم)')
    parent = models.ForeignKey(
        'self', on_delete=models.SET_NULL, null=True, blank=True,
        related_name='children', verbose_name='الوحدة الأم (قديم)',
    )
    title = models.CharField(max_length=200, verbose_name='عنوان الوحدة')
    description = models.TextField(blank=True, verbose_name='وصف الوحدة')
    image = models.ImageField(upload_to='courses/modules/', storage=public_storage,
                              blank=True, null=True, verbose_name='صورة الوحدة')
    order = models.PositiveIntegerField(default=0, verbose_name='الترتيب (قديم)')
    is_active = models.BooleanField(default=True, verbose_name='نشط')

    class Meta:
        verbose_name = 'وحدة'
        verbose_name_plural = 'الوحدات'
        ordering = ['title']

    def __str__(self):
        return self.title


HLS_STATUS_CHOICES = [
    ('NONE', 'Not applicable'), ('PENDING', 'Queued'), ('PROCESSING', 'Processing'),
    ('READY', 'Ready'), ('FAILED', 'Failed'),
]


class Lecture(LibraryEntityMixin):
    module = models.ForeignKey(CourseModule, on_delete=models.SET_NULL, null=True, blank=True,
                               related_name='lectures', verbose_name='الوحدة (قديم)')
    title = models.CharField(max_length=200, verbose_name='عنوان المحاضرة')
    description = models.TextField(blank=True, verbose_name='وصف المحاضرة')
    thumbnail = models.ImageField(upload_to='courses/lecture_thumbnails/', storage=public_storage,
                                  blank=True, null=True, verbose_name='صورة المحاضرة')
    # Explicit video source — exactly one of external URL / uploaded file is used.
    video_source = models.CharField(max_length=10, choices=VIDEO_SOURCE_CHOICES, default='NONE',
                                    verbose_name='مصدر الفيديو')
    video_provider = models.CharField(max_length=10, choices=VIDEO_PROVIDER_CHOICES, blank=True, default='',
                                      verbose_name='مزود الفيديو')
    external_video_id = models.CharField(max_length=64, blank=True, default='', verbose_name='معرف الفيديو الخارجي')
    video_url = models.URLField(blank=True, verbose_name='رابط الفيديو')
    video_file = models.FileField(upload_to='courses/lectures/', blank=True, null=True, verbose_name='ملف الفيديو')
    # The VStream video of a VSTREAM lecture (PR-V4). SET_NULL: the VStream rows are kept forever, never cascaded.
    vstream_video = models.ForeignKey('vstream.VStreamVideo', null=True, blank=True, default=None,
                                      on_delete=models.SET_NULL, related_name='lectures')
    duration = models.PositiveIntegerField(null=True, blank=True, verbose_name='المدة (بالدقائق)')
    # Extracted asynchronously (courses.tasks.extract_video_metadata)
    duration_seconds = models.PositiveIntegerField(null=True, blank=True, verbose_name='المدة (ثانية)')
    video_width = models.PositiveIntegerField(null=True, blank=True)
    video_height = models.PositiveIntegerField(null=True, blank=True)
    video_size_bytes = models.PositiveBigIntegerField(null=True, blank=True)
    metadata_status = models.CharField(max_length=10, choices=METADATA_STATUS_CHOICES, default='NA')
    # Encrypted HLS streaming for uploaded videos (courses.hls). The original upload is never
    # handed to students once the stream is READY; `hls_key` is the AES-128 key (hex) and is
    # only ever served to an authorised viewer through the key endpoint.
    hls_status = models.CharField(max_length=10, choices=HLS_STATUS_CHOICES, default='NONE')
    hls_dir = models.CharField(max_length=255, blank=True, default='')
    hls_renditions = models.JSONField(default=list, blank=True)  # e.g. [360, 480, 720]
    hls_key = models.CharField(max_length=32, blank=True, default='')
    order = models.PositiveIntegerField(default=0, verbose_name='الترتيب (قديم)')
    is_active = models.BooleanField(default=True, verbose_name='نشط')

    class Meta:
        verbose_name = 'محاضرة'
        verbose_name_plural = 'المحاضرات'
        ordering = ['title']

    def __str__(self):
        return self.title

    def clean(self):
        from .video import validate_video_source
        previous = Lecture.objects.filter(pk=self.pk).values_list('video_url', flat=True).first() if self.pk else None
        validate_video_source(self, previous_url=previous)


class Document(LibraryEntityMixin):
    module = models.ForeignKey(CourseModule, on_delete=models.SET_NULL, null=True, blank=True,
                               related_name='documents', verbose_name='الوحدة (قديم)')
    title = models.CharField(max_length=200, verbose_name='عنوان المستند')
    file = models.FileField(upload_to='courses/documents/', verbose_name='ملف المستند')
    file_size = models.PositiveBigIntegerField(null=True, blank=True, verbose_name='حجم الملف')
    content_type = models.CharField(max_length=100, blank=True, default='', verbose_name='نوع الملف')
    description = models.TextField(blank=True, verbose_name='وصف المستند')
    order = models.PositiveIntegerField(default=0, verbose_name='الترتيب (قديم)')
    is_active = models.BooleanField(default=True, verbose_name='نشط')

    class Meta:
        verbose_name = 'مستند'
        verbose_name_plural = 'المستندات'
        ordering = ['title']

    def __str__(self):
        return self.title


class Assessment(LibraryEntityMixin):
    module = models.ForeignKey(CourseModule, on_delete=models.SET_NULL, null=True, blank=True,
                               related_name='assessments', verbose_name='الوحدة (قديم)')
    title = models.CharField(max_length=200, verbose_name='عنوان التقييم')
    description = models.TextField(blank=True, verbose_name='وصف التقييم')
    assessment_type = models.CharField(max_length=10, choices=ASSESSMENT_TYPE_CHOICES, verbose_name='نوع التقييم')
    time_limit = models.PositiveIntegerField(null=True, blank=True, verbose_name='الوقت المحدد (بالدقائق)')
    reveal_answers = models.CharField(max_length=15, choices=REVEAL_ANSWERS_CHOICES, default='AFTER_SUBMIT',
                                      verbose_name='إظهار الإجابات الصحيحة')
    order = models.PositiveIntegerField(default=0, verbose_name='الترتيب (قديم)')
    is_active = models.BooleanField(default=True, verbose_name='نشط')
    # Optional rules (v2 exam screens). Empty = no rule, exactly the behaviour before they existed.
    closes_at = models.DateTimeField(null=True, blank=True, verbose_name='يغلق في',
                                     help_text='لا يمكن البدء بعد هذا الوقت (من بدأ قبله يسلّم عادياً).')
    max_attempts = models.PositiveSmallIntegerField(null=True, blank=True, validators=[MinValueValidator(1)],
                                                    verbose_name='أقصى عدد للمحاولات')
    pass_mark_pct = models.PositiveSmallIntegerField(null=True, blank=True,
                                                     validators=[MinValueValidator(1), MaxValueValidator(100)],
                                                     verbose_name='درجة النجاح (%)')
    # Answer details of a submitted exam: hidden from the student and the parent until a date or the teacher's release
    # (courses.results_detail). The grade always shows. `results_released_at` opens them early in either mode.
    results_detail = models.CharField(max_length=12, choices=RESULTS_DETAIL_CHOICES, default='IMMEDIATE',
                                      db_default='IMMEDIATE', verbose_name='تفاصيل الإجابات')
    results_detail_at = models.DateTimeField(null=True, blank=True, verbose_name='تظهر التفاصيل في')
    results_released_at = models.DateTimeField(null=True, blank=True, editable=False, verbose_name='نُشرت التفاصيل في')
    questions = models.ManyToManyField('Question', through='AssessmentQuestion', related_name='assessments',
                                            blank=True)

    class Meta:
        verbose_name = 'تقييم'
        verbose_name_plural = 'التقييمات'
        ordering = ['title']

    def __str__(self):
        return f'{self.title} ({self.get_assessment_type_display()})'


class ResultsDetailChange(models.Model):
    """Append-only: who changed when an exam's answer details show (or released them), and from what to what.
    Nothing deletes a row; without the exam or the person, `assessment_ref` and `actor_ref` keep their ids."""
    assessment = models.ForeignKey(Assessment, on_delete=models.SET_NULL, null=True, related_name='results_detail_changes')
    assessment_ref = models.PositiveBigIntegerField()
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, related_name='+')
    actor_ref = models.PositiveBigIntegerField(null=True)
    before = models.JSONField()
    after = models.JSONField()
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = 'تغيير موعد تفاصيل الإجابات'
        verbose_name_plural = 'تغييرات موعد تفاصيل الإجابات'
        ordering = ['-id']


class QuestionTopic(models.Model):
    """Tag for bank questions (drives per-topic analytics: weaknesses, hardest questions).
    Managed from Settings → Question topics."""
    name = models.CharField(max_length=120, unique=True, verbose_name='الموضوع')  # English / primary name
    name_ar = models.CharField(max_length=120, blank=True, default='', verbose_name='الاسم بالعربية')
    is_active = models.BooleanField(default=True, verbose_name='نشط')  # inactive: hidden from new questions
    order = models.PositiveIntegerField(default=0, verbose_name='الترتيب')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = 'موضوع سؤال'
        verbose_name_plural = 'موضوعات الأسئلة'
        ordering = ['order', 'name']

    def __str__(self):
        return self.name


class Question(LibraryEntityMixin):
    """Question-bank entry. Independent of any assessment (see AssessmentQuestion)."""
    # DEPRECATED legacy owner (pre-question-bank). Kept for rollback; not used.
    assessment = models.ForeignKey(Assessment, on_delete=models.SET_NULL, null=True, blank=True,
                                   related_name='legacy_questions', verbose_name='التقييم (قديم)')
    question_type = models.CharField(max_length=15, choices=QUESTION_TYPE_CHOICES, verbose_name='نوع السؤال')
    text = models.TextField(verbose_name='نص السؤال')
    image = models.ImageField(upload_to='courses/questions/', blank=True, null=True, verbose_name='صورة السؤال')
    image_alt = models.CharField(max_length=200, blank=True, default='', db_default='', verbose_name='وصف صورة السؤال',
                                 help_text='لمن لا يستطيع رؤية الصورة. لا تذكر الإجابة.')
    topic = models.ForeignKey(QuestionTopic, on_delete=models.SET_NULL, null=True, blank=True,
                              related_name='questions', verbose_name='الموضوع')
    difficulty = models.CharField(max_length=10, choices=DIFFICULTY_CHOICES, default='MEDIUM',
                                  verbose_name='الصعوبة')
    default_marks = models.DecimalField(max_digits=6, decimal_places=2, default=Decimal('1'),
                                        validators=[MinValueValidator(Decimal('0.01'))],
                                        verbose_name='الدرجة الافتراضية')
    expected_time_seconds = models.PositiveIntegerField(null=True, blank=True, verbose_name='الوقت المتوقع (ثانية)')
    order = models.PositiveIntegerField(default=0, verbose_name='الترتيب (قديم)')
    max_selections = models.PositiveIntegerField(
        null=True, blank=True, verbose_name='الحد الأقصى للاختيارات',
        help_text='للأسئلة من نوع "اختيار متعدد" فقط'
    )
    is_active = models.BooleanField(default=True, verbose_name='نشط')

    class Meta:
        verbose_name = 'سؤال'
        verbose_name_plural = 'الأسئلة'
        ordering = ['-created_at']

    def __str__(self):
        return self.text[:60]

    def save(self, *args, **kwargs):
        # Legacy type values (CHOICES / MULTI_CHOICES / REWRITE, pre-0007 seed data) are stored as the canonical
        # type, so every reader (bank editors, grading, exports) sees one value (QUESTIONS §16).
        self.question_type = normalize_question_type(self.question_type)
        super().save(*args, **kwargs)


class QuestionChoice(models.Model):
    question = models.ForeignKey(Question, on_delete=models.CASCADE, related_name='choices', verbose_name='السؤال')
    text = models.CharField(max_length=500, verbose_name='نص الخيار')
    is_correct = models.BooleanField(default=False, verbose_name='إجابة صحيحة')
    order = models.PositiveIntegerField(default=0, verbose_name='الترتيب')

    class Meta:
        verbose_name = 'خيار'
        verbose_name_plural = 'الخيارات'
        ordering = ['order', 'id']

    def __str__(self):
        return f'{"✓" if self.is_correct else "✗"} {self.text}'


class AssessmentQuestion(models.Model):
    """A question's use inside one assessment, with assessment-specific marks and order."""
    assessment = models.ForeignKey(Assessment, on_delete=models.CASCADE, related_name='assessment_questions')
    question = models.ForeignKey(Question, on_delete=models.PROTECT, related_name='assessment_links')
    order = models.PositiveIntegerField(default=0)
    marks = models.DecimalField(max_digits=6, decimal_places=2, validators=[MinValueValidator(Decimal('0.01'))])

    class Meta:
        verbose_name = 'سؤال في تقييم'
        verbose_name_plural = 'أسئلة التقييمات'
        ordering = ['order', 'id']
        constraints = [
            models.UniqueConstraint(fields=['assessment', 'question'], name='uniq_assessment_question'),
            models.CheckConstraint(condition=Q(marks__gt=0), name='assessment_question_marks_positive'),
        ]

    def __str__(self):
        return f'{self.assessment_id}:{self.question_id} ({self.marks})'


class AssessmentAttempt(models.Model):
    """Immutable historical record of a submission. Never rewritten when content changes."""
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE,
                             related_name='assessment_attempts', verbose_name='المستخدم')
    assessment = models.ForeignKey(Assessment, on_delete=models.PROTECT,
                                   related_name='attempts', verbose_name='التقييم')
    course = models.ForeignKey(Course, on_delete=models.SET_NULL, null=True, blank=True,
                               related_name='+', verbose_name='الكورس')
    score = models.PositiveIntegerField(default=0, verbose_name='الإجابات الصحيحة')
    total_scoreable = models.PositiveIntegerField(default=0, verbose_name='الأسئلة القابلة للتقييم')
    score_pct = models.FloatField(default=0.0, verbose_name='النسبة المئوية')
    # Marks-based scoring (grading_version >= 2). NULL for legacy attempts.
    marks_awarded = models.DecimalField(max_digits=8, decimal_places=2, null=True, blank=True)
    gradable_marks = models.DecimalField(max_digits=8, decimal_places=2, null=True, blank=True)
    total_marks = models.DecimalField(max_digits=8, decimal_places=2, null=True, blank=True)
    grading_version = models.PositiveSmallIntegerField(default=1)
    duration_seconds = models.PositiveIntegerField(default=0, verbose_name='المدة (ثانية)')
    submitted_at = models.DateTimeField(auto_now_add=True, verbose_name='وقت التسليم')
    # The page's own name for the sitting (frontend lib/sittingKey.ts): a repeat of the same submit is known by it when
    # the server has no start on record. Empty for older pages.
    sitting_key = models.CharField(max_length=64, blank=True, default='', db_default='', verbose_name='مفتاح الجلسة')
    # Snapshot of every question at submission time (text, choices, marks, result).
    answers = models.JSONField(default=list, verbose_name='الإجابات')

    # Teacher review. The snapshot above is never rewritten: per-question teacher marks live in
    # AnswerReview and the effective grade is cached here (see courses.grading.apply_review).
    REVIEW_AUTO = 'AUTO'          # every question auto-graded, no teacher action needed
    REVIEW_PENDING = 'PENDING'    # has answers that need a teacher (short answers)
    REVIEW_REVIEWED = 'REVIEWED'  # a teacher finalised the grade
    REVIEW_STATUS_CHOICES = [
        (REVIEW_AUTO, 'مصحح تلقائياً'), (REVIEW_PENDING, 'بانتظار التصحيح'), (REVIEW_REVIEWED, 'تم التصحيح'),
    ]
    review_status = models.CharField(max_length=10, choices=REVIEW_STATUS_CHOICES, default=REVIEW_AUTO,
                                     db_index=True, verbose_name='حالة التصحيح')
    teacher_feedback = models.TextField(blank=True, default='', verbose_name='ملاحظات المعلم')
    reviewed_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True,
                                    related_name='+', verbose_name='صحح بواسطة')
    reviewed_at = models.DateTimeField(null=True, blank=True, verbose_name='وقت التصحيح')
    final_marks = models.DecimalField(max_digits=8, decimal_places=2, null=True, blank=True,
                                      verbose_name='الدرجة النهائية')
    final_pct = models.FloatField(null=True, blank=True, verbose_name='النسبة النهائية')

    class Meta:
        verbose_name = 'محاولة اختبار'
        verbose_name_plural = 'محاولات الاختبارات'
        ordering = ['-submitted_at']
        indexes = [models.Index(fields=['user', '-submitted_at'], name='attempt_user_submitted_idx')]
        permissions = [('grade_assessmentattempt', 'Can review and grade exam attempts')]

    def __str__(self):
        return f'{self.user} — {self.assessment} ({self.score_pct:.0f}%)'


class AssessmentStart(models.Model):
    """Server record of when a student started an assessment (SEC-3: the time limit is enforced here).

    Written by the start endpoint (courses.views.StartAssessmentView); the submit links the student's
    current open start to the attempt it created (courses.grading.submit_attempt). A start with no
    attempt is "open". Never deleted: abandoned starts stay as history.
    """
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE,
                             related_name='assessment_starts', verbose_name='المستخدم')
    assessment = models.ForeignKey(Assessment, on_delete=models.CASCADE,
                                   related_name='starts', verbose_name='التقييم')
    course = models.ForeignKey(Course, on_delete=models.CASCADE, related_name='+', verbose_name='الكورس')
    started_at = models.DateTimeField(default=timezone.now, verbose_name='وقت البدء')
    # CASCADE: deleting an attempt (e.g. to allow a retake) must not turn its start back into an open one.
    attempt = models.OneToOneField(AssessmentAttempt, on_delete=models.CASCADE, null=True, blank=True,
                                   related_name='start', verbose_name='المحاولة')
    submitted_late = models.BooleanField(default=False, verbose_name='سُلّم بعد انتهاء الوقت')
    # Made by the submit itself: a timed exam was handed in with no start on record, so its time is unknown. Always late.
    made_at_submit = models.BooleanField(default=False, db_default=False, verbose_name='سُلّم بدون تسجيل بدء')

    class Meta:
        verbose_name = 'بدء اختبار'
        verbose_name_plural = 'بدء الاختبارات'
        ordering = ['-started_at']
        indexes = [models.Index(fields=['user', 'assessment', 'course', '-started_at'],
                                name='assessmentstart_lookup_idx')]

    def __str__(self):
        return f'{self.user_id} → {self.course_id}/{self.assessment_id} @ {self.started_at:%Y-%m-%d %H:%M}'


class AnswerReview(models.Model):
    """A teacher's mark + comment for one question of a submitted attempt.

    `question_id` refers to the id inside the attempt's answer snapshot (not a FK: the question may
    have been edited or deleted since — the snapshot is the source of truth for what was asked).
    """
    attempt = models.ForeignKey(AssessmentAttempt, on_delete=models.CASCADE, related_name='answer_reviews')
    question_id = models.PositiveIntegerField()
    marks_awarded = models.DecimalField(max_digits=6, decimal_places=2, validators=[MinValueValidator(0)])
    feedback = models.TextField(blank=True, default='')
    reviewed_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True,
                                    related_name='+')
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = 'تصحيح إجابة'
        verbose_name_plural = 'تصحيحات الإجابات'
        constraints = [models.UniqueConstraint(fields=['attempt', 'question_id'], name='uniq_answer_review')]

    def __str__(self):
        return f'{self.attempt_id}:{self.question_id} = {self.marks_awarded}'


class ContentPlacement(models.Model):
    """Places one library entity in exactly one container.

    Container: a course root (`course`) XOR a library module (`parent_module`).
    Target: exactly one of module / lecture / document / assessment.
    Placements inside a module are part of that shared module (always-latest).
    """
    KIND_FIELDS = ('module', 'lecture', 'document', 'assessment')

    course = models.ForeignKey(Course, on_delete=models.CASCADE, null=True, blank=True,
                               related_name='root_placements')
    parent_module = models.ForeignKey(CourseModule, on_delete=models.CASCADE, null=True, blank=True,
                                      related_name='child_placements')
    module = models.ForeignKey(CourseModule, on_delete=models.PROTECT, null=True, blank=True,
                               related_name='placements')
    lecture = models.ForeignKey(Lecture, on_delete=models.PROTECT, null=True, blank=True, related_name='placements')
    document = models.ForeignKey(Document, on_delete=models.PROTECT, null=True, blank=True,
                                 related_name='placements')
    assessment = models.ForeignKey(Assessment, on_delete=models.PROTECT, null=True, blank=True,
                                   related_name='placements')
    order = models.PositiveIntegerField(default=0)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True,
                                   related_name='+')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = 'موضع محتوى'
        verbose_name_plural = 'مواضع المحتوى'
        ordering = ['order', 'id']
        indexes = [
            models.Index(fields=['course', 'order'], name='placement_course_order_idx'),
            models.Index(fields=['parent_module', 'order'], name='placement_parent_order_idx'),
        ]
        constraints = [
            models.CheckConstraint(
                condition=(Q(course__isnull=False, parent_module__isnull=True)
                           | Q(course__isnull=True, parent_module__isnull=False)),
                name='placement_exactly_one_container'),
            models.CheckConstraint(
                condition=(
                    Q(module__isnull=False, lecture__isnull=True, document__isnull=True, assessment__isnull=True)
                    | Q(module__isnull=True, lecture__isnull=False, document__isnull=True, assessment__isnull=True)
                    | Q(module__isnull=True, lecture__isnull=True, document__isnull=False, assessment__isnull=True)
                    | Q(module__isnull=True, lecture__isnull=True, document__isnull=True, assessment__isnull=False)
                ),
                name='placement_exactly_one_target'),
            models.CheckConstraint(condition=~Q(parent_module=models.F('module')), name='placement_not_self_parent'),
            *[
                models.UniqueConstraint(fields=[container, kind], condition=Q(**{f'{container}__isnull': False,
                                                                                 f'{kind}__isnull': False}),
                                        name=f'uniq_{container}_{kind}')
                for container in ('course', 'parent_module') for kind in ('module', 'lecture', 'document',
                                                                         'assessment')
            ],
        ]

    @property
    def kind(self):
        for field in self.KIND_FIELDS:
            if getattr(self, f'{field}_id'):
                return field
        return None

    @property
    def target(self):
        kind = self.kind
        return getattr(self, kind) if kind else None

    @property
    def target_id(self):
        kind = self.kind
        return getattr(self, f'{kind}_id') if kind else None

    def clean(self):
        if bool(self.course_id) == bool(self.parent_module_id):
            raise ValidationError('A placement must have exactly one container.')
        if sum(bool(getattr(self, f'{k}_id')) for k in self.KIND_FIELDS) != 1:
            raise ValidationError('A placement must have exactly one target.')

    def __str__(self):
        where = f'course:{self.course_id}' if self.course_id else f'module:{self.parent_module_id}'
        return f'{where} ⟶ {self.kind}:{self.target_id}'


class LectureProgress(models.Model):
    """Server-side record that a student opened a lecture inside a course.

    Written by the lecture-detail API (courses.views.LectureDetailViewSet), so it does not depend
    on the browser tracker — ad blockers and closed tabs can't lose it. Course completion counts
    the lectures that have a row here.
    """
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='lecture_progress')
    course = models.ForeignKey(Course, on_delete=models.CASCADE, related_name='+')
    lecture = models.ForeignKey(Lecture, on_delete=models.CASCADE, related_name='progress')
    first_opened_at = models.DateTimeField(auto_now_add=True)
    last_opened_at = models.DateTimeField(default=timezone.now)
    open_count = models.PositiveIntegerField(default=1)
    # Watch progress from the player's heartbeat (courses.progress). Additive; 0 / empty for older rows.
    # Unique seconds of the video covered, at any speed up to 2x: the total length of `covered`.
    watched_seconds = models.PositiveIntegerField(default=0, db_default=0)
    # The parts of the video played so far: [[start, end], ...] in seconds, merged and sorted.
    covered = models.JSONField(default=list, db_default=models.Value([], models.JSONField()), blank=True)
    # Seconds of video the server still believes without new time passing (courses.progress); 0 on the first beat.
    watch_credit = models.FloatField(default=0, db_default=0)
    last_position_seconds = models.PositiveIntegerField(default=0, db_default=0)
    max_position_seconds = models.PositiveIntegerField(default=0, db_default=0)
    last_heartbeat_at = models.DateTimeField(null=True, blank=True)
    completed_at = models.DateTimeField(null=True, blank=True)
    # How completed_at was set (mark lesson done, §24). Additive: '' for rows completed before it existed.
    COMPLETED_BY_WATCH = 'watch'
    COMPLETED_BY_STUDENT = 'student'
    COMPLETED_BY_CHOICES = [(COMPLETED_BY_WATCH, 'مشاهدة'), (COMPLETED_BY_STUDENT, 'الطالب')]
    completed_by = models.CharField(max_length=8, choices=COMPLETED_BY_CHOICES, blank=True, default='', db_default='')

    class Meta:
        verbose_name = 'تقدم محاضرة'
        verbose_name_plural = 'تقدم المحاضرات'
        constraints = [models.UniqueConstraint(fields=['user', 'course', 'lecture'], name='uniq_lecture_progress')]
        indexes = [models.Index(fields=['user', 'course'], name='lectureprogress_user_course')]

    def __str__(self):
        return f'{self.user_id} → {self.course_id}/{self.lecture_id}'

    @classmethod
    def record_open(cls, user, course_id, lecture_id):
        from django.db.models import F
        now = timezone.now()
        LectureOpening.objects.create(user=user, course_id=course_id, lecture_id=lecture_id, opened_at=now)
        updated = cls.objects.filter(user=user, course_id=course_id, lecture_id=lecture_id).update(
            last_opened_at=now, open_count=F('open_count') + 1)
        if not updated:
            from django.db import IntegrityError, transaction
            try:
                with transaction.atomic():
                    cls.objects.create(user=user, course_id=course_id, lecture_id=lecture_id, last_opened_at=now)
            except IntegrityError:  # concurrent first open
                cls.objects.filter(user=user, course_id=course_id, lecture_id=lecture_id).update(
                    last_opened_at=now, open_count=F('open_count') + 1)


class LectureOpening(models.Model):
    """One opening of a lecture by a student: `LectureProgress` keeps only the first and the last time. Usage data, like
    WatchBeat: rows are never deleted or trimmed, also not with the student, course or lecture they name."""
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, related_name='+')
    course = models.ForeignKey(Course, on_delete=models.SET_NULL, null=True, related_name='+')
    lecture = models.ForeignKey(Lecture, on_delete=models.SET_NULL, null=True, related_name='+')
    opened_at = models.DateTimeField(default=timezone.now, db_index=True)

    class Meta:
        verbose_name = 'فتح محاضرة'
        verbose_name_plural = 'مرات فتح المحاضرات'

    def __str__(self):
        return f'{self.user_id} → {self.course_id}/{self.lecture_id}'


class WatchBeat(models.Model):
    """One heartbeat of the player as it was received (courses.progress): the raw record behind `covered` and the study
    time. Usage data: rows are never deleted or trimmed, also not with the student, course or lecture they name."""
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, related_name='+',
                             db_index=False)   # the index below starts with it
    course = models.ForeignKey(Course, on_delete=models.SET_NULL, null=True, related_name='+')
    lecture = models.ForeignKey(Lecture, on_delete=models.SET_NULL, null=True, related_name='+')
    created_at = models.DateTimeField(default=timezone.now)
    position = models.PositiveIntegerField()
    # what the player said it played since its last beat; null: a player that sends only its position
    segments = models.JSONField(null=True)

    class Meta:
        verbose_name = 'نبضة مشاهدة'
        verbose_name_plural = 'نبضات المشاهدة'
        indexes = [models.Index(fields=['user', 'lecture', 'created_at'], name='watchbeat_user_lecture')]

    def __str__(self):
        return f'{self.user_id} → {self.lecture_id} @ {self.position}'


class StudyDay(models.Model):
    """Seconds of lecture video a student actually watched on one local day (courses.progress heartbeat)."""
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='study_days')
    date = models.DateField()
    seconds = models.PositiveIntegerField(default=0)

    class Meta:
        verbose_name = 'يوم مذاكرة'
        verbose_name_plural = 'أيام المذاكرة'
        constraints = [models.UniqueConstraint(fields=['user', 'date'], name='uniq_study_day')]

    def __str__(self):
        return f'{self.user_id} {self.date}: {self.seconds}s'


class StudyGoal(models.Model):
    """A student's own weekly study goal, in minutes of watched lectures (Monday to Sunday, local time)."""
    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='study_goal')
    weekly_minutes = models.PositiveIntegerField(validators=[MinValueValidator(1), MaxValueValidator(10080)])
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = 'هدف أسبوعي'
        verbose_name_plural = 'الأهداف الأسبوعية'

    def __str__(self):
        return f'{self.user_id}: {self.weekly_minutes} min/week'


class ContentLockRule(models.Model):
    """A teacher's rule in one course: an exam that controls (locks) chosen items until the student has submitted it
    (optionally with at least `min_score_pct`). Default for every course: no rule = nothing locked (courses/locks.py)."""
    course = models.ForeignKey(Course, on_delete=models.CASCADE, related_name='lock_rules')
    assessment = models.ForeignKey(Assessment, on_delete=models.CASCADE, related_name='lock_rules',
                                   verbose_name='الاختبار المتحكم')
    min_score_pct = models.PositiveSmallIntegerField(null=True, blank=True,
                                                     validators=[MinValueValidator(1), MaxValueValidator(100)],
                                                     verbose_name='الحد الأدنى للدرجة (%)')
    is_active = models.BooleanField(default=True, verbose_name='القفل مفعّل')
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True,
                                   related_name='+')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = 'قاعدة قفل المحتوى'
        verbose_name_plural = 'قواعد قفل المحتوى'
        constraints = [models.UniqueConstraint(fields=['course', 'assessment'], name='uniq_lock_rule_course_exam')]

    def __str__(self):
        return f'{self.assessment_id} locks content in course {self.course_id}'


class ContentLockTarget(models.Model):
    """One item (unit, lecture, document or assessment) that a rule locks. A unit locks everything inside it."""
    rule = models.ForeignKey(ContentLockRule, on_delete=models.CASCADE, related_name='targets')
    module = models.ForeignKey(CourseModule, on_delete=models.CASCADE, null=True, blank=True, related_name='+')
    lecture = models.ForeignKey(Lecture, on_delete=models.CASCADE, null=True, blank=True, related_name='+')
    document = models.ForeignKey(Document, on_delete=models.CASCADE, null=True, blank=True, related_name='+')
    assessment = models.ForeignKey(Assessment, on_delete=models.CASCADE, null=True, blank=True, related_name='+')

    class Meta:
        constraints = [models.CheckConstraint(
            name='lock_target_exactly_one',
            condition=(models.Q(module__isnull=False, lecture__isnull=True, document__isnull=True, assessment__isnull=True)
                       | models.Q(module__isnull=True, lecture__isnull=False, document__isnull=True, assessment__isnull=True)
                       | models.Q(module__isnull=True, lecture__isnull=True, document__isnull=False, assessment__isnull=True)
                       | models.Q(module__isnull=True, lecture__isnull=True, document__isnull=True, assessment__isnull=False)))]

    @property
    def kind_id(self):
        for kind in ('module', 'lecture', 'document', 'assessment'):
            value = getattr(self, f'{kind}_id')
            if value:
                return kind, value
        return None, None


class ContentLockOverride(models.Model):
    """A teacher's exception for one student on one rule: the student is not held by it. Optional end time; a reason
    is required; revoking sets `revoked_at` (rows are never deleted: this is the log)."""
    rule = models.ForeignKey(ContentLockRule, on_delete=models.CASCADE, related_name='overrides')
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='lock_overrides')
    reason = models.CharField(max_length=300)
    expires_at = models.DateTimeField(null=True, blank=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True,
                                   related_name='+')
    created_at = models.DateTimeField(auto_now_add=True)
    revoked_at = models.DateTimeField(null=True, blank=True)
    revoked_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True,
                                   related_name='+')

    class Meta:
        ordering = ['-created_at']
