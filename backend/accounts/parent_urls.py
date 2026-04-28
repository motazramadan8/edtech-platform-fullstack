from django.urls import path
from .parent_views import ParentDashboardView

urlpatterns = [
    path('dashboard/', ParentDashboardView.as_view(), name='parent-dashboard'),
]
