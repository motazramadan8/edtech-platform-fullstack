"""Exam locks: a teacher chooses which exam controls which items of a course (design: Supervisor 22 Dec 13:35).

* A rule (ContentLockRule) = one exam in one course + the items it locks (ContentLockTarget: unit / lecture / document /
  assessment; a unit locks everything inside it) + an optional minimum score. Teachers turn a rule on and off.
* Unlocked for a student when: they submitted the exam in this course (and reached `min_score_pct` if set; the grade
  is the teacher's final one when reviewed), OR they hold an active ContentLockOverride, OR the rule is off.
* Staff are never locked. No rule = nothing locked: every existing course behaves exactly as before.
* Enforced in the backend on every content endpoint (courses/views.py `require_in_course`, assessment start/submit,
  HLS token use, in-video question endpoints) and shown in the course tree (`locked` per node, no content URLs).
"""
from django.utils import timezone
from rest_framework.exceptions import APIException

from core.feature_flags import is_enabled
from core.permissions import is_content_staff

from . import tree
from .grading import attempt_grade
from .models import AssessmentAttempt, ContentLockOverride, ContentLockRule


class ContentLocked(APIException):
    """403 {"detail", "code": "locked", "locked_by": {...}}: the student must finish the controlling exam first."""
    status_code = 403
    default_code = 'locked'

    def __init__(self, info):
        body = {'detail': 'هذا المحتوى مقفول حتى تُنهي الاختبار المطلوب.', 'code': 'locked', 'locked_by': info}
        super().__init__(detail=body)
        self.detail = body   # DRF would turn the numbers into strings: keep the JSON as built


def _flatten(nodes):
    for n in nodes:
        yield n['kind'], n['obj'].pk
        yield from _flatten(n['children'])


def _target_keys(target):
    """(kind, id) pairs one target locks: itself, and for a unit everything inside it (any depth)."""
    kind, oid = target.kind_id
    if kind != 'module':
        return {(kind, oid)}
    keys = {('module', oid)}
    module = target.module
    keys |= set(_flatten(tree.load_tree(module=module, active_only=False, include_assessments=True)))
    return keys


def _unlocked(user, rule, now):
    if ContentLockOverride.objects.filter(rule=rule, user=user, revoked_at__isnull=True).exclude(
            expires_at__lte=now).exists():
        return True
    attempts = AssessmentAttempt.objects.filter(user=user, assessment_id=rule.assessment_id, course_id=rule.course_id)
    if rule.min_score_pct is None:
        return attempts.exists()
    # a minimum score counts only once the attempt is fully graded: essays still waiting for the teacher do not unlock
    return any(a.review_status != AssessmentAttempt.REVIEW_PENDING and attempt_grade(a) >= rule.min_score_pct
               for a in attempts)


def _exam_reachable(rule, keys, now, reach):
    """Can this student actually take the controlling exam? A lock whose exam is hidden, removed from the course,
    closed, moved inside the items it locks, or whose module is off would never open: such a rule is ignored."""
    exam = rule.assessment
    if not exam.is_active or ('assessment', exam.pk) in keys:
        return False
    if exam.closes_at and now > exam.closes_at:
        return False
    return exam.pk in reach.ids('assessment')


def locked_map(user, course_id):
    """{(kind, id): info} of the items still locked for `user` in the course; {} for staff or a course with no rule."""
    from core.feature_entitlements import is_feature_enabled
    # no `exams` module = no exam to finish: nothing is locked (the exam and lock endpoints answer 404 then)
    if (not is_enabled('content_locks') or not is_feature_enabled('exams')
            or not (user and user.is_authenticated) or is_content_staff(user)):
        return {}
    rules = list(ContentLockRule.objects.filter(course_id=course_id, is_active=True)
                 .select_related('assessment').prefetch_related('targets__module'))
    if not rules:
        return {}
    now = timezone.now()
    out = {}
    reach = None   # the course tree is read ONCE, and only when some rule is still locking this student
    for rule in rules:
        if _unlocked(user, rule, now):
            continue   # already passed: no unit-tree reads for this rule
        keys = set()
        for target in rule.targets.all():
            keys |= _target_keys(target)
        if reach is None:
            reach = tree.reachable(course_id, active_only=True)
        if not _exam_reachable(rule, keys, now, reach):
            continue
        info = {'assessment_id': rule.assessment_id, 'title': rule.assessment.title, 'min_score_pct': rule.min_score_pct}
        for key in keys:
            out.setdefault(key, info)
    return out


def ensure_open(user, course_id, kind, obj_id, locks=None):
    """Raise ContentLocked when (kind, obj_id) is locked for this student."""
    locks = locked_map(user, course_id) if locks is None else locks
    info = locks.get((kind, int(obj_id)))
    if info is not None:
        raise ContentLocked(info)


def is_open(user, course_id, kind, obj_id):
    return (kind, int(obj_id)) not in locked_map(user, course_id)


def would_deadlock(course_id, exam_id, target_keys, ignore_rule_id=None):
    """True if locking `target_keys` behind `exam_id` makes an exam unreachable: the exam itself is among the locked
    items, or (following controllers) a chain of locks leads back to it. Used to refuse such a rule when it is saved."""
    edges = {}   # controlling exam -> assessments it locks
    for rule in (ContentLockRule.objects.filter(course_id=course_id, is_active=True)
                 .exclude(pk=ignore_rule_id).prefetch_related('targets__module')):
        locked = set()
        for t in rule.targets.all():
            locked |= {oid for k, oid in _target_keys(t) if k == 'assessment'}
        edges.setdefault(rule.assessment_id, set()).update(locked)
    edges.setdefault(exam_id, set()).update(oid for k, oid in target_keys if k == 'assessment')
    seen, stack = set(), [exam_id]
    while stack:   # can the controlling exam reach itself through "locks" edges?
        for nxt in edges.get(stack.pop(), ()):
            if nxt == exam_id:
                return True
            if nxt not in seen:
                seen.add(nxt)
                stack.append(nxt)
    return False
