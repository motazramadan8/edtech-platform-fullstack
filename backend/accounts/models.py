from django.contrib.auth.models import AbstractBaseUser, PermissionsMixin
from django.conf import settings
from django.db import models
from .managers import UserManager
from .choices import USER_TYPE_CHOICES, STUDENT_TYPE_CHOICES


class User(AbstractBaseUser, PermissionsMixin):
    phone_number = models.CharField(max_length=20, unique=True, verbose_name='رقم الهاتف')
    # Display name for staff accounts (students/parents keep their names on their profiles).
    full_name = models.CharField(max_length=150, blank=True, default='', verbose_name='الاسم')
    # NOTE: values are stored normalized (core.phone.normalize_phone).
    user_type = models.CharField(max_length=10, choices=USER_TYPE_CHOICES, default='STUDENT', verbose_name='نوع المستخدم')
    student_type = models.CharField(max_length=10, choices=STUDENT_TYPE_CHOICES, null=True, blank=True, verbose_name='نوع الطالب')
    is_active = models.BooleanField(default=True, verbose_name='نشط')
    is_staff = models.BooleanField(default=False, verbose_name='طاقم العمل')
    date_joined = models.DateTimeField(auto_now_add=True, verbose_name='تاريخ التسجيل')

    # Suspension is an admin action independent of registration approval: a suspended
    # student keeps is_approved=True on their profile but cannot log in (is_active=False).
    # Always change these through students.services.suspend_student / unsuspend_student.
    is_suspended = models.BooleanField(default=False, verbose_name='موقوف')
    suspended_at = models.DateTimeField(null=True, blank=True, verbose_name='تاريخ الإيقاف')
    suspended_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True,
        related_name='+', verbose_name='تم الإيقاف بواسطة'
    )
    suspension_reason = models.TextField(blank=True, default='', verbose_name='سبب الإيقاف')

    # Set when staff reset the password (students.services.reset_student_password): the student app keeps the user
    # on the change-password screen until they choose their own; accounts.views.ChangePasswordView clears it.
    must_change_password = models.BooleanField(default=False, db_default=False, verbose_name='يجب تغيير كلمة المرور')

    # When the student ticked "I agree to the terms and the privacy policy" on sign-up
    # (students.serializers.RegistrationPasswordMixin, accept_terms). Empty for staff, parents and older accounts.
    accepted_terms_at = models.DateTimeField(null=True, blank=True, verbose_name='تاريخ الموافقة على الشروط')

    # Set when the account was erased (accounts/erasure.py, docs/ACCOUNT_ERASURE.md): the row holds no person any more,
    # only the kept usage and sales figures still point at it. Every list of people leaves such rows out.
    erased_at = models.DateTimeField(null=True, blank=True, editable=False, verbose_name='تاريخ مسح البيانات')

    objects = UserManager()

    USERNAME_FIELD = 'phone_number'
    REQUIRED_FIELDS = []

    class Meta:
        verbose_name = 'مستخدم'
        verbose_name_plural = 'المستخدمون'
        permissions = [('manage_staff', 'Can manage staff accounts and roles')]

    def __str__(self):
        return self.phone_number


class AccountErasure(models.Model):
    """The audit of one erased account: who, when and the random number that replaced the person. Never what was erased.

    Plain ids instead of foreign keys, so that the audit outlives every account it names and blocks no deletion."""
    number = models.BigIntegerField(unique=True, verbose_name='رقم الحساب المجهول')
    user_ref = models.BigIntegerField(unique=True)   # the anonymous row the kept figures point at
    by_ref = models.BigIntegerField(null=True, blank=True)   # the staff account that did it; null: no signed-in person
    source = models.CharField(max_length=20, blank=True, default='')   # staff_app | django_admin | parent_of_student
    erased_at = models.DateTimeField()
    # Stored names of files that still wait to be deleted: written with the erasure, emptied once the files are gone, so a
    # crash or a storage failure between the two never leaves a file nobody knows of (manage.py finish_erasures).
    pending_files = models.JSONField(default=list, blank=True)

    class Meta:
        verbose_name = 'مسح حساب'
        verbose_name_plural = 'عمليات مسح الحسابات'
        ordering = ['-erased_at', '-id']

    def __str__(self):
        return f'erased-{self.number}'
