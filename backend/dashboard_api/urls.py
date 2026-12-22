from django.urls import path
from rest_framework.routers import DefaultRouter

from core.feature_entitlements import gated, gated_viewset

from .academic_views import (
    ExamReviewAttemptViewSet, ExamReviewStudentsView, StudentActionView, StudentNoteViewSet, StudentPasswordResetView,
    StudentProfileView,
)
from .lock_views import CourseLocksView, LockOverrideRevokeView, LockOverridesView, LockRuleView
from .overview_views import OverviewView
from .search_views import DashboardSearchView
from .reports_views import (
    AtRiskReportView, CourseLecturesReportView, CoursesReportView, ExamsReportView, IntegrityReportView,
    OverviewReportView,
)
from .library_views import (
    AssessmentQuestionViewSet, LibraryAssessmentViewSet, LibraryDocumentViewSet, LibraryLectureViewSet,
    LibraryModuleViewSet, PlacementViewSet, QuestionBankViewSet, QuestionTopicViewSet,
)
from core.views import FeaturesStateView

from .staff import PermissionCatalogView, RoleViewSet, StaffUserViewSet
from .views import (
    AvgExamTimeView, BehaviorEventViewSet, BehaviorSessionViewSet, ContactTimeSlotViewSet, DashboardAssessmentViewSet,
    DashboardChoiceViewSet, DashboardCourseViewSet, DashboardDocumentViewSet, DashboardEnrollmentViewSet,
    DashboardLectureViewSet, DashboardModuleViewSet, DashboardOrderViewSet, DashboardQuestionViewSet,
    DashboardStatsView, DashboardStudentViewSet, EducationSystemViewSet, EnglishLevelViewSet, GovernorateViewSet,
    IdleReportView, NationalityViewSet, NoteCategoryViewSet, PendingStudentsView, QuestionTopicSettingsViewSet,
    WatchTimeReportView,
)

router = DefaultRouter()
# Courses (+ /courses/{id}/tree/)
router.register(r'courses', DashboardCourseViewSet, basename='dash-course')
# Content library & structure (new)
router.register(r'library/modules', LibraryModuleViewSet, basename='lib-module')
router.register(r'library/lectures', LibraryLectureViewSet, basename='lib-lecture')
router.register(r'library/documents', LibraryDocumentViewSet, basename='lib-document')
router.register(r'library/assessments', gated_viewset('exams', LibraryAssessmentViewSet), basename='lib-assessment')
router.register(r'library/assessment-questions', gated_viewset('exams', AssessmentQuestionViewSet), basename='lib-assessment-question')
router.register(r'library/questions', QuestionBankViewSet, basename='lib-question')
router.register(r'library/topics', QuestionTopicViewSet, basename='lib-topic')
router.register(r'placements', PlacementViewSet, basename='placement')
# Legacy module-centric editor endpoints (compatibility)
router.register(r'modules', DashboardModuleViewSet, basename='dash-module')
router.register(r'lectures', DashboardLectureViewSet, basename='dash-lecture')
router.register(r'documents', DashboardDocumentViewSet, basename='dash-document')
router.register(r'assessments', gated_viewset('exams', DashboardAssessmentViewSet), basename='dash-assessment')
router.register(r'questions', gated_viewset('exams', DashboardQuestionViewSet), basename='dash-question')
router.register(r'choices', gated_viewset('exams', DashboardChoiceViewSet), basename='dash-choice')
# Students / orders / behavior / staff / settings
router.register(r'students', DashboardStudentViewSet, basename='dash-student')
router.register(r'orders', gated_viewset('online_sales', DashboardOrderViewSet), basename='dash-order')
router.register(r'enrollments', DashboardEnrollmentViewSet, basename='dash-enrollment')
router.register(r'behavior/sessions', gated_viewset('student_tracking', BehaviorSessionViewSet, sub_switch=True),
                basename='dash-behavior-session')
