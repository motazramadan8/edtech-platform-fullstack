"""Mounted by project/urls.py under /api/vstream/."""
from django.urls import path

from . import views

urlpatterns = [
    path('webhook/', views.WebhookView.as_view(), name='vstream-webhook'),
    path('videos/', views.VideoListView.as_view(), name='vstream-videos'),
    path('videos/<str:uuid>/', views.VideoDetailView.as_view(), name='vstream-video'),
]
