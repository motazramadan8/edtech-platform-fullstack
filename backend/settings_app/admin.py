from django.contrib import admin
from .models import Nationality, Governorate, EducationSystem, ContactTimeSlot, EnglishLevel


@admin.register(Nationality)
class NationalityAdmin(admin.ModelAdmin):
    list_display = ['name_ar', 'name_en', 'is_active', 'order']
    list_editable = ['is_active', 'order']
    search_fields = ['name_ar', 'name_en']


@admin.register(Governorate)
class GovernorateAdmin(admin.ModelAdmin):
    list_display = ['name_ar', 'name_en', 'is_active', 'order']
    list_editable = ['is_active', 'order']
    search_fields = ['name_ar', 'name_en']


@admin.register(EducationSystem)
class EducationSystemAdmin(admin.ModelAdmin):
    list_display = ['name_ar', 'name_en', 'is_active', 'order']
    list_editable = ['is_active', 'order']
    search_fields = ['name_ar', 'name_en']


@admin.register(ContactTimeSlot)
class ContactTimeSlotAdmin(admin.ModelAdmin):
    list_display = ['label_ar', 'label_en', 'is_active', 'order']
    list_editable = ['is_active', 'order']


@admin.register(EnglishLevel)
class EnglishLevelAdmin(admin.ModelAdmin):
    list_display = ['name_ar', 'name_en', 'is_active', 'order']
    list_editable = ['is_active', 'order']
