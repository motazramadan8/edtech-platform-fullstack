"""Staff reports (Reports page). Everything is computed server-side; long lists are server-paged.

Common query params: ?days=7|30|90|365 (default 30) · ?course=<id> (where it applies).

Endpoint                       Permission                                   Purpose
reports/overview/              any reports permission; each block gated     KPIs vs previous period, trends, heatmap
reports/at-risk/               students.view_* or view_assessmentattempt    who needs a follow-up and why
reports/courses/               courses.view_course                          engagement per course
reports/courses/<id>/lectures/ courses.view_course                          per-lecture drop-off
reports/exams/                 courses.view_assessmentattempt               per-exam results, distribution, hardest Qs
reports/integrity/             tracking.view_behaviorevent                  violations by type / day / student

Definitions (shown in the UI too):
  * active student   — opened the platform (session), opened a lecture or submitted an exam in the period
  * lecture started  — a student opened a lecture for the first time (courses.LectureProgress)
  * watch time       — seconds actually played (video_pause / video_complete events, all player types)
  * grade            — teacher's final grade when reviewed, else the auto-graded percentage
  * completion       — lectures opened ÷ lectures in the course (active content only)
"""
from collections import Counter, defaultdict
from datetime import timedelta
from decimal import Decimal

from django.contrib.auth import get_user_model
from django.db.models import Avg, Case, Count, F, FloatField, IntegerField, Max, Q, Sum, When
from django.db.models.fields.json import KeyTextTransform
from django.db.models.functions import Cast, ExtractHour, ExtractIsoWeekDay, TruncDate
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework.permissions import BasePermission
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.erasure import not_erased
from core.permissions import NO_ROLE_DENIAL, has_dashboard_access
from courses import tree
from courses.grading import effective_records
from core.feature_entitlements import is_feature_enabled, module_items, module_on
from courses.models import AssessmentAttempt, Course, LectureProgress, Question
from payments.models import Enrollment
from project.pagination import paginate_report_rows
from tracking.models import BehaviorEvent, BehaviorSession
from tracking.naming import GROUPS, annotate_user_name, search_users

User = get_user_model()

STUDENT_VIEW = ('students.view_generalsecondarystudent', 'students.view_igstudent', 'students.view_adultlearner')
VIEW_ATTEMPTS = 'courses.view_assessmentattempt'
VIEW_COURSES = 'courses.view_course'
VIEW_SESSIONS = 'tracking.view_behaviorsession'
VIEW_EVENTS = 'tracking.view_behaviorevent'
WATCH_EVENTS = ('video_pause', 'video_complete')
PASS_PCT = 50

GRADE = Case(When(review_status=AssessmentAttempt.REVIEW_REVIEWED, final_pct__isnull=False, then=F('final_pct')),
             default=F('score_pct'), output_field=FloatField())


def _attempts():
    """Exam attempts while the exams module is ON; an empty queryset while it is OFF, so every report leaves the
    module's data out (docs/design/all-modules-behind-flags.md §3.1)."""
    return module_items('exams', AssessmentAttempt.objects.all())


def _sessions():
    """Behaviour sessions while the student_tracking module is ON; an empty queryset while it is OFF (§3.1)."""
    return module_items('student_tracking', BehaviorSession.objects.all())


def _events():
    """Behaviour events while the student_tracking module is ON; an empty queryset while it is OFF (§3.1)."""
    return module_items('student_tracking', BehaviorEvent.objects.all())


def _can(user, *perms):
    return user.is_superuser or any(user.has_perm(p) for p in perms)


class ReportsAccess(BasePermission):
    """Dashboard staff holding at least one permission any report uses."""
    message = 'ليس لديك صلاحية لعرض التقارير.'

    def has_permission(self, request, view):
        user = request.user
        if not (user and user.is_authenticated and user.is_active and user.is_staff):
            return False
        if not has_dashboard_access(user):
            self.message = NO_ROLE_DENIAL
            return False
        needed = getattr(view, 'required_any', None)
        if needed:
            return _can(user, *needed)
        return _can(user, *STUDENT_VIEW, VIEW_ATTEMPTS, VIEW_COURSES, VIEW_SESSIONS, VIEW_EVENTS)


