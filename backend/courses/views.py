"""Student-facing course API (URLs unchanged from the pre-library API, plus /tree/ and /question-types/)."""
from datetime import timedelta

from django.db.models import Prefetch, Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import status, viewsets
from rest_framework.decorators import action, api_view
from rest_framework.exceptions import NotFound, PermissionDenied
from rest_framework.response import Response
from rest_framework.throttling import UserRateThrottle
from rest_framework.views import APIView

from accounts.access import IsApprovedStudentOrStaff
from core.feature_flags import is_enabled
from core.permissions import is_content_staff
from devices.services import note_exam
from media_access.signing import signed_url
from payments.access import HasCourseAccess, access_denied, has_course_access, valid_enrollments
from . import tree
from . import locks, progress
from .assessment_rules import passed as rule_passed
from .results_detail import family_fields
from .grading import (
    EXAM_RUNNING_GRACE, StartRefused, deadline, fmt, review_payload, start_attempt, submit_attempt, submit_totals,
)
from .models import (
    Assessment, AssessmentAttempt, AssessmentStart, ContentPlacement, Course, CourseAudience, CourseModule, Document, Lecture,
    LectureProgress,
)
from .question_types import TYPE_RULES, offered_types
from .serializers import (
    CourseListSerializer, CourseSerializer, DocumentSerializer, LectureSerializer, StudentAssessmentSerializer,
    serialize_legacy_module, serialize_node,
)

STUDENT_PERMS = [IsApprovedStudentOrStaff]


def visible_courses(user):
    """Courses a user may see in the catalogue (audience rules)."""
    qs = Course.objects.select_related('english_level').prefetch_related(
        Prefetch('audiences', queryset=CourseAudience.objects.select_related('education_system')))
    if is_content_staff(user):
        return qs
    qs = qs.filter(is_active=True)
    profile = getattr(user, 'student_profile', None)  # school students carry system + grade
    if profile is not None:
        audience = Q(audiences__education_system_id=profile.education_system_id) & (
            Q(audiences__academic_grade='') | Q(audiences__academic_grade=profile.academic_grade))
        return qs.filter(Q(is_for_all_systems=True) | audience).distinct()
    return qs.filter(is_for_all_systems=True)


def access_flags(user):
    from core.feature_entitlements import module_items
    from payments.models import CartItem, Enrollment
    return {
        'is_staff': is_content_staff(user),
        # access that has not ended; `expiry` = every enrollment's end date (None = lifetime): the course cards show
        # "expires on" / "expired, renew"
        'enrolled': set(valid_enrollments(user=user).values_list('course_id', flat=True)),
        'expiry': dict(Enrollment.objects.filter(user=user, expires_at__isnull=False)
                       .values_list('course_id', 'expires_at')) if is_enabled('course_access_duration') else {},
        # the cart is online_sales data: not read while that module is OFF (§8.1 row 3)
        'cart': set(module_items('online_sales', CartItem.objects.filter(cart__user=user))
                    .values_list('course_id', flat=True)),
    }


def root_modules_map(course_ids, active_only=True):
    rows = (ContentPlacement.objects.filter(course_id__in=course_ids, module__isnull=False)
            .select_related('module').order_by('order', 'id'))
    out = {}
    for p in rows:
        if active_only and not p.module.is_active:
            continue
        out.setdefault(p.course_id, []).append(p.module)
    return out


