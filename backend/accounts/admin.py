from django.contrib import admin
from django.contrib.auth.admin import UserAdmin as BaseUserAdmin
from django.db import transaction

from .erasure import not_erased
from .erasure_admin import EraseOnDeleteMixin
from .models import User


@admin.register(User)
class UserAdmin(EraseOnDeleteMixin, BaseUserAdmin):
    list_display = ['phone_number', 'user_type', 'student_type', 'is_active', 'is_suspended', 'is_staff', 'date_joined']
    list_filter = ['user_type', 'student_type', 'is_active', 'is_suspended', 'is_staff']
    search_fields = ['phone_number']
    ordering = ['-date_joined']
    fieldsets = (
        (None, {'fields': ('phone_number', 'password')}),
        ('المعلومات', {'fields': ('user_type', 'student_type')}),
        ('الصلاحيات', {'fields': ('is_active', 'is_staff', 'is_superuser', 'groups', 'user_permissions')}),
        ('الإيقاف', {'fields': ('is_suspended', 'suspended_at', 'suspended_by', 'suspension_reason')}),
        ('التواريخ', {'fields': ('date_joined', 'last_login')}),
    )
    add_fieldsets = (
        (None, {
            'classes': ('wide',),
            'fields': ('phone_number', 'password1', 'password2', 'user_type', 'student_type'),
        }),
    )
    # Suspension is changed only via the student admin actions / dashboard (they revoke tokens).
    readonly_fields = ['date_joined', 'last_login', 'is_suspended', 'suspended_at', 'suspended_by', 'suspension_reason', 'accepted_terms_at']

    def get_queryset(self, request):
        return super().get_queryset(request).filter(not_erased())

    def user_change_password(self, request, *args, **kwargs):
        with transaction.atomic():   # Django saves the whole account here, without a transaction of its own
            return super().user_change_password(request, *args, **kwargs)
