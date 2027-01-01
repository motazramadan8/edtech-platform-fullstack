"""Staff dashboard API.

All endpoints use core.permissions.StaffPermission (Django model permissions via role groups).
The pre-library module-centric endpoints (modules/lectures/documents/assessments/questions/choices
filtered by ?course / ?module / ?assessment) are kept for compatibility; their writes are
synchronised into ContentPlacement / AssessmentQuestion so both views stay consistent.
New UI uses the /library/*, /placements/ and /courses/{id}/tree/ endpoints.
"""
from accounts.erasure import not_erased
from courses.history import has_student_history
from courses.question_types import speaking_enabled
from django.contrib.auth import get_user_model
from django.db import transaction
from django.db.models import Avg, Count, F, Q, Sum
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import action
from rest_framework.permissions import BasePermission
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework.viewsets import ModelViewSet

from core.feature_entitlements import is_feature_enabled, module_on
from core.feature_flags import requires_flag
from core.permissions import NO_ROLE_DENIAL, DashboardAccess, StaffPermission, has_dashboard_access
from project.pagination import OptionalPagination, paginate_rows
from courses import tree
from courses.answer_key import ensure_choice_write_allowed
from courses.models import (
    Assessment, AssessmentQuestion, ContentPlacement, Course, CourseModule, Document, Lecture, Question,
    QuestionChoice, QuestionTopic,
)
from payments.choices import ORDER_STATUS_CANCELLED, ORDER_STATUS_PAID, ORDER_STATUS_PENDING
from payments.models import Enrollment, Order, OrderAccountErased, OrderCourseClosed, OrderNotPending
from payments.queries import QUEUES, awaiting_activation, to_review
from settings_app.models import ContactTimeSlot, EducationSystem, EnglishLevel, Governorate, Nationality
from students.models import GeneralSecondaryStudent
from students.services import approve_student, reject_student, suspend_student, unsuspend_student
from students.track_access import TRACK_MODELS, can_decide_track, pending_profiles, visible_tracks
from tracking.models import BehaviorEvent, BehaviorSession
from .library_serializers import DashCourseSerializer, serialize_staff_node, staff_tree_ctx
from .serializers import (
    BehaviorEventSerializer, BehaviorSessionSerializer, ContactTimeSlotSerializer, DashAssessmentSerializer,
    DashChoiceSerializer, DashDocumentSerializer, DashEnrollmentSerializer, DashLectureSerializer,
    DashModuleSerializer, DashOrderSerializer, DashQuestionSerializer, DashStudentSerializer,
    EducationSystemSerializer, EnglishLevelSerializer, GovernorateSerializer, NationalitySerializer,
    NoteCategorySerializer, QuestionTopicSettingsSerializer,
)

User = get_user_model()


class NoPagination:
    """Opt-in server pagination: `?page=N` pages the list; without it the full array is returned
    (kept for pickers and the course editor, which need every row)."""
    pagination_class = OptionalPagination


class StaffModelViewSet(ModelViewSet):
    permission_classes = [StaffPermission]


# ─── Settings CRUD ──────────────────────────────────────────────────────────
class LookupViewSet(NoPagination, StaffModelViewSet):
    """Shared behaviour for every Settings table:
      * ?search= over the name fields · ?page= server pagination (no page → full list for pickers)
      * `usage_count` = rows that reference the item (when `usage_relation` is set)
      * deleting an item still in use answers 409 with a clear message (it used to crash with 500);
        the UI then offers to deactivate it instead.
    """
    search_fields = ('name_ar', 'name_en')
    usage_relation = None
    in_use_message = 'لا يمكن حذف هذا العنصر لأنه مستخدم في {count} سجل. يمكنك إلغاء تفعيله بدلاً من ذلك.'

    def get_queryset(self):
        qs = self.queryset.all()
        term = (self.request.query_params.get('search') or '').strip()
        if term:
            q = Q()
            for f in self.search_fields:
                q |= Q(**{f'{f}__icontains': term})
            qs = qs.filter(q)
        if self.usage_relation:
            # an aggregate drops Meta.ordering: keep it, or pages would repeat or skip rows
            qs = qs.annotate(usage_count=Count(self.usage_relation, distinct=True)) \
                .order_by(*(qs.model._meta.ordering or ()), 'pk')
        return qs

    def destroy(self, request, *args, **kwargs):
        from django.db.models import ProtectedError
        obj = self.get_object()
        try:
            obj.delete()
        except ProtectedError as exc:
            return Response({'detail': self.in_use_message.format(count=len(exc.protected_objects)),
                             'code': 'in_use', 'count': len(exc.protected_objects)},
                            status=status.HTTP_409_CONFLICT)
        return Response(status=status.HTTP_204_NO_CONTENT)


