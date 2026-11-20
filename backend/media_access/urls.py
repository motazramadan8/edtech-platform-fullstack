from django.urls import path

from .views import serve_signed_file

urlpatterns = [
    path('f/<str:token>/', serve_signed_file, name='media-signed-file'),
]
