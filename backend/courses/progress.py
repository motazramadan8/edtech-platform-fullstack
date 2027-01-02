"""Lecture watch progress, lesson completion and study time (v2 screens; API only).

The player sends a heartbeat every ~15 s while a lecture plays, when it stops and when the student leaves:
POST .../lectures/<id>/progress/ {"position": s, "segments": [[from, to], ...]}: the parts it played since its last beat.

Watched seconds are the video COVERED (Supervisor, 25 Dec 2026): the played parts are merged, so every second of the
video counts once, at any speed up to 2x; a part that was skipped does not count. Video is believed out of a balance
(LectureProgress.watch_credit): time passing on the server adds MAX_RATE seconds per second, played video takes from it.
The first beat starts it at 0, so all that is ever believed is at most MAX_RATE times the time since then, however many
beats a client sends. What is left over (up to CARRY_SECONDS) covers beats that arrive unevenly. A lecture is complete when
it is marked done (POST .../complete/) or when at least AUTO_COMPLETE_RATIO of a known duration is covered. Study time per
local day (StudyDay) feeds the weekly goal: it is the student's real time, so playing at 2x or again is not multiplied.
Every beat is kept as received (WatchBeat).

Mark lesson done (§24): one notion of done, LectureProgress.completed_at, which every dashboard counts;
completed_by records how it was set ('watch' | 'student'; '' for rows completed before the field existed). The
student may undo their own mark (DELETE .../complete/) as long as the watch rule would not complete the lesson
anyway; a completion by watching (or an older one) stays. A student mark that the watching later reaches becomes
a watch completion (completed_at unchanged).
"""
import math
from datetime import timedelta

from django.db import IntegrityError, transaction
from django.db.models import F, Sum
from django.utils import timezone

from accounts.erasure import hold_account

from .models import LectureProgress, StudyDay, WatchBeat

MAX_RATE = 2
CARRY_SECONDS = 10       # of the balance, kept for the next beat
MAX_GAP_SECONDS = 300    # a beat accounts for at most this much real time (lost beats are sent again with the next one)
MAX_SEGMENTS = 100       # in one beat
MAX_PARTS = 500          # stored per lecture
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


def parse_segments(raw):
    """The request's `segments` as [[from, to], ...], None when absent; ValueError when it is not that."""
    if raw is None:
        return None
    if not isinstance(raw, list) or len(raw) > MAX_SEGMENTS:
        raise ValueError
    out = []
    for item in raw:
        if not isinstance(item, list) or len(item) != 2:
            raise ValueError
        for x in item:
            if isinstance(x, bool) or not isinstance(x, (int, float)) or not 0 <= x <= MAX_POSITION_SECONDS:   # NaN too
                raise ValueError
        if item[0] > item[1]:
            raise ValueError
        out.append([round(float(item[0]), 1), round(float(item[1]), 1)])
    return out


def merge(parts):
    out = []
    for a, b in sorted(parts):
        if out and a <= out[-1][1]:   # only what overlaps or touches: a gap is never credited
            out[-1][1] = max(out[-1][1], b)
        else:
            out.append([a, b])
    while len(out) > MAX_PARTS:   # never in real use; the shortest part is given up, never a gap filled in
        out.remove(min(out, key=lambda p: p[1] - p[0]))
    return out


def _length(parts):
    return sum(b - a for a, b in parts)


def _believed(parts, limit):
    """The parts, in the order they were played, up to `limit` seconds of video."""
    out = []
    for a, b in parts:
        b = min(b, math.floor(round((a + limit) * 10, 6)) / 10)   # down to 0.1 s, as the parts are sent
        if b <= a:   # an empty part, or nothing left
            continue
        out.append([a, b])
        limit -= b - a
    return out


def heartbeat(user, course_id, lecture, position, segments=None, now=None):
    now = now or timezone.now()
    position = max(0, min(int(position), MAX_POSITION_SECONDS))
    duration = lecture.duration_seconds or None
    with transaction.atomic():
        hold_account(user.pk)   # before the progress row: the order every path locks in
        row = _row(user, course_id, lecture.pk)
        WatchBeat.objects.create(user=user, course_id=course_id, lecture_id=lecture.pk, created_at=now,
                                 position=position, segments=segments)
        wall = 0
        if row.last_heartbeat_at is not None:
            wall = max(0, min((now - row.last_heartbeat_at).total_seconds(), MAX_GAP_SECONDS))
        limit = row.watch_credit + wall * MAX_RATE
        if segments is None:   # only a position: played through from the last one, or a seek (then nothing is known)
            moved = position - row.last_position_seconds
            segments = ([[row.last_position_seconds, position]]
                        if row.last_heartbeat_at is not None and 0 < moved <= limit + 1 else [])   # whole seconds
        played = _believed(segments, limit)
        row.watch_credit = min(CARRY_SECONDS, max(0, limit - _length(played)))
        if duration:
            played = [[a, min(b, duration)] for a, b in played if a < duration]
        studied = round(min(wall, _length(played)))
        row.covered = merge(row.covered + played)
        # never below an earlier value (rows written before `covered` existed)
        row.watched_seconds = max(row.watched_seconds, round(_length(row.covered)))
        row.last_position_seconds = position
        row.max_position_seconds = max(row.max_position_seconds, min(position, duration or position))
        row.last_heartbeat_at = now
        fields = ['covered', 'watch_credit', 'watched_seconds', 'last_position_seconds', 'max_position_seconds',
                  'last_heartbeat_at']
        if _watched_enough(row, duration):
            if row.completed_at is None:
                row.completed_at = now
                row.completed_by = LectureProgress.COMPLETED_BY_WATCH
                fields += ['completed_at', 'completed_by']
            elif row.completed_by == LectureProgress.COMPLETED_BY_STUDENT:
                row.completed_by = LectureProgress.COMPLETED_BY_WATCH  # a student mark the watching reached
                fields.append('completed_by')
        row.save(update_fields=fields)
        if studied:
            _add_study_seconds(user, timezone.localdate(now), studied)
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
        hold_account(user.pk)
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
