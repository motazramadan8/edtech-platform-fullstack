"""Mounted by project/urls.py: student routes under /api/courses/ and /api/students/me/, staff under
/api/dashboard/speaking/ (before dashboard_api's router)."""
from django.urls import path

from . import guide_views, views

course_urlpatterns = [   # /api/courses/
    path('<int:course_pk>/assessments/<int:pk>/speaking/<int:question_pk>/recordings/',
         views.RecordingsView.as_view(), name='speaking-recordings'),
    path('<int:course_pk>/assessments/<int:pk>/speaking/<int:question_pk>/recordings/<int:recording_pk>/',
         views.RecordingDetailView.as_view(), name='speaking-recording'),
]

me_urlpatterns = [   # /api/students/me/
    path('speaking-usage/', views.MyUsageView.as_view(), name='my-speaking-usage'),
]

staff_urlpatterns = [   # /api/dashboard/speaking/
    path('questions/<int:pk>/guide/', guide_views.GuideView.as_view(), name='speaking-guide'),
    path('questions/<int:pk>/guide/audio/', guide_views.GuideAudioView.as_view(), name='speaking-guide-audio'),
    path('questions/<int:pk>/guide/word/', guide_views.GuideWordView.as_view(), name='speaking-guide-word'),
    path('settings/', views.SettingsView.as_view(), name='speaking-settings'),
    path('pool/', views.PoolView.as_view(), name='speaking-pool'),
    path('students/', views.StudentsView.as_view(), name='speaking-students'),
    path('students/<int:user_id>/limit/', views.StudentLimitView.as_view(), name='speaking-student-limit'),
    path('locales/', views.LocalesView.as_view(), name='speaking-locales'),
    path('packs/', views.PacksView.as_view(), name='speaking-packs'),
    path('extra-requests/', views.ExtraRequestsView.as_view(), name='speaking-extra-requests'),
    path('courses/<int:course_id>/estimate/', views.CourseEstimateView.as_view(), name='speaking-course-estimate'),
    path('audio/<str:token>/', views.AudioView.as_view(), name='speaking-audio'),
]