class CourseViewSet(viewsets.ModelViewSet):
    """Students: list/retrieve visible courses. Course writes moved to /api/dashboard/courses/ (staff)."""
    http_method_names = ['get', 'head', 'options']

    def get_permissions(self):
        return [p() for p in STUDENT_PERMS]

    def get_queryset(self):
        return visible_courses(self.request.user)

    def get_serializer_class(self):
        return CourseListSerializer if self.action == 'list' else CourseSerializer

    def _context(self, courses, **extra):
        user = self.request.user
        ids = [c.pk for c in courses]
        active_only = not is_content_staff(user)
        return dict(self.get_serializer_context(), flags=access_flags(user),
                    reach=tree.reachable_many(ids, active_only=active_only),
                    root_modules=root_modules_map(ids, active_only=active_only), **extra)

    def list(self, request, *args, **kwargs):
        queryset = self.filter_queryset(self.get_queryset())
        page = self.paginate_queryset(queryset)
        items = page if page is not None else list(queryset)
        data = CourseListSerializer(items, many=True, context=self._context(items)).data
        return self.get_paginated_response(data) if page is not None else Response(data)

    def retrieve(self, request, *args, **kwargs):
        course = self.get_object()
        nodes = tree.load_tree(course=course, active_only=not is_content_staff(request.user))
        return Response(CourseSerializer(course, context=self._context([course], tree=nodes)).data)

    @action(detail=True, methods=['get'])
    def tree(self, request, pk=None):
        """Full ordered nested tree. Content URLs are included only for users with access."""
        course = self.get_object()
        nodes = tree.load_tree(course=course, active_only=not is_content_staff(request.user))
        lock_map = locks.locked_map(request.user, course.pk)   # {} for staff and for a course without lock rules
        ctx = dict(self.get_serializer_context(), include_content=has_course_access(request.user, course), locks=lock_map)
        # the lectures this student has opened in this course (their "done" marks on the v2 lecture page; additive)
        rows = (list(LectureProgress.objects.filter(user=request.user, course=course)
                     .values_list('lecture_id', 'completed_at')) if request.user.is_authenticated else [])
        if not is_content_staff(request.user):  # a hidden lecture (is_active off) is not named to students either
            shown = tree.lecture_ids(nodes)
            rows = [(lid, done) for lid, done in rows if lid in shown]   # opened AND completed (§18 × §24)
        # the quizzes / exams this student has finished (a submitted attempt in this course): their "done" mark in the
        # course outline, like a finished lecture (additive)
        finished = (set(AssessmentAttempt.objects.filter(user=request.user, course=course)
                        .values_list('assessment_id', flat=True)) if request.user.is_authenticated else set())
        if not is_content_staff(request.user):
            finished &= tree.assessment_ids(nodes)
        opened = sorted(lid for lid, _ in rows)
        completed = sorted(lid for lid, done in rows if done)  # done: the student's mark or watched (§24; additive)
        return Response({'course_id': course.pk, 'has_access': ctx['include_content'],
                         'items': [serialize_node(n, ctx) for n in nodes], 'opened_lecture_ids': opened,
                         'completed_lecture_ids': completed, 'completed_assessment_ids': sorted(finished)})


class _CourseContentMixin:
    """Common guard: approved student/staff + course license + item reachable in that course."""
    permission_classes = [*STUDENT_PERMS, HasCourseAccess]
    pagination_class = None

    def course(self):
        course = get_object_or_404(Course, pk=self.kwargs['course_pk'])
        if not is_content_staff(self.request.user) and not visible_courses(self.request.user).filter(pk=course.pk).exists():
            raise NotFound
        return course

    def require_in_course(self, kind, obj_id, keep_open=False):
        if not tree.course_contains(self.kwargs['course_pk'], kind, obj_id,
                                    active_only=not is_content_staff(self.request.user)):
            raise NotFound
        # exam locks (courses/locks.py): computed once per request and kept for the serializer
        self.lock_map = locks.locked_map(self.request.user, self.kwargs['course_pk'])
        if not keep_open:   # keep_open: an exam sitting already running (exam_sitting_running) ignores a lock added meanwhile
            locks.ensure_open(self.request.user, self.kwargs['course_pk'], kind, obj_id, locks=self.lock_map)


class CourseModuleViewSet(_CourseContentMixin, viewsets.ViewSet):
    def list(self, request, course_pk=None):
        course = self.course()
        nodes = tree.load_tree(course=course, active_only=not is_content_staff(request.user))
        ctx = {'request': request, 'locks': locks.locked_map(request.user, course.pk)}
        return Response([serialize_legacy_module(n, ctx) for n in nodes if n['kind'] == 'module'])

    def retrieve(self, request, course_pk=None, pk=None):
        self.course()
        self.require_in_course('module', pk)
        module = get_object_or_404(CourseModule, pk=pk)
        children = tree.load_tree(module=module, active_only=not is_content_staff(request.user))
        placement = ContentPlacement(order=0)
        node = {'placement': placement, 'kind': 'module', 'obj': module, 'children': children}
        return Response(serialize_legacy_module(node, {'request': request,
                                                       'locks': self.lock_map}))


class PlaybackRenewThrottle(UserRateThrottle):
    """Per viewer; the player asks about once every 50 minutes (rate shared with media signing, THROTTLE_MEDIA)."""
    scope = 'media_sign'


