import re
from collections import defaultdict
from datetime import timedelta

from django.db.models import Q
from django.utils import timezone
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from courses.models import AssessmentAttempt, Course, Lecture
from students.models import GeneralSecondaryStudent
from tracking.models import BehaviorSession, BehaviorEvent

COURSE_RE = re.compile(r'/courses/(\d+)')
LECTURE_RE = re.compile(r'/courses/(\d+)/lectures/(\d+)')

ARABIC_WEEKDAYS = ['الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت', 'الأحد']


class ParentDashboardView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        if request.user.user_type != 'PARENT':
            return Response({'detail': 'مسموح لأولياء الأمور فقط.'}, status=403)

        parent_phone = request.user.phone_number

        students = GeneralSecondaryStudent.objects.filter(
            Q(father_phone=parent_phone) | Q(mother_phone=parent_phone)
        ).select_related('user', 'governorate').distinct()

        result = [self._student_analytics(student) for student in students]
        return Response({'students': result})

    def _student_analytics(self, student):
        user = student.user
        now = timezone.now()
        local_now = timezone.localtime(now)
        thirty_days_ago = now - timedelta(days=30)

        # ── Sessions ─────────────────────────────────────────────────────
        sessions = list(
            BehaviorSession.objects.filter(user=user)
            .values('started_at', 'ended_at', 'page_views')
            .order_by('-started_at')
        )

        last_login = sessions[0]['started_at'] if sessions else None
        total_sessions = len(sessions)

        durations = [
            (s['ended_at'] - s['started_at']).total_seconds()
            for s in sessions
            if s['ended_at']
        ]
        avg_session_minutes = round(sum(durations) / len(durations) / 60, 1) if durations else 0

        # ── All events ───────────────────────────────────────────────────
        events = list(
            BehaviorEvent.objects.filter(user=user)
            .values('event_type', 'page', 'metadata', 'timestamp')
            .order_by('timestamp')
        )

        page_views   = [e for e in events if e['event_type'] == 'page_view']
        video_events = [e for e in events if e['event_type'] in ('video_pause', 'video_complete')]
        assess_events = [e for e in events if e['event_type'] in ('quiz_submit', 'exam_submit')]

        # ── Course & lecture visits from page paths ───────────────────────
        course_visits = defaultdict(int)
        lecture_visits = defaultdict(set)   # course_id → set of lecture_ids
        latest_access  = {}                  # course_id → timestamp

        for ev in page_views:
            path = ev['page'] or ev['metadata'].get('path', '')
            lec_m = LECTURE_RE.search(path)
            if lec_m:
                cid, lid = int(lec_m.group(1)), int(lec_m.group(2))
                course_visits[cid] += 1
                lecture_visits[cid].add(lid)
                if cid not in latest_access or ev['timestamp'] > latest_access[cid]:
                    latest_access[cid] = ev['timestamp']
            else:
                c_m = COURSE_RE.search(path)
                if c_m:
                    cid = int(c_m.group(1))
                    course_visits[cid] += 1
                    if cid not in latest_access or ev['timestamp'] > latest_access[cid]:
                        latest_access[cid] = ev['timestamp']

        visited_ids = list(course_visits.keys())
        all_watched = {lid for lids in lecture_visits.values() for lid in lids}
        lectures_watched = len(all_watched)

        total_lectures_in_courses = 0
        if visited_ids:
            total_lectures_in_courses = Lecture.objects.filter(
                module__course_id__in=visited_ids,
                is_active=True,
            ).count()
        lectures_not_watched = max(0, total_lectures_in_courses - lectures_watched)

        # ── Watch time from video events ─────────────────────────────────
        total_watch_seconds = sum(e['metadata'].get('duration', 0) for e in video_events)
        total_watch_minutes = round(total_watch_seconds / 60, 1)

        # ── Per-course progress ──────────────────────────────────────────
        courses_qs = (
            Course.objects.filter(id__in=visited_ids)
            .prefetch_related('modules__lectures')
        )
        course_progress = []
        for course in courses_qs:
            c_total = sum(
                m.lectures.filter(is_active=True).count()
                for m in course.modules.filter(is_active=True)
            )
            c_watched = len(lecture_visits.get(course.id, set()))
            c_video_seconds = sum(
                e['metadata'].get('duration', 0)
                for e in video_events
                if str(course.id) in (e['page'] or '')
            )
            course_progress.append({
                'course_id': course.id,
                'title': course.title,
                'thumbnail': course.thumbnail.url if course.thumbnail else None,
                'lectures_watched': c_watched,
                'total_lectures': c_total,
                'completion_pct': round(c_watched / c_total * 100, 1) if c_total else 0,
                'visit_count': course_visits.get(course.id, 0),
                'watch_time_minutes': round(c_video_seconds / 60, 1),
                'last_accessed': latest_access.get(course.id),
            })
        course_progress.sort(
            key=lambda x: x['last_accessed'] or now.replace(year=2000),
            reverse=True,
        )

        # ── Assessment attempts (from AssessmentAttempt model) ────────────
        attempts = (
            AssessmentAttempt.objects
            .filter(user=user)
            .select_related('assessment')
            .order_by('-submitted_at')[:30]
        )
        assessment_scores = [
            {
                'id': a.id,
                'type': a.assessment.assessment_type,
                'title': a.assessment.title,
                'assessment_id': a.assessment.id,
                'score': a.score,
                'total_scoreable': a.total_scoreable,
                'score_pct': a.score_pct,
                'duration_seconds': a.duration_seconds,
                'submitted_at': a.submitted_at,
                'answers': a.answers,
            }
            for a in attempts
        ]

        # ── Weekly activity (last 7 days) ─────────────────────────────────
        weekly_activity = []
        for i in range(6, -1, -1):
            local_day = (local_now - timedelta(days=i))
            day_date = local_day.date()
            s_count = sum(
                1 for s in sessions
                if timezone.localtime(s['started_at']).date() == day_date
            )
            pv_count = sum(
                1 for ev in page_views
                if timezone.localtime(ev['timestamp']).date() == day_date
            )
            weekly_activity.append({
                'date': str(day_date),
                'day_ar': ARABIC_WEEKDAYS[local_day.weekday()],
                'sessions': s_count,
                'page_views': pv_count,
            })

        # ── Hourly activity (last 30 days) ─────────────────────────────────
        hour_counts = defaultdict(int)
        for ev in page_views:
            if ev['timestamp'] >= thirty_days_ago:
                hour_counts[timezone.localtime(ev['timestamp']).hour] += 1

        activity_by_hour = [
            {'hour': h, 'event_count': hour_counts.get(h, 0)}
            for h in range(24)
        ]
        most_active_hour = max(hour_counts, key=hour_counts.get) if hour_counts else None

        return {
            'student': {
                'id': student.id,
                'name': student.full_name,
                'phone': student.personal_phone,
                'grade': student.get_academic_grade_display(),
                'school': student.school_name,
                'governorate': student.governorate.name_ar,
                'is_approved': student.is_approved,
            },
            'last_login': last_login,
            'total_sessions': total_sessions,
            'avg_session_duration_minutes': avg_session_minutes,
            'total_watch_time_minutes': total_watch_minutes,
            'lectures_watched': lectures_watched,
            'lectures_total': total_lectures_in_courses,
            'lectures_not_watched': lectures_not_watched,
            'courses_count': len(visited_ids),
            'course_progress': course_progress,
            'assessment_scores': assessment_scores,
            'weekly_activity': weekly_activity,
            'activity_by_hour': activity_by_hour,
            'most_active_hour': most_active_hour,
        }
