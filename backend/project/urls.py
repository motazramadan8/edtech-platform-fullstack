from django.conf import settings
from django.contrib import admin
from django.urls import path, include, re_path

from core import views as core_views
from interactive import urls as interactive_urls
from learning_report import views as learning_views
from observability import views as observability_views
from speaking import urls as speaking_urls

urlpatterns = [
    path('admin/', admin.site.urls),
    path('api/auth/', include('accounts.urls')),
    path('api/students/', include('students.urls')),
    path('api/settings/', include('settings_app.urls')),
    path('api/courses/', include('courses.urls')),
    # Chapters / in-video questions of a lecture in a course (404 unless their signed feature is on).
    path('api/courses/', include('interactive.course_urls')),
    # Speaking recordings of a student (404 unless the signed feature `ai_speaking` is on).
    path('api/courses/', include(speaking_urls.course_urlpatterns)),
    path('api/payments/', include('payments.urls')),
    # Lecture studio + interactive-question results (404 unless their signed feature is on). Before dashboard_api.
    path('api/dashboard/studio/', include(interactive_urls.studio_urlpatterns)),
    path('api/dashboard/interactive/', include(interactive_urls.dashboard_results_urlpatterns)),
    path('api/dashboard/speaking/', include(speaking_urls.staff_urlpatterns)),
    # Devices per student (404 unless the signed feature `device_limit` is on).
    path('api/dashboard/student-devices/', include('devices.urls')),
    path('api/dashboard/', include('dashboard_api.urls')),
    path('api/tracking/', include('tracking.urls')),
    path('api/parent/', include('accounts.parent_urls')),
    path('api/media/', include('media_access.urls')),
    path('api/client-config/', include('core.urls')),
    path('api/students/me/', include(speaking_urls.me_urlpatterns)),
    # VStream webhook placeholder (404 unless the signed feature `vstream_video` is on).
    path('api/vstream/', include('vstream.urls')),
    path('api/features/', core_views.features, name='features'),
    path('api/interactive/', include(interactive_urls.me_urlpatterns)),
    path('api/notifications/', include('notifications.urls')),
    path('api/health/', core_views.health, name='health'),
    path('api/status/', core_views.service_status, name='service-status'),
    # Internal only (observability/views.py): never proxied by the host Nginx; 404 without the shared secret.
    path('internal/stats/', observability_views.internal_stats, name='internal-stats'),
    path('internal/sales-events/', observability_views.internal_sales_events, name='internal-sales-events'),
    path('internal/sales-totals/', observability_views.internal_sales_totals, name='internal-sales-totals'),
    path('internal/sales-events/ack/', observability_views.internal_sales_events_ack,
         name='internal-sales-events-ack'),
    path('internal/learning/', learning_views.internal_learning, name='internal-learning'),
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