class ReportView(APIView):
    permission_classes = [ReportsAccess]
    required_any = None

    def window(self):
        p = self.request.query_params
        days = int(p['days']) if p.get('days', '').isdigit() else 30
        days = max(1, min(days, 365))
        now = timezone.now()
        since = now - timedelta(days=days)
        course = int(p['course']) if p.get('course', '').isdigit() else None
        return days, since, since - timedelta(days=days), now, course


def _pct_change(cur, prev):
    if cur is None or prev in (None, 0):
        return None
    return round((cur - prev) / prev * 100, 1)


def _watch_seconds(qs):
    return qs.annotate(d=Cast(KeyTextTransform('duration', 'metadata'), IntegerField())) \
        .filter(d__gt=0, d__lt=6 * 3600).aggregate(s=Sum('d'))['s'] or 0


def _paged(request, rows, view):
    """These lists are always paged: a missing ?page means page 1."""
    from project.pagination import OptionalPagination
    paginator = OptionalPagination()
    page = paginator.django_paginator_class(rows, paginator.get_page_size(request)) \
        .get_page(request.query_params.get('page', 1))
    paginator.page, paginator.request = page, request
    return paginator.get_paginated_response(list(page))


def _student_names(user_ids):
    rows = annotate_user_name(User.objects.filter(pk__in=user_ids), prefix='').values(
        'pk', 'user_name', 'phone_number', 'erased_at')
    return {r['pk']: r for r in rows}