class LectureDetailViewSet(_CourseContentMixin, viewsets.ViewSet):
    def retrieve(self, request, course_pk=None, pk=None):
        self.course()
        self.require_in_course('lecture', pk)
        lecture = get_object_or_404(Lecture, pk=pk)
        data = LectureSerializer(lecture, context={'request': request, 'course_id': course_pk}).data
        if request.user.user_type == 'STUDENT' and not request.user.is_staff:
            LectureProgress.record_open(request.user, int(course_pk), lecture.pk)
            row = LectureProgress.objects.filter(user=request.user, course_id=course_pk, lecture=lecture).first()
            data['progress'] = progress.progress_payload(row, lecture)  # additive key (v2 lecture page)
        return Response(data)

    def playback(self, request, course_pk=None, pk=None):
        """GET .../lectures/<pk>/playback/: fresh signed video URLs for a lecture that is already open.

        The player calls it before its URLs expire (MEDIA_VIDEO_SIGNED_URL_TTL) so a long lecture keeps playing.
        The same checks as `retrieve` (approved student or staff, course licence, course visible, lecture in the
        course) and the same `video` object; nothing else is returned and no lecture open is recorded."""
        self.course()
        self.require_in_course('lecture', pk)
        lecture = get_object_or_404(Lecture, pk=pk)
        video = LectureSerializer(lecture, context={'request': request, 'course_id': course_pk}).data['video']
        response = Response({'video': video})
        response['Cache-Control'] = 'no-store, private'
        return response

    def search(self, request, course_pk=None, pk=None):
        """GET .../lectures/<pk>/search/?q=: in-lesson search (courses.lesson_search). Same checks as `retrieve`."""
        self.course()
        self.require_in_course('lecture', pk)
        lecture = get_object_or_404(Lecture, pk=pk)
        from .lesson_search import fold, search_lesson
        q = (request.query_params.get('q') or '').strip()
        # Length of what is actually compared: a query of only tashkeel/tatweel folds to nothing.
        if not 2 <= len(fold(q).strip()) or len(q) > 100:
            return Response({'q': 'من 2 إلى 100 حرف.'}, status=status.HTTP_400_BAD_REQUEST)
        return Response({'q': q, 'results': search_lesson(int(course_pk), lecture, q,
                                                          active_only=not is_content_staff(request.user))})

    def progress(self, request, course_pk=None, pk=None):
        """POST .../lectures/<pk>/progress/ {"position": seconds, "segments": [[from, to], ...]}: the player's heartbeat
        (courses.progress)."""
        lecture = self._student_lecture(course_pk, pk)
        try:
            position = float(request.data.get('position'))
        except (TypeError, ValueError):
            return Response({'position': 'رقم بالثواني مطلوب.'}, status=status.HTTP_400_BAD_REQUEST)
        if position != position or position < 0:  # NaN or negative
            return Response({'position': 'رقم بالثواني مطلوب.'}, status=status.HTTP_400_BAD_REQUEST)
        try:
            segments = progress.parse_segments(request.data.get('segments'))
        except ValueError:
            return Response({'segments': 'أجزاء الفيديو غير صالحة.'}, status=status.HTTP_400_BAD_REQUEST)
        row = progress.heartbeat(request.user, int(course_pk), lecture, position, segments)
        return Response(progress.progress_payload(row, lecture))

    def complete(self, request, course_pk=None, pk=None):
        """POST .../lectures/<pk>/complete/: the student marks the lesson done ("خلّصت الدرس", idempotent).
        DELETE: the student undoes their own mark; a lesson completed by watching stays complete (409)."""
        lecture = self._student_lecture(course_pk, pk)
        if request.method == 'DELETE':
            try:
                row = progress.unmark_complete(request.user, int(course_pk), lecture)
            except progress.UnmarkRefused:
                return Response({'detail': 'الدرس اكتمل بالمشاهدة، ولا يمكن إلغاء اكتماله.'},
                                status=status.HTTP_409_CONFLICT)
        else:
            row = progress.mark_complete(request.user, int(course_pk), lecture.pk)
        return Response(progress.progress_payload(row, lecture))

    def _student_lecture(self, course_pk, pk):
        self.course()
        self.require_in_course('lecture', pk)
        if self.request.user.user_type != 'STUDENT' or self.request.user.is_staff:
            raise PermissionDenied('التقدم يُسجَّل للطلاب فقط.')
        return get_object_or_404(Lecture, pk=pk)

    def get_throttles(self):
        return [PlaybackRenewThrottle()] if self.action == 'playback' else super().get_throttles()


class DocumentDetailViewSet(_CourseContentMixin, viewsets.ViewSet):
    def retrieve(self, request, course_pk=None, pk=None):
        self.course()
        self.require_in_course('document', pk)
        return Response(DocumentSerializer(get_object_or_404(Document, pk=pk), context={'request': request}).data)


