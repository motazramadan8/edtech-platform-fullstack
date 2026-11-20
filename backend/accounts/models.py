from django.contrib.auth.models import AbstractBaseUser, PermissionsMixin
from django.db import models
from .managers import UserManager
from .choices import USER_TYPE_CHOICES, STUDENT_TYPE_CHOICES


class User(AbstractBaseUser, PermissionsMixin):
    phone_number = models.CharField(max_length=20, unique=True, verbose_name='رقم الهاتف')
    # NOTE: values are stored normalized (core.phone.normalize_phone).
    user_type = models.CharField(max_length=10, choices=USER_TYPE_CHOICES, default='STUDENT', verbose_name='نوع المستخدم')
    student_type = models.CharField(max_length=10, choices=STUDENT_TYPE_CHOICES, null=True, blank=True, verbose_name='نوع الطالب')
    is_active = models.BooleanField(default=True, verbose_name='نشط')
    is_staff = models.BooleanField(default=False, verbose_name='طاقم العمل')
    date_joined = models.DateTimeField(auto_now_add=True, verbose_name='تاريخ التسجيل')

    objects = UserManager()

    USERNAME_FIELD = 'phone_number'
    REQUIRED_FIELDS = []

    class Meta:
        verbose_name = 'مستخدم'
        verbose_name_plural = 'المستخدمون'
        permissions = [('manage_staff', 'Can manage staff accounts and roles')]

    def __str__(self):
        return self.phone_number
