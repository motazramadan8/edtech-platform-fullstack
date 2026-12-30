"""What a STUDENT sees about their own learning: exam results with teacher grading, strengths and
weaknesses, and the staff notes that were shared with them. (Parents get the same data per child
from accounts.parent_views.)

  GET /api/students/me/results/?page=N      summary + insights + paged attempts
  GET /api/students/me/results/<id>/        one attempt: answers, teacher marks and comments
  GET /api/students/me/notes/?page=N        notes shared with the student (visible_to_family)
"""
from django.db.models import Count
from django.shortcuts import get_object_or_404
from rest_framework.permissions import BasePermission
from rest_framework.response import Response
from rest_framework.views import APIView

from core.feature_entitlements import is_feature_enabled, module_fields, module_on
from courses.grading import (
    attempt_grade, effective_records, family_attempt_summary, family_records, graded_by_ai, summarize,
)
from courses.insights import exam_insights
from courses.models import AssessmentAttempt
from project.pagination import OptionalPagination

from .models import StudentNote


class IsStudent(BasePermission):
    message = 'مسموح للطلاب فقط.'

    def has_permission(self, request, view):
        return bool(request.user and request.user.is_authenticated and request.user.user_type == 'STUDENT')


class _Paged(OptionalPagination):
    def paginate_queryset(self, queryset, request, view=None):
        paginator = self.django_paginator_class(queryset, self.get_page_size(request))
        self.page = paginator.get_page(request.query_params.get(self.page_query_param, 1))
        self.request = request
        return list(self.page)


def note_payload(note):
    return {
        'id': note.id, 'body': note.body, 'created_at': note.created_at,
        'category_name_ar': note.category.name_ar if note.category_id else None,
        'category_name_en': note.category.name_en if note.category_id else None,
        'author_name': (getattr(note.author, 'full_name', '') or None) if note.author_id else None,
    }


def results_overview(user, *, limit=200):
    """Summary numbers + strengths / weaknesses for one student (shared with the parent dashboard)."""
    attempts = list(AssessmentAttempt.objects.filter(user=user).select_related('assessment', 'course')
                    .prefetch_related('answer_reviews').order_by('-submitted_at')[:limit])
    grades = [attempt_grade(a) for a in attempts]
    insights = exam_insights(attempts, family=True)
    return {
        'total_attempts': len(attempts),
        'avg_pct': round(sum(grades) / len(grades), 1) if grades else None,
        'best_pct': max(grades) if grades else None,
        'pending_reviews': sum(1 for a in attempts if a.review_status == AssessmentAttempt.REVIEW_PENDING),
        'graded_by_teacher': sum(1 for a in attempts if a.review_status == AssessmentAttempt.REVIEW_REVIEWED
                                 and not graded_by_ai(a)),
        'trend': [{'title': a.assessment.title, 'submitted_at': a.submitted_at, 'pct': g}
                  for a, g in reversed(list(zip(attempts[:20], grades[:20])))],
        'strengths': insights['strengths'],
        'weaknesses': insights['weaknesses'],
        'by_topic': insights['by_topic'],
        'mistakes': insights['mistakes'][:15],
    }


class MyResultsView(APIView):
    permission_classes = [IsStudent]

    def get(self, request):
        qs = (AssessmentAttempt.objects.filter(user=request.user)
              .select_related('assessment', 'course', 'reviewed_by').prefetch_related('answer_reviews')
              .order_by('-submitted_at', '-id'))
        status = request.query_params.get('status')
        if status in dict(AssessmentAttempt.REVIEW_STATUS_CHOICES):
            qs = qs.filter(review_status=status)
        paginator = _Paged()
        page = paginator.paginate_queryset(qs, request, self)
        response = paginator.get_paginated_response([family_attempt_summary(a) for a in page])
        if paginator.page.number == 1:
            response.data['overview'] = results_overview(request.user)
        return response


