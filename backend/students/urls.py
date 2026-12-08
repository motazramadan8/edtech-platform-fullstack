from django.urls import path, include
from rest_framework.routers import DefaultRouter
from core.feature_entitlements import gated

from .family_views import MyNotesView, MyOverviewView, MyStudyGoalView, MyResultDetailView, MyResultsView
from .views import GeneralSecondaryStudentViewSet, IGStudentViewSet, AdultLearnerViewSet

router = DefaultRouter()
router.register('general', GeneralSecondaryStudentViewSet, basename='general-student')
router.register('ig', IGStudentViewSet, basename='ig-student')
router.register('adult', AdultLearnerViewSet, basename='adult-learner')

urlpatterns = [
    path('me/results/', gated('exams', MyResultsView.as_view()), name='my-results'),
    path('me/results/<int:pk>/', gated('exams', MyResultDetailView.as_view()), name='my-result-detail'),
    path('me/notes/', MyNotesView.as_view(), name='my-notes'),
    path('me/overview/', MyOverviewView.as_view(), name='my-overview'),
    path('me/goal/', MyStudyGoalView.as_view(), name='my-goal'),
    path('', include(router.urls)),
]
