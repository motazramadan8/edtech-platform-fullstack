from rest_framework import viewsets, mixins
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny

from core.permissions import StaffPermission
from rest_framework.response import Response
from core.choices import WEEKDAY_CHOICES
from .models import Nationality, Governorate, EducationSystem, ContactTimeSlot, EnglishLevel
from .serializers import (
    NationalitySerializer, GovernorateSerializer, EducationSystemSerializer,
    ContactTimeSlotSerializer, EnglishLevelSerializer,
)


class NationalityViewSet(mixins.ListModelMixin, mixins.CreateModelMixin,
                         mixins.UpdateModelMixin, mixins.DestroyModelMixin,
                         viewsets.GenericViewSet):
    queryset = Nationality.objects.filter(is_active=True)
    serializer_class = NationalitySerializer

    def get_permissions(self):
        if self.action == 'list':
            return [AllowAny()]
        return [StaffPermission()]  # role + settings_app.<action>_<model>, not just is_staff


class GovernorateViewSet(mixins.ListModelMixin, mixins.CreateModelMixin,
                         mixins.UpdateModelMixin, mixins.DestroyModelMixin,
                         viewsets.GenericViewSet):
    queryset = Governorate.objects.filter(is_active=True)
    serializer_class = GovernorateSerializer

    def get_permissions(self):
        if self.action == 'list':
            return [AllowAny()]
        return [StaffPermission()]  # role + settings_app.<action>_<model>, not just is_staff


class EducationSystemViewSet(mixins.ListModelMixin, mixins.CreateModelMixin,
                              mixins.UpdateModelMixin, mixins.DestroyModelMixin,
                              viewsets.GenericViewSet):
    queryset = EducationSystem.objects.filter(is_active=True)
    serializer_class = EducationSystemSerializer

    def get_permissions(self):
        if self.action == 'list':
            return [AllowAny()]
        return [StaffPermission()]  # role + settings_app.<action>_<model>, not just is_staff


class ContactTimeSlotViewSet(mixins.ListModelMixin, mixins.CreateModelMixin,
                              mixins.UpdateModelMixin, mixins.DestroyModelMixin,
                              viewsets.GenericViewSet):
    queryset = ContactTimeSlot.objects.filter(is_active=True)
    serializer_class = ContactTimeSlotSerializer

    def get_permissions(self):
        if self.action == 'list':
            return [AllowAny()]
        return [StaffPermission()]  # role + settings_app.<action>_<model>, not just is_staff


class EnglishLevelViewSet(mixins.ListModelMixin, mixins.CreateModelMixin,
                           mixins.UpdateModelMixin, mixins.DestroyModelMixin,
                           viewsets.GenericViewSet):
    queryset = EnglishLevel.objects.filter(is_active=True)
    serializer_class = EnglishLevelSerializer

    def get_permissions(self):
        if self.action == 'list':
            return [AllowAny()]
        return [StaffPermission()]  # role + settings_app.<action>_<model>, not just is_staff


@api_view(['GET'])
@permission_classes([AllowAny])
def registration_choices(request):
    nationalities = NationalitySerializer(Nationality.objects.filter(is_active=True), many=True).data
    governorates = GovernorateSerializer(Governorate.objects.filter(is_active=True), many=True).data
    education_systems = EducationSystemSerializer(EducationSystem.objects.filter(is_active=True), many=True).data
    contact_time_slots = ContactTimeSlotSerializer(ContactTimeSlot.objects.filter(is_active=True), many=True).data
    english_levels = EnglishLevelSerializer(EnglishLevel.objects.filter(is_active=True), many=True).data

    student_types = [
        {'key': 'school', 'value': 'ثانوية عامة'},
        {'key': 'ig', 'value': 'نظام دولي'},
        {'key': 'adult', 'value': 'متعلم بالغ'},
    ]

    weekdays = [{'key': key, 'value': value} for key, value in WEEKDAY_CHOICES]

    return Response({
        'nationalities': nationalities,
        'governorates': governorates,
        'education_systems': education_systems,
        'contact_time_slots': contact_time_slots,
        'english_levels': english_levels,
        'student_types': student_types,
        'weekdays': weekdays,
    })
