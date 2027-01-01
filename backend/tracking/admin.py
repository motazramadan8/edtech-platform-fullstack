from django.contrib import admin

from accounts.erasure_admin import HoldAccountMixin
from core.feature_entitlements import GatedAdminMixin

from .models import BehaviorSession, BehaviorEvent


class KeptFigures(HoldAccountMixin):
    """Rows of a deleted account are figures: shown, never edited (a page opened before still holds the old texts)."""

    def has_change_permission(self, request, obj=None):
        return super().has_change_permission(request, obj) and (obj is None or obj.user.erased_at is None)


@admin.register(BehaviorSession)
class BehaviorSessionAdmin(KeptFigures, GatedAdminMixin, admin.ModelAdmin):
    feature_key = 'student_tracking'
    list_display = ["user", "session_id", "started_at", "ended_at", "total_idle_seconds", "page_views"]
    list_filter = ["started_at"]
    search_fields = ["user__phone_number", "session_id"]
    readonly_fields = ["started_at"]


@admin.register(BehaviorEvent)
class BehaviorEventAdmin(KeptFigures, GatedAdminMixin, admin.ModelAdmin):
    feature_key = 'student_tracking'
    list_display = ["user", "event_type", "page", "timestamp"]
    list_filter = ["event_type", "timestamp"]
    search_fields = ["user__phone_number", "session_id"]
    readonly_fields = ["timestamp"]
