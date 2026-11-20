from django.urls import path

from .views import client_config

urlpatterns = [path('', client_config, name='client-config')]
