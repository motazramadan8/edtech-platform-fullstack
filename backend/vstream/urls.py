"""Mounted by project/urls.py under /api/vstream/."""
from django.urls import path

from . import views
from .playback import StaffPlaybackView

urlpatterns = [
    path('webhook/', views.WebhookView.as_view(), name='vstream-webhook'),
    path('videos/', views.VideoListView.as_view(), name='vstream-videos'),
    path('videos/<str:uuid>/', views.VideoDetailView.as_view(), name='vstream-video'),
    path('videos/<str:uuid>/reprocess/', views.VideoReprocessView.as_view(), name='vstream-video-reprocess'),
    path('upload-session/', views.UploadSessionView.as_view(), name='vstream-upload-session'),
    path('upload-status/<str:uuid>/', views.UploadStatusView.as_view(), name='vstream-upload-status'),
    path('lectures/<int:pk>/playback/', StaffPlaybackView.as_view(), name='vstream-staff-playback'),
    path('demo-player/<str:uuid>/', views.DemoPlayerView.as_view(), name='vstream-demo-player'),
    path('demo-tus/<str:uuid>/', views.DemoTusView.as_view(), name='vstream-demo-tus'),
]
