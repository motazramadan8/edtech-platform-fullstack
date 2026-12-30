from django.urls import path
from rest_framework.routers import DefaultRouter

from core.feature_entitlements import gated
from vstream.playback import PlaybackView as VStreamPlaybackView

from . import hls_views
from .views import (
    CourseAssessmentViewSet, CourseModuleViewSet, CourseViewSet, DocumentDetailViewSet, LectureDetailViewSet,
    StartAssessmentView, SubmitAssessmentView, question_types,
)

router = DefaultRouter()
router.register(r'', CourseViewSet, basename='course')

urlpatterns = [
    path('question-types/', gated('exams', question_types), name='question-types'),
    # Encrypted HLS playback (token-authorised; see courses.hls_views)
    path('hls/<str:token>/master.m3u8', hls_views.master_playlist, name='hls-master'),
    path('hls/<str:token>/<int:height>.m3u8', hls_views.variant_playlist, name='hls-variant'),
    path('hls/<str:token>/key', hls_views.decryption_key, name='hls-key'),
] + router.urls + [
    path('<int:course_pk>/modules/', CourseModuleViewSet.as_view({'get': 'list'}), name='course-module-list'),
    path('<int:course_pk>/modules/<int:pk>/', CourseModuleViewSet.as_view({'get': 'retrieve'}),
         name='course-module-detail'),
    path('<int:course_pk>/modules/<int:module_pk>/assessments/', gated('exams', CourseAssessmentViewSet.as_view({'get': 'list'})),
         name='module-assessment-list'),
    path('<int:course_pk>/modules/<int:module_pk>/assessments/<int:pk>/',
         gated('exams', CourseAssessmentViewSet.as_view({'get': 'retrieve'})), name='module-assessment-detail'),
    path('<int:course_pk>/lectures/<int:pk>/', LectureDetailViewSet.as_view({'get': 'retrieve'}),
         name='course-lecture-detail'),
    path('<int:course_pk>/lectures/<int:pk>/playback/', LectureDetailViewSet.as_view({'get': 'playback'}),
         name='course-lecture-playback'),
    path('<int:course_pk>/lectures/<int:pk>/vstream/', VStreamPlaybackView.as_view(), name='course-lecture-vstream'),
    path('<int:course_pk>/lectures/<int:pk>/search/', LectureDetailViewSet.as_view({'get': 'search'}),
         name='course-lecture-search'),
    path('<int:course_pk>/lectures/<int:pk>/progress/', LectureDetailViewSet.as_view({'post': 'progress'}),
         name='course-lecture-progress'),
    path('<int:course_pk>/lectures/<int:pk>/complete/', LectureDetailViewSet.as_view({'post': 'complete', 'delete': 'complete'}),
         name='course-lecture-complete'),
    path('<int:course_pk>/documents/<int:pk>/', DocumentDetailViewSet.as_view({'get': 'retrieve'}),
         name='course-document-detail'),
    path('<int:course_pk>/assessments/<int:pk>/', gated('exams', CourseAssessmentViewSet.as_view({'get': 'retrieve'})),
         name='course-assessment-detail'),
    path('<int:course_pk>/assessments/<int:pk>/start/', gated('exams', StartAssessmentView.as_view()),
         name='course-assessment-start'),
    path('<int:course_pk>/assessments/<int:pk>/submit/', gated('exams', SubmitAssessmentView.as_view()),
         name='course-assessment-submit'),
]
