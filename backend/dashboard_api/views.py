from collections import defaultdict
from django.db.models import Avg, Count, Sum
from django.utils import timezone
from django.contrib.auth import get_user_model
from rest_framework.views import APIView
from rest_framework.viewsets import ModelViewSet
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.permissions import IsAdminUser
from rest_framework import status

from courses.models import Course, CourseModule, Lecture, Document, Assessment, Question, QuestionChoice
from students.models import GeneralSecondaryStudent
from tracking.models import BehaviorSession, BehaviorEvent
from settings_app.models import Nationality, Governorate, EducationSystem, ContactTimeSlot, EnglishLevel
from payments.models import Order, Enrollment
from payments.choices import ORDER_STATUS_PAID, ORDER_STATUS_PENDING, ORDER_STATUS_CANCELLED

from .serializers import (
    DashCourseSerializer, DashModuleSerializer, DashLectureSerializer,
    DashDocumentSerializer, DashAssessmentSerializer, DashQuestionSerializer,
    DashChoiceSerializer, DashStudentSerializer, StaffUserSerializer,
    NationalitySerializer, GovernorateSerializer, EducationSystemSerializer,
    ContactTimeSlotSerializer, EnglishLevelSerializer,
    BehaviorSessionSerializer, BehaviorEventSerializer,
    DashOrderSerializer, DashEnrollmentSerializer,
)

User = get_user_model()


class NoPagination:
    """Mixin that disables DRF pagination for this viewset."""
    pagination_class = None


class IsStaff(IsAdminUser):
    pass


# ─── Settings CRUD ──────────────────────────────────────────────────────────
class NationalityViewSet(NoPagination, ModelViewSet):
    permission_classes = [IsStaff]
    serializer_class = NationalitySerializer
    queryset = Nationality.objects.all()

class GovernorateViewSet(NoPagination, ModelViewSet):
    permission_classes = [IsStaff]
    serializer_class = GovernorateSerializer
    queryset = Governorate.objects.all()

class EducationSystemViewSet(NoPagination, ModelViewSet):
    permission_classes = [IsStaff]
    serializer_class = EducationSystemSerializer
    queryset = EducationSystem.objects.all()

class ContactTimeSlotViewSet(NoPagination, ModelViewSet):
    permission_classes = [IsStaff]
    serializer_class = ContactTimeSlotSerializer
    queryset = ContactTimeSlot.objects.all()

class EnglishLevelViewSet(NoPagination, ModelViewSet):
    permission_classes = [IsStaff]
    serializer_class = EnglishLevelSerializer
    queryset = EnglishLevel.objects.all()


# ─── Staff user management ──────────────────────────────────────────────────
class StaffUserViewSet(NoPagination, ModelViewSet):
    permission_classes = [IsStaff]
    serializer_class = StaffUserSerializer

    def get_queryset(self):
        return User.objects.filter(is_staff=True).order_by('-date_joined')

    def perform_create(self, serializer):
        serializer.save(is_staff=True)


# ─── Courses CRUD ───────────────────────────────────────────────────────────
class DashboardCourseViewSet(NoPagination, ModelViewSet):
    permission_classes = [IsStaff]
    serializer_class = DashCourseSerializer
    queryset = Course.objects.all().order_by('order', 'title')


class DashboardModuleViewSet(NoPagination, ModelViewSet):
    permission_classes = [IsStaff]
    serializer_class = DashModuleSerializer

    def get_queryset(self):
        course_pk = self.kwargs.get('course_pk') or self.request.query_params.get('course')
        qs = CourseModule.objects.all()
        if course_pk:
            qs = qs.filter(course_id=course_pk)
        return qs.order_by('order', 'title')


class DashboardLectureViewSet(NoPagination, ModelViewSet):
    permission_classes = [IsStaff]
    serializer_class = DashLectureSerializer

    def get_queryset(self):
        module_pk = self.request.query_params.get('module')
        qs = Lecture.objects.all()
        if module_pk:
            qs = qs.filter(module_id=module_pk)
        return qs.order_by('order')


class DashboardDocumentViewSet(NoPagination, ModelViewSet):
    permission_classes = [IsStaff]
    serializer_class = DashDocumentSerializer

    def get_queryset(self):
        module_pk = self.request.query_params.get('module')
        qs = Document.objects.all()
        if module_pk:
            qs = qs.filter(module_id=module_pk)
        return qs.order_by('order')


