from django.urls import path

from . import views

urlpatterns = [
    path('settings/', views.SettingsView.as_view(), name='device-limit-settings'),
    path('<int:user_id>/', views.StudentDevicesView.as_view(), name='student-devices'),
    path('<int:user_id>/limit/', views.StudentLimitView.as_view(), name='student-device-limit'),
    path('<int:user_id>/devices/<int:pk>/remove/', views.RemoveDeviceView.as_view(), name='student-device-remove'),
]