# ─── Overview ────────────────────────────────────────────────────────────────
class OverviewReportView(ReportView):
    def get(self, request):
        days, since, prev_since, now, course = self.window()
        u = request.user
        see_activity = _can(u, VIEW_SESSIONS)
        see_exams = _can(u, VIEW_ATTEMPTS) and is_feature_enabled('exams')
        see_courses = _can(u, VIEW_COURSES)
        see_students = _can(u, *STUDENT_VIEW)
        # Behaviour figures (watch time, violations, the heatmap) only while student_tracking is ON; active students
        # stay, counted without sessions while it is OFF (as without exam attempts while exams is OFF).
        see_watch = see_activity and module_on('student_tracking')
        see_events = _can(u, VIEW_EVENTS) and module_on('student_tracking')

        def period(start, end):
            progress = LectureProgress.objects.filter(user__is_staff=False)
            attempts = _attempts().filter(user__is_staff=False, submitted_at__gte=start, submitted_at__lt=end)
            videos = _events().filter(event_type__in=WATCH_EVENTS, timestamp__gte=start, timestamp__lt=end)
            if course:
                progress = progress.filter(course_id=course)
                attempts = attempts.filter(course_id=course)
                videos = videos.filter(metadata__course_id=course)
            k = {}
            if see_activity:
                active = set(progress.filter(last_opened_at__gte=start, last_opened_at__lt=end)
                             .values_list('user_id', flat=True))
                active |= set(attempts.values_list('user_id', flat=True))
                if not course:
                    active |= set(_sessions().filter(started_at__gte=start, started_at__lt=end,
                                                     user__user_type='STUDENT')
                                  .values_list('user_id', flat=True))
                k['active_students'] = len(active)
            if see_watch:
                k['watch_hours'] = round(_watch_seconds(videos) / 3600, 1)
            if see_courses:
                k['lectures_started'] = progress.filter(first_opened_at__gte=start, first_opened_at__lt=end).count()
            if see_exams:
                agg = attempts.aggregate(n=Count('id'), avg=Avg(GRADE))
                k['exam_submissions'] = agg['n']
                k['avg_grade'] = round(agg['avg'], 1) if agg['avg'] is not None else None
            if see_students and not course:
                k['new_students'] = User.objects.filter(user_type='STUDENT', date_joined__gte=start,
                                                        date_joined__lt=end).count()
            if see_events:
                k['violations'] = BehaviorEvent.objects.filter(
                    event_type__in=GROUPS['violations'], timestamp__gte=start, timestamp__lt=end).count()
            return k

        cur, prev = period(since, now), period(prev_since, since)
        kpis = {key: {'value': val, 'previous': prev.get(key), 'change_pct': _pct_change(val, prev.get(key))}
                for key, val in cur.items()}
        if see_exams:
            pending = _attempts().filter(not_erased('user__'), review_status=AssessmentAttempt.REVIEW_PENDING)
            if course:
                pending = pending.filter(course_id=course)
            kpis['pending_grading'] = {'value': pending.count(), 'previous': None, 'change_pct': None}

        # daily series (local dates)
        dates = [(timezone.localtime(now) - timedelta(days=i)).date() for i in range(days - 1, -1, -1)]
        # every visible metric gets an explicit 0 on quiet days (a missing value would break the line)
        visible = ([('active_students', see_activity), ('watch_minutes', see_watch),
                    ('lectures_started', see_courses), ('exam_submissions', see_exams)])
        series = {d: {'date': str(d), **{k: 0 for k, ok in visible if ok}} for d in dates}

        def fill(key, rows):
            for r in rows:
                if r['day'] in series:
                    series[r['day']][key] = r['n']

        if see_activity:
            pairs = set()
            progress = LectureProgress.objects.filter(user__is_staff=False)
            attempts = _attempts().filter(user__is_staff=False, submitted_at__gte=since)
            if course:
                progress, attempts = progress.filter(course_id=course), attempts.filter(course_id=course)
            for field in ('first_opened_at', 'last_opened_at'):
                pairs |= set(progress.filter(**{f'{field}__gte': since}).annotate(day=TruncDate(field))
                             .values_list('day', 'user_id'))
            pairs |= set(attempts.annotate(day=TruncDate('submitted_at')).values_list('day', 'user_id'))
            if not course:
                pairs |= set(_sessions().filter(started_at__gte=since, user__user_type='STUDENT')
                             .annotate(day=TruncDate('started_at')).values_list('day', 'user_id'))
            per_day = Counter(day for day, _ in pairs)
            for d in dates:
                series[d]['active_students'] = per_day.get(d, 0)
        if see_watch:
            videos = BehaviorEvent.objects.filter(event_type__in=WATCH_EVENTS, timestamp__gte=since)
            if course:
                videos = videos.filter(metadata__course_id=course)
            watch = (videos.annotate(day=TruncDate('timestamp'),
                                     d=Cast(KeyTextTransform('duration', 'metadata'), IntegerField()))
                     .filter(d__gt=0, d__lt=6 * 3600).values('day').annotate(s=Sum('d')))
            for r in watch:
                if r['day'] in series:
                    series[r['day']]['watch_minutes'] = round(r['s'] / 60)
        if see_courses:
            progress = LectureProgress.objects.filter(user__is_staff=False, first_opened_at__gte=since)
            if course:
                progress = progress.filter(course_id=course)
            fill('lectures_started', progress.annotate(day=TruncDate('first_opened_at')).values('day')
                 .annotate(n=Count('id')))
        if see_exams:
            attempts = _attempts().filter(user__is_staff=False, submitted_at__gte=since)
            if course:
                attempts = attempts.filter(course_id=course)
            fill('exam_submissions', attempts.annotate(day=TruncDate('submitted_at')).values('day')
                 .annotate(n=Count('id')))

        heatmap = None
        if see_events and not course:
            rows = (BehaviorEvent.objects.filter(timestamp__gte=since, event_type__in=('page_view', 'video_play'),
                                                 user__user_type='STUDENT')
                    .annotate(wd=ExtractIsoWeekDay('timestamp'), hr=ExtractHour('timestamp'))
                    .values('wd', 'hr').annotate(n=Count('id')))
            heatmap = [{'weekday': r['wd'], 'hour': r['hr'], 'count': r['n']} for r in rows]

        return Response({
            'days': days, 'course': course, 'kpis': kpis,
            'series': [series[d] for d in dates], 'heatmap': heatmap,
        })