class DashboardAssessmentViewSet(NoPagination, ModelViewSet):
    """
    Exams and quizzes — filterable by module, type, course.
    Supports cross-module exam management.
    """
    permission_classes = [IsStaff]
    serializer_class = DashAssessmentSerializer

    def get_queryset(self):
        qs = Assessment.objects.select_related('module', 'module__course').all()
        module_pk = self.request.query_params.get('module')
        course_pk = self.request.query_params.get('course')
        a_type    = self.request.query_params.get('type')   # EXAM or QUIZ
        if module_pk:
            qs = qs.filter(module_id=module_pk)
        if course_pk:
            qs = qs.filter(module__course_id=course_pk)
        if a_type:
            qs = qs.filter(assessment_type=a_type)
        return qs.order_by('module__course__title', 'order')


class DashboardQuestionViewSet(NoPagination, ModelViewSet):
    permission_classes = [IsStaff]
    serializer_class = DashQuestionSerializer

    def get_queryset(self):
        assessment_pk = self.request.query_params.get('assessment')
        qs = Question.objects.prefetch_related('choices').all()
        if assessment_pk:
            qs = qs.filter(assessment_id=assessment_pk)
        return qs.order_by('order')


class DashboardChoiceViewSet(NoPagination, ModelViewSet):
    permission_classes = [IsStaff]
    serializer_class = DashChoiceSerializer

    def get_queryset(self):
        question_pk = self.request.query_params.get('question')
        qs = QuestionChoice.objects.all()
        if question_pk:
            qs = qs.filter(question_id=question_pk)
        return qs.order_by('order')


# ─── Student management ─────────────────────────────────────────────────────
class DashboardStudentViewSet(ModelViewSet):
    permission_classes = [IsStaff]
    serializer_class = DashStudentSerializer

    def get_queryset(self):
        qs = GeneralSecondaryStudent.objects.select_related(
            'user', 'nationality', 'governorate',
            'education_system', 'preferred_contact_time',
        ).all()
        search      = self.request.query_params.get('search')
        is_approved = self.request.query_params.get('is_approved')
        if search:
            from django.db.models import Q
            qs = qs.filter(
                Q(personal_phone__icontains=search) |
                Q(first_name__icontains=search) |
                Q(last_name__icontains=search)
            )
        if is_approved is not None:
            qs = qs.filter(is_approved=is_approved.lower() in ('true', '1'))
        return qs

    @action(detail=True, methods=['post'])
    def approve(self, request, pk=None):
        student = self.get_object()
        student.is_approved = True
        student.approved_by = request.user
        student.approved_at = timezone.now()
        student.user.is_active = True
        student.user.save()
        student.save()
        return Response({'status': 'approved'})

    @action(detail=True, methods=['post'])
    def reject(self, request, pk=None):
        student = self.get_object()
        student.is_approved = False
        student.user.is_active = False
        student.user.save()
        student.save()
        return Response({'status': 'rejected'})


# ─── Behavior Tracking ──────────────────────────────────────────────────────
class BehaviorSessionViewSet(ModelViewSet):
    permission_classes = [IsStaff]
    serializer_class = BehaviorSessionSerializer
    http_method_names = ['get', 'head', 'options']

    def get_queryset(self):
        qs = BehaviorSession.objects.select_related('user').all()
        user_pk = self.request.query_params.get('user')
        if user_pk:
            qs = qs.filter(user_id=user_pk)
        return qs.order_by('-started_at')


class BehaviorEventViewSet(ModelViewSet):
    permission_classes = [IsStaff]
    serializer_class = BehaviorEventSerializer
    http_method_names = ['get', 'head', 'options']

    def get_queryset(self):
        qs = BehaviorEvent.objects.select_related('user').all()
        user_pk    = self.request.query_params.get('user')
        event_type = self.request.query_params.get('event_type')
        session_key = self.request.query_params.get('session_key')
        if user_pk:
            qs = qs.filter(user_id=user_pk)
        if event_type:
            qs = qs.filter(event_type=event_type)
        if session_key:
            qs = qs.filter(session_key=session_key)
        return qs.order_by('-timestamp')