class MyResultDetailView(APIView):
    permission_classes = [IsStudent]

    def get(self, request, pk):
        attempt = get_object_or_404(
            AssessmentAttempt.objects.select_related('assessment', 'course', 'reviewed_by', 'start')
            .prefetch_related('answer_reviews'), pk=pk, user=request.user)
        # The totals come from the whole attempt, also when its questions are withheld (records is then empty).
        records = family_records(attempt, own=True)
        return Response({**family_attempt_summary(attempt), 'records': records,
                         'summary': summarize(records or effective_records(attempt))})


class MyNotesView(APIView):
    permission_classes = [IsStudent]

    def get(self, request):
        qs = (StudentNote.objects.filter(student=request.user, visible_to_family=True)
              .select_related('author', 'category').order_by('-created_at', '-id'))
        paginator = _Paged()
        page = paginator.paginate_queryset(qs, request, self)
        return paginator.get_paginated_response([note_payload(n) for n in page])


TODO_LIMIT = 4


def home_extras(user, courses, monday):
    """The redesigned student home's extra numbers (design fix plan PR 8; all additive, no new table):

    - first_name: for the greeting.
    - continue_lecture: the lecture opened last, in a course the student can still open, still in that course.
    - continue_course_id: the course the home names next to it: that lecture's, else the open course used last. Never an
      expired one: `courses` still lists those (their progress is kept), and the home must not say "continue" to them.
    - todo: up to TODO_LIMIT exams / quizzes of those courses the student has not attempted yet, the most
      recently opened course first ("المطلوب منك"; due dates come with the assessment rules, plan PR 7).
    - study_minutes_week: minutes of the study sessions that started this week (Monday, local time).
    (avg_pct, the average grade, is in every overview answer since main's v2 home keys.)
    """
    from datetime import datetime, time

    from django.utils import timezone

    from accounts.access import student_profile
    from courses import tree
    from courses.models import Assessment, LectureProgress
    from payments.access import accessible_course_ids
    from tracking.models import BehaviorSession

    profile = student_profile(user)
    first_name = (getattr(profile, 'first_name', '') or '').strip() if profile else ''
    if not first_name:
        first_name = (user.full_name or '').strip().split(' ')[0] if user.full_name else ''

    allowed = accessible_course_ids(user, [c['course_id'] for c in courses])  # one batch, not a query per course
    open_ids = [c['course_id'] for c in courses if c['course_id'] in allowed]  # most recent first
    titles = {c['course_id']: c['title'] for c in courses}
    reach = tree.reachable_many(open_ids)

    from courses.locks import locked_map
    lock_cache = {}   # one locked_map per course, only for courses a candidate row belongs to ({} while locks are off)

    continue_lecture = None
    for row in (LectureProgress.objects.filter(user=user, course_id__in=open_ids)
                .select_related('lecture').order_by('-last_opened_at')[:20]):
        if row.course_id not in lock_cache:
            lock_cache[row.course_id] = locked_map(user, row.course_id)
        if ('lecture', row.lecture_id) in lock_cache[row.course_id]:
            continue   # locked behind an exam for this student: offer the next most recent one instead
        if row.lecture_id in reach[row.course_id].lectures:
            continue_lecture = {'course_id': row.course_id, 'course_title': titles.get(row.course_id, ''),
                                'lecture_id': row.lecture_id, 'title': row.lecture.title}
            break

    used = [c for c in courses if c['course_id'] in allowed and c['last_accessed']]
    last_open = max(used, key=lambda c: c['last_accessed'])['course_id'] if used else None

    def todo_items():
        attempted = set(AssessmentAttempt.objects.filter(user=user).values_list('assessment_id', flat=True))
        pending = {cid: reach[cid].assessments - attempted for cid in open_ids}
        wanted = set().union(*pending.values())
        # one query for every course (was one per course), in the same default order within each course
        all_rows = list(Assessment.objects.filter(pk__in=wanted).annotate(n=Count('assessment_questions'))
                        .values('id', 'title', 'assessment_type', 'n')) if wanted else []
        todo = []
        for cid in open_ids:
            if not pending[cid]:
                continue
            rows = [a for a in all_rows if a['id'] in pending[cid]]
            for a in rows:
                todo.append({'assessment_id': a['id'], 'course_id': cid, 'course_title': titles.get(cid, ''),
                             'title': a['title'], 'type': a['assessment_type'], 'questions': a['n']})
                if len(todo) >= TODO_LIMIT:
                    break
            if len(todo) >= TODO_LIMIT:
                break
        return todo

    def study_minutes_week():
        week_start = timezone.make_aware(datetime.combine(monday, time.min))
        seconds = sum((s['ended_at'] - s['started_at']).total_seconds() for s in
                      BehaviorSession.objects.filter(user=user, started_at__gte=week_start, ended_at__isnull=False)
                      .values('started_at', 'ended_at'))
        return round(max(seconds, 0) / 60)

    return {
        'first_name': first_name,
        'continue_lecture': continue_lecture,
        'continue_course_id': continue_lecture['course_id'] if continue_lecture else last_open,
        **module_fields('exams', todo=todo_items),  # exams and quizzes: left out while the exams module is OFF
        # behaviour sessions: left out while student_tracking (key and behavior_tracking flag) is OFF
        **module_fields('student_tracking', study_minutes_week=study_minutes_week),
    }


