from django.urls import path
from rest_framework.routers import DefaultRouter

from core.feature_entitlements import gated, gated_viewset

from .views import ProtectionStatusView, TrackEventView, BehaviorSessionViewSet, BehaviorEventViewSet

# Gated per route, never as a whole include (docs/design/all-modules-behind-flags.md §4.1): protection/ is core.
# The behaviour routes also keep the server flag `behavior_tracking` as a sub-switch (requires_flag in the views).
router = DefaultRouter()
router.register(r"sessions", gated_viewset('student_tracking', BehaviorSessionViewSet), basename="behavior-session")
router.register(r"events", gated_viewset('student_tracking', BehaviorEventViewSet), basename="behavior-event")

urlpatterns = [
    path("track/", gated('student_tracking', TrackEventView.as_view()), name="track-event"),
    # Core (§2.1, §8.1 row 2): content protection and its own events keep working with student_tracking OFF.
    path("protection/", ProtectionStatusView.as_view(), name="protection-status"),
] + router.urls