# ─── Students at risk ────────────────────────────────────────────────────────
RISK_INACTIVE_DAYS = 7
RISK_LOW_GRADE = 50
RISK_LOW_COMPLETION = 25
RISK_COMPLETION_GRACE_DAYS = 14
RISK_VIOLATIONS = 3


def at_risk_rows(*, course=None, search=None):
    """Approved students needing follow-up, with reasons (shared by the report and the Overview page)."""
    now = timezone.now()
    exams_on = is_feature_enabled('exams')
    tracking_on = module_on('student_tracking')   # violations: left out while OFF (§3.1)
    students = User.objects.filter(not_erased(), user_type='STUDENT', is_active=True, is_suspended=False).filter(
        Q(student_profile__is_approved=True) | Q(ig_student_profile__is_approved=True)
        | Q(adult_learner_profile__is_approved=True))
    if course:
        students = students.filter(enrollments__course_id=course)
    students = search_users(students, search, prefix='')
    ids = list(students.values_list('pk', flat=True).distinct())

    last = defaultdict(lambda: None)

    def bump(rows):
        for uid, ts in rows:
            if ts and (last[uid] is None or ts > last[uid]):
                last[uid] = ts
    bump(_sessions().filter(user_id__in=ids).values('user_id').annotate(m=Max('started_at'))
         .values_list('user_id', 'm'))
    bump(LectureProgress.objects.filter(user_id__in=ids).values('user_id').annotate(m=Max('last_opened_at'))
         .values_list('user_id', 'm'))
    bump(_attempts().filter(user_id__in=ids).values('user_id').annotate(m=Max('submitted_at'))
         .values_list('user_id', 'm'))

    grades = {r['user_id']: r for r in _attempts().filter(user_id__in=ids)
              .values('user_id').annotate(avg=Avg(GRADE), n=Count('id'))}

    enrollments = defaultdict(list)
    enr = Enrollment.objects.filter(user_id__in=ids)
    if course:
        enr = enr.filter(course_id=course)
    for uid, cid, created in enr.values_list('user_id', 'course_id', 'created_at'):
        enrollments[uid].append((cid, created))
    course_ids = {cid for rows in enrollments.values() for cid, _ in rows}
    reach = tree.reachable_many(course_ids)
    lectures_in = {cid: reach[cid].lectures for cid in course_ids}
    opened = defaultdict(set)
    for uid, cid, lid in LectureProgress.objects.filter(user_id__in=ids, course_id__in=course_ids) \
            .values_list('user_id', 'course_id', 'lecture_id'):
        opened[(uid, cid)].add(lid)

    month_ago = now - timedelta(days=30)
    violations = defaultdict(Counter)
    for uid, et in _events().filter(user_id__in=ids, timestamp__gte=month_ago,
                                    event_type__in=GROUPS['violations']) \
            .values_list('user_id', 'event_type'):
        violations[uid][et] += 1

    joined = dict(User.objects.filter(pk__in=ids).values_list('pk', 'date_joined'))
    rows = []
    for uid in ids:
        reasons = []
        last_active = last[uid]
        if (last_active is None and joined[uid] < now - timedelta(days=RISK_INACTIVE_DAYS)) or \
                (last_active is not None and last_active < now - timedelta(days=RISK_INACTIVE_DAYS)):
            reasons.append('inactive')
        g = grades.get(uid)
        avg = round(g['avg'], 1) if g and g['avg'] is not None else None
        if g and g['n'] >= 2 and avg is not None and avg < RISK_LOW_GRADE:
            reasons.append('low_grade')
        total = watched = 0
        eligible = False
        for cid, created in enrollments.get(uid, []):
            lec = lectures_in.get(cid) or set()
            total += len(lec)
            watched += len(opened[(uid, cid)] & lec)
            eligible |= created < now - timedelta(days=RISK_COMPLETION_GRACE_DAYS) and bool(lec)
        completion = round(watched / total * 100, 1) if total else None
        if eligible and completion is not None and completion < RISK_LOW_COMPLETION:
            reasons.append('low_completion')
        v = violations.get(uid, Counter())
        v_total = sum(v.values())
        if tracking_on and (v_total >= RISK_VIOLATIONS or v.get('download_tool_detected')):
            reasons.append('violations')
        if not reasons:
            continue
        rows.append({
            'user_id': uid, 'reasons': reasons, 'last_active': last_active,
            'days_inactive': (now - last_active).days if last_active else None,
            **({'avg_grade': avg, 'exams': g['n'] if g else 0} if exams_on else {}), 'completion_pct': completion,
            'courses': len(enrollments.get(uid, [])),
            **({'violations': v_total, 'download_attempts': v.get('download_tool_detected', 0)} if tracking_on else {}),
        })
    return rows


