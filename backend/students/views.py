from rest_framework import status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from accounts.throttling import RegisterThrottle
from core.mixins.viewsets import DynamicFormOptionsMixin
from core.feature_flags import requires_flag
from core.permissions import StaffPermission
from .models import AdultLearner, GeneralSecondaryStudent, IGStudent
from .serializers import (
    AdultLearnerRegistrationSerializer, AdultLearnerSerializer,
    GeneralSecondaryStudentRegistrationSerializer, GeneralSecondaryStudentSerializer,
    IGStudentRegistrationSerializer, IGStudentSerializer, RegistrationResponseSerializer,
)
from .services import approve_student
from .track_access import is_pending


class _StudentTrackViewSet(DynamicFormOptionsMixin, viewsets.ModelViewSet):
    """Registration (public, throttled) + staff-only management for one student track."""
    registration_serializer = None
    read_serializer = None
    registration_flag = ''   # core/flags.py: public registration for this track is off → 404


    def get_serializer_class(self):
        return self.registration_serializer if self.action == 'register' else self.read_serializer

    def get_permissions(self):
        if self.action in ('register', 'field_choices'):
            return [requires_flag(self.registration_flag)(), AllowAny()]
        return [StaffPermission()]

    def get_throttles(self):
        if self.action == 'register':
            return [RegisterThrottle()]
        return super().get_throttles()

    @action(detail=False, methods=['post'], permission_classes=[AllowAny])
    def register(self, request):
        serializer = self.registration_serializer(data=request.data, context={'request': request})
        serializer.is_valid(raise_exception=True)
        profile = serializer.save()
        return Response(RegistrationResponseSerializer(profile).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=['patch'])
    def approve(self, request, pk=None):
        profile = self.get_object()
        if not request.user.is_superuser and not request.user.has_perm(
                f'students.view_{profile._meta.model_name}'):
            raise PermissionDenied()  # deciding on a student needs that track's view permission too
        if not is_pending(profile):
            # Already approved, rejected or suspended: refused like the profile action panel does.
            raise PermissionDenied('لا يمكنك تنفيذ هذا الإجراء على هذا الطالب.')
        approve_student(profile, request.user)
        return Response({'status': 'approved'})


class GeneralSecondaryStudentViewSet(_StudentTrackViewSet):
    queryset = GeneralSecondaryStudent.objects.select_related(
        'nationality', 'governorate', 'education_system', 'preferred_contact_time', 'user')
    registration_serializer = GeneralSecondaryStudentRegistrationSerializer
    read_serializer = GeneralSecondaryStudentSerializer
    registration_flag = 'registration_track_school'


class IGStudentViewSet(_StudentTrackViewSet):
    queryset = IGStudent.objects.select_related('nationality', 'user')
    registration_serializer = IGStudentRegistrationSerializer
    read_serializer = IGStudentSerializer
    registration_flag = 'registration_track_ig'


class AdultLearnerViewSet(_StudentTrackViewSet):
    queryset = AdultLearner.objects.select_related(
        'nationality', 'governorate', 'preferred_contact_time', 'current_english_level', 'user')
    registration_serializer = AdultLearnerRegistrationSerializer
    read_serializer = AdultLearnerSerializer
    registration_flag = 'registration_track_adult'
