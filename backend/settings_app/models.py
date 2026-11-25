from django.db import models


class Nationality(models.Model):
    name_ar = models.CharField(max_length=100, verbose_name='الاسم بالعربية')
    name_en = models.CharField(max_length=100, verbose_name='الاسم بالإنجليزية')
    is_active = models.BooleanField(default=True, verbose_name='نشط')
    order = models.PositiveIntegerField(default=0, verbose_name='الترتيب')

    class Meta:
        verbose_name = 'جنسية'
        verbose_name_plural = 'الجنسيات'
        ordering = ['order', 'name_ar']

    def __str__(self):
        return self.name_ar

    @property
    def is_local(self):
        """True for the local (Egyptian) nationality — drives which registration documents are required."""
        from django.conf import settings
        return self.name_ar == getattr(settings, 'LOCAL_NATIONALITY_NAME', 'مصرية')


class Governorate(models.Model):
    name_ar = models.CharField(max_length=100, verbose_name='الاسم بالعربية')
    name_en = models.CharField(max_length=100, verbose_name='الاسم بالإنجليزية')
    is_active = models.BooleanField(default=True, verbose_name='نشط')
    order = models.PositiveIntegerField(default=0, verbose_name='الترتيب')

    class Meta:
        verbose_name = 'محافظة'
        verbose_name_plural = 'المحافظات'
        ordering = ['order', 'name_ar']

    def __str__(self):
        return self.name_ar


class EducationSystem(models.Model):
    name_ar = models.CharField(max_length=100, verbose_name='الاسم بالعربية')
    name_en = models.CharField(max_length=100, verbose_name='الاسم بالإنجليزية')
    is_active = models.BooleanField(default=True, verbose_name='نشط')
    order = models.PositiveIntegerField(default=0, verbose_name='الترتيب')

    class Meta:
        verbose_name = 'نظام تعليمي'
        verbose_name_plural = 'الأنظمة التعليمية'
        ordering = ['order', 'name_ar']

    def __str__(self):
        return self.name_ar


class ContactTimeSlot(models.Model):
    label_ar = models.CharField(max_length=100, verbose_name='التسمية بالعربية')
    label_en = models.CharField(max_length=100, verbose_name='التسمية بالإنجليزية')
    is_active = models.BooleanField(default=True, verbose_name='نشط')
    order = models.PositiveIntegerField(default=0, verbose_name='الترتيب')

    class Meta:
        verbose_name = 'وقت التواصل'
        verbose_name_plural = 'أوقات التواصل'
        ordering = ['order']

    def __str__(self):
        return self.label_ar


class EnglishLevel(models.Model):
    name_ar = models.CharField(max_length=100, verbose_name='الاسم بالعربية')
    name_en = models.CharField(max_length=100, verbose_name='الاسم بالإنجليزية')
    is_active = models.BooleanField(default=True, verbose_name='نشط')
    order = models.PositiveIntegerField(default=0, verbose_name='الترتيب')

    class Meta:
        verbose_name = 'مستوى اللغة الإنجليزية'
        verbose_name_plural = 'مستويات اللغة الإنجليزية'
        ordering = ['order']

    def __str__(self):
        return self.name_ar


class NoteCategory(models.Model):
    """Category of internal staff notes on a student (students.StudentNote)."""
    name_ar = models.CharField(max_length=100, verbose_name='الاسم بالعربية')
    name_en = models.CharField(max_length=100, verbose_name='الاسم بالإنجليزية')
    is_active = models.BooleanField(default=True, verbose_name='نشط')
    order = models.PositiveIntegerField(default=0, verbose_name='الترتيب')

    class Meta:
        verbose_name = 'تصنيف ملاحظة'
        verbose_name_plural = 'تصنيفات الملاحظات'
        ordering = ['order', 'name_ar']

    def __str__(self):
        return self.name_ar
