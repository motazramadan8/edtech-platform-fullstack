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

    objects = UserManager()

    USERNAME_FIELD = 'phone_number'
    REQUIRED_FIELDS = []

    class Meta:
        verbose_name = 'مستخدم'
        verbose_name_plural = 'المستخدمون'
        permissions = [('manage_staff', 'Can manage staff accounts and roles')]

    def __str__(self):
        return self.phone_number
