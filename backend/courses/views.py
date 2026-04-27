from django.db import models as db_models
from rest_framework import viewsets
from rest_framework.permissions import IsAuthenticated, IsAdminUser
from .models import Course, CourseModule, Lecture, Document, Assessment
from .serializers import (
    CourseListSerializer, CourseSerializer,
    CourseModuleSerializer, LectureSerializer, DocumentSerializer,
    AssessmentSerializer,
)


class CourseViewSet(viewsets.ModelViewSet):
    def get_serializer_class(self):
        if self.action == 'list':
            return CourseListSerializer
        return CourseSerializer

    def get_permissions(self):
        if self.action in ['create', 'update', 'partial_update', 'destroy']:
            return [IsAdminUser()]
        return [IsAuthenticated()]

    def get_queryset(self):
        user = self.request.user
        if user.is_staff:
            return Course.objects.prefetch_related('education_systems', 'english_level', 'modules').all()
        qs = Course.objects.prefetch_related('education_systems', 'english_level', 'modules').filter(is_active=True)
        if hasattr(user, 'student_profile'):
            education_system = user.student_profile.education_system
            return qs.filter(
                db_models.Q(is_for_all_systems=True) | db_models.Q(education_systems=education_system)
            ).distinct()
        return qs.filter(is_for_all_systems=True)


class CourseModuleViewSet(viewsets.ReadOnlyModelViewSet):
    serializer_class = CourseModuleSerializer
    permission_classes = [IsAuthenticated]
    pagination_class = None

    def get_queryset(self):
        return CourseModule.objects.prefetch_related(
            'lectures', 'documents', 'assessments',
            'children', 'children__lectures', 'children__documents', 'children__assessments',
            'children__children', 'children__children__lectures',
            'children__children__documents', 'children__children__assessments',
        ).filter(
            course_id=self.kwargs['course_pk'],
            parent=None,
            is_active=True,
        ).order_by('order', 'title')


class AssessmentDetailViewSet(viewsets.ReadOnlyModelViewSet):
    serializer_class = AssessmentSerializer
    permission_classes = [IsAuthenticated]
    pagination_class = None

    def get_queryset(self):
        return Assessment.objects.prefetch_related(
            'questions__choices'
        ).filter(
            module_id=self.kwargs['module_pk'],
            module__course_id=self.kwargs['course_pk'],
            is_active=True,
        )


class LectureDetailViewSet(viewsets.ReadOnlyModelViewSet):
    serializer_class = LectureSerializer
    permission_classes = [IsAuthenticated]
    pagination_class = None

    def get_queryset(self):
        return Lecture.objects.filter(
            module__course_id=self.kwargs['course_pk'],
            is_active=True,
        )


class DocumentDetailViewSet(viewsets.ReadOnlyModelViewSet):
    serializer_class = DocumentSerializer
    permission_classes = [IsAuthenticated]
    pagination_class = None

    def get_queryset(self):
        return Document.objects.filter(
            module__course_id=self.kwargs['course_pk'],
            is_active=True,
        )


class CourseAssessmentViewSet(viewsets.ReadOnlyModelViewSet):
    serializer_class = AssessmentSerializer
    permission_classes = [IsAuthenticated]
    pagination_class = None

    def get_queryset(self):
        return Assessment.objects.prefetch_related(
            'questions__choices',
        ).filter(
            module__course_id=self.kwargs['course_pk'],
            is_active=True,
        )