class NationalityViewSet(LookupViewSet):
    serializer_class = NationalitySerializer
    queryset = Nationality.objects.all()


class GovernorateViewSet(LookupViewSet):
    serializer_class = GovernorateSerializer
    queryset = Governorate.objects.all()


class EducationSystemViewSet(LookupViewSet):
    serializer_class = EducationSystemSerializer
    queryset = EducationSystem.objects.all()


class ContactTimeSlotViewSet(LookupViewSet):
    serializer_class = ContactTimeSlotSerializer
    queryset = ContactTimeSlot.objects.all()
    search_fields = ('label_ar', 'label_en')


class EnglishLevelViewSet(LookupViewSet):
    serializer_class = EnglishLevelSerializer
    queryset = EnglishLevel.objects.all()


class NoteCategoryViewSet(LookupViewSet):
    """Categories for staff notes on students (Student profile → Notes)."""
    serializer_class = NoteCategorySerializer
    usage_relation = 'notes'

    @property
    def queryset(self):
        from settings_app.models import NoteCategory
        return NoteCategory.objects.all()


class QuestionTopicSettingsViewSet(LookupViewSet):
    """Question-bank topics. Deleting a topic used by questions is refused (deactivate it instead)
    so per-topic analytics keep their history."""
    serializer_class = QuestionTopicSettingsSerializer
    search_fields = ('name', 'name_ar')
    usage_relation = 'questions'

    @property
    def queryset(self):
        return QuestionTopic.objects.all()

    def destroy(self, request, *args, **kwargs):
        topic = self.get_object()
        used = topic.questions.count()
        if used:
            return Response({'detail': self.in_use_message.format(count=used), 'code': 'in_use', 'count': used},
                            status=status.HTTP_409_CONFLICT)
        return super().destroy(request, *args, **kwargs)


# ─── Courses ────────────────────────────────────────────────────────────────
class DashboardCourseViewSet(NoPagination, StaffModelViewSet):
    serializer_class = DashCourseSerializer
    action_permissions = {'tree': 'courses.view_course'}

    def get_queryset(self):
        qs = (Course.objects.prefetch_related('audiences__education_system')
              .annotate(enrollment_count=Count('enrollments', distinct=True)).order_by('order', 'title', 'id'))
        term = self.request.query_params.get('search', '').strip()
        if term:
            qs = qs.filter(Q(title__icontains=term) | Q(description__icontains=term))
        return qs

    def get_serializer(self, *args, **kwargs):
        if kwargs.get('many') and args:
            # module_count / lecture_count of every listed course from one tree walk (tree.reachable_many: a query
            # per tree level), not one walk per course (readiness item 7). DashCourseSerializer._reach reads it.
            courses = list(args[0])
            context = self.get_serializer_context()
            context['_reach'] = tree.reachable_many([c.pk for c in courses], active_only=False)
            kwargs['context'] = context
            args = (courses, *args[1:])
        return super().get_serializer(*args, **kwargs)

    def list(self, request, *args, **kwargs):
        response = super().list(request, *args, **kwargs)
        if isinstance(response.data, dict):  # paginated: header stat across all courses
            response.data['active'] = Course.objects.filter(is_active=True).count()
        return response

    def perform_create(self, serializer):
        serializer.save(created_by=self.request.user)

    def destroy(self, request, *args, **kwargs):
        course = self.get_object()
        enrolled = Enrollment.objects.filter(course=course).count()
        if enrolled:
            return self._blocked(enrolled)
        if has_student_history(course):   # students were here before: their progress would go with it
            return Response({'code': 'course_has_history', 'detail': (
                'لا يمكن حذف هذا الكورس لأن عليه سجل مذاكرة أو امتحانات أو طلبات لطلاب سابقين. يمكنك إخفاء الكورس بدلاً من ذلك.')},
                status=status.HTTP_409_CONFLICT)
        # Deletes only the course and its root placements — shared library content is untouched.
        from django.db.models import ProtectedError
        try:
            course.delete()
        except ProtectedError:  # an enrollment was granted between the check and the delete
            return self._blocked(Enrollment.objects.filter(course=course).count())
        return Response(status=status.HTTP_204_NO_CONTENT)

    @staticmethod
    def _blocked(enrolled):
        return Response({
            'code': 'course_has_enrollments',
            'enrollment_count': enrolled,
            'detail': (f'لا يمكن حذف هذا الكورس لأن به {enrolled} طالب مشترك. '
                       'حذفه سيُلغي وصولهم للمحتوى الذي اشتركوا فيه. '
                       'يمكنك إخفاء الكورس بدلاً من ذلك، أو إلغاء اشتراكات الطلاب أولاً.'),
        }, status=status.HTTP_409_CONFLICT)

    @action(detail=True, methods=['get'])
    def tree(self, request, pk=None):
        course = self.get_object()
        nodes = tree.load_tree(course=course, active_only=False)
        ctx = staff_tree_ctx(nodes)
        return Response({'course_id': course.pk, 'items': [serialize_staff_node(n, ctx) for n in nodes]})


