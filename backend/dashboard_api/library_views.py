"""Staff API: content library, question bank, assessment questions, placements, course tree."""
from django.db import transaction
from django.db.models import Count, ProtectedError, Q
from django.http import Http404
from django.shortcuts import get_object_or_404
from rest_framework import status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response

from accounts.security_log import log_event
from core.feature_entitlements import is_feature_enabled
from core.permissions import ContentOwnershipPermission, StaffPermission, can_manage_object
from courses import tree
from courses.history import has_student_history
from courses.question_types import speaking_enabled
from courses.results_detail import release
from courses.models import (
    Assessment, AssessmentQuestion, ContentPlacement, Course, CourseModule, Document, Lecture, Question,
    QuestionTopic,
)
from project.pagination import StandardResultsSetPagination
from .library_serializers import (
    AssessmentQuestionSerializer, BankQuestionSerializer, LibraryAssessmentDetailSerializer,
    LibraryAssessmentSerializer, LibraryDocumentSerializer, LibraryLectureSerializer, LibraryModuleSerializer,
    PlacementSerializer, QuestionTopicSerializer, serialize_staff_node, staff_tree_ctx,
)

KIND_BY_MODEL = {CourseModule: 'module', Lecture: 'lecture', Document: 'document', Assessment: 'assessment'}


def _bool(value):
    return str(value).lower() in ('1', 'true', 'yes')


def _named_courses(course_ids):
    titles = dict(Course.objects.filter(pk__in=course_ids).values_list('id', 'title'))
    return [{'id': c, 'title': titles.get(c, f'#{c}')} for c in course_ids]


def conflict(detail, **extra):
    return Response({'detail': detail, **extra}, status=status.HTTP_409_CONFLICT)


def _check_container_permission(request, *, course_id=None, parent_module_id=None):
    """Structural edits: a course needs change_course; a shared module needs ownership of that module."""
    user = request.user
    if course_id:
        if not (user.is_superuser or user.has_perm('courses.change_course')):
            raise PermissionDenied('ليس لديك صلاحية تعديل هيكل هذا الكورس.')
    if parent_module_id:
        module = get_object_or_404(CourseModule, pk=parent_module_id)
        if not can_manage_object(user, module):
            raise PermissionDenied('هذه الوحدة مشتركة ولا تملك صلاحية تعديل محتواها.')


def _may_remove(user, placement, module_owner_ok):
    """The checks PlacementViewSet.destroy makes, as a yes/no for the "remove from here" button."""
    if not (user.is_superuser or user.has_perm('courses.delete_contentplacement')):
        return False
    if placement.course_id:
        return user.is_superuser or user.has_perm('courses.change_course')
    return module_owner_ok(placement.parent_module)


def _ref(obj):
    return {'id': obj.pk, 'title': obj.title, 'is_active': obj.is_active} if obj is not None else None


def _place_new(request, obj, kind):
    """Optional `place_in_course` / `place_in_module` on create → add the new entity to a container."""
    course_id = request.data.get('place_in_course')
    module_id = request.data.get('place_in_module')
    if not course_id and not module_id:
        return None
    _check_container_permission(request, course_id=course_id, parent_module_id=module_id)
    return tree.add_existing(kind=kind, target_id=obj.pk, course_id=course_id or None,
                             parent_module_id=module_id or None, user=request.user)