router.register(r'behavior/events', gated_viewset('student_tracking', BehaviorEventViewSet, sub_switch=True),
                basename='dash-behavior-event')
router.register(r'exam-review/attempts', gated_viewset('exams', ExamReviewAttemptViewSet), basename='dash-exam-review-attempt')
router.register(r'student-notes', StudentNoteViewSet, basename='dash-student-note')
router.register(r'staff', StaffUserViewSet, basename='dash-staff')
router.register(r'roles', RoleViewSet, basename='dash-role')
router.register(r'settings/nationalities', NationalityViewSet, basename='dash-nationality')
router.register(r'settings/governorates', GovernorateViewSet, basename='dash-governorate')
router.register(r'settings/education-systems', EducationSystemViewSet, basename='dash-edu-system')
router.register(r'settings/contact-slots', ContactTimeSlotViewSet, basename='dash-contact-slot')
router.register(r'settings/english-levels', EnglishLevelViewSet, basename='dash-eng-level')
router.register(r'settings/note-categories', NoteCategoryViewSet, basename='dash-note-category')
router.register(r'settings/question-topics', QuestionTopicSettingsViewSet, basename='dash-question-topic')

urlpatterns = [
    # <user_id> is the student's user id (as student-profiles/), not the school-track profile id of students/<pk>/.
    path('students/<int:user_id>/reset-password/', StudentPasswordResetView.as_view(),
         name='dashboard-student-reset-password'),
] + router.urls + [
    # exam locks (courses/locks.py): module `exams` (an exam controls what is locked)
    path('courses/<int:course_id>/locks/', gated('exams', CourseLocksView.as_view()), name='course-locks'),
    path('course-locks/<int:pk>/', gated('exams', LockRuleView.as_view()), name='course-lock-rule'),
    path('course-locks/<int:pk>/overrides/', gated('exams', LockOverridesView.as_view()), name='course-lock-overrides'),
    path('course-locks/<int:pk>/overrides/<int:override_id>/revoke/',
         gated('exams', LockOverrideRevokeView.as_view()), name='course-lock-override-revoke'),
    path('stats/', DashboardStatsView.as_view(), name='dashboard-stats'),
    path('overview/', OverviewView.as_view(), name='dashboard-overview'),
    path('search/', DashboardSearchView.as_view(), name='dashboard-search'),
    path('exam-review/students/', gated('exams', ExamReviewStudentsView.as_view()), name='dashboard-exam-review-students'),
    path('student-profiles/<int:user_id>/', StudentProfileView.as_view(), name='dashboard-student-profile'),
    path('student-profiles/<int:user_id>/actions/', StudentActionView.as_view(), name='dashboard-student-actions'),
    path('permissions/', PermissionCatalogView.as_view(), name='dashboard-permissions'),
    path('features-state/', FeaturesStateView.as_view(), name='dashboard-features-state'),
    path('pending-students/', PendingStudentsView.as_view(), name='dashboard-pending-students'),
    path('reports/overview/', OverviewReportView.as_view(), name='report-overview'),
    path('reports/at-risk/', AtRiskReportView.as_view(), name='report-at-risk'),
    path('reports/courses/', CoursesReportView.as_view(), name='report-courses'),
    path('reports/courses/<int:course_id>/lectures/', CourseLecturesReportView.as_view(), name='report-course-lectures'),
    path('reports/exams/', gated('exams', ExamsReportView.as_view()), name='report-exams'),
    path('reports/integrity/', gated('student_tracking', IntegrityReportView.as_view(), sub_switch=True), name='report-integrity'),
    path('reports/idle/', gated('student_tracking', IdleReportView.as_view(), sub_switch=True), name='report-idle'),
    path('reports/exam-time/', gated('exams', AvgExamTimeView.as_view()), name='report-exam-time'),
    path('reports/watch-time/', gated('student_tracking', WatchTimeReportView.as_view(), sub_switch=True), name='report-watch-time'),
]