# H4: one rule, in one place, for a sitting that is already under way when the student's access ends or a lock appears.
# A sitting STARTED while the student still had access stays usable (read the exam page, resume via start, submit) while it
# is genuinely running:
#   - a timed exam: until its own deadline (time limit + the 60 s submit grace) to read/resume, and for a LATE submit
#     (normal late handling in submit_attempt) up to EXAM_RUNNING_GRACE after the deadline;
#   - an untimed exam has no deadline: only a start newer than EXAM_RUNNING_GRACE counts.
# Access that staff REVOKED (enrolment row deleted) never keeps a sitting alive; only a natural expiry (row kept, is_expired)
# does. A lock added mid-exam follows the same rule: the running sitting stays open. A never-started exam gets no help.


def _attempt_still_running(user, assessment_id, course, submitting=False):
    """The student's latest open start of this exam is genuinely in progress (see EXAM_RUNNING_GRACE above). An old
    abandoned start never counts. Reading/resuming needs the sitting inside its deadline; only a submit may be late."""
    start = (AssessmentStart.objects.filter(user=user, assessment_id=assessment_id, course=course, attempt__isnull=True)
             .select_related('assessment').order_by('-started_at', '-id').first())
    if start is None:
        return False
    limit = deadline(start, start.assessment)
    now = timezone.now()
    if limit is not None:
        return now <= limit + (EXAM_RUNNING_GRACE if submitting else timedelta(0))
    return now - start.started_at <= EXAM_RUNNING_GRACE


def exam_sitting_running(user, course, assessment_id, submitting=False):
    """True when `user` has no (current) access to `course` but a sitting of this exam is running and was kept alive by a
    natural expiry only. Staff-revoked access, no start, or an old start: False. The one helper behind the exam page,
    start/resume and submit."""
    if not (user and user.is_authenticated) or not _attempt_still_running(user, assessment_id, course, submitting):
        return False
    if has_course_access(user, course):
        return True
    from payments.models import Enrollment
    held = Enrollment.objects.filter(user=user, course=course).first()   # a revoked licence has no row
    return held is not None and held.is_expired


class _HasAccessOrRunningExam(HasCourseAccess):
    """HasCourseAccess, except a running exam sitting stays readable after a natural access expiry."""
    def has_permission(self, request, view):
        try:
            return super().has_permission(request, view)
        except PermissionDenied:
            if self._running(request, view):
                return True
            raise

    def _running(self, request, view):
        pk = view.kwargs.get('pk')
        course = Course.objects.filter(pk=view.kwargs.get('course_pk')).first()
        return (view.action == 'retrieve' and pk is not None and course is not None
                and exam_sitting_running(request.user, course, pk))


class CourseAssessmentViewSet(_CourseContentMixin, viewsets.ViewSet):
    def list(self, request, course_pk=None, module_pk=None):
        self.course()
        if module_pk is not None:
            self.require_in_course('module', module_pk)
            ids = ContentPlacement.objects.filter(parent_module_id=module_pk, assessment__isnull=False) \
                .values_list('assessment_id', flat=True)
        else:
            ids = tree.reachable(self.kwargs['course_pk'], active_only=not is_content_staff(request.user)).assessments
        qs = Assessment.objects.filter(pk__in=list(ids))
        if not is_content_staff(request.user):
            qs = qs.filter(is_active=True)
            hidden = [oid for kind, oid in locks.locked_map(request.user, course_pk) if kind == 'assessment']
            qs = qs.exclude(pk__in=hidden)   # a locked exam's questions are not listed (courses/locks.py)
        return Response(StudentAssessmentSerializer(qs, many=True, context={
            'request': request, 'course_id': self.kwargs['course_pk']}).data)

    permission_classes = [*STUDENT_PERMS, _HasAccessOrRunningExam]

    def retrieve(self, request, course_pk=None, pk=None, module_pk=None):
        course = self.course()
        self.require_in_course('assessment', pk, keep_open=exam_sitting_running(request.user, course, pk))
        assessment = get_object_or_404(Assessment, pk=pk)
        return Response(StudentAssessmentSerializer(assessment, context={
            'request': request, 'course_id': course_pk}).data)


# Kept name for URL compatibility (/modules/<module_pk>/assessments/...)
AssessmentDetailViewSet = CourseAssessmentViewSet