class LibraryViewSetMixin:
    permission_classes = [ContentOwnershipPermission]
    pagination_class = StandardResultsSetPagination
    library_kind = None

    def base_queryset(self):
        model = self.serializer_class.Meta.model
        return model.objects.select_related('created_by').annotate(usage_count=Count('placements', distinct=True))

    def get_queryset(self):
        qs = self.base_queryset()
        p = self.request.query_params
        if p.get('search'):
            qs = qs.filter(Q(title__icontains=p['search']) | Q(description__icontains=p['search']))
        if p.get('is_active') is not None:
            qs = qs.filter(is_active=_bool(p['is_active']))
        if _bool(p.get('mine', '')):
            qs = qs.filter(created_by=self.request.user)
        return qs.order_by('-updated_at', '-id')

    def perform_create(self, serializer):
        with transaction.atomic():
            obj = serializer.save(created_by=self.request.user)
            _place_new(self.request, obj, self.library_kind)

    def destroy(self, request, *args, **kwargs):
        obj = self.get_object()
        placements, course_ids = tree.references(self.library_kind, obj.pk)
        if placements:
            courses = _named_courses(course_ids)
            modules = sorted({p.parent_module.title for p in placements if p.parent_module_id})
            where = []
            if courses:
                where.append('الكورسات: ' + '، '.join(f'«{c["title"]}»' for c in courses))
            if modules:
                where.append('الوحدات: ' + '، '.join(f'«{m}»' for m in modules))
            detail = 'لا يمكن حذف هذا العنصر لأنه مستخدم في ' + ' — '.join(where or ['أماكن أخرى']) + \
                '. أزله من هذه الأماكن أولاً أو عطّله.'
            return conflict(detail, placements=PlacementSerializer(placements, many=True).data,
                            courses=courses, modules=modules)
        kept = 'لا يمكن حذف هذا العنصر لوجود سجلات مرتبطة به (مثل محاولات الطلاب). يمكنك تعطيله.'
        if has_student_history(obj):
            return conflict(kept)
        try:
            obj.delete()
        except ProtectedError:
            return conflict(kept)
        return Response(status=status.HTTP_204_NO_CONTENT)

    @action(detail=True, methods=['get'])
    def references(self, request, pk=None):
        obj = self.get_object()
        placements, courses = tree.references(self.library_kind, obj.pk)
        return Response({'placements': PlacementSerializer(placements, many=True).data,
                         'courses': _named_courses(courses),
                         'modules': sorted({p.parent_module.title for p in placements if p.parent_module_id})})

    @action(detail=True, methods=['get'])
    def usages(self, request, pk=None):
        """Where this item is used, one row per placement: the course it sits in or the unit it sits in (with the
        courses that unit shows in), whether it is hidden there, and whether this person may remove it from there.

        Viewing needs what viewing the library item needs; hidden items and units are listed (staff view).
        "Remove from here" is DELETE /placements/{placement_id}/ (the course builder's own removal).
        """
        obj = self.get_object()
        user = request.user
        owner_ok = {}

        def module_owner_ok(module):
            if module.pk not in owner_ok:
                owner_ok[module.pk] = can_manage_object(user, module)
            return owner_ok[module.pk]

        results = []
        for placement, courses in tree.usages(self.library_kind, obj.pk):
            unit = placement.parent_module
            hidden_by = 'item' if not obj.is_active else ('unit' if unit is not None and not unit.is_active else None)
            results.append({
                'placement_id': placement.pk,
                'course': _ref(placement.course),
                'unit': _ref(unit),
                'courses': [_ref(c) for c in courses],
                'path': [c.title for c in courses[:1]] + ([unit.title] if unit is not None else []),
                'hidden': hidden_by is not None,
                'hidden_by': hidden_by,
                'can_remove': _may_remove(user, placement, module_owner_ok),
            })
        return Response({'id': obj.pk, 'kind': self.library_kind, 'title': obj.title, 'is_active': obj.is_active,
                         'count': len(results), 'results': results})

    @action(detail=True, methods=['post'])
    def duplicate(self, request, pk=None):
        """Independent deep copy (see courses.tree.duplicate_entity). Optional place_in_course/module."""
        obj = get_object_or_404(self.base_queryset(), pk=pk)  # reuse others' content: no ownership needed
        model = self.serializer_class.Meta.model
        if not (request.user.is_superuser or request.user.has_perm(
                f'courses.add_{model._meta.model_name}')):
            raise PermissionDenied
        with transaction.atomic():
            copy = tree.duplicate_entity(self.library_kind, obj.pk, user=request.user)
            _place_new(request, copy, self.library_kind)
        return Response(self.get_serializer(self.base_queryset().get(pk=copy.pk)).data,
                        status=status.HTTP_201_CREATED)


