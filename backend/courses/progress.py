"""Lecture watch progress, lesson completion and study time (v2 screens; API only).

The player sends a heartbeat every ~15 s while a lecture plays: POST .../lectures/<id>/progress/ {"position": s}.
Credit is the smaller of the wall time since the last heartbeat, the forward movement of the position and
MAX_CREDIT_SECONDS, so seeking ahead, pausing or a fast client earn nothing. Watched seconds are capped at the
lecture's duration. A lecture counts as complete when it is marked done (POST .../complete/) or when at least
AUTO_COMPLETE_RATIO of a known duration was watched. Study time per local day (StudyDay) feeds the weekly goal.

Mark lesson done (§24): one notion of done, LectureProgress.completed_at, which every dashboard counts;
completed_by records how it was set ('watch' | 'student'; '' for rows completed before the field existed). The
student may undo their own mark (DELETE .../complete/) as long as the watch rule would not complete the lesson
anyway; a completion by watching (or an older one) stays. A student mark that the watching later reaches becomes
a watch completion (completed_at unchanged).
"""
from datetime import timedelta

from django.db import IntegrityError, transaction
from django.db.models import F, Sum
from django.utils import timezone

from .models import LectureProgress, StudyDay

MAX_CREDIT_SECONDS = 30
AUTO_COMPLETE_RATIO = 0.9
MAX_POSITION_SECONDS = 24 * 3600


def watched_pct(progress, duration):
    if not duration:
        return None
    return round(min(100.0, progress.watched_seconds / duration * 100), 1)


def _watched_enough(row, duration):
    return bool(duration) and row.watched_seconds >= duration * AUTO_COMPLETE_RATIO


def can_unmark(row, duration):
    return bool(row and row.completed_at and row.completed_by == LectureProgress.COMPLETED_BY_STUDENT
                and not _watched_enough(row, duration))


def _row(user, course_id, lecture_id):
    row = LectureProgress.objects.select_for_update().filter(
        user=user, course_id=course_id, lecture_id=lecture_id).first()
    if row is None:
        LectureProgress.record_open(user, course_id, lecture_id)
        row = LectureProgress.objects.select_for_update().get(user=user, course_id=course_id, lecture_id=lecture_id)
    return row


def heartbeat(user, course_id, lecture, position, now=None):
    now = now or timezone.now()
    position = max(0, min(int(position), MAX_POSITION_SECONDS))
    duration = lecture.duration_seconds or None
    with transaction.atomic():
        row = _row(user, course_id, lecture.pk)
        credit = 0
        if row.last_heartbeat_at is not None:
            wall = (now - row.last_heartbeat_at).total_seconds()
            moved = position - row.last_position_seconds
            if wall > 0 and moved > 0:
                credit = int(min(wall, moved, MAX_CREDIT_SECONDS))
        if duration:
            credit = max(0, min(credit, duration - row.watched_seconds))
        row.watched_seconds += credit
        row.last_position_seconds = position
        row.max_position_seconds = max(row.max_position_seconds, position)
        row.last_heartbeat_at = now
        fields = ['watched_seconds', 'last_position_seconds', 'max_position_seconds', 'last_heartbeat_at']
        if _watched_enough(row, duration):
            if row.completed_at is None:
                row.completed_at = now
                row.completed_by = LectureProgress.COMPLETED_BY_WATCH
                fields += ['completed_at', 'completed_by']
            elif row.completed_by == LectureProgress.COMPLETED_BY_STUDENT:
                row.completed_by = LectureProgress.COMPLETED_BY_WATCH  # a student mark the watching reached
                fields.append('completed_by')
        row.save(update_fields=fields)
        if credit:
            _add_study_seconds(user, timezone.localdate(now), credit)
    return row


def _add_study_seconds(user, day, seconds):
    if StudyDay.objects.filter(user=user, date=day).update(seconds=F('seconds') + seconds):
        return
    try:
        with transaction.atomic():  # savepoint: a concurrent first beat of the day (another tab) may win
            StudyDay.objects.create(user=user, date=day, seconds=seconds)
    except IntegrityError:
        StudyDay.objects.filter(user=user, date=day).update(seconds=F('seconds') + seconds)


def mark_complete(user, course_id, lecture_id, now=None):
    """The student marks the lesson done. Idempotent: an existing completion (any kind) is kept as it is."""
    with transaction.atomic():
        row = _row(user, course_id, lecture_id)
        if row.completed_at is None:
            row.completed_at = now or timezone.now()
            row.completed_by = LectureProgress.COMPLETED_BY_STUDENT
            row.save(update_fields=['completed_at', 'completed_by'])
    return row


class UnmarkRefused(Exception):
    """The completion is not the student's own mark (watching completed it): it stays."""


def unmark_complete(user, course_id, lecture, now=None):
    """The student undoes their own mark. Idempotent on a lesson that is not complete (no row is created)."""
    with transaction.atomic():
        row = LectureProgress.objects.select_for_update().filter(
            user=user, course_id=course_id, lecture_id=lecture.pk).first()
        if row is None or row.completed_at is None:
            return row
        if not can_unmark(row, lecture.duration_seconds or None):
            raise UnmarkRefused
        row.completed_at = None
        row.completed_by = ''
        row.save(update_fields=['completed_at', 'completed_by'])
    return row


def progress_payload(row, lecture):
    return {
        'watched_seconds': row.watched_seconds if row else 0,
        'watched_pct': watched_pct(row, lecture.duration_seconds) if row else (0.0 if lecture.duration_seconds
                                                                                 else None),
        'last_position_seconds': row.last_position_seconds if row else 0,
        'completed': bool(row and row.completed_at),
        'completed_at': row.completed_at if row else None,
        # additive (§24): how it was completed, and whether the student may undo it
        'completed_by': (row.completed_by or None) if row and row.completed_at else None,
        'can_unmark': can_unmark(row, lecture.duration_seconds or None),
    }


def study_minutes(user, start, end):
    """Whole minutes watched on local days start..end (inclusive)."""
    total = StudyDay.objects.filter(user=user, date__gte=start, date__lte=end).aggregate(s=Sum('seconds'))['s']
    return (total or 0) // 60


def week_bounds(today=None):
    today = today or timezone.localdate()
    monday = today - timedelta(days=today.weekday())
    return monday, monday + timedelta(days=6)