def next_lesson(user, course_progress):
    """The first lecture, in course order, that the student has not completed: in the course used most recently
    first, then the other courses in course_progress order. None when everything is done."""
    from courses import tree
    from courses.locks import locked_map
    from courses.models import Course, LectureProgress
    rows = list(LectureProgress.objects.filter(user=user))
    done = {(r.course_id, r.lecture_id) for r in rows if r.completed_at}
    last_used = {}
    for r in rows:
        if r.course_id not in last_used or r.last_opened_at > last_used[r.course_id]:
            last_used[r.course_id] = r.last_opened_at
    from courses.views import visible_courses
    from payments.access import accessible_course_ids
    ids = [c['course_id'] for c in course_progress if c.get('course_id') is not None]
    allowed = accessible_course_ids(user, list(visible_courses(user).filter(pk__in=ids)))  # one batch
    ids = [i for i in ids if i in allowed]  # only courses they can open
    recent = sorted((i for i in ids if i in last_used), key=lambda i: last_used[i], reverse=True)
    ordered = recent + [i for i in ids if i not in last_used]
    courses = Course.objects.in_bulk(ordered)

    def first_open(nodes, course_id, locks):
        for node in nodes:
            if (node['kind'] == 'lecture' and (course_id, node['obj'].pk) not in done
                    and ('lecture', node['obj'].pk) not in locks):   # a lecture locked for this student is skipped
                return node['obj']
            found = first_open(node['children'], course_id, locks)
            if found is not None:
                return found
        return None

    for course_id in ordered:
        course = courses.get(course_id)
        if course is None:
            continue
        lecture = first_open(tree.load_tree(course=course), course.pk, locked_map(user, course.pk))
        if lecture is not None:
            row = next((r for r in rows if r.course_id == course.pk and r.lecture_id == lecture.pk), None)
            return {'course_id': course.pk, 'course_title': course.title, 'lecture_id': lecture.pk,
                    'lecture_title': lecture.title, 'duration_seconds': lecture.duration_seconds,
                    'last_position_seconds': row.last_position_seconds if row else 0}
    return None


def _avg(grades):
    return round(sum(grades) / len(grades), 1) if grades else None


