from django.conf import settings
from django.contrib import admin
from django.urls import path, include, re_path

from core import views as core_views

urlpatterns = [
    path('admin/', admin.site.urls),
    path('api/auth/', include('accounts.urls')),
    path('api/students/', include('students.urls')),
    path('api/settings/', include('settings_app.urls')),
    path('api/courses/', include('courses.urls')),
    path('api/payments/', include('payments.urls')),
    path('api/dashboard/', include('dashboard_api.urls')),
    path('api/tracking/', include('tracking.urls')),
    path('api/parent/', include('accounts.parent_urls')),
    path('api/media/', include('media_access.urls')),
    path('api/client-config/', include('core.urls')),
    path('api/features/', core_views.features, name='features'),
    path('api/health/', core_views.health, name='health'),
]

if settings.DEBUG and settings.MEDIA_BACKEND == 'local':
    # Development only: serve PUBLIC media prefixes. Private files are never served
    # here — they require a signed URL (/api/media/f/<token>/).
    from django.views.static import serve
    from media_access.storage import PUBLIC_PREFIXES
    prefixes = '|'.join(p.rstrip('/') for p in PUBLIC_PREFIXES)
    urlpatterns += [
        re_path(rf'^media/(?P<path>(?:{prefixes})/.+)$', serve, {'document_root': settings.MEDIA_ROOT}),
    ]
