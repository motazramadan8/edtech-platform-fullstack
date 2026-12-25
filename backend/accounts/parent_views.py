"""Parent dashboard (response shape unchanged).

Changes vs. the original implementation:
  * children come from explicit ParentStudentLink rows (not ad-hoc phone matching);
  * course lecture totals come from the content tree of the courses the child can access;
  * event processing is bounded to the last 90 days and to the event types used;
  * per-course watch time matches the course id exactly (was a substring match).
"""
import re
from collections import defaultdict
from datetime import timedelta


from django.utils import timezone
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.access import IsParent
from core.feature_flags import requires_flag
from courses import tree
from core.feature_entitlements import is_feature_enabled, module_items, module_on
from courses.grading import attempt_grade, family_attempt_summary, family_records
from courses.models import AssessmentAttempt, Course
from tracking.models import BehaviorEvent, BehaviorSession

COURSE_RE = re.compile(r'/courses/(\d+)(?:/|$)')
LECTURE_RE = re.compile(r'/courses/(\d+)/lectures/(\d+)')
ARABIC_WEEKDAYS = ['الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت', 'الأحد']
WINDOW_DAYS = 90


class ParentDashboardView(APIView):
    permission_classes = [requires_flag('parent_dashboard'), IsParent]

    def get(self, request):
        from students.models import GeneralSecondaryStudent
        students = (GeneralSecondaryStudent.objects.filter(parent_links__parent=request.user)
                    .select_related('user', 'governorate').distinct())
        return Response({'students': [self._student_analytics(s) for s in students]})

    def _student_analytics(self, student):
        from students.family_views import note_payload, results_overview
        from students.models import StudentNote
        data = learning_analytics(student.user)
        if is_feature_enabled('exams'):
            overview = results_overview(student.user)
            data['results_overview'] = {k: overview[k] for k in (
                'total_attempts', 'avg_pct', 'best_pct', 'pending_reviews', 'graded_by_teacher', 'trend',
                'strengths', 'weaknesses', 'mistakes')}
        data['teacher_notes'] = [note_payload(n) for n in StudentNote.objects.filter(
            student=student.user, visible_to_family=True).select_related('author', 'category')
            .order_by('-created_at')[:30]]
        return {
            'student': {
                'id': student.id, 'name': student.full_name, 'phone': student.personal_phone,
                'grade': student.get_academic_grade_display(), 'school': student.school_name,
                'governorate': student.governorate.name_ar, 'is_approved': student.is_approved,
            },
            **data,
        }


