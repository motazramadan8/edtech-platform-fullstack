from django.urls import path
from rest_framework.routers import DefaultRouter

from .library_views import (
    AssessmentQuestionViewSet, LibraryAssessmentViewSet, LibraryDocumentViewSet, LibraryLectureViewSet,
    LibraryModuleViewSet, PlacementViewSet, QuestionBankViewSet, QuestionTopicViewSet,
)
from .staff import PermissionCatalogView, RoleViewSet, StaffUserViewSet
from .views import (
    AvgExamTimeView, BehaviorEventViewSet, BehaviorSessionViewSet, ContactTimeSlotViewSet, DashboardAssessmentViewSet,
    DashboardChoiceViewSet, DashboardCourseViewSet, DashboardDocumentViewSet, DashboardEnrollmentViewSet,
    DashboardLectureViewSet, DashboardModuleViewSet, DashboardOrderViewSet, DashboardQuestionViewSet,
    DashboardStatsView, DashboardStudentViewSet, EducationSystemViewSet, EnglishLevelViewSet, GovernorateViewSet,
    IdleReportView, NationalityViewSet, PendingStudentsView, WatchTimeReportView,
)

router = DefaultRouter()
# Courses (+ /courses/{id}/tree/)
router.register(r'courses', DashboardCourseViewSet, basename='dash-course')
# Content library & structure (new)
router.register(r'library/modules', LibraryModuleViewSet, basename='lib-module')
router.register(r'library/lectures', LibraryLectureViewSet, basename='lib-lecture')
router.register(r'library/documents', LibraryDocumentViewSet, basename='lib-document')
router.register(r'library/assessments', LibraryAssessmentViewSet, basename='lib-assessment')
router.register(r'library/assessment-questions', AssessmentQuestionViewSet, basename='lib-assessment-question')
router.register(r'library/questions', QuestionBankViewSet, basename='lib-question')
router.register(r'library/topics', QuestionTopicViewSet, basename='lib-topic')
router.register(r'placements', PlacementViewSet, basename='placement')
# Legacy module-centric editor endpoints (compatibility)
router.register(r'modules', DashboardModuleViewSet, basename='dash-module')
router.register(r'lectures', DashboardLectureViewSet, basename='dash-lecture')
router.register(r'documents', DashboardDocumentViewSet, basename='dash-document')
router.register(r'assessments', DashboardAssessmentViewSet, basename='dash-assessment')
router.register(r'questions', DashboardQuestionViewSet, basename='dash-question')
router.register(r'choices', DashboardChoiceViewSet, basename='dash-choice')
# Students / orders / behavior / staff / settings
router.register(r'students', DashboardStudentViewSet, basename='dash-student')
router.register(r'orders', DashboardOrderViewSet, basename='dash-order')
router.register(r'enrollments', DashboardEnrollmentViewSet, basename='dash-enrollment')
router.register(r'behavior/sessions', BehaviorSessionViewSet, basename='dash-behavior-session')
router.register(r'behavior/events', BehaviorEventViewSet, basename='dash-behavior-event')
router.register(r'staff', StaffUserViewSet, basename='dash-staff')
router.register(r'roles', RoleViewSet, basename='dash-role')
router.register(r'settings/nationalities', NationalityViewSet, basename='dash-nationality')
router.register(r'settings/governorates', GovernorateViewSet, basename='dash-governorate')
router.register(r'settings/education-systems', EducationSystemViewSet, basename='dash-edu-system')
router.register(r'settings/contact-slots', ContactTimeSlotViewSet, basename='dash-contact-slot')
router.register(r'settings/english-levels', EnglishLevelViewSet, basename='dash-eng-level')

urlpatterns = router.urls + [
    path('stats/', DashboardStatsView.as_view(), name='dashboard-stats'),
    path('permissions/', PermissionCatalogView.as_view(), name='dashboard-permissions'),
    path('pending-students/', PendingStudentsView.as_view(), name='dashboard-pending-students'),
    path('reports/idle/', IdleReportView.as_view(), name='report-idle'),
    path('reports/exam-time/', AvgExamTimeView.as_view(), name='report-exam-time'),
    path('reports/watch-time/', WatchTimeReportView.as_view(), name='report-watch-time'),
]