# ── Legacy module-centric endpoints (compatibility layer) ──────────────────
def _sync_placement(request, obj, kind, *, course_id=None, parent_module_id=None):
    if course_id or parent_module_id:
        container = {'course_id': course_id} if course_id else {'parent_module_id': parent_module_id}
        if not ContentPlacement.objects.filter(**container, **{kind: obj}).exists():
            tree.add_existing(kind=kind, target_id=obj.pk, course_id=course_id, parent_module_id=parent_module_id,
                              user=request.user)


def _children_ids(module_pk, kind):
    return ContentPlacement.objects.filter(parent_module_id=module_pk, **{f'{kind}__isnull': False}) \
        .values_list(f'{kind}_id', flat=True)


class DashboardModuleViewSet(NoPagination, StaffModelViewSet):
    serializer_class = DashModuleSerializer

    def get_queryset(self):
        course_pk = self.kwargs.get('course_pk') or self.request.query_params.get('course')
        qs = CourseModule.objects.all()
        if course_pk:
            qs = qs.filter(pk__in=tree.reachable(course_pk, active_only=False).modules)
        return qs.order_by('title')

    def get_serializer_context(self):
        ctx = super().get_serializer_context()
        ctx['course_pk'] = self.request.query_params.get('course')
        return ctx

    @transaction.atomic
    def perform_create(self, serializer):
        module = serializer.save(created_by=self.request.user)
        _sync_placement(self.request, module, 'module',
                        parent_module_id=module.parent_id, course_id=None if module.parent_id else module.course_id)

    def destroy(self, request, *args, **kwargs):
        module = self.get_object()
        if module.placements.count() > 1:
            return Response({'detail': 'الوحدة مستخدمة في أكثر من مكان. أزلها من الأماكن الأخرى أولاً.'},
                            status=status.HTTP_409_CONFLICT)
        with transaction.atomic():
            module.placements.all().delete()
            module.delete()  # its child placements are removed; child entities are kept in the library
        return Response(status=status.HTTP_204_NO_CONTENT)


class _LegacyLeafViewSet(NoPagination, StaffModelViewSet):
    kind = None

    def get_queryset(self):
        model = self.serializer_class.Meta.model
        module_pk = self.request.query_params.get('module')
        qs = model.objects.all()
        if module_pk:
            qs = qs.filter(pk__in=_children_ids(module_pk, self.kind))
        return qs.order_by('title')

    @transaction.atomic
    def perform_create(self, serializer):
        obj = serializer.save(created_by=self.request.user)
        _sync_placement(self.request, obj, self.kind, parent_module_id=obj.module_id)

    def destroy(self, request, *args, **kwargs):
        obj = self.get_object()
        if obj.placements.count() > 1:
            return Response({'detail': 'العنصر مستخدم في أكثر من مكان. أزله من الأماكن الأخرى أولاً.'},
                            status=status.HTTP_409_CONFLICT)
        from django.db.models import ProtectedError
        kept = Response({'detail': 'لا يمكن حذف العنصر لوجود سجلات مرتبطة (محاولات طلاب). يمكنك تعطيله.'},
                        status=status.HTTP_409_CONFLICT)
        if has_student_history(obj):
            return kept
        try:
            # One transaction: if the entity cannot be deleted (or anything fails), its placements are kept too, so
            # it never silently disappears from a course.
            with transaction.atomic():
                obj.placements.all().delete()
                obj.delete()
        except ProtectedError:
            return kept
        return Response(status=status.HTTP_204_NO_CONTENT)


class DashboardLectureViewSet(_LegacyLeafViewSet):
    serializer_class = DashLectureSerializer
    kind = 'lecture'


class DashboardDocumentViewSet(_LegacyLeafViewSet):
    serializer_class = DashDocumentSerializer
    kind = 'document'


class DashboardAssessmentViewSet(_LegacyLeafViewSet):
    serializer_class = DashAssessmentSerializer
    kind = 'assessment'

    def get_queryset(self):
        qs = super().get_queryset().prefetch_related('assessment_questions__question__choices')
        p = self.request.query_params
        if p.get('course'):
            qs = qs.filter(pk__in=tree.reachable(p['course'], active_only=False).assessments)
        if p.get('type'):
            qs = qs.filter(assessment_type=p['type'])
        return qs


