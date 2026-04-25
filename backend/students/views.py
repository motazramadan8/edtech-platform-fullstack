from django.utils.timezone import now
from rest_framework import viewsets, status
from rest_framework.decorators import action
from rest_framework.permissions import AllowAny, IsAdminUser, IsAuthenticated
from rest_framework.response import Response
from core.mixins.viewsets import DynamicFormOptionsMixin
from .models import GeneralSecondaryStudent, IGStudent, AdultLearner
from .serializers import (
    GeneralSecondaryStudentRegistrationSerializer, GeneralSecondaryStudentSerializer,
    IGStudentRegistrationSerializer, IGStudentSerializer,
    AdultLearnerRegistrationSerializer, AdultLearnerSerializer,
)


class GeneralSecondaryStudentViewSet(DynamicFormOptionsMixin, viewsets.ModelViewSet):
    queryset = GeneralSecondaryStudent.objects.select_related(
        'nationality', 'governorate', 'education_system', 'preferred_contact_time', 'user'
    ).all()

    def get_serializer_class(self):
        if self.action == 'register':
            return GeneralSecondaryStudentRegistrationSerializer
        return GeneralSecondaryStudentSerializer

    def get_permissions(self):
        if self.action in ['register', 'field_choices']:
            return [AllowAny()]
        return [IsAdminUser()]

    @action(detail=False, methods=['post'], permission_classes=[AllowAny])
    def register(self, request):
        serializer = GeneralSecondaryStudentRegistrationSerializer(
            data=request.data, context={'request': request}
        )
        serializer.is_valid(raise_exception=True)
        student = serializer.save()
        return Response(
            GeneralSecondaryStudentSerializer(student).data,
            status=status.HTTP_201_CREATED
        )

    @action(detail=True, methods=['patch'], permission_classes=[IsAdminUser])
    def approve(self, request, pk=None):
        student = self.get_object()
        student.is_approved = True
        student.approved_by = request.user
        student.approved_at = now()
        student.save()
        return Response({'status': 'approved'})


class IGStudentViewSet(DynamicFormOptionsMixin, viewsets.ModelViewSet):
    queryset = IGStudent.objects.select_related('nationality', 'user').all()

    def get_serializer_class(self):
        if self.action == 'register':
            return IGStudentRegistrationSerializer
        return IGStudentSerializer

    def get_permissions(self):
        if self.action in ['register', 'field_choices']:
            return [AllowAny()]
        return [IsAdminUser()]

    @action(detail=False, methods=['post'], permission_classes=[AllowAny])
    def register(self, request):
        serializer = IGStudentRegistrationSerializer(
            data=request.data, context={'request': request}
        )
        serializer.is_valid(raise_exception=True)
        student = serializer.save()
        return Response(
            IGStudentSerializer(student).data,
            status=status.HTTP_201_CREATED
        )

    @action(detail=True, methods=['patch'], permission_classes=[IsAdminUser])
    def approve(self, request, pk=None):
        student = self.get_object()
        student.is_approved = True
        student.approved_by = request.user
        student.approved_at = now()
        student.save()
        return Response({'status': 'approved'})


class AdultLearnerViewSet(DynamicFormOptionsMixin, viewsets.ModelViewSet):
    queryset = AdultLearner.objects.select_related(
        'nationality', 'governorate', 'preferred_contact_time', 'current_english_level', 'user'
    ).all()

    def get_serializer_class(self):
        if self.action == 'register':
            return AdultLearnerRegistrationSerializer
        return AdultLearnerSerializer

    def get_permissions(self):
        if self.action in ['register', 'field_choices']:
            return [AllowAny()]
        return [IsAdminUser()]

    @action(detail=False, methods=['post'], permission_classes=[AllowAny])
    def register(self, request):
        serializer = AdultLearnerRegistrationSerializer(
            data=request.data, context={'request': request}
        )
        serializer.is_valid(raise_exception=True)
        learner = serializer.save()
        return Response(
            AdultLearnerSerializer(learner).data,
            status=status.HTTP_201_CREATED
        )

    @action(detail=True, methods=['patch'], permission_classes=[IsAdminUser])
    def approve(self, request, pk=None):
        learner = self.get_object()
        learner.is_approved = True
        learner.approved_by = request.user
        learner.approved_at = now()
        learner.save()
        return Response({'status': 'approved'})
