"""Student endpoints (docs/design/interactive-lectures.md §2). Every one: the feature flag FIRST (404 while off),
then the same guards as the lecture itself: approved student (or content staff), a license for the course, the
course visible to this user, and the lecture inside that course."""
from django.shortcuts import get_object_or_404
from rest_framework.exceptions import NotFound, PermissionDenied
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.access import IsApprovedStudentOrStaff
from core.feature_entitlements import requires_feature
from core.permissions import is_content_staff
from courses import locks, tree
from courses.models import Course, Lecture
from courses.views import visible_courses
from payments.access import HasCourseAccess

from . import services
from .models import LectureCheckpoint
from .throttling import CheckpointAnswerThrottle


class _LectureInCourse(APIView):
    feature = ''

    def get_permissions(self):
        return [requires_feature(self.feature)(), IsApprovedStudentOrStaff(), HasCourseAccess()]

    def course_and_lecture(self):
        user = self.request.user
        course = get_object_or_404(Course, pk=self.kwargs['course_pk'])
        staff = is_content_staff(user)
        if not staff and not visible_courses(user).filter(pk=course.pk).exists():
            raise NotFound
        if not tree.course_contains(course.pk, 'lecture', self.kwargs['lecture_pk'], active_only=not staff):
            raise NotFound
        locks.ensure_open(user, course.pk, 'lecture', self.kwargs['lecture_pk'])
        return course, get_object_or_404(Lecture, pk=self.kwargs['lecture_pk'])


class LectureChaptersView(_LectureInCourse):
    """GET /api/courses/<c>/lectures/<l>/chapters/"""
    feature = 'lecture_chapters'

    def get(self, request, course_pk, lecture_pk):
        _, lecture = self.course_and_lecture()
        return Response(services.chapter_payload(lecture))


class LectureCheckpointsView(_LectureInCourse):
    """GET /api/courses/<c>/lectures/<l>/checkpoints/: questions WITHOUT answers (services.student_question_payload)."""
    feature = 'interactive_questions'

    def get(self, request, course_pk, lecture_pk):
        _, lecture = self.course_and_lecture()
        return Response(services.student_checkpoint_payload(lecture, request.user, request))


class CheckpointAnswerView(_LectureInCourse):
    """POST /api/courses/<c>/lectures/<l>/checkpoints/<id>/answer/: graded on the server; verdict + allowed feedback."""
    feature = 'interactive_questions'
    throttle_classes = [CheckpointAnswerThrottle]

    def post(self, request, course_pk, lecture_pk, pk):
        if request.user.is_staff or request.user.user_type != 'STUDENT':
            raise PermissionDenied('الإجابات من الطلاب فقط (استخدم المعاينة في الاستوديو).')
        course, lecture = self.course_and_lecture()
        checkpoint = get_object_or_404(LectureCheckpoint.objects.select_related('question')
                                       .prefetch_related('question__choices'),
                                       pk=pk, lecture=lecture, is_active=True)
        return Response(services.submit_answer(user=request.user, course=course, checkpoint=checkpoint,
                                               data=request.data))