class DashboardQuestionViewSet(NoPagination, StaffModelViewSet):
    """Legacy: questions of one assessment (?assessment=). Writes create/maintain the AssessmentQuestion link."""
    serializer_class = DashQuestionSerializer

    def get_queryset(self):
        qs = Question.objects.prefetch_related('choices')
        if not speaking_enabled():   # a SPEAKING question belongs to its signed feature
            qs = qs.exclude(question_type='SPEAKING')
        assessment_pk = self.request.query_params.get('assessment')
        if assessment_pk:
            qs = qs.filter(assessment_links__assessment_id=assessment_pk).annotate(
                link_order=F('assessment_links__order')).order_by('link_order', 'id')
        return qs

    @transaction.atomic
    def perform_create(self, serializer):
        question = serializer.save(created_by=self.request.user)
        if question.assessment_id:
            AssessmentQuestion.objects.get_or_create(
                assessment_id=question.assessment_id, question=question,
                defaults={'order': question.order, 'marks': question.default_marks})

    def destroy(self, request, *args, **kwargs):
        question = self.get_object()
        links = question.assessment_links.all()
        if links.count() > 1:
            return Response({'detail': 'السؤال مستخدم في أكثر من تقييم. استخدم بنك الأسئلة لإزالته.'},
                            status=status.HTTP_409_CONFLICT)
        from django.db.models import ProtectedError
        try:
            with transaction.atomic():
                links.delete()
                question.delete()
        except ProtectedError:   # e.g. placed in a lecture video as an in-video question (nothing was deleted)
            return Response({'detail': 'لا يمكن حذف السؤال لأنه مستخدم في فيديو محاضرة. أزله من المحاضرة أولاً أو عطّله.'},
                            status=status.HTTP_409_CONFLICT)
        return Response(status=status.HTTP_204_NO_CONTENT)


class DashboardChoiceViewSet(NoPagination, StaffModelViewSet):
    serializer_class = DashChoiceSerializer

    def get_queryset(self):
        question_pk = self.request.query_params.get('question')
        qs = QuestionChoice.objects.all()
        if question_pk:
            qs = qs.filter(question_id=question_pk)
        return qs.order_by('order')

    # Answered questions keep their answer key (courses.answer_key): 400 on any change to which choice is correct.
    def perform_create(self, serializer):
        vd = serializer.validated_data
        ensure_choice_write_allowed(None, (vd['question'].pk, bool(vd.get('is_correct', False))))
        serializer.save()

    def perform_update(self, serializer):
        choice, vd = serializer.instance, serializer.validated_data
        after = (vd['question'].pk if 'question' in vd else choice.question_id, vd.get('is_correct', choice.is_correct))
        ensure_choice_write_allowed((choice.question_id, choice.is_correct), after)
        serializer.save()

    def perform_destroy(self, instance):
        ensure_choice_write_allowed((instance.question_id, instance.is_correct), None)
        instance.delete()


# ─── Student management ─────────────────────────────────────────────────────
class DashboardStudentViewSet(StaffModelViewSet):
    """List / view / edit (PATCH) students + approve / reject / suspend actions.
    Students are created only by registration; accounts are never deleted from here."""
    serializer_class = DashStudentSerializer
    http_method_names = ['get', 'head', 'options', 'patch', 'post']

    def create(self, request, *args, **kwargs):
        from rest_framework.exceptions import MethodNotAllowed
        raise MethodNotAllowed('POST')
    action_permissions = {
        # Deciding on a student needs the track's view permission too (never act on what you can't see).
        'approve': ['students.view_generalsecondarystudent', 'students.change_generalsecondarystudent'],
        'reject': ['students.view_generalsecondarystudent', 'students.change_generalsecondarystudent'],
        'suspend': 'students.change_generalsecondarystudent',
        'unsuspend': 'students.change_generalsecondarystudent',
    }

    def get_queryset(self):
        qs = GeneralSecondaryStudent.objects.select_related(
            'user', 'nationality', 'governorate', 'education_system', 'preferred_contact_time')
        params = self.request.query_params
        search = params.get('search')
        is_approved = params.get('is_approved')
        student_status = params.get('status')
        if search:
            qs = qs.filter(Q(personal_phone__icontains=search) | Q(first_name__icontains=search)
                           | Q(last_name__icontains=search))
        if is_approved is not None:
            qs = qs.filter(is_approved=is_approved.lower() in ('true', '1'))
        if student_status == 'pending':
            qs = qs.filter(is_approved=False, user__is_suspended=False)
        elif student_status == 'approved':
            qs = qs.filter(is_approved=True, user__is_suspended=False)
        elif student_status == 'suspended':
            qs = qs.filter(user__is_suspended=True)
        return qs

    @action(detail=True, methods=['post'])
    def approve(self, request, pk=None):
        approve_student(self.get_object(), request.user)
        return Response({'status': 'approved'})

    @action(detail=True, methods=['post'])
    def reject(self, request, pk=None):
        reject_student(self.get_object())
        return Response({'status': 'rejected'})

    @action(detail=True, methods=['post'])
    def suspend(self, request, pk=None):
        profile = self.get_object()
        if profile.user.is_staff:
            return Response({'detail': 'لا يمكن إيقاف حساب موظف من هنا.'}, status=status.HTTP_400_BAD_REQUEST)
        reason = request.data.get('reason', '') if isinstance(request.data, dict) else ''
        suspend_student(profile, request.user, reason if isinstance(reason, str) else '')
        return Response(self.get_serializer(self.get_object()).data)

    @action(detail=True, methods=['post'])
    def unsuspend(self, request, pk=None):
        profile = self.get_object()
        unsuspend_student(profile, request.user)
        return Response(self.get_serializer(self.get_object()).data)


