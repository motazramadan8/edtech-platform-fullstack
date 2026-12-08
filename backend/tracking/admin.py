from django.contrib import admin

from core.feature_entitlements import GatedAdminMixin

from .models import BehaviorSession, BehaviorEvent


@admin.register(BehaviorSession)
class BehaviorSessionAdmin(GatedAdminMixin, admin.ModelAdmin):
    feature_key = 'student_tracking'
    list_display = ["user", "session_id", "started_at", "ended_at", "total_idle_seconds", "page_views"]
    list_filter = ["started_at"]
    search_fields = ["user__phone_number", "session_id"]
    readonly_fields = ["started_at"]


@admin.register(BehaviorEvent)
class BehaviorEventAdmin(GatedAdminMixin, admin.ModelAdmin):
    feature_key = 'student_tracking'
    list_display = ["user", "event_type", "page", "timestamp"]
    list_filter = ["event_type", "timestamp"]
    search_fields = ["user__phone_number", "session_id"]
    readonly_fields = ["timestamp"]
