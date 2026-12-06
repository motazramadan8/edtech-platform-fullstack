"""Staff and own-results routes. Student lecture routes live in course_urls.py (under /api/courses/)."""
from django.urls import path

from . import results_views, studio_views as sv

studio_urlpatterns = [   # /api/dashboard/studio/
    path('lectures/', sv.StudioLectureCreateView.as_view(), name='studio-lecture-create'),
    path('lectures/<int:pk>/', sv.StudioLectureView.as_view(), name='studio-lecture'),
    path('lectures/<int:pk>/publish/', sv.StudioPublishView.as_view(), name='studio-lecture-publish'),
    path('lectures/<int:pk>/upload/', sv.StudioUploadTicketView.as_view(), name='studio-lecture-upload'),
    path('lectures/<int:pk>/upload/file/', sv.StudioUploadFileView.as_view(), name='studio-lecture-upload-file'),
    path('lectures/<int:pk>/status/', sv.StudioStatusView.as_view(), name='studio-lecture-status'),
    path('lectures/<int:pk>/duration/', sv.StudioDurationView.as_view(), name='studio-lecture-duration'),
    path('lectures/<int:pk>/chapters/', sv.StudioChaptersView.as_view(), name='studio-lecture-chapters'),
    path('lectures/<int:pk>/checkpoints/', sv.StudioCheckpointsView.as_view(), name='studio-lecture-checkpoints'),
    path('lectures/<int:pk>/checkpoints/<int:cp>/', sv.StudioCheckpointDetailView.as_view(),
         name='studio-lecture-checkpoint'),
]

dashboard_results_urlpatterns = [   # /api/dashboard/interactive/
    path('students/<int:user_id>/results/', results_views.StudentInteractiveResultsView.as_view(),
         name='interactive-student-results'),
    path('lectures/<int:pk>/results/', sv.StudioLectureResultsView.as_view(), name='interactive-lecture-results'),
]

me_urlpatterns = [   # /api/interactive/
    path('me/results/', results_views.MyInteractiveResultsView.as_view(), name='interactive-my-results'),
]