class PendingStudentsAccess(BasePermission):
    """Dashboard user holding the view permission of at least one student track (superusers: all).
    Which tracks are listed / may be decided is enforced per track inside PendingStudentsView."""
    message = 'ليس لديك صلاحية لتنفيذ هذا الإجراء.'

    def has_permission(self, request, view):
        user = request.user
        if not has_dashboard_access(user):
            self.message = NO_ROLE_DENIAL
            return False
        return bool(visible_tracks(user))


class PendingStudentsView(APIView):
    """Students awaiting approval, per track (school / IG / adult). Each track is listed only when the
    viewer holds that track's own view permission; approve / reject needs that track's view + change."""
    permission_classes = [PendingStudentsAccess]

    def get(self, request):
        # ?tracks=IG,ADULT limits the tracks (so the server can page exactly what the UI shows).
        wanted = {t.strip().upper() for t in request.query_params.get('tracks', '').split(',') if t.strip()}
        paged = 'page' in request.query_params
        out = []
        for track, model in visible_tracks(request.user):
            if wanted and track not in wanted:
                continue
            qs = pending_profiles(model).values(  # same definition as the overview / stats counts
                'pk', 'first_name', 'last_name', 'user__phone_number', 'created_at').order_by('-created_at')
            for s in (qs if paged else qs[:200]):
                out.append({'track': track, 'id': s['pk'], 'name': f"{s['first_name']} {s['last_name']}",
                            'phone': s['user__phone_number'], 'created_at': s['created_at']})
        out.sort(key=lambda r: r['created_at'], reverse=True)
        return paginate_rows(request, out, self) or Response(out)

    def post(self, request):
        track = request.data.get('track')
        model = TRACK_MODELS.get(track) if isinstance(track, str) else None
        if model is None:
            return Response({'detail': 'track غير صالح'}, status=status.HTTP_400_BAD_REQUEST)
        if not can_decide_track(request.user, track):
            return Response(status=status.HTTP_403_FORBIDDEN)
        profile = get_object_or_404(model, pk=request.data.get('id'))
        if request.data.get('decision') == 'reject':
            reject_student(profile)
        else:
            approve_student(profile, request.user)
        return Response({'status': 'ok'})


# ─── Behavior Tracking ──────────────────────────────────────────────────────
class BehaviorSessionViewSet(StaffModelViewSet):
    """?user= · ?search= (student name / phone). Rows carry user_name + user_phone."""
    # The student_tracking key gates the route (dashboard_api/urls.py); the server flag `behavior_tracking` stays
    # its sub-switch (all-modules-behind-flags.md §1, §2.3): 404 while either is off.
    permission_classes = [requires_flag('behavior_tracking'), StaffPermission]
    serializer_class = BehaviorSessionSerializer
    http_method_names = ['get', 'head', 'options']

    def get_queryset(self):
        from tracking.naming import annotate_user_name, search_users
        qs = annotate_user_name(BehaviorSession.objects.filter(not_erased('user__')).select_related('user'))
        p = self.request.query_params
        if p.get('user', '').isdigit():
            qs = qs.filter(user_id=int(p['user']))
        qs = search_users(qs, p.get('search'))
        return qs.order_by('-started_at')


