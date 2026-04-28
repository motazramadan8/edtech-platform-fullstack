from django.urls import path
from rest_framework.routers import DefaultRouter
from .views import TrackEventView, BehaviorSessionViewSet, BehaviorEventViewSet

router = DefaultRouter()
router.register(r"sessions", BehaviorSessionViewSet, basename="behavior-session")
router.register(r"events", BehaviorEventViewSet, basename="behavior-event")

urlpatterns = [
    path("track/", TrackEventView.as_view(), name="track-event"),
] + router.urls