class AtRiskReportView(ReportView):
    """Approved students that need a follow-up. ?reason=inactive|low_grade|low_completion|violations
    · ?search= · ?page=. Sorted by severity (number of reasons, download attempts first)."""
    required_any = STUDENT_VIEW + (VIEW_ATTEMPTS,)

    def get(self, request):
        p = request.query_params
        course = int(p['course']) if p.get('course', '').isdigit() else None
        rows = at_risk_rows(course=course, search=p.get('search'))
        reason = p.get('reason')
        summary = Counter(r for row in rows for r in row['reasons'])
        if reason:
            rows = [r for r in rows if reason in r['reasons']]
        rows.sort(key=lambda r: (-(r.get('download_attempts', 0) > 0), -len(r['reasons']),
                                 -(r['days_inactive'] or 0), r.get('avg_grade') if r.get('avg_grade') is not None else 101))

        show_phone = _can(request.user, *STUDENT_VIEW)
        response = _paged(request, rows, self)
        names = _student_names([r['user_id'] for r in response.data['results']])
        for r in response.data['results']:
            info = names.get(r['user_id'], {})
            r['name'] = info.get('user_name') or info.get('phone_number')
            r['phone'] = info.get('phone_number') if show_phone else None
        exams_on = is_feature_enabled('exams')   # the low-grade reason: left out while OFF (no card for it)
        tracking_on = module_on('student_tracking')   # the violations reason: left out while OFF
        reasons = (('inactive',) + (('low_grade',) if exams_on else ()) + ('low_completion',)
                   + (('violations',) if tracking_on else ()))
        response.data['summary'] = {k: summary.get(k, 0) for k in reasons}
        response.data['thresholds'] = {
            'inactive_days': RISK_INACTIVE_DAYS, **({'low_grade': RISK_LOW_GRADE} if exams_on else {}),
            'low_completion': RISK_LOW_COMPLETION, 'completion_grace_days': RISK_COMPLETION_GRACE_DAYS,
            **({'violations': RISK_VIOLATIONS} if tracking_on else {}),
        }
        return response


