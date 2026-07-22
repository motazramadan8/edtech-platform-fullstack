from django.db import models as db_models
from rest_framework import viewsets, status
from rest_framework.permissions import IsAuthenticated, IsAdminUser
from rest_framework.exceptions import PermissionDenied
from rest_framework.views import APIView
from rest_framework.response import Response
from payments.access import HasCourseAccess, has_course_access
from .models import Course, CourseModule, Lecture, Document, Assessment, AssessmentAttempt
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
    permission_classes = [IsAuthenticated, HasCourseAccess]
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
    permission_classes = [IsAuthenticated, HasCourseAccess]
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
    permission_classes = [IsAuthenticated, HasCourseAccess]
    pagination_class = None

    def get_queryset(self):
        return Lecture.objects.filter(
            module__course_id=self.kwargs['course_pk'],
            is_active=True,
        )


class DocumentDetailViewSet(viewsets.ReadOnlyModelViewSet):
    serializer_class = DocumentSerializer
    permission_classes = [IsAuthenticated, HasCourseAccess]
    pagination_class = None

    def get_queryset(self):
        return Document.objects.filter(
            module__course_id=self.kwargs['course_pk'],
            is_active=True,
        )


class CourseAssessmentViewSet(viewsets.ReadOnlyModelViewSet):
    serializer_class = AssessmentSerializer
    permission_classes = [IsAuthenticated, HasCourseAccess]
    pagination_class = None

    def get_queryset(self):
        return Assessment.objects.prefetch_related(
            'questions__choices',
        ).filter(
            module__course_id=self.kwargs['course_pk'],
            is_active=True,
        )


class SubmitAssessmentView(APIView):
    """
    POST /api/courses/{course_pk}/assessments/{pk}/submit/

    Body:
        duration_seconds: int
        answers: {
            "<question_id>": {
                "selected_choice_ids": [int, ...],
                "text_answer": str
            }
        }
    """
    permission_classes = [IsAuthenticated]

    def post(self, request, course_pk, pk):
        if not has_course_access(request.user, course_pk):
            raise PermissionDenied('يجب شراء هذا الكورس لتقديم هذا الاختبار.')
        try:
            assessment = Assessment.objects.prefetch_related(
                'questions__choices'
            ).get(pk=pk, module__course_id=course_pk, is_active=True)
        except Assessment.DoesNotExist:
            return Response({'detail': 'الاختبار غير موجود.'}, status=status.HTTP_404_NOT_FOUND)

        raw_answers = request.data.get('answers', {})
        duration_seconds = int(request.data.get('duration_seconds', 0))

        score = 0
        total_scoreable = 0
        answers_record = []

        for question in assessment.questions.all():
            qid = str(question.id)
            student_answer = raw_answers.get(qid, {})
            selected_ids = [int(i) for i in student_answer.get('selected_choice_ids', [])]
            text_answer = student_answer.get('text_answer', '')

            correct_ids = [c.id for c in question.choices.all() if c.is_correct]
            all_choices = [{'id': c.id, 'text': c.text} for c in question.choices.all()]

            is_correct = None
            if question.question_type == 'REWRITE':
                is_correct = None
            elif question.question_type in ('CHOICES', 'TRUE_FALSE'):
                total_scoreable += 1
                is_correct = (len(selected_ids) == 1 and selected_ids[0] in correct_ids)
                if is_correct:
                    score += 1
            elif question.question_type == 'MULTI_CHOICES':
                total_scoreable += 1
                is_correct = set(selected_ids) == set(correct_ids)
                if is_correct:
                    score += 1

            answers_record.append({
                'id': question.id,
                'text': question.text,
                'type': question.question_type,
                'selected_ids': selected_ids,
                'text_answer': text_answer,
                'correct_ids': correct_ids,
                'is_correct': is_correct,
                'choices': all_choices,
            })

        score_pct = round(score / total_scoreable * 100, 1) if total_scoreable > 0 else 0.0

        attempt = AssessmentAttempt.objects.create(
            user=request.user,
            assessment=assessment,
            score=score,
            total_scoreable=total_scoreable,
            score_pct=score_pct,
            duration_seconds=duration_seconds,
            answers=answers_record,
        )

        return Response({
            'id': attempt.id,
            'score': score,
            'total_scoreable': total_scoreable,
            'score_pct': score_pct,
            'submitted_at': attempt.submitted_at,
        }, status=status.HTTP_201_CREATED)