class BehaviorEventViewSet(StaffModelViewSet):
    """?user= · ?event_type= · ?group=video|violations|learning|focus · ?search= (name / phone)
    · ?hide_noise=1 (drop scroll / click) · ?session_key= · ?days=N."""
    permission_classes = [requires_flag('behavior_tracking'), StaffPermission]   # as BehaviorSessionViewSet
    serializer_class = BehaviorEventSerializer
    http_method_names = ['get', 'head', 'options']

    def get_queryset(self):
        from datetime import timedelta

        from tracking.naming import GROUPS, NOISE, annotate_user_name, search_users
        qs = annotate_user_name(BehaviorEvent.objects.filter(not_erased('user__')).select_related('user'))
        p = self.request.query_params
        if p.get('user', '').isdigit():
            qs = qs.filter(user_id=int(p['user']))
        if p.get('event_type'):
            qs = qs.filter(event_type=p['event_type'])
        if p.get('group') in GROUPS:
            qs = qs.filter(event_type__in=GROUPS[p['group']])
        if p.get('hide_noise') in ('1', 'true'):
            qs = qs.exclude(event_type__in=NOISE)
        if p.get('session_key'):
            qs = qs.filter(session_key=p['session_key'])
        if p.get('days', '').isdigit():
            qs = qs.filter(timestamp__gte=timezone.now() - timedelta(days=int(p['days'])))
        qs = search_users(qs, p.get('search'))
        return qs.order_by('-timestamp', '-id')


# ─── Orders / licenses ──────────────────────────────────────────────────────
ORDER_OF_ERASED = {'detail': 'حساب الطالب محذوف، فلا يمكن تفعيل الطلب. يمكنك إلغاؤه فقط.', 'code': 'account_erased'}


class DashboardOrderViewSet(NoPagination, StaffModelViewSet):
    serializer_class = DashOrderSerializer
    http_method_names = ['get', 'head', 'options', 'post']
    action_permissions = {'approve': 'payments.change_order', 'cancel': 'payments.change_order',
                          'reject_proof': 'payments.change_order',
                          'summary': 'payments.view_order'}

    def get_queryset(self):
        qs = Order.objects.select_related('user', 'user__student_profile').prefetch_related('items') \
            .order_by('-created_at')
        status_param = self.request.query_params.get('status')
        if status_param:
            qs = qs.filter(status=status_param)
        proof = self.request.query_params.get('proof')
        if proof in dict(Order.PROOF_STATUS_CHOICES):
            qs = qs.filter(proof_status=proof)
        queue = self.request.query_params.get('queue')   # a counted set (payments/queries.py): tab == its count
        if queue in QUEUES:
            qs = qs.filter(QUEUES[queue])
        return qs

    def create(self, request, *args, **kwargs):
        return Response(status=status.HTTP_405_METHOD_NOT_ALLOWED)

    @action(detail=False, methods=['get'])
    def summary(self, request):
        """Per-status counts + revenue for the stat cards / filter chips (the list itself is paginated).
        `by_status.PENDING` is payments/queries.py `awaiting_activation`; `proofs_to_review` is `to_review`."""
        by_status = dict(Order.objects.values_list('status').annotate(n=Count('id')))
        by_status[ORDER_STATUS_PENDING] = awaiting_activation().count()
        revenue = Order.objects.filter(status=ORDER_STATUS_PAID).aggregate(s=Sum('total_amount'))['s'] or 0
        return Response({'total': sum(by_status.values()), 'by_status': by_status, 'revenue': float(revenue),
                         'proofs_to_review': to_review().count()})

    @action(detail=True, methods=['post'])
    def approve(self, request, pk=None):
        order = self.get_object()
        try:
            order.approve()
        except OrderNotPending:
            return Response({'detail': 'هذا الطلب ملغي، لا يمكن تفعيله. اطلب من الطالب طلباً جديداً.',
                             'code': 'order_cancelled'}, status=status.HTTP_409_CONFLICT)
        except OrderAccountErased:
            return Response(ORDER_OF_ERASED, status=status.HTTP_409_CONFLICT)
        except OrderCourseClosed as closed:
            return Response({'detail': 'انتهى موعد الاشتراك في: ' + '، '.join(closed.titles)
                                       + '. حدّد تاريخ انتهاء جديداً للكورس أو تعامل مع الطلب يدوياً.',
                             'code': 'course_closed'}, status=status.HTTP_409_CONFLICT)
        if order.proof_status == Order.PROOF_SUBMITTED:
            order.proof_status = Order.PROOF_ACCEPTED
        order.reviewed_by, order.reviewed_at = request.user, timezone.now()
        order.save(update_fields=['proof_status', 'reviewed_by', 'reviewed_at'])
        return Response(self.get_serializer(order).data)

    @action(detail=True, methods=['post'])
    @transaction.atomic
    def reject_proof(self, request, pk=None):
        """The uploaded proof is not valid (wrong amount, unreadable…): the order stays pending and the
        student sees the reason and can upload a new proof."""
        order = self.get_object()
        order.lock_with_account()
        if order.status != ORDER_STATUS_PENDING or order.proof_status != Order.PROOF_SUBMITTED:
            return Response({'detail': 'لا يوجد إثبات دفع بانتظار المراجعة لهذا الطلب.'},
                            status=status.HTTP_400_BAD_REQUEST)
        if order.user.erased_at is not None:   # nobody is left to read the reason
            return Response(ORDER_OF_ERASED, status=status.HTTP_409_CONFLICT)
        reason = request.data.get('reason', '') if isinstance(request.data, dict) else ''
        reason = reason.strip()[:1000] if isinstance(reason, str) else ''
        if not reason:
            return Response({'reason': 'اكتب سبب الرفض ليعرفه الطالب.'}, status=status.HTTP_400_BAD_REQUEST)
        order.proof_status, order.proof_rejection_reason = Order.PROOF_REJECTED, reason
        order.reviewed_by, order.reviewed_at = request.user, timezone.now()
        order.save(update_fields=['proof_status', 'proof_rejection_reason', 'reviewed_by', 'reviewed_at'])
        return Response(self.get_serializer(order).data)

    @action(detail=True, methods=['post'])
    def cancel(self, request, pk=None):
        order = self.get_object()
        with transaction.atomic():   # on the locked row: an order approved a moment ago is not cancelled over it
            order.lock_with_account()
            if order.status == ORDER_STATUS_PAID:
                return Response({'detail': 'لا يمكن إلغاء طلب تم تفعيله بالفعل.'}, status=status.HTTP_400_BAD_REQUEST)
            order.status = ORDER_STATUS_CANCELLED
            order.save(update_fields=['status'])
        return Response(self.get_serializer(order).data)