# ─── Courses ─────────────────────────────────────────────────────────────────
class CoursesReportView(ReportView):
    """Per-course engagement in the period (all courses that have enrollments or activity)."""
    required_any = (VIEW_COURSES,)

    def get(self, request):
        days, since, _prev, now, _course = self.window()
        exams_on = is_feature_enabled('exams')
        tracking_on = module_on('student_tracking')   # watch hours: left out while OFF (§3.1)
        courses = list(Course.objects.all().values('id', 'title', 'is_active'))
        ids = [c['id'] for c in courses]
        reach = tree.reachable_many(ids)
        enrolled = defaultdict(set)
        for uid, cid in Enrollment.objects.filter(user__is_staff=False).values_list('user_id', 'course_id'):
            enrolled[cid].add(uid)
        opened = defaultdict(set)          # (course, user) -> lectures
        active = defaultdict(set)          # course -> users active in period
        started = Counter()
        for uid, cid, lid, first, lastopen in LectureProgress.objects.filter(user__is_staff=False) \
                .values_list('user_id', 'course_id', 'lecture_id', 'first_opened_at', 'last_opened_at'):
            opened[(cid, uid)].add(lid)
            if lastopen >= since:
                active[cid].add(uid)
            if first >= since:
                started[cid] += 1
        grades = {r['course_id']: r for r in _attempts().filter(
            user__is_staff=False, submitted_at__gte=since, course__isnull=False)
            .values('course_id').annotate(avg=Avg(GRADE), n=Count('id'))}
        for uid, cid in _attempts().filter(user__is_staff=False, submitted_at__gte=since,
                                                         course__isnull=False).values_list('user_id', 'course_id'):
            active[cid].add(uid)
        watch = defaultdict(int)
        for r in (_events().filter(event_type__in=WATCH_EVENTS, timestamp__gte=since)
                  .annotate(c=KeyTextTransform('course_id', 'metadata'),
                            d=Cast(KeyTextTransform('duration', 'metadata'), IntegerField()))
                  .filter(d__gt=0, d__lt=6 * 3600).values('c').annotate(s=Sum('d'))):
            if r['c'] and str(r['c']).isdigit():
                watch[int(r['c'])] += r['s']

        rows = []
        for c in courses:
            cid = c['id']
            lectures = reach[cid].lectures
            learners = enrolled[cid]
            completions = [len(opened[(cid, uid)] & lectures) / len(lectures) * 100
                           for uid in learners] if lectures else []
            g = grades.get(cid)
            if not (learners or active[cid] or g):
                continue
            rows.append({
                'course_id': cid, 'title': c['title'], 'is_active': c['is_active'],
                'lectures': len(lectures), 'enrolled': len(learners), 'active_learners': len(active[cid]),
                'avg_completion': round(sum(completions) / len(completions), 1) if completions else None,
                'finished': sum(1 for x in completions if x >= 100),
                'lectures_started': started[cid],
                **({'watch_hours': round(watch[cid] / 3600, 1)} if tracking_on else {}),
                **({'exam_submissions': g['n'] if g else 0,
                    'avg_grade': round(g['avg'], 1) if g and g['avg'] is not None else None} if exams_on else {}),
            })
        rows.sort(key=lambda r: (-r['active_learners'], -r['enrolled'], r['course_id']))  # stable across pages
        return Response(paginate_report_rows(request, {'days': days, 'results': rows}))