# ─── Dashboard stats ────────────────────────────────────────────────────────
class DashboardOrderViewSet(NoPagination, ModelViewSet):
    """Read + status management for purchase orders (grant / revoke licenses)."""
    permission_classes = [IsStaff]
    serializer_class = DashOrderSerializer
    http_method_names = ['get', 'head', 'options', 'post']

    def get_queryset(self):
        qs = (
            Order.objects.select_related('user')
            .prefetch_related('items')
            .order_by('-created_at')
        )
        status_param = self.request.query_params.get('status')
        if status_param:
            qs = qs.filter(status=status_param)
        return qs

    @action(detail=True, methods=['post'])
    def approve(self, request, pk=None):
        """Mark the order paid and grant course licenses to the student."""
        order = self.get_object()
        order.mark_paid()
        return Response(self.get_serializer(order).data)

    @action(detail=True, methods=['post'])
    def cancel(self, request, pk=None):
        order = self.get_object()
        if order.status == ORDER_STATUS_PAID:
            return Response(
                {'detail': 'لا يمكن إلغاء طلب تم تفعيله بالفعل.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        order.status = ORDER_STATUS_CANCELLED
        order.save(update_fields=['status'])
        return Response(self.get_serializer(order).data)


class DashboardEnrollmentViewSet(NoPagination, ModelViewSet):
    """Manage granted licenses directly (list / grant / revoke)."""
    permission_classes = [IsStaff]
    serializer_class = DashEnrollmentSerializer
    http_method_names = ['get', 'head', 'options', 'post', 'delete']

    def get_queryset(self):
        qs = Enrollment.objects.select_related('user', 'course').order_by('-created_at')
        course = self.request.query_params.get('course')
        if course:
            qs = qs.filter(course_id=course)
        return qs


class DashboardStatsView(APIView):
    permission_classes = [IsStaff]

    def get(self, request):
        today = timezone.now().date()
        sessions_today = BehaviorSession.objects.filter(started_at__date=today)
        paid_orders = Order.objects.filter(status=ORDER_STATUS_PAID)
        return Response({
            'total_students':      GeneralSecondaryStudent.objects.count(),
            'pending_students':    GeneralSecondaryStudent.objects.filter(is_approved=False).count(),
            'total_courses':       Course.objects.count(),
            'active_courses':      Course.objects.filter(is_active=True).count(),
            'total_sessions_today': sessions_today.count(),
            'avg_session_duration': int(sessions_today.aggregate(a=Avg('total_idle_seconds'))['a'] or 0),
            'pending_orders':      Order.objects.filter(status=ORDER_STATUS_PENDING).count(),
            'total_revenue':       float(paid_orders.aggregate(s=Sum('total_amount'))['s'] or 0),
            'paid_orders':         paid_orders.count(),
        })


# ─── Reports ────────────────────────────────────────────────────────────────
class IdleReportView(APIView):
    permission_classes = [IsStaff]
    def get(self, request):
        data = (BehaviorSession.objects
            .values('user__id', 'user__phone_number')
            .annotate(total_idle=Sum('total_idle_seconds'), sessions=Count('id'))
            .order_by('-total_idle')[:50])
        return Response({'results': [
            {'user': r['user__id'], 'phone': r['user__phone_number'],
             'total_idle': r['total_idle'] or 0, 'sessions': r['sessions']}
            for r in data
        ]})


class AvgExamTimeView(APIView):
    permission_classes = [IsStaff]
    def get(self, request):
        events = BehaviorEvent.objects.filter(event_type='exam_submit').values(
            'user__id', 'metadata'
        )
        buckets = defaultdict(list)
        for e in events:
            aid = e['metadata'].get('assessment_id', 0)
            t   = e['metadata'].get('time_taken') or e['metadata'].get('duration')
            if t is not None:
                buckets[aid].append(int(t))
        results = [
            {
                'assessment_id': aid,
                'avg_time': int(sum(times) / len(times)),
                'count': len(times),
            }
            for aid, times in buckets.items()
        ]
        results.sort(key=lambda r: -r['count'])
        return Response({'results': results})


class WatchTimeReportView(APIView):
    permission_classes = [IsStaff]
    def get(self, request):
        events = BehaviorEvent.objects.filter(event_type='video_complete').select_related('user').values(
            'user__id', 'user__phone_number', 'metadata'
        )
        user_totals: dict[int, dict] = {}
        for e in events:
            uid   = e['user__id']
            phone = e['user__phone_number']
            dur   = e['metadata'].get('duration') or 0
            if uid not in user_totals:
                user_totals[uid] = {'user': uid, 'phone': phone, 'total_watch': 0}
            user_totals[uid]['total_watch'] += int(dur)
        results = sorted(user_totals.values(), key=lambda r: -r['total_watch'])[:50]
        return Response({'results': results})
