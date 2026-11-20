from django.contrib import admin, messages
from django.db import transaction

from .models import AdultLearner, GeneralSecondaryStudent, IGStudent
from .services import approve_student


class ApproveViaServiceMixin:
    """Admin approval MUST go through students.services.approve_student (same path as the dashboard):
    it sets is_approved/approved_by/approved_at AND activates the user. Never use queryset.update()."""

    actions = ['approve_selected']

    @admin.action(description='الموافقة على المحددين (وتفعيل الحساب)')
    def approve_selected(self, request, queryset):
        count = 0
        with transaction.atomic():
            for profile in queryset.select_related('user'):
                if profile.is_approved and profile.user.is_active:
                    continue
                approve_student(profile, request.user)
                count += 1
        self.message_user(request, f'تمت الموافقة على {count}', messages.SUCCESS)


@admin.register(GeneralSecondaryStudent)
class GeneralSecondaryStudentAdmin(ApproveViaServiceMixin, admin.ModelAdmin):
    list_display = ['full_name', 'academic_grade', 'governorate', 'personal_phone', 'is_approved', 'approved_at', 'created_at']
    list_filter = ['academic_grade', 'education_system', 'governorate', 'is_approved']
    search_fields = ['first_name', 'last_name', 'personal_phone', 'father_phone', 'mother_phone']
    readonly_fields = ['is_approved', 'approved_by', 'approved_at', 'created_at', 'updated_at', 'user']


@admin.register(IGStudent)
class IGStudentAdmin(ApproveViaServiceMixin, admin.ModelAdmin):
    list_display = ['full_name', 'nationality', 'whatsapp_number', 'is_approved', 'approved_at', 'created_at']
    list_filter = ['nationality', 'is_approved']
    search_fields = ['first_name', 'last_name', 'whatsapp_number']
    readonly_fields = ['is_approved', 'approved_by', 'approved_at', 'created_at', 'user']


@admin.register(AdultLearner)
class AdultLearnerAdmin(ApproveViaServiceMixin, admin.ModelAdmin):
    list_display = ['first_name', 'last_name', 'phone_number', 'governorate', 'current_english_level', 'is_approved', 'approved_at']
    list_filter = ['governorate', 'current_english_level', 'is_approved']
    search_fields = ['first_name', 'last_name', 'phone_number']
    readonly_fields = ['is_approved', 'approved_by', 'approved_at', 'created_at', 'updated_at', 'user']

