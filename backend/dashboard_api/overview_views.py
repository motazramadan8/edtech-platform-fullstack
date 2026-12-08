"""GET /api/dashboard/overview/ — the staff start page: what needs attention now, today's numbers,
a 14-day trend and a recent-activity feed. Every block is included only when the viewer's role may
see the underlying data (absent key = hidden), like DashboardStatsView.
"""
from datetime import timedelta

from django.contrib.auth import get_user_model
from django.db.models import Count, Sum
from django.db.models.functions import TruncDate
from django.utils import timezone
from rest_framework.response import Response
from rest_framework.views import APIView

from core.permissions import DashboardAccess
from core.feature_entitlements import is_feature_enabled, module_items, module_on
from courses.models import AssessmentAttempt, LectureProgress
from payments.choices import ORDER_STATUS_PAID, ORDER_STATUS_PENDING
from payments.models import Order
from students.models import AdultLearner, GeneralSecondaryStudent, IGStudent
from tracking.models import BehaviorEvent, BehaviorSession
from tracking.naming import GROUPS

from .reports_views import STUDENT_VIEW, _student_names, at_risk_rows

User = get_user_model()
TRACKS = ((GeneralSecondaryStudent, 'SCHOOL'), (IGStudent, 'IG'), (AdultLearner, 'ADULT'))


def _can(user, *perms):
    return user.is_superuser or any(user.has_perm(p) for p in perms)


