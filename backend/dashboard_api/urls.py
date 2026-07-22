from django.urls import path
from rest_framework.routers import DefaultRouter
from .views import (
    DashboardCourseViewSet, DashboardModuleViewSet, DashboardLectureViewSet,
    DashboardDocumentViewSet, DashboardAssessmentViewSet, DashboardQuestionViewSet,
    DashboardChoiceViewSet, DashboardStudentViewSet, StaffUserViewSet,
    NationalityViewSet, GovernorateViewSet, EducationSystemViewSet,
    ContactTimeSlotViewSet, EnglishLevelViewSet,
    BehaviorSessionViewSet, BehaviorEventViewSet,
    DashboardOrderViewSet, DashboardEnrollmentViewSet,
    DashboardStatsView, IdleReportView, AvgExamTimeView, WatchTimeReportView,
)

router = DefaultRouter()
# Courses
router.register(r'courses',     DashboardCourseViewSet,     basename='dash-course')
router.register(r'modules',     DashboardModuleViewSet,     basename='dash-module')
router.register(r'lectures',    DashboardLectureViewSet,    basename='dash-lecture')
router.register(r'documents',   DashboardDocumentViewSet,   basename='dash-document')
router.register(r'assessments', DashboardAssessmentViewSet, basename='dash-assessment')
router.register(r'questions',   DashboardQuestionViewSet,   basename='dash-question')
router.register(r'choices',     DashboardChoiceViewSet,     basename='dash-choice')
# Students
router.register(r'students',    DashboardStudentViewSet,    basename='dash-student')
# Orders / Sales
router.register(r'orders',        DashboardOrderViewSet,       basename='dash-order')
router.register(r'enrollments',   DashboardEnrollmentViewSet,  basename='dash-enrollment')
# Behavior tracking
router.register(r'behavior/sessions', BehaviorSessionViewSet, basename='dash-behavior-session')
router.register(r'behavior/events',   BehaviorEventViewSet,   basename='dash-behavior-event')
# Staff
router.register(r'staff',       StaffUserViewSet,           basename='dash-staff')
# Settings
router.register(r'settings/nationalities',    NationalityViewSet,    basename='dash-nationality')
router.register(r'settings/governorates',     GovernorateViewSet,    basename='dash-governorate')
router.register(r'settings/education-systems',EducationSystemViewSet,basename='dash-edu-system')
router.register(r'settings/contact-slots',    ContactTimeSlotViewSet,basename='dash-contact-slot')
router.register(r'settings/english-levels',   EnglishLevelViewSet,   basename='dash-eng-level')

urlpatterns = router.urls + [
    path('stats/',                DashboardStatsView.as_view(),  name='dashboard-stats'),
    path('reports/idle/',         IdleReportView.as_view(),      name='report-idle'),
    path('reports/exam-time/',    AvgExamTimeView.as_view(),     name='report-exam-time'),
    path('reports/watch-time/',   WatchTimeReportView.as_view(), name='report-watch-time'),
]
