from django.contrib import admin
from .models import GeneralSecondaryStudent, IGStudent, AdultLearner


@admin.register(GeneralSecondaryStudent)
class GeneralSecondaryStudentAdmin(admin.ModelAdmin):
    list_display = ['full_name', 'academic_grade', 'governorate', 'personal_phone', 'is_approved', 'approved_at', 'created_at']
    list_filter = ['academic_grade', 'education_system', 'governorate', 'is_approved']
    search_fields = ['first_name', 'last_name', 'personal_phone', 'father_phone', 'mother_phone']
    readonly_fields = ['approved_by', 'approved_at', 'created_at', 'updated_at', 'user']
    actions = ['approve_students']

    def approve_students(self, request, queryset):
        from django.utils.timezone import now
        queryset.update(is_approved=True, approved_by=request.user, approved_at=now())
    approve_students.short_description = 'الموافقة على الطلاب المحددين'


@admin.register(IGStudent)
class IGStudentAdmin(admin.ModelAdmin):
    list_display = ['full_name', 'nationality', 'whatsapp_number', 'is_approved', 'approved_at', 'created_at']
    list_filter = ['nationality', 'is_approved']
    search_fields = ['first_name', 'last_name', 'whatsapp_number']
    readonly_fields = ['approved_by', 'approved_at', 'created_at', 'user']
    actions = ['approve_students']

    def approve_students(self, request, queryset):
        from django.utils.timezone import now
        queryset.update(is_approved=True, approved_by=request.user, approved_at=now())
    approve_students.short_description = 'الموافقة على الطلاب المحددين'


@admin.register(AdultLearner)
class AdultLearnerAdmin(admin.ModelAdmin):
    list_display = ['first_name', 'last_name', 'phone_number', 'governorate', 'current_english_level', 'is_approved', 'approved_at']
    list_filter = ['governorate', 'current_english_level', 'is_approved']
    search_fields = ['first_name', 'last_name', 'phone_number']
    readonly_fields = ['approved_by', 'approved_at', 'created_at', 'updated_at', 'user']
    actions = ['approve_learners']

    def approve_learners(self, request, queryset):
        from django.utils.timezone import now
        queryset.update(is_approved=True, approved_by=request.user, approved_at=now())
    approve_learners.short_description = 'الموافقة على المتعلمين المحددين'
