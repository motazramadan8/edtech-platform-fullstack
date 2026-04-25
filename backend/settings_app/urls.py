from django.urls import path, include
from rest_framework.routers import DefaultRouter
from .views import (
    NationalityViewSet, GovernorateViewSet, EducationSystemViewSet,
    ContactTimeSlotViewSet, EnglishLevelViewSet, registration_choices,
)

router = DefaultRouter()
router.register('nationalities', NationalityViewSet, basename='nationality')
router.register('governorates', GovernorateViewSet, basename='governorate')
router.register('education-systems', EducationSystemViewSet, basename='education-system')
router.register('contact-time-slots', ContactTimeSlotViewSet, basename='contact-time-slot')
router.register('english-levels', EnglishLevelViewSet, basename='english-level')

urlpatterns = [
    path('', include(router.urls)),
    path('registration-choices/', registration_choices, name='registration-choices'),
]
