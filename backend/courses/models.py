from django.conf import settings
from django.db import models
from settings_app.models import EducationSystem, EnglishLevel
from .choices import ASSESSMENT_TYPE_CHOICES, QUESTION_TYPE_CHOICES


class Course(models.Model):
    title = models.CharField(max_length=200, verbose_name='عنوان الكورس')
    description = models.TextField(blank=True, verbose_name='وصف الكورس')
    thumbnail = models.ImageField(upload_to='courses/thumbnails/', blank=True, null=True, verbose_name='صورة الكورس')
    price = models.DecimalField(
        max_digits=8, decimal_places=2, default=0,
        verbose_name='السعر (جنيه)',
        help_text='اترك السعر 0 لجعل الكورس مجانياً ومتاحاً للجميع.'
    )
    education_systems = models.ManyToManyField(
        EducationSystem, blank=True, related_name='courses', verbose_name='الأنظمة التعليمية'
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
    order = models.PositiveIntegerField(default=0, verbose_name='الترتيب')
    created_at = models.DateTimeField(auto_now_add=True, verbose_name='تاريخ الإنشاء')
    updated_at = models.DateTimeField(auto_now=True, verbose_name='آخر تحديث')

    class Meta:
        verbose_name = 'كورس'
        verbose_name_plural = 'الكورسات'
        ordering = ['order', 'title']

    def __str__(self):
        return self.title

    @property
    def is_free(self):
        return self.price is None or self.price <= 0


class CourseModule(models.Model):
    course = models.ForeignKey(Course, on_delete=models.CASCADE, related_name='modules', verbose_name='الكورس')
    parent = models.ForeignKey(
        'self', on_delete=models.CASCADE, null=True, blank=True,
        related_name='children', verbose_name='الوحدة الأم',
        help_text='اتركه فارغاً للوحدات الرئيسية. اختر وحدة أم لإنشاء وحدة فرعية.'
    )
    title = models.CharField(max_length=200, verbose_name='عنوان الوحدة')
    description = models.TextField(blank=True, verbose_name='وصف الوحدة')
    image = models.ImageField(upload_to='courses/modules/', blank=True, null=True, verbose_name='صورة الوحدة')
    order = models.PositiveIntegerField(default=0, verbose_name='الترتيب')
    is_active = models.BooleanField(default=True, verbose_name='نشط')

    class Meta:
        verbose_name = 'وحدة'
        verbose_name_plural = 'الوحدات'
        ordering = ['order', 'title']

    def __str__(self):
        if self.parent:
            return f'{self.parent} ← {self.title}'
        return f'{self.course.title} — {self.title}'


class Lecture(models.Model):
    module = models.ForeignKey(CourseModule, on_delete=models.CASCADE, related_name='lectures', verbose_name='الوحدة')
    title = models.CharField(max_length=200, verbose_name='عنوان المحاضرة')
    description = models.TextField(blank=True, verbose_name='وصف المحاضرة')
    video_url = models.URLField(blank=True, verbose_name='رابط الفيديو')
    video_file = models.FileField(upload_to='courses/lectures/', blank=True, null=True, verbose_name='ملف الفيديو')
    duration = models.PositiveIntegerField(null=True, blank=True, verbose_name='المدة (بالدقائق)')
    order = models.PositiveIntegerField(default=0, verbose_name='الترتيب')
    is_active = models.BooleanField(default=True, verbose_name='نشط')

    class Meta:
        verbose_name = 'محاضرة'
        verbose_name_plural = 'المحاضرات'
        ordering = ['order', 'title']

    def __str__(self):
        return f'{self.module.title} — {self.title}'


class Document(models.Model):
    module = models.ForeignKey(CourseModule, on_delete=models.CASCADE, related_name='documents', verbose_name='الوحدة')
    title = models.CharField(max_length=200, verbose_name='عنوان المستند')
    file = models.FileField(upload_to='courses/documents/', verbose_name='ملف المستند')
    description = models.TextField(blank=True, verbose_name='وصف المستند')
    order = models.PositiveIntegerField(default=0, verbose_name='الترتيب')
    is_active = models.BooleanField(default=True, verbose_name='نشط')

    class Meta:
        verbose_name = 'مستند'
        verbose_name_plural = 'المستندات'
        ordering = ['order', 'title']

    def __str__(self):
        return f'{self.module.title} — {self.title}'


class Assessment(models.Model):
    module = models.ForeignKey(CourseModule, on_delete=models.CASCADE, related_name='assessments', verbose_name='الوحدة')
    title = models.CharField(max_length=200, verbose_name='عنوان التقييم')
    description = models.TextField(blank=True, verbose_name='وصف التقييم')
    assessment_type = models.CharField(
        max_length=10, choices=ASSESSMENT_TYPE_CHOICES, verbose_name='نوع التقييم'
    )
    time_limit = models.PositiveIntegerField(null=True, blank=True, verbose_name='الوقت المحدد (بالدقائق)')
    order = models.PositiveIntegerField(default=0, verbose_name='الترتيب')
    is_active = models.BooleanField(default=True, verbose_name='نشط')

    class Meta:
        verbose_name = 'تقييم'
        verbose_name_plural = 'التقييمات'
        ordering = ['order', 'title']

    def __str__(self):
        return f'{self.module.title} — {self.title} ({self.get_assessment_type_display()})'


class Question(models.Model):
    assessment = models.ForeignKey(
        Assessment, on_delete=models.CASCADE, related_name='questions', verbose_name='التقييم'
    )
    question_type = models.CharField(max_length=15, choices=QUESTION_TYPE_CHOICES, verbose_name='نوع السؤال')
    text = models.TextField(verbose_name='نص السؤال')
    image = models.ImageField(
        upload_to='courses/questions/', blank=True, null=True, verbose_name='صورة السؤال'
    )
    order = models.PositiveIntegerField(default=0, verbose_name='الترتيب')
    max_selections = models.PositiveIntegerField(
        null=True, blank=True,
        verbose_name='الحد الأقصى للاختيارات',
        help_text='للأسئلة من نوع "اختيار متعدد" فقط'
    )

    class Meta:
        verbose_name = 'سؤال'
        verbose_name_plural = 'الأسئلة'
        ordering = ['order']

    def __str__(self):
        return f'سؤال {self.order}: {self.text[:60]}'


class QuestionChoice(models.Model):
    question = models.ForeignKey(
        Question, on_delete=models.CASCADE, related_name='choices', verbose_name='السؤال'
    )
    text = models.CharField(max_length=500, verbose_name='نص الخيار')
    is_correct = models.BooleanField(default=False, verbose_name='إجابة صحيحة')
    order = models.PositiveIntegerField(default=0, verbose_name='الترتيب')

    class Meta:
        verbose_name = 'خيار'
        verbose_name_plural = 'الخيارات'
        ordering = ['order']

    def __str__(self):
        return f'{"✓" if self.is_correct else "✗"} {self.text}'


class AssessmentAttempt(models.Model):
    """Stores a student's full submission for one assessment attempt."""
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE,
        related_name='assessment_attempts', verbose_name='المستخدم'
    )
    assessment = models.ForeignKey(
        Assessment, on_delete=models.CASCADE,
        related_name='attempts', verbose_name='التقييم'
    )
    score = models.PositiveIntegerField(default=0, verbose_name='الإجابات الصحيحة')
    total_scoreable = models.PositiveIntegerField(default=0, verbose_name='الأسئلة القابلة للتقييم')
    score_pct = models.FloatField(default=0.0, verbose_name='النسبة المئوية')
    duration_seconds = models.PositiveIntegerField(default=0, verbose_name='المدة (ثانية)')
    submitted_at = models.DateTimeField(auto_now_add=True, verbose_name='وقت التسليم')
    # answers: list of dicts, one per question, with full context for display
    # [{id, text, type, selected_ids, text_answer, correct_ids, is_correct, choices:[{id,text}]}]
    answers = models.JSONField(default=list, verbose_name='الإجابات')

    class Meta:
        verbose_name = 'محاولة اختبار'
        verbose_name_plural = 'محاولات الاختبارات'
        ordering = ['-submitted_at']

    def __str__(self):
        return f'{self.user} — {self.assessment} ({self.score_pct:.0f}%)'
