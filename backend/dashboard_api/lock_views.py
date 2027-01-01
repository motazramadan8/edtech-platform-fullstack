"""Staff API for exam locks (courses/locks.py): which exam controls which items of a course, and per-student exceptions.

    GET/POST  /api/dashboard/courses/<course_id>/locks/        list / create a rule
    PATCH/DELETE /api/dashboard/course-locks/<rule_id>/       edit (min score, on/off, targets) / delete
    GET/POST  /api/dashboard/course-locks/<rule_id>/overrides/ the exceptions (log) / grant one (reason required)
    POST      /api/dashboard/course-locks/<rule_id>/overrides/<id>/revoke/

Anyone who may edit courses (courses.change_course) may manage locks; reading needs courses.view_course.
"""
from django.db import transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from rest_framework import status
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.models import User
from accounts.erasure import hold_account, not_erased
from core.feature_flags import requires_flag
from core.permissions import StaffPermission
from courses import locks, tree
from courses.models import (
    Assessment, ContentLockOverride, ContentLockRule, ContentLockTarget, Course, CourseModule, Document, Lecture,
)

KINDS = {'module': CourseModule, 'lecture': Lecture, 'document': Document, 'assessment': Assessment}


class LockPermission(StaffPermission):
    def required_permissions(self, request, view):
        return ['courses.view_course'] if request.method in ('GET', 'HEAD', 'OPTIONS') else ['courses.change_course']


def _err(detail, code='invalid', http=status.HTTP_400_BAD_REQUEST):
    return Response({'detail': detail, 'code': code}, status=http)


def _rule_payload(rule):
    targets = []
    for t in rule.targets.all():
        kind, oid = t.kind_id
        obj = getattr(t, kind)
        targets.append({'kind': kind, 'id': oid, 'title': obj.title if obj else ''})
    return {
        'id': rule.pk, 'course': rule.course_id, 'assessment': rule.assessment_id,
        'assessment_title': rule.assessment.title, 'min_score_pct': rule.min_score_pct, 'is_active': rule.is_active,
        'targets': targets, 'created_at': rule.created_at,
        'active_overrides': sum(1 for o in rule.overrides.all() if o.revoked_at is None),
    }


def _rules(course_id):
    return (ContentLockRule.objects.filter(course_id=course_id).select_related('assessment')
            .prefetch_related('targets__module', 'targets__lecture', 'targets__document', 'targets__assessment',
                              'overrides').order_by('id'))


def _parse_targets(raw, course_id):
    """[{kind, id}] -> list of (kind, id), each one inside the course; or an error message."""
    if not isinstance(raw, list) or not raw:
        return None, 'اختر عنصراً واحداً على الأقل لقفله.'
    out = []
    for item in raw:
        kind, oid = (item or {}).get('kind'), (item or {}).get('id')
        if kind not in KINDS or not isinstance(oid, int):
            return None, 'عنصر غير صالح.'
        if not tree.course_contains(course_id, kind, oid, active_only=False):
            return None, 'هذا العنصر ليس ضمن هذا الكورس.'
        if (kind, oid) not in out:
            out.append((kind, oid))
    return out, None


def _min_score(data):
    value = data.get('min_score_pct')
    if value in (None, ''):
        return None, None
    if not isinstance(value, int) or isinstance(value, bool) or not 1 <= value <= 100:
        return None, 'الحد الأدنى للدرجة من 1 إلى 100.'
    return value, None


def _save_targets(rule, targets):
    rule.targets.all().delete()
    ContentLockTarget.objects.bulk_create([ContentLockTarget(rule=rule, **{kind: KINDS[kind].objects.get(pk=oid)})
                                           for kind, oid in targets])


def _deadlock(rule_course_id, exam_id, targets, ignore_rule_id=None):
    keys = set()
    for kind, oid in targets:
        keys.add((kind, oid))
        if kind == 'module':
            keys |= set(locks._flatten(tree.load_tree(module=CourseModule.objects.get(pk=oid), active_only=False,
                                                      include_assessments=True)))
    return locks.would_deadlock(rule_course_id, exam_id, keys, ignore_rule_id)


DEADLOCK_TEXT = 'هذا القفل يجعل الاختبار نفسه مقفولاً (أو يدور في حلقة بين اختبارين). غيّر العناصر المقفولة.'