class DashboardEnrollmentViewSet(NoPagination, StaffModelViewSet):
    serializer_class = DashEnrollmentSerializer
    http_method_names = ['get', 'head', 'options', 'post', 'delete']

    def get_queryset(self):
        qs = Enrollment.objects.filter(not_erased('user__')).select_related(
            'user', 'course', 'user__student_profile', 'user__ig_student_profile', 'user__adult_learner_profile',
        ).order_by('-created_at')
        p = self.request.query_params
        if p.get('course'):
            qs = qs.filter(course_id=p['course'])
        if p.get('search'):
            from core.phone import normalize_phone
            term = p['search'].strip()
            qs = qs.filter(Q(user__phone_number__icontains=normalize_phone(term) or term)
                           | Q(user__student_profile__first_name__icontains=term)
                           | Q(user__student_profile__last_name__icontains=term))
        return qs

    def perform_create(self, serializer):
        from accounts.security_log import log_event
        enrollment = serializer.save()
        log_event('enrollment_granted', self.request, user=enrollment.user, by=self.request.user.pk,
                  course=enrollment.course_id)

    def perform_destroy(self, instance):
        from accounts.security_log import log_event
        log_event('enrollment_revoked', self.request, user=instance.user, by=self.request.user.pk,
                  course=instance.course_id, source=instance.source)
        instance.delete()

    @action(detail=True, methods=['post'])
    def extend(self, request, pk=None):
        """POST .../enrollments/<id>/extend/ {"days": N} | {"expires_at": ISO} | {"lifetime": true}.

        Days are added to the later of now and the current end (an expired student gets N days from today). No grace
        period exists by default: this is how a teacher gives one. Logged."""
        from datetime import timedelta
        from django.http import Http404
        from django.utils import timezone
        from django.utils.dateparse import parse_datetime
        from core.feature_flags import is_enabled
        if not is_enabled('course_access_duration'):
            raise Http404()
        from accounts.security_log import log_event
        enrollment = self.get_object()
        data = request.data
        now = timezone.now()
        if data.get('lifetime') is True:
            new = None
        elif data.get('expires_at'):
            new = parse_datetime(str(data['expires_at']))
            if new is None:
                return Response({'detail': 'تاريخ غير صالح.'}, status=status.HTTP_400_BAD_REQUEST)
            if timezone.is_naive(new):
                new = timezone.make_aware(new)
        else:
            days = data.get('days')
            if not isinstance(days, int) or isinstance(days, bool) or not 1 <= days <= 3650:
                return Response({'detail': 'عدد الأيام من 1 إلى 3650.'}, status=status.HTTP_400_BAD_REQUEST)
            base = enrollment.expires_at if enrollment.expires_at and enrollment.expires_at > now else now
            new = base + timedelta(days=days)
        old = enrollment.expires_at
        enrollment.expires_at = new
        enrollment.save(update_fields=['expires_at'])
        log_event('enrollment_extended', request, user=enrollment.user, by=request.user.pk, course=enrollment.course_id,
                  old=old.isoformat() if old else None, new=new.isoformat() if new else None)
        return Response(self.get_serializer(enrollment).data)


