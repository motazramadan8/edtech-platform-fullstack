from django.db import models
from django.conf import settings
from core.choices import WEEKDAY_CHOICES
from settings_app.models import Nationality, Governorate, EducationSystem, ContactTimeSlot, EnglishLevel
from .choices import ACADEMIC_GRADE_CHOICES, GENDER_CHOICES


class GeneralSecondaryStudent(models.Model):
    # Identity
    first_name = models.CharField(max_length=50, verbose_name='الاسم الأول')
    second_name = models.CharField(max_length=50, verbose_name='الاسم الثاني')
    third_name = models.CharField(max_length=50, verbose_name='الاسم الثالث')
    last_name = models.CharField(max_length=50, verbose_name='اسم العائلة')
    age = models.PositiveSmallIntegerField(verbose_name='العمر')
    gender = models.CharField(max_length=1, choices=GENDER_CHOICES, verbose_name='الجنس')
    nationality = models.ForeignKey(Nationality, on_delete=models.PROTECT, verbose_name='الجنسية')

    # Academic
    governorate = models.ForeignKey(Governorate, on_delete=models.PROTECT, verbose_name='المحافظة')
    academic_grade = models.CharField(max_length=1, choices=ACADEMIC_GRADE_CHOICES, verbose_name='الصف الدراسي')
    education_system = models.ForeignKey(EducationSystem, on_delete=models.PROTECT, verbose_name='النظام التعليمي')
    school_name = models.CharField(max_length=200, verbose_name='اسم المدرسة')

    # Contact
    personal_phone = models.CharField(max_length=20, unique=True, verbose_name='رقم هاتف الطالب')
    father_phone = models.CharField(max_length=20, verbose_name='رقم هاتف الأب')
    mother_phone = models.CharField(max_length=20, verbose_name='رقم هاتف الأم')
    email = models.EmailField(blank=True, null=True, verbose_name='البريد الإلكتروني')
    guardian_occupation = models.CharField(max_length=200, verbose_name='مهنة ولي الأمر')
    preferred_contact_day = models.CharField(max_length=3, choices=WEEKDAY_CHOICES, verbose_name='يوم التواصل المفضل')
    preferred_contact_time = models.ForeignKey(ContactTimeSlot, on_delete=models.PROTECT, verbose_name='وقت التواصل المفضل')

    # Required Documents — birth certificate for everyone; national ID for Egyptians only
    # (enforced in GeneralSecondaryStudentRegistrationSerializer.validate).
    birth_certificate = models.ImageField(upload_to='student_docs/birth_certificates/', verbose_name='شهادة الميلاد')
    national_id_card = models.ImageField(upload_to='student_docs/national_ids/', blank=True,
                                         verbose_name='بطاقة الرقم القومي')

    # Additional Documents (non-Egyptians only)
    residence_permit = models.ImageField(upload_to='student_docs/residence/', blank=True, null=True, verbose_name='تصريح الإقامة')
    original_nationality_doc = models.ImageField(upload_to='student_docs/nationality/', blank=True, null=True, verbose_name='وثيقة الجنسية الأصلية')
    passport_copy = models.ImageField(upload_to='student_docs/passports/', blank=True, null=True, verbose_name='صورة جواز السفر')

    # System
    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='student_profile', verbose_name='المستخدم')
    is_approved = models.BooleanField(default=False, verbose_name='موافق عليه')
    approved_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL,
        null=True, blank=True, related_name='approved_school_students', verbose_name='تمت الموافقة بواسطة'
    )
    approved_at = models.DateTimeField(null=True, blank=True, verbose_name='تاريخ الموافقة')
    created_at = models.DateTimeField(auto_now_add=True, verbose_name='تاريخ الإنشاء')
    updated_at = models.DateTimeField(auto_now=True, verbose_name='آخر تحديث')

    class Meta:
        verbose_name = 'طالب ثانوية عامة'
        verbose_name_plural = 'طلاب الثانوية العامة'
        ordering = ['-created_at']
        # Track-independent on purpose: students.track_access.can_reset_password also needs the student's track
        # view + change permission, so it is applied per track like every other student permission.
        permissions = [('reset_password', "Can reset a student's password (tracks the user may manage)")]

    def __str__(self):
        return f'{self.first_name} {self.last_name} - {self.personal_phone}'

    @property
    def full_name(self):
        return f'{self.first_name} {self.second_name} {self.third_name} {self.last_name}'


class IGStudent(models.Model):
    first_name = models.CharField(max_length=50, verbose_name='الاسم الأول')
    second_name = models.CharField(max_length=50, verbose_name='الاسم الثاني')
    third_name = models.CharField(max_length=50, verbose_name='الاسم الثالث')
    last_name = models.CharField(max_length=50, verbose_name='اسم العائلة')
    age = models.PositiveSmallIntegerField(verbose_name='العمر')
    nationality = models.ForeignKey(Nationality, on_delete=models.PROTECT, verbose_name='الجنسية')
    whatsapp_number = models.CharField(max_length=20, unique=True, verbose_name='رقم واتساب')

    # Required Documents
    birth_certificate = models.ImageField(upload_to='student_docs/birth_certificates/', verbose_name='شهادة الميلاد')
    national_id_card = models.ImageField(upload_to='student_docs/national_ids/', verbose_name='بطاقة الرقم القومي')

    # System
    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='ig_student_profile', verbose_name='المستخدم')
    is_approved = models.BooleanField(default=False, verbose_name='موافق عليه')
    approved_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL,
        null=True, blank=True, related_name='approved_ig_students', verbose_name='تمت الموافقة بواسطة'
    )
    approved_at = models.DateTimeField(null=True, blank=True, verbose_name='تاريخ الموافقة')
    created_at = models.DateTimeField(auto_now_add=True, verbose_name='تاريخ الإنشاء')

    class Meta:
        verbose_name = 'طالب IG'
        verbose_name_plural = 'طلاب IG'
        ordering = ['-created_at']

    def __str__(self):
        return f'{self.first_name} {self.last_name} - {self.whatsapp_number}'

    @property
    def full_name(self):
        return f'{self.first_name} {self.second_name} {self.third_name} {self.last_name}'