class OverviewView(APIView):
    permission_classes = [DashboardAccess]

    def get(self, request):
        u = request.user
        now = timezone.now()
        today = timezone.localdate()
        start_today = timezone.make_aware(timezone.datetime.combine(today, timezone.datetime.min.time()))
        see_students = _can(u, *STUDENT_VIEW)
        see_exams = _can(u, 'courses.view_assessmentattempt') and is_feature_enabled('exams')
        attempts = module_items('exams', AssessmentAttempt.objects.all())  # none while exams is OFF
        # Order figures only while the online_sales module is ON (all-modules-behind-flags.md §3.1, §8.1 row 4): the
        # keys are left out and no order is read otherwise.
        see_orders = _can(u, 'payments.view_order') and is_feature_enabled('online_sales')
        see_activity = _can(u, 'tracking.view_behaviorsession')
        # Behaviour figures only while the student_tracking module is ON (all-modules-behind-flags.md §3.1): online
        # now, the trend, violations and their feed entries are left out, and no session or event is read. Active
        # students stay (lecture opens are core), counted without sessions, as they are without exam attempts.
        tracking_on = module_on('student_tracking')
        sessions = module_items('student_tracking', BehaviorSession.objects.all())   # none while OFF
        see_events = _can(u, 'tracking.view_behaviorevent') and tracking_on
        see_courses = _can(u, 'courses.view_course')
        show_phone = see_students
        out = {'attention': {}, 'today': {}, 'feed': []}

        # ── needs attention ──────────────────────────────────────────────
        if see_students:
            pending = []
            for model, track in TRACKS:
                for p in (model.objects.filter(is_approved=False, user__is_active=True, user__is_suspended=False)
                          .order_by('created_at').values('user_id', 'first_name', 'last_name', 'created_at')[:5]):
                    pending.append({'user_id': p['user_id'], 'name': f"{p['first_name']} {p['last_name']}",
                                    'track': track, 'since': p['created_at']})
            count = sum(model.objects.filter(is_approved=False, user__is_active=True, user__is_suspended=False).count()
                        for model, _ in TRACKS)
            out['attention']['pending_students'] = {'count': count,
                                                    'items': sorted(pending, key=lambda x: x['since'])[:5]}
        if see_exams:
            waiting = (attempts.filter(review_status=AssessmentAttempt.REVIEW_PENDING)
                       .select_related('assessment').order_by('submitted_at'))
            items = list(waiting[:5])
            names = _student_names([a.user_id for a in items])
            out['attention']['pending_grading'] = {
                'count': waiting.count(),
                'oldest_days': (now - items[0].submitted_at).days if items else None,
                'items': [{'attempt_id': a.id, 'user_id': a.user_id, 'title': a.assessment.title,
                           'name': (names.get(a.user_id) or {}).get('user_name'), 'since': a.submitted_at}
                          for a in items],
            }
        if see_orders:
            pend = Order.objects.filter(status=ORDER_STATUS_PENDING)
            out['attention']['pending_orders'] = {
                'count': pend.count(), 'amount': float(pend.aggregate(s=Sum('total_amount'))['s'] or 0),
                'with_proof': pend.filter(proof_status=Order.PROOF_SUBMITTED).count(),
                'oldest': pend.order_by('created_at').values_list('created_at', flat=True).first(),
            }
        if see_students or see_exams:
            rows = at_risk_rows()
            rows.sort(key=lambda r: (-(r.get('download_attempts', 0) > 0), -len(r['reasons'])))
            names = _student_names([r['user_id'] for r in rows[:5]])
            out['attention']['at_risk'] = {
                'count': len(rows),
                'items': [{'user_id': r['user_id'], 'reasons': r['reasons'],
                           'name': (names.get(r['user_id']) or {}).get('user_name')} for r in rows[:5]],
            }
        if see_events:
            week = now - timedelta(days=7)
            dl = BehaviorEvent.objects.filter(event_type='download_tool_detected', timestamp__gte=week)
            out['attention']['violations'] = {
                'count': BehaviorEvent.objects.filter(event_type__in=GROUPS['violations'], timestamp__gte=week).count(),
                'download_attempts': dl.count(),
                'students': dl.values('user_id').distinct().count(),
            }

        # ── today ────────────────────────────────────────────────────────
        if see_activity:
            active = set(sessions.filter(started_at__gte=start_today, user__user_type='STUDENT')
                         .values_list('user_id', flat=True))
            active |= set(LectureProgress.objects.filter(last_opened_at__gte=start_today).values_list('user_id', flat=True))
            active |= set(attempts.filter(submitted_at__gte=start_today, user__is_staff=False)
                          .values_list('user_id', flat=True))
            out['today']['active_students'] = len(active)
        if see_activity and tracking_on:
            out['today']['online_now'] = (BehaviorSession.objects.filter(
                ended_at__isnull=True, started_at__gte=now - timedelta(hours=2), user__user_type='STUDENT')
                .values('user_id').distinct().count())
        if see_courses:
            out['today']['lectures_started'] = LectureProgress.objects.filter(first_opened_at__gte=start_today).count()
        if see_exams:
            out['today']['exam_submissions'] = attempts.filter(
                submitted_at__gte=start_today, user__is_staff=False).count()
        if see_students:
            out['today']['new_students'] = User.objects.filter(user_type='STUDENT', date_joined__gte=start_today).count()
        if see_orders:
            month_start = start_today.replace(day=1)
            paid = Order.objects.filter(status=ORDER_STATUS_PAID, paid_at__gte=month_start)
            out['today']['revenue_month'] = float(paid.aggregate(s=Sum('total_amount'))['s'] or 0)
            out['today']['paid_orders_month'] = paid.count()

        # ── 14-day trend (active students) ───────────────────────────────
        if see_activity and tracking_on:
            since = start_today - timedelta(days=14)
            pairs = set(BehaviorSession.objects.filter(started_at__gte=since, user__user_type='STUDENT')
                        .annotate(d=TruncDate('started_at')).values_list('d', 'user_id'))
            pairs |= set(attempts.filter(submitted_at__gte=since, user__is_staff=False)
                         .annotate(d=TruncDate('submitted_at')).values_list('d', 'user_id'))
            per_day = {}
            for d, _ in pairs:
                per_day[d] = per_day.get(d, 0) + 1
            # 14 completed days (today is still in progress — it's in the "Today" strip instead)
            out['trend'] = [{'date': str(today - timedelta(days=i)), 'active_students': per_day.get(today - timedelta(days=i), 0)}
                            for i in range(14, 0, -1)]

        # ── recent activity feed ─────────────────────────────────────────
        feed = []
        if see_exams:
            for a in (attempts.filter(user__is_staff=False).select_related('assessment')
                      .order_by('-submitted_at')[:12]):
                feed.append({'type': 'exam_submitted', 'at': a.submitted_at, 'user_id': a.user_id,
                             'title': a.assessment.title, 'pct': a.score_pct, 'attempt_id': a.id,
                             'pending': a.review_status == AssessmentAttempt.REVIEW_PENDING})
        if see_students:
            for usr in User.objects.filter(user_type='STUDENT').order_by('-date_joined')[:5]:
                feed.append({'type': 'registered', 'at': usr.date_joined, 'user_id': usr.pk})
        if see_orders:
            for o in Order.objects.order_by('-created_at')[:5]:
                feed.append({'type': f'order_{o.status.lower()}', 'at': o.created_at, 'user_id': o.user_id,
                             'amount': float(o.total_amount), 'reference': o.reference})
        if see_events:
            for e in (BehaviorEvent.objects.filter(event_type__in=('download_tool_detected', 'screenshot_attempt',
                                                                   'adblock_detected'))
                      .order_by('-timestamp')[:12]):
                feed.append({'type': e.event_type, 'at': e.timestamp, 'user_id': e.user_id})
        feed.sort(key=lambda x: x['at'], reverse=True)
        feed = feed[:30]  # the page groups repeats (same student + event) before showing ~10 rows
        names = _student_names({f['user_id'] for f in feed})
        for f in feed:
            info = names.get(f['user_id']) or {}
            f['name'] = info.get('user_name') or (info.get('phone_number') if show_phone else None)
        out['feed'] = feed
        return Response(out)