class LibraryModuleViewSet(LibraryViewSetMixin, viewsets.ModelViewSet):
    serializer_class = LibraryModuleSerializer
    library_kind = 'module'

    def base_queryset(self):
        return super().base_queryset().annotate(child_count=Count('child_placements', distinct=True))

    @action(detail=True, methods=['get'])
    def tree(self, request, pk=None):
        module = self.get_object()
        nodes = tree.load_tree(module=module, active_only=False)
        ctx = staff_tree_ctx(nodes)
        return Response({'module_id': module.pk, 'items': [serialize_staff_node(n, ctx) for n in nodes]})


class LibraryLectureViewSet(LibraryViewSetMixin, viewsets.ModelViewSet):
    serializer_class = LibraryLectureSerializer
    library_kind = 'lecture'


class LibraryDocumentViewSet(LibraryViewSetMixin, viewsets.ModelViewSet):
    serializer_class = LibraryDocumentSerializer
    library_kind = 'document'


class LibraryAssessmentViewSet(LibraryViewSetMixin, viewsets.ModelViewSet):
    serializer_class = LibraryAssessmentSerializer
    library_kind = 'assessment'
    action_permissions = {
        'questions': 'courses.view_assessmentquestion',
        'add_question': 'courses.add_assessmentquestion',
        'reorder_questions': 'courses.change_assessmentquestion',
        'release_details': 'courses.change_assessment',
    }

    def base_queryset(self):
        return super().base_queryset().annotate(attempt_count=Count('attempts', distinct=True))

    def get_serializer_class(self):
        return LibraryAssessmentDetailSerializer if self.action == 'retrieve' else LibraryAssessmentSerializer

    def _require_edit(self, assessment):
        if not can_manage_object(self.request.user, assessment):
            raise PermissionDenied('لا تملك صلاحية تعديل هذا التقييم.')

    @action(detail=True, methods=['post'], url_path='release-details')
    def release_details(self, request, pk=None):
        """Show the answer details to students and parents now (courses.results_detail)."""
        assessment = self.get_object()
        self._require_edit(assessment)
        release(assessment, request.user)
        return Response(self.get_serializer(self.get_object()).data)

    @action(detail=True, methods=['get'])
    def questions(self, request, pk=None):
        assessment = self.get_object()
        links = assessment.assessment_questions.select_related('question__speaking_config').prefetch_related('question__choices')
        return Response(AssessmentQuestionSerializer(links, many=True).data)

    @questions.mapping.post
    def add_question(self, request, pk=None):
        assessment = self.get_object()
        self._require_edit(assessment)
        question = get_object_or_404(Question, pk=request.data.get('question'))
        if AssessmentQuestion.objects.filter(assessment=assessment, question=question).exists():
            raise ValidationError({'question': 'هذا السؤال موجود بالفعل في التقييم.'})
        if question.checkpoints.filter(Q(is_active=True) | Q(attempts__isnull=False)).exists():
            # The reverse of the in-video rule (interactive.services.validate_checkpoint): students may already
            # have seen this question, and its answer, inside a lecture video.
            raise ValidationError({'question': 'هذا السؤال مستخدم داخل فيديو محاضرة، ولا يمكن إضافته إلى امتحان. '
                                               'انسخه سؤالاً جديداً.'})
        serializer = AssessmentQuestionSerializer(data={
            'question': question.pk,
            'marks': request.data.get('marks') or question.default_marks,
            'order': request.data.get('order', (assessment.assessment_questions.count()) * 10),
        })
        serializer.is_valid(raise_exception=True)
        serializer.save(assessment=assessment)
        return Response(serializer.data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=['post'], url_path='reorder-questions')
    def reorder_questions(self, request, pk=None):
        assessment = self.get_object()
        self._require_edit(assessment)
        ids = [int(i) for i in request.data.get('ordered_ids', [])]
        existing = sorted(assessment.assessment_questions.values_list('id', flat=True))
        if sorted(ids) != existing:
            raise ValidationError({'ordered_ids': 'يجب إرسال كل أسئلة التقييم مرة واحدة.'})
        with transaction.atomic():
            for index, link_id in enumerate(ids):
                AssessmentQuestion.objects.filter(pk=link_id).update(order=index * 10)
        return Response({'status': 'ok'})