class MyOverviewView(APIView):
    """Student home page: real progress, this/last-week activity and the latest results + feedback."""
    permission_classes = [IsStudent]

    def get(self, request):
        from datetime import timedelta

        from django.db.models.functions import TruncDate
        from django.utils import timezone

        from accounts.parent_views import learning_analytics
        from tracking.models import BehaviorSession
        user = request.user
        data = learning_analytics(user, attempts_limit=0)
        courses = data['course_progress']
        total = data['lectures_total']

        # sessions per weekday (Mon..Sun) for this week and last week, local time; behaviour data, so left out while
        # the student_tracking module is OFF (all-modules-behind-flags.md §3.1) and no session is read
        today = timezone.localdate()
        monday = today - timedelta(days=today.weekday())

        activity = {}
        if module_on('student_tracking'):
            per_day = dict(BehaviorSession.objects.filter(user=user, started_at__date__gte=monday - timedelta(days=7))
                           .annotate(day=TruncDate('started_at')).values_list('day').annotate(n=Count('id')))
            week = lambda start: [per_day.get(start + timedelta(days=i), 0) for i in range(7)]  # noqa: E731
            activity = {'this_week': week(monday), 'last_week': week(monday - timedelta(days=7))}

        exams = module_fields(  # left out while the exams module is OFF
            'exams',
            pending_reviews=lambda: AssessmentAttempt.objects.filter(
                user=user, review_status=AssessmentAttempt.REVIEW_PENDING).count(),
            latest_results=lambda: [family_attempt_summary(a) for a in (
                AssessmentAttempt.objects.filter(user=user).select_related('assessment', 'course', 'reviewed_by')
                .prefetch_related('answer_reviews').order_by('-submitted_at')[:3])],
            avg_pct=lambda: _avg([attempt_grade(a) for a in
                                  AssessmentAttempt.objects.filter(user=user).order_by('-submitted_at')[:200]]))
        # Only the redesigned home asks for these (?v=2): a v1 client runs exactly the queries it ran before.
        home = home_extras(user, courses, monday) if request.query_params.get('v') == '2' else {}
        from courses.progress import study_minutes, week_bounds
        from courses.models import LectureProgress, StudyGoal
        week_start, week_end = week_bounds(today)
        minutes_this_week = study_minutes(user, week_start, week_end)
        goal = StudyGoal.objects.filter(user=user).first()
        return Response({
            **home,
            'courses_current': len(courses),
            'courses_completed': sum(1 for c in courses if c['total_lectures'] and c['completion_pct'] >= 100),
            'lectures_watched': data['lectures_watched'],
            'lectures_total': total,
            'completion_pct': round(data['lectures_watched'] / total * 100, 1) if total else 0,
            **activity,
            'courses': courses,
            **exams,
            'shared_notes': StudentNote.objects.filter(student=user, visible_to_family=True).count(),
            # v2 home (additive keys; avg_pct is with the exams fields above)
            'lessons_completed': LectureProgress.objects.filter(user=user, completed_at__isnull=False).count(),
            'study_minutes_this_week': minutes_this_week,
            'study_minutes_last_week': study_minutes(user, week_start - timedelta(days=7),
                                                     week_start - timedelta(days=1)),
            'weekly_goal': ({'weekly_minutes': goal.weekly_minutes, 'minutes_this_week': minutes_this_week,
                             'pct': min(100, round(minutes_this_week / goal.weekly_minutes * 100))}
                            if goal else None),
            'next_lesson': next_lesson(user, courses),
        })


class MyStudyGoalView(APIView):
    """GET/PUT/DELETE /api/students/me/goal/  — the student's weekly study goal (minutes of watched lectures)."""
    permission_classes = [IsStudent]

    def _payload(self, user):
        from courses.models import StudyGoal
        from courses.progress import study_minutes, week_bounds
        goal = StudyGoal.objects.filter(user=user).first()
        start, end = week_bounds()
        minutes = study_minutes(user, start, end)
        return {'weekly_minutes': goal.weekly_minutes if goal else None, 'minutes_this_week': minutes,
                'pct': min(100, round(minutes / goal.weekly_minutes * 100)) if goal else None}

    def get(self, request):
        return Response(self._payload(request.user))

    def put(self, request):
        from courses.models import StudyGoal
        try:
            minutes = int(request.data.get('weekly_minutes'))
        except (TypeError, ValueError):
            minutes = 0
        if not 1 <= minutes <= 10080:
            return Response({'weekly_minutes': 'من 1 إلى 10080 دقيقة.'}, status=400)
        StudyGoal.objects.update_or_create(user=request.user, defaults={'weekly_minutes': minutes})
        return Response(self._payload(request.user))

    def delete(self, request):
        from courses.models import StudyGoal
        StudyGoal.objects.filter(user=request.user).delete()
        return Response(self._payload(request.user))