def learning_analytics(user, attempts_limit=30):
    """Activity + course progress + recent exam scores for one student user.

    Shared by the parent dashboard and the staff student-profile page. Behaviour data is bounded
    to the last WINDOW_DAYS days.
    """
    now = timezone.now()
    since = now - timedelta(days=WINDOW_DAYS)
    thirty_days_ago = now - timedelta(days=30)

    # Behaviour data only while the student_tracking module is ON (all-modules-behind-flags.md §3.1): its keys
    # (sessions, watch time, weekly and hourly activity, per-course visits and watch time) are left out otherwise,
    # and no session or event is read. Course progress stays: lecture opens are recorded by the server (core).
    tracking_on = module_on('student_tracking')
    sessions = list(module_items('student_tracking', BehaviorSession.objects.filter(user=user, started_at__gte=since))
                    .values('started_at', 'ended_at').order_by('-started_at'))
    last_login = user.last_login or (sessions[0]['started_at'] if sessions else None)
    durations = [(s['ended_at'] - s['started_at']).total_seconds() for s in sessions if s['ended_at']]
    avg_session_minutes = round(sum(durations) / len(durations) / 60, 1) if durations else 0

    events = list(module_items('student_tracking', BehaviorEvent.objects.filter(
        user=user, timestamp__gte=since, event_type__in=('page_view', 'video_pause', 'video_complete')))
        .values('event_type', 'page', 'metadata', 'timestamp'))
    page_views = [e for e in events if e['event_type'] == 'page_view']
    video_events = [e for e in events if e['event_type'] != 'page_view']

    course_visits = defaultdict(int)
    lecture_visits = defaultdict(set)
    latest_access = {}
    for ev in page_views:
        path = ev['page'] or (ev['metadata'] or {}).get('path', '')
        lec = LECTURE_RE.search(path)
        match = lec or COURSE_RE.search(path)
        if not match:
            continue
        cid = int(match.group(1))
        course_visits[cid] += 1
        if lec:
            lecture_visits[cid].add(int(lec.group(2)))
        if cid not in latest_access or ev['timestamp'] > latest_access[cid]:
            latest_access[cid] = ev['timestamp']

    watch_by_course = defaultdict(float)
    total_watch_seconds = 0
    for ev in video_events:
        duration = (ev['metadata'] or {}).get('duration', 0)
        duration = duration if isinstance(duration, (int, float)) and 0 <= duration < 86400 else 0
        total_watch_seconds += duration
        m = COURSE_RE.search(ev['page'] or '')
        if m:
            watch_by_course[int(m.group(1))] += duration

    # Server-side lecture opens (courses.LectureProgress) are the primary signal: they are recorded by
    # the lecture API itself, so ad blockers / a tracker that never started can't lose them. Tracker
    # page views are merged in for history recorded before LectureProgress existed.
    from courses.models import LectureProgress
    lecture_done = defaultdict(set)  # completed lectures (watched or marked done by the student, §24)
    for row in LectureProgress.objects.filter(user=user).values('course_id', 'lecture_id', 'last_opened_at',
                                                               'completed_at'):
        cid = row['course_id']
        lecture_visits[cid].add(row['lecture_id'])
        if row['completed_at']:
            lecture_done[cid].add(row['lecture_id'])
        course_visits[cid] = max(course_visits[cid], 1)
        if cid not in latest_access or row['last_opened_at'] > latest_access[cid]:
            latest_access[cid] = row['last_opened_at']

    course_ids = set(course_visits) | set(user.enrollments.values_list('course_id', flat=True))
    reach = tree.reachable_many(course_ids)
    courses = {c.pk: c for c in Course.objects.filter(pk__in=course_ids)}
    course_progress = []
    total_lectures = 0
    all_watched = set()
    all_done = 0
    for cid, course in courses.items():
        lectures = reach[cid].lectures
        watched = lecture_visits.get(cid, set()) & lectures
        done = lecture_done.get(cid, set()) & lectures
        all_watched |= watched
        all_done += len(done)
        total_lectures += len(lectures)
        course_progress.append({
            'course_id': cid,
            'title': course.title,
            'thumbnail': course.thumbnail.url if course.thumbnail else None,
            'lectures_watched': len(watched),
            'total_lectures': len(lectures),
            'completion_pct': round(len(watched) / len(lectures) * 100, 1) if lectures else 0,
            'lessons_completed': len(done),  # additive (§24)
            **({'visit_count': course_visits.get(cid, 0),
                'watch_time_minutes': round(watch_by_course.get(cid, 0) / 60, 1)} if tracking_on else {}),
            'last_accessed': latest_access.get(cid),
        })
    course_progress.sort(key=lambda x: x['last_accessed'] or now.replace(year=2000), reverse=True)

    # Exam data only while the exams module is ON (docs/design/all-modules-behind-flags.md §3.1): the key
    # `assessment_scores` is left out of the answer otherwise, and nothing of the module is read.
    exams_on = is_feature_enabled('exams')
    attempts = (AssessmentAttempt.objects.filter(user=user).select_related('assessment', 'course', 'reviewed_by', 'start')
                .prefetch_related('answer_reviews')
                .order_by('-submitted_at')[:attempts_limit]) if exams_on else []
    # Same fields as the student's "My results" (teacher grade, comments, review status), plus the
    # legacy keys the parent app already used. Correct answers respect the exam's reveal setting.
    assessment_scores = [{
        **family_attempt_summary(a),
        'score': a.score, 'total_scoreable': a.total_scoreable, 'score_pct': a.score_pct,
        'final_pct': attempt_grade(a), 'answers': family_records(a),
    } for a in attempts]

    local_now = timezone.localtime(now)
    weekly_activity = []
    for i in range(6, -1, -1):
        day = (local_now - timedelta(days=i))
        weekly_activity.append({
            'date': str(day.date()),
            'day_ar': ARABIC_WEEKDAYS[day.weekday()],
            'sessions': sum(1 for s in sessions if timezone.localtime(s['started_at']).date() == day.date()),
            'page_views': sum(1 for e in page_views if timezone.localtime(e['timestamp']).date() == day.date()),
        })

    hour_counts = defaultdict(int)
    for ev in page_views:
        if ev['timestamp'] >= thirty_days_ago:
            hour_counts[timezone.localtime(ev['timestamp']).hour] += 1

    tracking = {
        'total_sessions': len(sessions),
        'avg_session_duration_minutes': avg_session_minutes,
        'total_watch_time_minutes': round(total_watch_seconds / 60, 1),
    } if tracking_on else {}
    return {
        'last_login': last_login,
        **tracking,
        'lectures_watched': len(all_watched),
        'lectures_total': total_lectures,
        'lectures_not_watched': max(0, total_lectures - len(all_watched)),
        'lessons_completed': all_done,  # additive (§24): lectures of these courses completed (watched or marked done)
        'courses_count': len(courses),
        'course_progress': course_progress,
        **({'assessment_scores': assessment_scores} if exams_on else {}),
        **({
            'weekly_activity': weekly_activity,
            'activity_by_hour': [{'hour': h, 'event_count': hour_counts.get(h, 0)} for h in range(24)],
            'most_active_hour': max(hour_counts, key=hour_counts.get) if hour_counts else None,
        } if tracking_on else {}),
    }


