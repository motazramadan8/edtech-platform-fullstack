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

from django.conf import settings

from django.utils import timezone
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.access import IsParent
from courses import tree
from courses.models import AssessmentAttempt, Course
from tracking.models import BehaviorEvent, BehaviorSession

COURSE_RE = re.compile(r'/courses/(\d+)(?:/|$)')
LECTURE_RE = re.compile(r'/courses/(\d+)/lectures/(\d+)')
ARABIC_WEEKDAYS = ['الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت', 'الأحد']
WINDOW_DAYS = 90


class ParentDashboardView(APIView):
    permission_classes = [IsParent]

    def get(self, request):
        if not settings.CLIENT['FEATURES']['PARENT_DASHBOARD']:
            return Response({'students': []})
        from students.models import GeneralSecondaryStudent
        students = (GeneralSecondaryStudent.objects.filter(parent_links__parent=request.user)
                    .select_related('user', 'governorate').distinct())
        return Response({'students': [self._student_analytics(s) for s in students]})

    def _student_analytics(self, student):
        user = student.user
        now = timezone.now()
        since = now - timedelta(days=WINDOW_DAYS)
        thirty_days_ago = now - timedelta(days=30)

        sessions = list(BehaviorSession.objects.filter(user=user, started_at__gte=since)
                        .values('started_at', 'ended_at').order_by('-started_at'))
        last_login = user.last_login or (sessions[0]['started_at'] if sessions else None)
        durations = [(s['ended_at'] - s['started_at']).total_seconds() for s in sessions if s['ended_at']]
        avg_session_minutes = round(sum(durations) / len(durations) / 60, 1) if durations else 0

        events = list(BehaviorEvent.objects.filter(
            user=user, timestamp__gte=since, event_type__in=('page_view', 'video_pause', 'video_complete'))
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

        course_ids = set(course_visits) | set(user.enrollments.values_list('course_id', flat=True))
        reach = tree.reachable_many(course_ids)
        courses = {c.pk: c for c in Course.objects.filter(pk__in=course_ids)}
        course_progress = []
        total_lectures = 0
        all_watched = set()
        for cid, course in courses.items():
            lectures = reach[cid].lectures
            watched = lecture_visits.get(cid, set()) & lectures
            all_watched |= watched
            total_lectures += len(lectures)
            course_progress.append({
                'course_id': cid,
                'title': course.title,
                'thumbnail': course.thumbnail.url if course.thumbnail else None,
                'lectures_watched': len(watched),
                'total_lectures': len(lectures),
                'completion_pct': round(len(watched) / len(lectures) * 100, 1) if lectures else 0,
                'visit_count': course_visits.get(cid, 0),
                'watch_time_minutes': round(watch_by_course.get(cid, 0) / 60, 1),
                'last_accessed': latest_access.get(cid),
            })
        course_progress.sort(key=lambda x: x['last_accessed'] or now.replace(year=2000), reverse=True)

        attempts = (AssessmentAttempt.objects.filter(user=user).select_related('assessment')
                    .order_by('-submitted_at')[:30])
        assessment_scores = [{
            'id': a.id, 'type': a.assessment.assessment_type, 'title': a.assessment.title,
            'assessment_id': a.assessment_id, 'score': a.score, 'total_scoreable': a.total_scoreable,
            'score_pct': a.score_pct, 'marks_awarded': a.marks_awarded and str(a.marks_awarded),
            'total_marks': a.total_marks and str(a.total_marks), 'duration_seconds': a.duration_seconds,
            'submitted_at': a.submitted_at, 'answers': a.answers,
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

        return {
            'student': {
                'id': student.id, 'name': student.full_name, 'phone': student.personal_phone,
                'grade': student.get_academic_grade_display(), 'school': student.school_name,
                'governorate': student.governorate.name_ar, 'is_approved': student.is_approved,
            },
            'last_login': last_login,
            'total_sessions': len(sessions),
            'avg_session_duration_minutes': avg_session_minutes,
            'total_watch_time_minutes': round(total_watch_seconds / 60, 1),
            'lectures_watched': len(all_watched),
            'lectures_total': total_lectures,
            'lectures_not_watched': max(0, total_lectures - len(all_watched)),
            'courses_count': len(courses),
            'course_progress': course_progress,
            'assessment_scores': assessment_scores,
            'weekly_activity': weekly_activity,
            'activity_by_hour': [{'hour': h, 'event_count': hour_counts.get(h, 0)} for h in range(24)],
            'most_active_hour': max(hour_counts, key=hour_counts.get) if hour_counts else None,
        }


