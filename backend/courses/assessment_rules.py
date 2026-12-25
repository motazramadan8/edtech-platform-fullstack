"""Optional assessment rules: close date, maximum attempts, pass mark (all empty = no rule).

* closes_at: no NEW start after this moment. A student whose start began before it submits normally (the time
  limit and its grace still apply); answers are never refused for a start that was allowed.
* max_attempts: counted per student, assessment and course (submitted attempts). No new start once used up, and a
  submit is refused once used up (serialised per student), so an old expired start or a second tab cannot exceed it.
* pass_mark_pct: `passed` = the attempt's percentage (teacher-final when reviewed) >= the mark. Display only.
"""
from django.utils import timezone

from .models import AssessmentAttempt

CLOSED = 'closed'
ATTEMPTS_USED_UP = 'attempts_used_up'
NEWER_SITTING = 'newer_sitting_open'   # at submit only: see courses.grading


def attempts_used(user, assessment, course):
    return AssessmentAttempt.objects.filter(user=user, assessment=assessment, course=course).count()


def availability(user, assessment, course, now=None):
    """Per-student view of the rules for one placement of an assessment."""
    now = now or timezone.now()
    used = attempts_used(user, assessment, course) if assessment.max_attempts else None
    closed = bool(assessment.closes_at and now > assessment.closes_at)
    left = max(0, assessment.max_attempts - used) if assessment.max_attempts else None
    reason = CLOSED if closed else (ATTEMPTS_USED_UP if left == 0 else None)
    # can_resume: a start the student already began is still open, so the server returns it even after closes_at
    # or with no attempts left (grading.start_attempt); the page offers Start/Resume then.
    from .grading import resumable_start
    return {'is_closed': closed, 'attempts_used': used, 'attempts_left': left,
            'can_start': reason is None, 'blocked_reason': reason,
            'can_resume': resumable_start(user, assessment, course, now) is not None}


def start_refusal(user, assessment, course, now=None):
    """Why a NEW start is refused (CLOSED / ATTEMPTS_USED_UP), or None."""
    return availability(user, assessment, course, now)['blocked_reason']


def passed(assessment, pct):
    if not assessment.pass_mark_pct or pct is None:
        return None
    return pct >= assessment.pass_mark_pct