class CourseLocksView(APIView):
    permission_classes = [requires_flag('content_locks'), LockPermission]

    def get(self, request, course_id):
        get_object_or_404(Course, pk=course_id)
        return Response([_rule_payload(r) for r in _rules(course_id)])

    @transaction.atomic
    def post(self, request, course_id):
        course = get_object_or_404(Course, pk=course_id)
        exam_id = request.data.get('assessment')
        if not isinstance(exam_id, int) or not tree.course_contains(course.pk, 'assessment', exam_id, active_only=False):
            return _err('اختر اختباراً من هذا الكورس.')
        if ContentLockRule.objects.filter(course=course, assessment_id=exam_id).exists():
            return _err('لهذا الاختبار قاعدة قفل بالفعل في هذا الكورس.', 'duplicate', status.HTTP_409_CONFLICT)
        targets, error = _parse_targets(request.data.get('targets'), course.pk)
        pct, pct_error = _min_score(request.data)
        if error or pct_error:
            return _err(error or pct_error)
        if _deadlock(course.pk, exam_id, targets):
            return _err(DEADLOCK_TEXT, 'deadlock')
        rule = ContentLockRule.objects.create(course=course, assessment_id=exam_id, min_score_pct=pct,
                                              is_active=request.data.get('is_active', True) is not False,
                                              created_by=request.user)
        _save_targets(rule, targets)
        return Response(_rule_payload(_rules(course.pk).get(pk=rule.pk)), status=status.HTTP_201_CREATED)


class LockRuleView(APIView):
    permission_classes = [requires_flag('content_locks'), LockPermission]

    @transaction.atomic
    def patch(self, request, pk):
        rule = get_object_or_404(ContentLockRule, pk=pk)
        if 'min_score_pct' in request.data:
            rule.min_score_pct, error = _min_score(request.data)
            if error:
                return _err(error)
        if 'is_active' in request.data:
            rule.is_active = bool(request.data['is_active'])
        targets = None
        if 'targets' in request.data:
            targets, error = _parse_targets(request.data['targets'], rule.course_id)
            if error:
                return _err(error)
        if rule.is_active:
            current = targets if targets is not None else [t.kind_id for t in rule.targets.all()]
            if _deadlock(rule.course_id, rule.assessment_id, current, ignore_rule_id=rule.pk):
                return _err(DEADLOCK_TEXT, 'deadlock')
        rule.save()
        if targets is not None:
            _save_targets(rule, targets)
        return Response(_rule_payload(_rules(rule.course_id).get(pk=rule.pk)))

    def delete(self, request, pk):
        get_object_or_404(ContentLockRule, pk=pk).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


def _override_payload(o):
    return {'id': o.pk, 'user': o.user_id, 'student': o.user.full_name, 'reason': o.reason, 'expires_at': o.expires_at,
            'created_at': o.created_at, 'created_by': o.created_by.full_name if o.created_by_id else None,
            'revoked_at': o.revoked_at,
            'active': o.revoked_at is None and (o.expires_at is None or o.expires_at > timezone.now())}


class LockOverridesView(APIView):
    permission_classes = [requires_flag('content_locks'), LockPermission]

    def get(self, request, pk):
        rule = get_object_or_404(ContentLockRule, pk=pk)
        rows = rule.overrides.filter(not_erased('user__')).select_related('user', 'created_by')
        return Response([_override_payload(o) for o in rows])

    def post(self, request, pk):
        rule = get_object_or_404(ContentLockRule, pk=pk)
        student = User.objects.filter(not_erased(), pk=request.data.get('user'), user_type='STUDENT').first()
        reason = str(request.data.get('reason') or '').strip()
        if student is None:
            return _err('اختر طالباً.')
        if not reason or len(reason) > 300:
            return _err('اكتب سبب الاستثناء (حتى 300 حرف).')
        expires = request.data.get('expires_at')
        if expires:
            expires = parse_datetime(str(expires))
            if expires is None or expires <= timezone.now():
                return _err('وقت انتهاء الاستثناء يجب أن يكون في المستقبل.')
        with transaction.atomic():
            hold_account(student.pk)
            o = ContentLockOverride.objects.create(rule=rule, user=student, reason=reason, expires_at=expires or None,
                                                   created_by=request.user)
        return Response(_override_payload(o), status=status.HTTP_201_CREATED)


class LockOverrideRevokeView(APIView):
    permission_classes = [requires_flag('content_locks'), LockPermission]

    def post(self, request, pk, override_id):
        o = get_object_or_404(ContentLockOverride, pk=override_id, rule_id=pk)
        if o.revoked_at is None:
            o.revoked_at, o.revoked_by = timezone.now(), request.user
            o.save(update_fields=['revoked_at', 'revoked_by'])
        return Response(_override_payload(o))