class CourseLecturesReportView(ReportView):
    """Lecture-by-lecture funnel for one course, in course order (drop-off)."""
    required_any = (VIEW_COURSES,)

    def get(self, request, course_id):
        days, since, _prev, _now, _course = self.window()
        course = get_object_or_404(Course, pk=course_id)
        ordered = []

        def walk(nodes, path):
            for n in nodes:
                if n['kind'] == 'lecture':
                    ordered.append((n['obj'], ' › '.join(path)))
                elif n['kind'] == 'module':
                    walk(n['children'], path + [n['obj'].title])
        walk(tree.load_tree(course=course), [])

        enrolled = Enrollment.objects.filter(course=course, user__is_staff=False).count()
        stats = {r['lecture_id']: r for r in LectureProgress.objects.filter(course=course, user__is_staff=False)
                 .values('lecture_id').annotate(students=Count('user_id', distinct=True), opens=Sum('open_count'),
                                                recent=Count('id', filter=Q(last_opened_at__gte=since)))}
        completes = Counter()
        watch = defaultdict(int)
        tracking_on = module_on('student_tracking')   # video completions and watch time: left out while OFF
        for r in (_events().filter(event_type__in=WATCH_EVENTS, metadata__course_id=course.pk)
                  .annotate(l=KeyTextTransform('lecture_id', 'metadata'),
                            d=Cast(KeyTextTransform('duration', 'metadata'), IntegerField()))
                  .values('l', 'event_type', 'user_id').annotate(s=Sum('d'))):
            if not (r['l'] and str(r['l']).isdigit()):
                continue
            lid = int(r['l'])
            if r['event_type'] == 'video_complete':
                completes[lid] += 1
            if r['s'] and 0 < r['s'] < 50 * 3600:
                watch[lid] += r['s']
        rows = []
        for i, (lecture, module_path) in enumerate(ordered, 1):
            s = stats.get(lecture.pk, {})
            students = s.get('students', 0)
            rows.append({
                'position': i, 'lecture_id': lecture.pk, 'title': lecture.title, 'module': module_path or None,
                'students': students, 'reach_pct': round(students / enrolled * 100, 1) if enrolled else None,
                'opens': s.get('opens', 0) or 0, 'opened_in_period': s.get('recent', 0),
                **({'completed_video': completes[lecture.pk],
                    'avg_watch_minutes': round(watch[lecture.pk] / students / 60, 1) if students else None}
                   if tracking_on else {}),
            })
        return Response(paginate_report_rows(request, {
            'course_id': course.pk, 'title': course.title, 'enrolled': enrolled, 'days': days, 'results': rows}))


