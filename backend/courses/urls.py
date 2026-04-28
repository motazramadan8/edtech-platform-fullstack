from django.urls import path
from rest_framework.routers import DefaultRouter
from .views import (
    CourseViewSet, CourseModuleViewSet,
    AssessmentDetailViewSet, LectureDetailViewSet,
    DocumentDetailViewSet, CourseAssessmentViewSet,
    SubmitAssessmentView,
)

router = DefaultRouter()
router.register(r'', CourseViewSet, basename='course')

urlpatterns = router.urls + [
    path('<int:course_pk>/modules/', CourseModuleViewSet.as_view({'get': 'list'}), name='course-module-list'),
    path('<int:course_pk>/modules/<int:pk>/', CourseModuleViewSet.as_view({'get': 'retrieve'}), name='course-module-detail'),
    path('<int:course_pk>/modules/<int:module_pk>/assessments/', AssessmentDetailViewSet.as_view({'get': 'list'}), name='module-assessment-list'),
    path('<int:course_pk>/modules/<int:module_pk>/assessments/<int:pk>/', AssessmentDetailViewSet.as_view({'get': 'retrieve'}), name='module-assessment-detail'),
    # Direct item endpoints (no module_pk required)
    path('<int:course_pk>/lectures/<int:pk>/', LectureDetailViewSet.as_view({'get': 'retrieve'}), name='course-lecture-detail'),
    path('<int:course_pk>/documents/<int:pk>/', DocumentDetailViewSet.as_view({'get': 'retrieve'}), name='course-document-detail'),
    path('<int:course_pk>/assessments/<int:pk>/', CourseAssessmentViewSet.as_view({'get': 'retrieve'}), name='course-assessment-detail'),
    path('<int:course_pk>/assessments/<int:pk>/submit/', SubmitAssessmentView.as_view(), name='course-assessment-submit'),
]
