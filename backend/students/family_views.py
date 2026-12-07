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

from courses.grading import attempt_grade, family_attempt_summary, family_records, summarize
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
        'graded_by_teacher': sum(1 for a in attempts if a.review_status == AssessmentAttempt.REVIEW_REVIEWED),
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
            AssessmentAttempt.objects.select_related('assessment', 'course', 'reviewed_by')
            .prefetch_related('answer_reviews'), pk=pk, user=request.user)
        records = family_records(attempt)
        return Response({**family_attempt_summary(attempt), 'records': records, 'summary': summarize(records)})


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
    - todo: up to TODO_LIMIT exams / quizzes of those courses the student has not attempted yet, the most
      recently opened course first ("المطلوب منك"; due dates come with the assessment rules, plan PR 7).
    - avg_pct: the average grade of every attempt (the same number as the results page's average).
    - study_minutes_week: minutes of the study sessions that started this week (Monday, local time).
    """
    from datetime import datetime, time

    from django.utils import timezone

    from accounts.access import student_profile
    from courses import tree
    from courses.models import Assessment, LectureProgress
    from payments.access import has_course_access
    from tracking.models import BehaviorSession

    profile = student_profile(user)
    first_name = (getattr(profile, 'first_name', '') or '').strip() if profile else ''
    if not first_name:
        first_name = (user.full_name or '').strip().split(' ')[0] if user.full_name else ''

    open_ids = [c['course_id'] for c in courses if has_course_access(user, c['course_id'])]  # most recent first
    titles = {c['course_id']: c['title'] for c in courses}
    reach = tree.reachable_many(open_ids)

    continue_lecture = None
    for row in (LectureProgress.objects.filter(user=user, course_id__in=open_ids)
                .select_related('lecture').order_by('-last_opened_at')[:20]):
        if row.lecture_id in reach[row.course_id].lectures:
            continue_lecture = {'course_id': row.course_id, 'course_title': titles.get(row.course_id, ''),
                                'lecture_id': row.lecture_id, 'title': row.lecture.title}
            break

    attempted = set(AssessmentAttempt.objects.filter(user=user).values_list('assessment_id', flat=True))
    todo = []
    for cid in open_ids:
        ids = sorted(reach[cid].assessments - attempted)
        if not ids:
            continue
        rows = (Assessment.objects.filter(pk__in=ids).annotate(n=Count('assessment_questions'))
                .values('id', 'title', 'assessment_type', 'n'))
        for a in rows:
            todo.append({'assessment_id': a['id'], 'course_id': cid, 'course_title': titles.get(cid, ''),
                         'title': a['title'], 'type': a['assessment_type'], 'questions': a['n']})
            if len(todo) >= TODO_LIMIT:
                break
        if len(todo) >= TODO_LIMIT:
            break

    grades = [attempt_grade(a) for a in AssessmentAttempt.objects.filter(user=user)
              .select_related('assessment').prefetch_related('answer_reviews').order_by('-submitted_at')[:200]]
    week_start = timezone.make_aware(datetime.combine(monday, time.min))
    seconds = sum((s['ended_at'] - s['started_at']).total_seconds() for s in
                  BehaviorSession.objects.filter(user=user, started_at__gte=week_start, ended_at__isnull=False)
                  .values('started_at', 'ended_at'))
    return {
        'first_name': first_name,
        'continue_lecture': continue_lecture,
        'todo': todo,
        'avg_pct': round(sum(grades) / len(grades), 1) if grades else None,
        'study_minutes_week': round(max(seconds, 0) / 60),
    }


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

        # sessions per weekday (Mon..Sun) for this week and last week, local time
        today = timezone.localdate()
        monday = today - timedelta(days=today.weekday())
        per_day = dict(BehaviorSession.objects.filter(user=user, started_at__date__gte=monday - timedelta(days=7))
                       .annotate(day=TruncDate('started_at')).values_list('day').annotate(n=Count('id')))
        week = lambda start: [per_day.get(start + timedelta(days=i), 0) for i in range(7)]  # noqa: E731

        latest = list(AssessmentAttempt.objects.filter(user=user).select_related('assessment', 'course', 'reviewed_by')
                      .prefetch_related('answer_reviews').order_by('-submitted_at')[:3])
        # Only the redesigned home asks for these (?v=2): a v1 client runs exactly the queries it ran before.
        home = home_extras(user, courses, monday) if request.query_params.get('v') == '2' else {}
        return Response({
            **home,
            'courses_current': len(courses),
            'courses_completed': sum(1 for c in courses if c['total_lectures'] and c['completion_pct'] >= 100),
            'lectures_watched': data['lectures_watched'],
            'lectures_total': total,
            'completion_pct': round(data['lectures_watched'] / total * 100, 1) if total else 0,
            'this_week': week(monday),
            'last_week': week(monday - timedelta(days=7)),
            'courses': courses,
            'pending_reviews': AssessmentAttempt.objects.filter(
                user=user, review_status=AssessmentAttempt.REVIEW_PENDING).count(),
            'latest_results': [family_attempt_summary(a) for a in latest],
            'shared_notes': StudentNote.objects.filter(student=user, visible_to_family=True).count(),
        })
