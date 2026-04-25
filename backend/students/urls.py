from django.urls import path, include
from rest_framework.routers import DefaultRouter
from .views import GeneralSecondaryStudentViewSet, IGStudentViewSet, AdultLearnerViewSet

router = DefaultRouter()
router.register('general', GeneralSecondaryStudentViewSet, basename='general-student')
router.register('ig', IGStudentViewSet, basename='ig-student')
router.register('adult', AdultLearnerViewSet, basename='adult-learner')

urlpatterns = [
    path('', include(router.urls)),
]