class AssessmentQuestionViewSet(viewsets.ModelViewSet):
    """PATCH marks/order or DELETE a question's link to an assessment (question stays in the bank)."""
    permission_classes = [StaffPermission]
    serializer_class = AssessmentQuestionSerializer
    queryset = AssessmentQuestion.objects.select_related('assessment', 'question')
    http_method_names = ['get', 'patch', 'delete', 'head', 'options']

    def check_object_permissions(self, request, obj):
        super().check_object_permissions(request, obj)
        if request.method not in ('GET', 'HEAD', 'OPTIONS') and not can_manage_object(request.user, obj.assessment):
            raise PermissionDenied('لا تملك صلاحية تعديل هذا التقييم.')

    def get_serializer(self, *args, **kwargs):
        if self.action == 'partial_update':
            data = kwargs.get('data') or {}
            kwargs['data'] = {k: v for k, v in data.items() if k in ('marks', 'order')}
        return super().get_serializer(*args, **kwargs)


class QuestionTopicViewSet(viewsets.ModelViewSet):
    permission_classes = [StaffPermission]
    serializer_class = QuestionTopicSerializer
    queryset = QuestionTopic.objects.all()
    pagination_class = None


class QuestionBankViewSet(viewsets.ModelViewSet):
    permission_classes = [ContentOwnershipPermission]
    serializer_class = BankQuestionSerializer
    pagination_class = StandardResultsSetPagination

    def get_queryset(self):
        qs = Question.objects.select_related('topic', 'created_by').prefetch_related('choices')
        if is_feature_enabled('exams'):   # the bank is core; how many assessments use a question is exam data
            qs = qs.annotate(usage_count=Count('assessment_links', distinct=True))
        if not speaking_enabled():   # a SPEAKING question belongs to its signed feature: invisible while it is off
            qs = qs.exclude(question_type='SPEAKING')
        else:
            qs = qs.select_related('speaking_config')
        p = self.request.query_params
        if p.get('search'):
            qs = qs.filter(text__icontains=p['search'])
        for field in ('question_type', 'difficulty', 'topic'):
            if p.get(field):
                qs = qs.filter(**{field: p[field]})
        if p.get('is_active') is not None:
            qs = qs.filter(is_active=_bool(p['is_active']))
        if p.get('exclude_type'):   # the video picker: no SPEAKING (interactive.services.validate_checkpoint)
            qs = qs.exclude(question_type=p['exclude_type'])
        if p.get('exclude_assessment'):
            qs = qs.exclude(assessment_links__assessment_id=p['exclude_assessment'])
        return qs.order_by('-updated_at', '-id')

    def perform_create(self, serializer):
        serializer.save(created_by=self.request.user)

    def destroy(self, request, *args, **kwargs):
        question = self.get_object()
        used = list(question.assessment_links.select_related('assessment')
                    .values_list('assessment_id', 'assessment__title'))
        if used and not is_feature_enabled('exams'):   # still protected, without naming exam data
            return conflict('لا يمكن حذف السؤال لأنه مستخدم في تقييمات. عطّله بدلاً من حذفه.')
        if used:
            names = '، '.join(f'«{title}»' for _, title in used)
            return conflict(f'لا يمكن حذف السؤال لأنه مستخدم في التقييمات: {names}. أزله منها أولاً أو عطّله.',
                            assessments=[{'id': i, 'title': t} for i, t in used])
        try:
            question.delete()
        except ProtectedError:   # e.g. placed in a lecture video as an in-video question
            return conflict('لا يمكن حذف السؤال لأنه مستخدم في فيديو محاضرة. أزله من المحاضرة أولاً أو عطّله.')
        return Response(status=status.HTTP_204_NO_CONTENT)