# ─── Exams ───────────────────────────────────────────────────────────────────
class ExamsReportView(ReportView):
    """Per-assessment results in the period + grade distribution + hardest questions."""
    required_any = (VIEW_ATTEMPTS,)

    def get(self, request):
        days, since, _prev, _now, course = self.window()
        p = request.query_params
        attempts = _attempts().filter(user__is_staff=False, submitted_at__gte=since)
        if course:
            attempts = attempts.filter(course_id=course)
        assessment = int(p['assessment']) if p.get('assessment', '').isdigit() else None

        per = list(attempts.values('assessment_id', 'assessment__title', 'assessment__assessment_type').annotate(
            attempts=Count('id'), students=Count('user_id', distinct=True), avg=Avg(GRADE),
            passed=Count('id', filter=Q(score_pct__gte=PASS_PCT, review_status__in=('AUTO', 'PENDING'))
                         | Q(final_pct__gte=PASS_PCT, review_status='REVIEWED')),
            avg_time=Avg('duration_seconds'),
            pending=Count('id', filter=not_erased('user__') & Q(review_status=AssessmentAttempt.REVIEW_PENDING)),
        ).order_by('-attempts', 'assessment_id'))
        results = [{
            'assessment_id': r['assessment_id'], 'title': r['assessment__title'],
            'type': r['assessment__assessment_type'], 'attempts': r['attempts'], 'students': r['students'],
            'avg_grade': round(r['avg'], 1) if r['avg'] is not None else None,
            'pass_rate': round(r['passed'] / r['attempts'] * 100, 1) if r['attempts'] else None,
            'avg_minutes': round((r['avg_time'] or 0) / 60, 1), 'pending': r['pending'],
        } for r in per]

        scoped = attempts.filter(assessment_id=assessment) if assessment else attempts
        buckets = [0] * 10
        for g in scoped.annotate(g=GRADE).values_list('g', flat=True):
            buckets[min(int((g or 0) // 10), 9)] += 1
        distribution = [{'range': f'{i * 10}–{i * 10 + 9 if i < 9 else 100}', 'from': i * 10, 'count': n}
                        for i, n in enumerate(buckets)]

        stats = defaultdict(lambda: {'answered': 0, 'correct': 0, 'earned': Decimal('0'), 'total': Decimal('0'),
                                     'text': '', 'type': ''})
        for a in scoped.select_related('assessment').prefetch_related('answer_reviews').order_by('-submitted_at')[:2000]:
            for r in effective_records(a):
                if r['outcome'] == 'pending':
                    continue
                s = stats[r.get('id')]
                s['answered'] += 1
                s['correct'] += r['outcome'] == 'correct'
                s['earned'] += Decimal(r['marks_awarded'])
                s['total'] += Decimal(r['marks'])
                s['text'] = s['text'] or r.get('text', '')
                s['type'] = s['type'] or r.get('type', '')
        topics = dict(Question.objects.filter(pk__in=[k for k in stats if isinstance(k, int)], topic__isnull=False)
                      .values_list('pk', 'topic__name'))
        hardest = sorted(
            ({'question_id': qid, 'text': s['text'][:300], 'type': s['type'], 'topic': topics.get(qid),
              'answered': s['answered'], 'correct_pct': round(s['correct'] / s['answered'] * 100, 1),
              'score_pct': round(float(s['earned'] / s['total'] * 100), 1) if s['total'] else 0.0}
             for qid, s in stats.items() if s['answered'] >= 3),
            key=lambda x: (x['score_pct'], -x['answered']))[:10]

        totals = attempts.aggregate(n=Count('id'), avg=Avg(GRADE), students=Count('user_id', distinct=True))
        return Response(paginate_report_rows(request, {
            'days': days, 'assessment': assessment, 'pass_mark': PASS_PCT,
            'totals': {'attempts': totals['n'], 'students': totals['students'],
                       'avg_grade': round(totals['avg'], 1) if totals['avg'] is not None else None,
                       'pending': attempts.filter(not_erased('user__'), review_status=AssessmentAttempt.REVIEW_PENDING).count()},
            'results': results, 'distribution': distribution, 'hardest_questions': hardest,
        }))


# ─── Integrity ───────────────────────────────────────────────────────────────
class IntegrityReportView(ReportView):
    """Rule violations: totals by type, per day, and the students with the most (server-paged). A deleted account
    keeps its line (`user_erased`), so the lines add up to the totals."""
    required_any = (VIEW_EVENTS,)

    def get(self, request):
        days, since, _prev, now, _course = self.window()
        types = GROUPS['violations']
        events = BehaviorEvent.objects.filter(event_type__in=types, timestamp__gte=since, user__is_staff=False)
        by_type = {r['event_type']: r['n'] for r in events.values('event_type').annotate(n=Count('id'))}
        dates = [(timezone.localtime(now) - timedelta(days=i)).date() for i in range(days - 1, -1, -1)]
        daily = {d: {'date': str(d), **{t: 0 for t in types}} for d in dates}
        for r in events.annotate(day=TruncDate('timestamp')).values('day', 'event_type').annotate(n=Count('id')):
            if r['day'] in daily:
                daily[r['day']][r['event_type']] = r['n']

        offenders_qs = search_users(events, request.query_params.get('search'))
        per_user = defaultdict(Counter)
        last = {}
        for uid, et, ts in offenders_qs.values_list('user_id', 'event_type', 'timestamp'):
            per_user[uid][et] += 1
            last[uid] = max(last.get(uid, ts), ts)
        rows = [{'user_id': uid, 'total': sum(c.values()), 'by_type': dict(c), 'last_at': last[uid]}
                for uid, c in per_user.items()]
        rows.sort(key=lambda r: (-r['by_type'].get('download_tool_detected', 0), -r['total']))
        response = _paged(request, rows, self)
        names = _student_names([r['user_id'] for r in response.data['results']])
        show_phone = _can(request.user, *STUDENT_VIEW)
        for r in response.data['results']:
            info = names.get(r['user_id'], {})
            r['name'] = info.get('user_name') or info.get('phone_number')
            r['phone'] = info.get('phone_number') if show_phone else None
            r['user_erased'] = info.get('erased_at') is not None   # the figures stay, there is no profile
        response.data.update({'days': days, 'types': list(types), 'by_type': by_type,
                              'daily': [daily[d] for d in dates]})
        return response