class AdultLearner(models.Model):
    # Identity
    first_name = models.CharField(max_length=50, verbose_name='الاسم الأول')
    last_name = models.CharField(max_length=50, verbose_name='اسم العائلة')
    age = models.PositiveSmallIntegerField(verbose_name='العمر')
    gender = models.CharField(max_length=1, choices=GENDER_CHOICES, verbose_name='الجنس')
    nationality = models.ForeignKey(Nationality, on_delete=models.PROTECT, verbose_name='الجنسية')
    governorate = models.ForeignKey(Governorate, on_delete=models.PROTECT, verbose_name='المحافظة')

    # Contact
    phone_number = models.CharField(max_length=20, unique=True, verbose_name='رقم الهاتف')
    whatsapp_number = models.CharField(max_length=20, blank=True, null=True, verbose_name='رقم واتساب')
    email = models.EmailField(blank=True, null=True, verbose_name='البريد الإلكتروني')
    preferred_contact_time = models.ForeignKey(ContactTimeSlot, on_delete=models.PROTECT, verbose_name='وقت التواصل المفضل')
    preferred_contact_day = models.CharField(max_length=3, choices=WEEKDAY_CHOICES, verbose_name='يوم التواصل المفضل')

    # Learning Profile
    current_english_level = models.ForeignKey(EnglishLevel, on_delete=models.PROTECT, verbose_name='مستوى اللغة الحالي')
    learning_goal = models.TextField(verbose_name='هدف التعلم')
    occupation = models.CharField(max_length=200, blank=True, null=True, verbose_name='المهنة')

    # System
    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='adult_learner_profile', verbose_name='المستخدم')
    is_approved = models.BooleanField(default=False, verbose_name='موافق عليه')
    approved_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL,
        null=True, blank=True, related_name='approved_adult_learners', verbose_name='تمت الموافقة بواسطة'
    )
    approved_at = models.DateTimeField(null=True, blank=True, verbose_name='تاريخ الموافقة')
    created_at = models.DateTimeField(auto_now_add=True, verbose_name='تاريخ الإنشاء')
    updated_at = models.DateTimeField(auto_now=True, verbose_name='آخر تحديث')

    class Meta:
        verbose_name = 'متعلم بالغ'
        verbose_name_plural = 'المتعلمون البالغون'
        ordering = ['-created_at']

    def __str__(self):
        return f'{self.first_name} {self.last_name} - {self.phone_number}'


class ParentStudentLink(models.Model):
    """Explicit parent ↔ school-student relationship.

    Replaces the previous implicit matching of User.phone_number against
    father_phone / mother_phone at query time. Back-filled from existing data by
    migration 0002_parentstudentlink.
    """
    RELATION_CHOICES = [('FATHER', 'الأب'), ('MOTHER', 'الأم')]

    parent = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE,
        related_name='child_links', verbose_name='ولي الأمر'
    )
    student = models.ForeignKey(
        GeneralSecondaryStudent, on_delete=models.CASCADE,
        related_name='parent_links', verbose_name='الطالب'
    )
    relation = models.CharField(max_length=10, choices=RELATION_CHOICES, verbose_name='صلة القرابة')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = 'ربط ولي أمر'
        verbose_name_plural = 'روابط أولياء الأمور'
        constraints = [
            models.UniqueConstraint(fields=['parent', 'student', 'relation'], name='uniq_parent_student_relation'),
        ]

    def __str__(self):
        return f'{self.parent} → {self.student} ({self.relation})'


class FormerParentLink(models.Model):
    """A parent account that staff unlinked from this student by changing the father's or the mother's phone. The account
    stays as it was; this row only says for certain whose it was, so that erasing the student also erases a parent account
    left without any child (accounts/erasure.py). Nothing else reads it."""
    parent = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='former_child_links')
    student = models.ForeignKey(GeneralSecondaryStudent, on_delete=models.CASCADE, related_name='former_parent_links')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = 'ربط ولي أمر سابق'
        verbose_name_plural = 'روابط أولياء الأمور السابقة'
        constraints = [models.UniqueConstraint(fields=['parent', 'student'], name='uniq_former_parent_student')]



class StudentNote(models.Model):
    """Staff note about a student. Shared with the student and parents unless visible_to_family is off."""
    student = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE,
                                related_name='staff_notes', verbose_name='الطالب')
    author = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True,
                               related_name='+', verbose_name='الكاتب')
    category = models.ForeignKey('settings_app.NoteCategory', on_delete=models.PROTECT, null=True, blank=True,
                                 related_name='notes', verbose_name='التصنيف')
    body = models.TextField(verbose_name='الملاحظة')
    # Shown on the student's "My results" page and the parent dashboard. Staff switch it off for
    # internal-only remarks.
    visible_to_family = models.BooleanField(default=True, verbose_name='ظاهرة للطالب وولي الأمر')
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = 'ملاحظة على طالب'
        verbose_name_plural = 'ملاحظات على الطلاب'
        ordering = ['-created_at']
        indexes = [models.Index(fields=['student', '-created_at'], name='studentnote_student_idx')]
        permissions = [('manage_all_studentnotes', "Can edit or delete other staff members' notes")]

    def __str__(self):
        return f'{self.student_id}: {self.body[:40]}'