def _submittable(request, course_pk, pk, submitting=False):
    """(course, assessment, denied, error Response) for an exam a student wants to start/submit (same checks for both).

    A sitting that is still running (exam_sitting_running) is allowed past an access end or a lock added meanwhile:
    the student's answers are never lost (the time limit and the attempt rules still apply in submit_attempt).
    `denied` is then the refusal that would otherwise apply: the caller may continue that sitting, not begin another."""
    course = get_object_or_404(Course, pk=course_pk)
    denied = None
    if not has_course_access(request.user, course):
        denied = access_denied(request.user, course.pk, 'يجب شراء هذا الكورس لتقديم هذا الاختبار.')
        if not exam_sitting_running(request.user, course, pk, submitting):
            raise denied
    if not tree.course_contains(course.pk, 'assessment', pk, active_only=not is_content_staff(request.user)):
        return None, None, None, Response({'detail': 'الاختبار غير موجود.'}, status=status.HTTP_404_NOT_FOUND)
    if denied is None:
        try:
            locks.ensure_open(request.user, course.pk, 'assessment', pk)
        except locks.ContentLocked as locked:
            if not exam_sitting_running(request.user, course, pk, submitting):
                raise
            denied = locked
    return course, get_object_or_404(Assessment, pk=pk), denied, None


_REFUSAL_TEXT = {
    'closed': 'انتهى موعد هذا الاختبار.',
    'attempts_used_up': 'استنفدت عدد المحاولات المسموح بها لهذا الاختبار.',
    'newer_sitting_open': 'بدأت محاولة أحدث لهذا الاختبار ولم تُسلَّم بعد. إجاباتك السابقة محفوظة على هذا الجهاز.',
}


def _refused(refused):
    return Response({'detail': _REFUSAL_TEXT.get(refused.code, 'غير مسموح.'), 'code': refused.code},
                    status=status.HTTP_403_FORBIDDEN)


class StartAssessmentView(APIView):
    """POST /api/courses/{course_pk}/assessments/{pk}/start/  — record when the student starts (SEC-3).

    Idempotent while the current start is running: the clock is never reset by starting again."""
    permission_classes = STUDENT_PERMS

    def post(self, request, course_pk, pk):
        course, assessment, denied, error = _submittable(request, course_pk, pk)
        if error is not None:
            return error
        try:
            start, created = start_attempt(user=request.user, assessment=assessment, course=course,
                                           resume_only=denied is not None)
        except StartRefused as refused:
            if denied is not None:   # the sitting ran out since the check above: the ordinary refusal applies again
                raise denied
            return _refused(refused)
        note_exam(request, start)
        return Response({
            'started_at': start.started_at,
            'deadline': deadline(start, assessment),
            'time_limit': assessment.time_limit,
            # A timed exam's questions come with its start (grading.questions_open); any other exam already has them.
            **({'questions': StudentAssessmentSerializer(context={'request': request, 'course_id': course.pk})
                .get_questions(assessment)} if assessment.time_limit else {}),
            # SEC-3b: the server's clock, so the page counts down from the server's times, not the device's.
            'server_now': timezone.now(),
        }, status=status.HTTP_201_CREATED if created else status.HTTP_200_OK)


def _with_photo_links(review, assessment, request):
    """A fresh link to each reviewed question's photo: the links the page has are from when the sitting started, and
    a timed exam's questions are not sent again once it is handed in."""
    if review:
        questions = {link.question_id: link.question
                     for link in assessment.assessment_questions.select_related('question')}
        for row in review:
            question = questions.get(row['question_id'])
            if question is not None and question.image:
                row['image'] = signed_url(question.image, request)
    return review


class SubmitAssessmentView(APIView):
    """POST /api/courses/{course_pk}/assessments/{pk}/submit/  — server-side grading only."""
    permission_classes = STUDENT_PERMS

    def post(self, request, course_pk, pk):
        course, assessment, _, error = _submittable(request, course_pk, pk, submitting=True)
        if error is not None:
            return error
        try:
            attempt, result = submit_attempt(user=request.user, assessment=assessment, course=course,
                                             data=request.data)
        except StartRefused as refused:
            return _refused(refused)
        result = submit_totals(attempt, result)
        return Response({
            'id': attempt.id,
            'review_status': attempt.review_status,
            'score': result['score'],
            'total_scoreable': result['total_scoreable'],
            'score_pct': result['score_pct'],
            'marks_awarded': fmt(result['marks_awarded']),
            'gradable_marks': fmt(result['gradable_marks']),
            'total_marks': fmt(result['total_marks']),
            'submitted_at': attempt.submitted_at,
            'late': result['late'],
            'passed': rule_passed(assessment, result['score_pct']),
            'pass_mark_pct': assessment.pass_mark_pct,
            'review': _with_photo_links(review_payload(assessment, result['records'], attempt), assessment, request),
            **family_fields(assessment),
        }, status=status.HTTP_200_OK if result.get('duplicate') else status.HTTP_201_CREATED)


@api_view(['GET'])
def question_types(request):
    """Registry of supported question types (single source of truth for both SPAs)."""
    return Response([{'value': value, 'label': label, **TYPE_RULES[value]} for value, label in offered_types()])