# ─── Stats & reports ────────────────────────────────────────────────────────
class DashboardStatsView(APIView):
    """Overview numbers. Any dashboard user may call it; each figure is included only when the user
    may see the underlying data (e.g. revenue needs payments.view_order) — absent keys mean "hidden"."""
    permission_classes = [DashboardAccess]

    def get(self, request):
        user = request.user
        can = user.has_perm  # superusers have every permission
        out = {}
        tracks = visible_tracks(user)  # only the tracks this user may list (same rule as pending-students)
        if tracks:
            out['total_students'] = sum(model.objects.count() for _track, model in tracks)
            out['pending_students'] = sum(pending_profiles(model).count() for _track, model in tracks)
        if can('courses.view_course'):
            out['total_courses'] = Course.objects.count()
            out['active_courses'] = Course.objects.filter(is_active=True).count()
        if can('tracking.view_behaviorsession') and module_on('student_tracking'):   # left out while OFF
            today = timezone.localdate()
            sessions_today = BehaviorSession.objects.filter(started_at__date=today)
            durations = sessions_today.filter(ended_at__isnull=False) \
                .annotate(d=F('ended_at') - F('started_at')).aggregate(a=Avg('d'))['a']
            out['total_sessions_today'] = sessions_today.count()
            # seconds; previously (incorrectly) averaged idle time
            out['avg_session_duration'] = int(durations.total_seconds()) if durations else 0
        if can('payments.view_order') and is_feature_enabled('online_sales'):   # left out while online_sales is OFF
            paid_orders = Order.objects.filter(status=ORDER_STATUS_PAID)
            out['pending_orders'] = awaiting_activation().count()   # payments/queries.py
            out['total_revenue'] = float(paid_orders.aggregate(s=Sum('total_amount'))['s'] or 0)
            out['paid_orders'] = paid_orders.count()
        return Response(out)


def _report_response(request, view, qs, shape, *, legacy_cap):
    """`?page=N` → paginated envelope over the whole report; otherwise the legacy top-N `{results}`."""
    paginator = OptionalPagination()
    page = paginator.paginate_queryset(qs, request, view)
    if page is None:
        return Response({'results': shape(qs[:legacy_cap])})
    return paginator.get_paginated_response(shape(page))


class IdleReportView(APIView):
    permission_classes = [StaffPermission]
    perm_model = BehaviorSession

    def get(self, request):
        data = (BehaviorSession.objects.values('user__id', 'user__phone_number', 'user__erased_at')
                .annotate(total_idle=Sum('total_idle_seconds'), sessions=Count('id')).order_by('-total_idle', 'user__id'))
        rows = lambda page: [  # noqa: E731
            {'user': r['user__id'], 'phone': r['user__phone_number'], 'total_idle': r['total_idle'] or 0,
             'sessions': r['sessions'], 'user_erased': r['user__erased_at'] is not None} for r in page]
        return _report_response(request, self, data, rows, legacy_cap=50)


class AvgExamTimeView(APIView):
    """Average submission time per assessment from AssessmentAttempt (DB aggregation)."""
    permission_classes = [StaffPermission]
    perm_model = Assessment

    def get(self, request):
        rows = (Assessment.objects.annotate(count=Count('attempts'), avg_time=Avg('attempts__duration_seconds'))
                .filter(count__gt=0).order_by('-count', 'id').values('id', 'title', 'count', 'avg_time'))
        shape = lambda page: [{'assessment_id': r['id'], 'title': r['title'],  # noqa: E731
                               'avg_time': int(r['avg_time'] or 0), 'count': r['count']} for r in page]
        return _report_response(request, self, rows, shape, legacy_cap=100)


class WatchTimeReportView(APIView):
    permission_classes = [StaffPermission]
    perm_model = BehaviorEvent

    def get(self, request):
        from django.db.models import IntegerField
        from django.db.models.fields.json import KeyTextTransform
        from django.db.models.functions import Cast
        rows = (BehaviorEvent.objects.filter(event_type__in=('video_pause', 'video_complete'))
                .annotate(dur=Cast(KeyTextTransform('duration', 'metadata'), IntegerField()))
                .values('user__id', 'user__phone_number', 'user__erased_at').annotate(total_watch=Sum('dur'))
                .order_by('-total_watch', 'user__id'))
        shape = lambda page: [{'user': r['user__id'], 'phone': r['user__phone_number'],  # noqa: E731
                               'total_watch': r['total_watch'] or 0,
                               'user_erased': r['user__erased_at'] is not None} for r in page]
        return _report_response(request, self, rows, shape, legacy_cap=50)
