from django.urls import path
from rest_framework.routers import DefaultRouter

from core.feature_entitlements import gated, gated_viewset

from .views import ProtectionStatusView, TrackEventView, BehaviorSessionViewSet, BehaviorEventViewSet

# Gated per route, never as a whole include (docs/design/all-modules-behind-flags.md §4.1): protection/ is core.
# The staff read routes (sessions/, events/) are gated on module_on (sub_switch=True): `behavior_tracking` OFF answers
# exactly like the key OFF. track/ (the student app's ingest) keeps requires_flag('behavior_tracking') in the view.
router = DefaultRouter()
router.register(r"sessions", gated_viewset('student_tracking', BehaviorSessionViewSet, sub_switch=True), basename="behavior-session")
router.register(r"events", gated_viewset('student_tracking', BehaviorEventViewSet, sub_switch=True), basename="behavior-event")

urlpatterns = [
    path("track/", gated('student_tracking', TrackEventView.as_view()), name="track-event"),
    # Core (§2.1, §8.1 row 2): content protection and its own events keep working with student_tracking OFF.
    path("protection/", ProtectionStatusView.as_view(), name="protection-status"),
] + router.urls