class PlacementViewSet(viewsets.ModelViewSet):
    """Course/module structure operations.

    POST   /placements/            add existing entity (reference reuse)
    PATCH  /placements/{id}/       move (course / parent_module / order)
    DELETE /placements/{id}/       remove from container (entity kept)
    POST   /placements/reorder/    reorder siblings
    """
    permission_classes = [StaffPermission]
    serializer_class = PlacementSerializer
    pagination_class = None

    def get_queryset(self):
        qs = ContentPlacement.objects.select_related('module', 'lecture', 'document', 'assessment')
        if not is_feature_enabled('exams'):
            # Assessment placements stay in the database but are not listed, moved or removed while exams is OFF.
            qs = qs.filter(assessment__isnull=True)
        p = self.request.query_params
        if p.get('course'):
            qs = qs.filter(course_id=p['course'])
        if p.get('parent_module'):
            qs = qs.filter(parent_module_id=p['parent_module'])
        return qs.order_by('order', 'id')

    def _container(self, data):
        return data.get('course') or None, data.get('parent_module') or None

    def create(self, request, *args, **kwargs):
        if request.data.get('kind') == 'assessment' and not is_feature_enabled('exams'):
            raise Http404  # the module is not sold here: no assessment can be placed
        course_id, module_id = self._container(request.data)
        _check_container_permission(request, course_id=course_id, parent_module_id=module_id)
        placement = tree.add_existing(kind=request.data.get('kind'), target_id=request.data.get('target_id'),
                                      course_id=course_id, parent_module_id=module_id,
                                      order=request.data.get('order'), user=request.user)
        return Response(PlacementSerializer(placement).data, status=status.HTTP_201_CREATED)

    def partial_update(self, request, *args, **kwargs):
        placement = self.get_object()
        _check_container_permission(request, course_id=placement.course_id,
                                    parent_module_id=placement.parent_module_id)
        course_id, module_id = self._container(request.data)
        if not course_id and not module_id:
            course_id, module_id = placement.course_id, placement.parent_module_id
        else:
            _check_container_permission(request, course_id=course_id, parent_module_id=module_id)
        placement = tree.move(placement, course_id=course_id, parent_module_id=module_id,
                              order=request.data.get('order'))
        return Response(PlacementSerializer(placement).data)

    def update(self, request, *args, **kwargs):
        return self.partial_update(request, *args, **kwargs)

    def destroy(self, request, *args, **kwargs):
        placement = self.get_object()
        _check_container_permission(request, course_id=placement.course_id,
                                    parent_module_id=placement.parent_module_id)
        pk, kind, target_id = placement.pk, placement.kind, placement.target_id
        tree.remove(placement)
        # Staff action log: the same structured `security` log as the other staff edits (staff, enrollments,
        # student profiles). The library item itself stays.
        log_event('placement_removed', request, user=request.user, by=request.user.pk, placement=pk,
                  kind=kind, target=target_id, course=placement.course_id or '-',
                  parent_module=placement.parent_module_id or '-')
        return Response(status=status.HTTP_204_NO_CONTENT)

    @action(detail=False, methods=['post'])
    def reorder(self, request):
        course_id, module_id = self._container(request.data)
        _check_container_permission(request, course_id=course_id, parent_module_id=module_id)
        ordered_ids = list(request.data.get('ordered_ids', []) or [])
        if not is_feature_enabled('exams') and (course_id or module_id):
            # The staff app cannot see assessment placements while exams is OFF: they keep their place after the
            # visible ones, so a reorder never needs (or loses) them.
            container = {'course_id': course_id} if course_id else {'parent_module_id': module_id}
            ordered_ids += list(ContentPlacement.objects.filter(**container, assessment__isnull=False)
                                .order_by('order', 'id').values_list('id', flat=True))
        tree.reorder(ordered_ids=ordered_ids, course_id=course_id, parent_module_id=module_id)
        return Response({'status': 'ok'})
