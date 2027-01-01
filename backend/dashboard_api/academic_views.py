"""Teacher-facing academic endpoints: exam review / grading, the student profile and staff notes.

Permissions (all enforced here, the dashboard UI only hides what the user can't use):
  * exam review — list:  courses.view_assessmentattempt
                  grade: courses.grade_assessmentattempt (Teacher, Administrator)
  * student profile — any of: students.view_* | courses.view_assessmentattempt | students.view_studentnote.
    Each section is only included when the viewer holds that section's permission:
      contact & parents  → students.view_<track model>
      exams & weaknesses → courses.view_assessmentattempt
      activity           → tracking.view_behaviorsession
      notes              → students.view_studentnote
      enrollments        → any profile access (course titles only, no payment data)
  * notes — students.{view,add,change,delete}_studentnote; editing / deleting someone else's note
    additionally needs students.manage_all_studentnotes.
"""
from collections import defaultdict

from django.contrib.auth import get_user_model
from django.db import transaction
from django.db.models import Count, Max, Q
from django.http import Http404
from django.shortcuts import get_object_or_404
from rest_framework import serializers
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import BasePermission
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework.viewsets import ModelViewSet, ReadOnlyModelViewSet

from accounts.access import student_profile
from accounts.erasure import hold_account, not_erased
from accounts.parent_views import learning_analytics
from accounts.throttling import StudentPasswordResetStaffThrottle, StudentPasswordResetTargetThrottle
from core.permissions import NO_ROLE_DENIAL, StaffPermission, has_dashboard_access
from core.feature_entitlements import is_feature_enabled, module_on
from courses.grading import apply_review, attempt_grade, effective_records, summarize
from courses.insights import exam_insights
from courses.models import AssessmentAttempt, AssessmentStart, Question
from payments.models import Enrollment
from project.pagination import OptionalPagination, paginate_rows
from students.models import StudentNote
from students.track_access import can_decide_track, can_reset_password, can_view_track

User = get_user_model()

VIEW_ATTEMPTS = 'courses.view_assessmentattempt'
GRADE_ATTEMPTS = 'courses.grade_assessmentattempt'
VIEW_NOTES = 'students.view_studentnote'
VIEW_ACTIVITY = 'tracking.view_behaviorsession'
MANAGE_ALL_NOTES = 'students.manage_all_studentnotes'
TRACK_VIEW_PERM = {
    'SCHOOL': 'students.view_generalsecondarystudent',
    'IG': 'students.view_igstudent',
    'ADULT': 'students.view_adultlearner',
}
STUDENT_VIEW_PERMS = tuple(TRACK_VIEW_PERM.values())


def _can(user, perm):
    return user.is_superuser or user.has_perm(perm)


def _can_see_contacts(user, track=None):
    if track and track in TRACK_VIEW_PERM:
        return _can(user, TRACK_VIEW_PERM[track])
    return any(_can(user, p) for p in STUDENT_VIEW_PERMS)


def _track_of(profile):
    return {'GeneralSecondaryStudent': 'SCHOOL', 'IGStudent': 'IG', 'AdultLearner': 'ADULT'}.get(
        type(profile).__name__) if profile is not None else None


def _display_name(user, profile=None):
    profile = profile if profile is not None else student_profile(user)
    if profile is not None:
        return f'{profile.first_name} {profile.last_name}'.strip()
    return (getattr(user, 'full_name', '') or '').strip() or user.phone_number


# ─── Exam review ──────────────────────────────────────────────────────────────
class AlwaysPaged(OptionalPagination):
    """Like OptionalPagination, but a missing ?page means page 1 (these lists are never needed whole)."""

    def paginate_queryset(self, queryset, request, view=None):
        paginator = self.django_paginator_class(queryset, self.get_page_size(request))
        self.page = paginator.get_page(request.query_params.get(self.page_query_param, 1))
        self.request = request
        return list(self.page)


class ExamReviewStudentsView(APIView):
    """Students that submitted at least one exam, with how many attempts still need grading.

    ?page=N (server pagination) · ?search= (name / phone) · ?status=pending|reviewed|all
    · ?assessment=<id>. Ordered: students with pending reviews first, then most recent submission.
    """
    permission_classes = [StaffPermission]
    perm_model = AssessmentAttempt

    def get(self, request):
        params = request.query_params
        attempts = Q()
        if params.get('assessment', '').isdigit():
            attempts &= Q(assessment_attempts__assessment_id=int(params['assessment']))
        qs = User.objects.filter(not_erased(), user_type='STUDENT').filter(attempts & Q(assessment_attempts__isnull=False))
        search = (params.get('search') or '').strip()
        if search:
            from core.phone import normalize_phone
            qs = qs.filter(
                Q(phone_number__icontains=normalize_phone(search) or search) | Q(full_name__icontains=search)
                | Q(student_profile__first_name__icontains=search) | Q(student_profile__last_name__icontains=search)
                | Q(ig_student_profile__first_name__icontains=search)
                | Q(ig_student_profile__last_name__icontains=search)
                | Q(adult_learner_profile__first_name__icontains=search)
                | Q(adult_learner_profile__last_name__icontains=search))
        pending_q = Q(assessment_attempts__review_status=AssessmentAttempt.REVIEW_PENDING)
        if params.get('assessment', '').isdigit():
            pending_q &= Q(assessment_attempts__assessment_id=int(params['assessment']))
        qs = (qs.distinct().annotate(
            attempts_count=Count('assessment_attempts', filter=attempts, distinct=True),
            pending_count=Count('assessment_attempts', filter=pending_q, distinct=True),
            last_submitted_at=Max('assessment_attempts__submitted_at', filter=attempts),
        ))
        status_ = params.get('status')
        if status_ == 'pending':
            qs = qs.filter(pending_count__gt=0)
        elif status_ == 'reviewed':
            qs = qs.filter(pending_count=0)
        qs = qs.order_by('-pending_count', '-last_submitted_at', 'id').select_related(
            'student_profile', 'ig_student_profile', 'adult_learner_profile')

        show_phone = _can_see_contacts(request.user)

        def shape(users):
            ids = [u.id for u in users]
            avg = defaultdict(list)
            for row in (AssessmentAttempt.objects.filter(user_id__in=ids)
                        .values('user_id', 'review_status', 'final_pct', 'score_pct')):
                reviewed = row['review_status'] == AssessmentAttempt.REVIEW_REVIEWED and row['final_pct'] is not None
                avg[row['user_id']].append(row['final_pct'] if reviewed else row['score_pct'])
            out = []
            for u in users:
                profile = student_profile(u)
                scores = avg.get(u.id) or []
                out.append({
                    'user_id': u.id, 'name': _display_name(u, profile),
                    'phone': u.phone_number if show_phone else None,
                    'track': _track_of(profile),
                    'grade': profile.get_academic_grade_display() if hasattr(profile, 'get_academic_grade_display') else None,
                    'attempts_count': u.attempts_count, 'pending_count': u.pending_count,
                    'last_submitted_at': u.last_submitted_at,
                    'avg_pct': round(sum(scores) / len(scores), 1) if scores else None,
                })
            return out

        paginator = AlwaysPaged()
        page = paginator.paginate_queryset(qs, request, self)
        return paginator.get_paginated_response(shape(page))


class AttemptListSerializer(serializers.ModelSerializer):
    assessment_title = serializers.CharField(source='assessment.title', read_only=True)
    assessment_type = serializers.CharField(source='assessment.assessment_type', read_only=True)
    course_title = serializers.CharField(source='course.title', read_only=True, default=None)
    reviewed_by_name = serializers.SerializerMethodField()
    grade_pct = serializers.SerializerMethodField()
    pending_count = serializers.SerializerMethodField()
    # SEC-3 §12: the server marked the submission late (after the time limit + grace). Read-only, staff only.
    submitted_late = serializers.SerializerMethodField()
    # Why: 'time' (after the limit) or 'no_start' (handed in with no start on record: the time taken is unknown); null: on time.
    late_reason = serializers.SerializerMethodField()

    class Meta:
        model = AssessmentAttempt
        fields = ['id', 'user', 'assessment', 'assessment_title', 'assessment_type', 'course', 'course_title',
                  'score', 'total_scoreable', 'score_pct', 'marks_awarded', 'gradable_marks', 'total_marks',
                  'final_marks', 'final_pct', 'grade_pct', 'review_status', 'pending_count',
                  'duration_seconds', 'submitted_at', 'reviewed_at', 'reviewed_by_name', 'submitted_late', 'late_reason']

    def get_reviewed_by_name(self, obj):
        u = obj.reviewed_by
        return ((getattr(u, 'full_name', '') or u.phone_number) if u else None)

    def get_submitted_late(self, obj):
        try:
            return bool(obj.start.submitted_late)
        except AssessmentStart.DoesNotExist:   # submitted without a start record (before SEC-3, or no time limit)
            return False

    def get_late_reason(self, obj):
        if not self.get_submitted_late(obj):
            return None
        return 'no_start' if obj.start.made_at_submit else 'time'

    def get_grade_pct(self, obj):
        return attempt_grade(obj)

    def get_pending_count(self, obj):
        if obj.review_status != AssessmentAttempt.REVIEW_PENDING:
            return 0
        return summarize(effective_records(obj))['pending_count']


class ExamReviewAttemptViewSet(ReadOnlyModelViewSet):
    """GET list (?user=&status=PENDING|REVIEWED|AUTO|GRADED&assessment=&page=) · GET detail (answers + teacher reviews)
    · POST {id}/grade/ (teacher marks, comments, overall feedback, optional finalize)."""
    permission_classes = [StaffPermission]
    pagination_class = OptionalPagination
    serializer_class = AttemptListSerializer
    action_permissions = {'grade': GRADE_ATTEMPTS}

    def get_queryset(self):
        qs = (AssessmentAttempt.objects.select_related('assessment', 'course', 'reviewed_by', 'user', 'start')
              .filter(not_erased('user__'))   # nothing left to read or to grade
              .prefetch_related('answer_reviews').order_by('-submitted_at', '-id'))
        params = self.request.query_params
        if params.get('user', '').isdigit():
            qs = qs.filter(user_id=int(params['user']))
        if params.get('assessment', '').isdigit():
            qs = qs.filter(assessment_id=int(params['assessment']))
        if params.get('status') in dict(AssessmentAttempt.REVIEW_STATUS_CHOICES):
            qs = qs.filter(review_status=params['status'])
        elif params.get('status') == 'GRADED':  # graded = no longer waiting: auto-graded or reviewed by a teacher
            qs = qs.exclude(review_status=AssessmentAttempt.REVIEW_PENDING)
        return qs

    def _detail(self, attempt, records=None, summary=None):
        records = records if records is not None else effective_records(attempt)
        summary = summary or summarize(records)
        profile = student_profile(attempt.user)
        data = AttemptListSerializer(attempt).data
        if is_feature_enabled('ai_speaking'):
            from speaking import services as speaking
            records = speaking.enrich_records(attempt, records, staff=True, request=self.request)
        data.update({
            'student': {
                'user_id': attempt.user_id, 'name': _display_name(attempt.user, profile),
                'track': _track_of(profile),
                'phone': attempt.user.phone_number if _can_see_contacts(self.request.user, _track_of(profile)) else None,
            },
            'teacher_feedback': attempt.teacher_feedback,
            'reveal_answers': attempt.assessment.reveal_answers,
            'records': records,
            'summary': summary,
            'can_grade': _can(self.request.user, GRADE_ATTEMPTS),
        })
        return data

    def retrieve(self, request, *args, **kwargs):
        attempt = self.get_object()
        if is_feature_enabled('ai_speaking'):
            from speaking import services as speaking
            speaking.refresh_for_attempt(attempt)   # a result that arrived since the last visit is applied first
            attempt = self.get_queryset().get(pk=attempt.pk)
        return Response(self._detail(attempt))

    @action(detail=True, methods=['post'])
    def grade(self, request, pk=None):
        attempt = self.get_object()
        if attempt.user.is_staff:
            raise ValidationError({'detail': 'لا يمكن تصحيح محاولات حسابات الموظفين.'})
        data = request.data
        ai = is_feature_enabled('ai_speaking')
        decided = isinstance(data, dict) and isinstance(data.get('answers'), list)
        if not ai and decided and any(isinstance(i, dict) and 'speaking_decision' in i for i in data['answers']):
            raise ValidationError({'answers': 'قرار النطق غير متاح: الميزة غير مفعّلة.'})   # never ignored silently
        with transaction.atomic():   # a decision and the review that follows it are saved together
            hold_account(attempt.user_id)   # a comment about a student erased meanwhile is not stored
            if ai and decided:
                from speaking import services as speaking
                # the attempt first, then its recordings: the order in which arriving results lock them (speaking._store)
                AssessmentAttempt.objects.select_for_update().filter(pk=attempt.pk).first()
                answers = speaking.apply_decisions(attempt, data['answers'], by=request.user)   # out-of-minutes decision, else 400
                data = {**data, 'answers': speaking.apply_override(attempt, answers)}   # per-criterion points
                attempt, records, summary = apply_review(attempt, request.user, data)
                if speaking.decision_completes(attempt, request.data['answers'], summary):
                    attempt, records, summary = apply_review(attempt, request.user, {'finalize': True})
            else:
                attempt, records, summary = apply_review(attempt, request.user, data)
        attempt = self.get_queryset().get(pk=attempt.pk)
        return Response(self._detail(attempt, records, summary))


# ─── Student profile ─────────────────────────────────────────────────────────
class StudentProfileAccess(BasePermission):
    message = 'ليس لديك صلاحية لعرض ملف الطالب.'

    def has_permission(self, request, view):
        user = request.user
        if not (user and user.is_authenticated and user.is_active and user.is_staff):
            return False
        if not has_dashboard_access(user):
            self.message = NO_ROLE_DENIAL
            return False
        return any(_can(user, p) for p in STUDENT_VIEW_PERMS + (VIEW_ATTEMPTS, VIEW_NOTES))


def ensure_student_visible(viewer, track):
    """Opening one student by id: the viewer needs THAT student's track view permission (superusers: all).

    Exam reviewers and note keepers (courses.view_assessmentattempt / students.view_studentnote — the
    Teacher and Content Manager roles) reach students of every track through their own duties (the
    exam-review list already names them), so they keep opening any profile; what they see inside it
    stays gated per section. A forbidden track answers 404, exactly like an unknown id, so ids of other
    tracks do not leak."""
    if track is None or viewer.is_superuser or can_view_track(viewer, track):
        return
    if _can(viewer, VIEW_ATTEMPTS) or _can(viewer, VIEW_NOTES):
        return
    raise Http404(f'No {User._meta.object_name} matches the given query.')  # same body as get_object_or_404


def _profile_personal(profile, track, include_contact):
    if profile is None:
        return {}, None
    common = {
        'first_name': profile.first_name, 'last_name': profile.last_name, 'full_name': profile.full_name
        if hasattr(profile, 'full_name') else f'{profile.first_name} {profile.last_name}',
        'age': profile.age,
        'gender': profile.get_gender_display() if hasattr(profile, 'get_gender_display') else None,
        'nationality': profile.nationality.name_ar if profile.nationality_id else None,
        'governorate': profile.governorate.name_ar if getattr(profile, 'governorate_id', None) else None,
        'is_approved': profile.is_approved, 'approved_at': profile.approved_at, 'registered_at': profile.created_at,
    }
    if track == 'SCHOOL':
        common.update({
            'academic_grade': profile.get_academic_grade_display(), 'school_name': profile.school_name,
            'education_system': profile.education_system.name_ar if profile.education_system_id else None,
        })
    elif track == 'ADULT':
        common.update({
            'english_level': profile.current_english_level.name_ar if profile.current_english_level_id else None,
            'learning_goal': profile.learning_goal, 'occupation': profile.occupation,
        })
    if not include_contact:
        return common, None
    contact = {}
    if track == 'SCHOOL':
        contact = {
            'personal_phone': profile.personal_phone, 'father_phone': profile.father_phone,
            'mother_phone': profile.mother_phone, 'email': profile.email,
            'guardian_occupation': profile.guardian_occupation,
            'preferred_contact_day': profile.get_preferred_contact_day_display(),
            'preferred_contact_time': profile.preferred_contact_time.label_ar
            if profile.preferred_contact_time_id else None,
        }
    elif track == 'IG':
        contact = {'whatsapp_number': profile.whatsapp_number}
    elif track == 'ADULT':
        contact = {
            'phone_number': profile.phone_number, 'whatsapp_number': profile.whatsapp_number,
            'email': profile.email, 'preferred_contact_day': profile.get_preferred_contact_day_display(),
            'preferred_contact_time': profile.preferred_contact_time.label_ar
            if profile.preferred_contact_time_id else None,
        }
    return common, contact


class StudentProfileView(APIView):
    """GET /api/dashboard/student-profiles/<user_id>/ — everything about one student, by section."""
    permission_classes = [StudentProfileAccess]

    def get(self, request, user_id):
        student = get_object_or_404(User.objects.select_related(
            'student_profile__nationality', 'student_profile__governorate', 'student_profile__education_system',
            'student_profile__preferred_contact_time', 'ig_student_profile__nationality',
            'adult_learner_profile__nationality', 'adult_learner_profile__governorate',
            'adult_learner_profile__current_english_level', 'adult_learner_profile__preferred_contact_time',
        ), not_erased(), pk=user_id, user_type='STUDENT')
        viewer = request.user
        profile = student_profile(student)
        track = _track_of(profile)
        ensure_student_visible(viewer, track)
        can_contact = _can_see_contacts(viewer, track)
        may_see_attempts = _can(viewer, VIEW_ATTEMPTS)
        # The exams section only while the exams module is ON (all-modules-behind-flags.md §3.1); the permission
        # still opens course progress, which is core.
        can_exams = may_see_attempts and is_feature_enabled('exams')
        may_see_activity = _can(viewer, VIEW_ACTIVITY)
        # The activity section (sessions, attendance, watch time) only while the student_tracking module is ON
        # (all-modules-behind-flags.md §3.1); the permission still opens course progress, which is core.
        tracking_on = module_on('student_tracking')
        can_activity = may_see_activity and tracking_on
        can_notes = _can(viewer, VIEW_NOTES)

        personal, contact = _profile_personal(profile, track, can_contact)
        data = {
            'user_id': student.id,
            'profile_id': profile.id if profile is not None else None,
            'track': track,
            'name': _display_name(student, profile),
            'account': {
                'phone_number': student.phone_number if can_contact else None,
                'is_active': student.is_active, 'is_suspended': student.is_suspended,
                'date_joined': student.date_joined, 'last_login': student.last_login,
            },
            'personal': personal,
            'contact': contact,
            'parents': None,
            'enrollments': [
                {'course_id': e.course_id, 'title': e.course.title, 'source': e.source, 'since': e.created_at,
                 'expires_at': e.expires_at, 'expired': e.is_expired}
                for e in Enrollment.objects.filter(user=student).select_related('course')
            ],
            'status': ('suspended' if student.is_suspended else 'approved' if profile is not None and profile.is_approved
                       else 'rejected' if not student.is_active else 'pending'),
            'suspension_reason': student.suspension_reason if student.is_suspended else '',
            'actions': student_action_permissions(viewer, student, profile, track),
            'permissions': {
                'contact': can_contact, 'exams': can_exams, 'activity': can_activity, 'notes': can_notes,
                'add_note': _can(viewer, 'students.add_studentnote'),
                'grade': _can(viewer, GRADE_ATTEMPTS),
                'manage_all_notes': _can(viewer, MANAGE_ALL_NOTES),
            },
        }
        if can_contact and track == 'SCHOOL':
            data['parents'] = [
                {'relation': link.get_relation_display(), 'phone': link.parent.phone_number,
                 'last_login': link.parent.last_login}
                for link in profile.parent_links.select_related('parent')
            ]

        analytics = (learning_analytics(student, attempts_limit=0) if (may_see_activity or may_see_attempts)
                     else None)
        if analytics is not None:
            # Course progress is academic information: available with exams or activity access. Watch time is
            # tracking data: left out while student_tracking is OFF (learning_analytics leaves it out).
            data['progress'] = {
                'courses': analytics['course_progress'],
                'lectures_watched': analytics['lectures_watched'], 'lectures_total': analytics['lectures_total'],
                **{k: analytics[k] for k in ('total_watch_time_minutes',) if k in analytics},
            }
        if can_activity:
            from tracking.models import BehaviorSession
            sessions = (BehaviorSession.objects.filter(user=student).order_by('-started_at')
                        .values('started_at', 'ended_at', 'page_views', 'total_idle_seconds')[:30])
            data['activity'] = {
                'last_login': analytics['last_login'],
                'total_sessions': analytics['total_sessions'],
                'avg_session_duration_minutes': analytics['avg_session_duration_minutes'],
                'weekly_activity': analytics['weekly_activity'],
                'activity_by_hour': analytics['activity_by_hour'],
                'most_active_hour': analytics['most_active_hour'],
                'active_days_30': self._active_days(student),
                'recent_sessions': [{
                    **s, 'duration_minutes': round((s['ended_at'] - s['started_at']).total_seconds() / 60, 1)
                    if s['ended_at'] else None,
                } for s in sessions],
            }
        if can_exams:
            attempts = list(AssessmentAttempt.objects.filter(user=student)
                            .select_related('assessment', 'course', 'reviewed_by', 'start')
                            .prefetch_related('answer_reviews').order_by('-submitted_at')[:200])
            grades = [attempt_grade(a) for a in attempts]
            data['exams'] = {
                'history': AttemptListSerializer(attempts[:50], many=True).data,
                'total_attempts': len(attempts),
                'pending_reviews': sum(1 for a in attempts if a.review_status == AssessmentAttempt.REVIEW_PENDING),
                'avg_pct': round(sum(grades) / len(grades), 1) if grades else None,
                'best_pct': max(grades) if grades else None,
                'worst_pct': min(grades) if grades else None,
                # oldest → newest, for the trend chart
                'trend': [{'attempt_id': a.id, 'title': a.assessment.title, 'submitted_at': a.submitted_at,
                           'pct': g} for a, g in reversed(list(zip(attempts[:30], grades[:30])))],
                **exam_insights(attempts),
            }
        if data['actions']['grant_course']:
            from courses.models import Course
            enrolled = {e['course_id'] for e in data['enrollments']}
            data['grantable_courses'] = [{'id': c.pk, 'title': c.title, 'price': str(c.price)}
                                         for c in Course.objects.filter(is_active=True).exclude(pk__in=enrolled)]
        if can_notes:
            data['notes_count'] = StudentNote.objects.filter(student=student).count()
            data['note_categories'] = list(_active_note_categories().values('id', 'name_ar', 'name_en'))
        data['overview'] = self._overview(data)
        return Response(data)

    @staticmethod
    def _active_days(student):
        from datetime import timedelta

        from django.db.models.functions import TruncDate
        from django.utils import timezone

        from tracking.models import BehaviorSession
        since = timezone.now() - timedelta(days=30)
        return (BehaviorSession.objects.filter(user=student, started_at__gte=since)
                .annotate(day=TruncDate('started_at')).values('day').distinct().count())

    @staticmethod
    def _overview(data):
        """Headline numbers for the top of the page (only from sections the viewer may see)."""
        progress = data.get('progress') or {}
        exams = data.get('exams') or {}
        activity = data.get('activity') or {}
        lectures_total = progress.get('lectures_total') or 0
        return {
            'courses': len(data['enrollments']),
            'completion_pct': round(progress['lectures_watched'] / lectures_total * 100, 1)
            if lectures_total else None,
            'avg_exam_pct': exams.get('avg_pct'),
            'exams_taken': exams.get('total_attempts'),
            'pending_reviews': exams.get('pending_reviews'),
            'active_days_30': activity.get('active_days_30'),
            'last_login': activity.get('last_login') or data['account']['last_login'],
        }


# ─── Student actions (Student profile → action panel) ────────────────────────
TRACK_CHANGE_PERM = {
    'SCHOOL': 'students.change_generalsecondarystudent',
    'IG': 'students.change_igstudent',
    'ADULT': 'students.change_adultlearner',
}


def student_action_permissions(viewer, student, profile, track):
    """Which actions the viewer may run on this student (the UI shows only these; the server
    re-checks every one)."""
    manage = bool(track) and _can(viewer, TRACK_CHANGE_PERM[track])
    decide = bool(track) and can_decide_track(viewer, track)  # approve / reject: the track's view + change
    pending = profile is not None and not profile.is_approved
    suspended = student.is_suspended
    return {
        'approve': decide and pending and not suspended,
        'reject': decide and pending and student.is_active,
        'suspend': manage and not suspended and not student.is_staff,
        'unsuspend': manage and suspended,
        # students.reset_password on a track the viewer may view + change; never a staff / superuser account
        # (StudentPasswordResetView re-checks all of it).
        'reset_password': (bool(track) and can_reset_password(viewer, track) and not suspended
                           and not (student.is_staff or student.is_superuser)),
        'logout_all': manage,
        'grant_course': _can(viewer, 'payments.add_enrollment'),
        'revoke_course': _can(viewer, 'payments.delete_enrollment'),
    }


class StudentActionView(APIView):
    """POST /api/dashboard/student-profiles/<user_id>/actions/  {"action": ..., ...}

    approve · reject · suspend {reason} · unsuspend · logout_all · grant_course {course} · revoke_course {course}.
    Every action is permission-checked here and written to the security log. A password reset has its own endpoint
    (StudentPasswordResetView: its own permission, rate limits and no-store response); `actions.reset_password`
    in the profile only says whether the viewer may use it.
    """
    permission_classes = [StudentProfileAccess]

    def post(self, request, user_id):
        from accounts.security_log import log_event
        from courses.models import Course
        from students.services import (
            approve_student, reject_student, revoke_user_tokens, suspend_student, unsuspend_student,
        )
        student = get_object_or_404(User, not_erased(), pk=user_id, user_type='STUDENT')
        profile = student_profile(student)
        track = _track_of(profile)
        ensure_student_visible(request.user, track)  # before anything else: no action on an unseen track
        allowed = student_action_permissions(request.user, student, profile, track)
        action = request.data.get('action') if isinstance(request.data, dict) else None
        if action not in allowed or action == 'reset_password':
            raise ValidationError({'action': 'إجراء غير معروف.'})
        if not allowed[action]:
            raise PermissionDenied('لا يمكنك تنفيذ هذا الإجراء على هذا الطالب.')

        result = {'action': action}
        if action == 'approve':
            approve_student(profile, request.user)
        elif action == 'reject':
            reject_student(profile)
        elif action == 'suspend':
            reason = request.data.get('reason', '')
            suspend_student(profile, request.user, reason if isinstance(reason, str) else '')
        elif action == 'unsuspend':
            unsuspend_student(profile, request.user)
        elif action == 'logout_all':
            revoke_user_tokens(student)
            log_event('student_logged_out_everywhere', request, user=student, by=request.user.pk)
        elif action in ('grant_course', 'revoke_course'):
            course_id = request.data.get('course')
            course = get_object_or_404(Course, pk=course_id) if str(course_id).isdigit() else None
            if course is None:
                raise ValidationError({'course': 'اختر كورساً.'})
            if action == 'grant_course':
                held = Enrollment.objects.filter(user=student, course=course).first()
                if (held is None or held.is_expired) and course.access_closed():
                    raise ValidationError({'course': 'انتهى موعد الاشتراك في هذا الكورس. حدّد تاريخ انتهاء جديداً أولاً.'})
                enrollment, created = Enrollment.objects.get_or_create(
                    user=student, course=course, defaults={'source': 'ADMIN'})
                if not created:
                    if not enrollment.is_expired:
                        raise ValidationError({'course': 'الطالب مشترك بالفعل في هذا الكورس.'})
                    if course.access_closed():
                        raise ValidationError({'course': 'انتهى موعد الاشتراك في هذا الكورس. حدّد تاريخ انتهاء جديداً أولاً.'})
                    enrollment.renew(source='ADMIN')    # expired: granting again = a new period from today
                log_event('enrollment_granted', request, user=student, by=request.user.pk, course=course.pk)
            else:
                deleted, _ = Enrollment.objects.filter(user=student, course=course).delete()
                if not deleted:
                    raise ValidationError({'course': 'الطالب غير مشترك في هذا الكورس.'})
                log_event('enrollment_revoked', request, user=student, by=request.user.pk, course=course.pk)
        return Response(result)


class StudentPasswordResetView(APIView):
    """POST /api/dashboard/students/<user_id>/reset-password/  {"generate": true} | {"password": "..."}

    <user_id> is the student's USER id, as on the student profile (student-profiles/<user_id>/), not a profile id.

    * Permission: students.reset_password on a track the staff member may view + change (can_reset_password);
      an unseen track answers 404 like an unknown id. Only student accounts: never staff or superusers.
    * Rate limits, counted only once the staff member is allowed AND the request is valid (a password the validators
      reject uses no reset): per staff member and per student.
    * A typed password goes through Django's validators; a generated one comes from `secrets`.
    * The student must change it at the next login (must_change_password) and every other session ends.
    * Response {"temporary_password": ...} once, with Cache-Control: no-store. The plain password is never logged
      or stored (security log entry: ids and the mode only).
    """
    permission_classes = [StudentProfileAccess]
    throttle_scopes = (StudentPasswordResetStaffThrottle, StudentPasswordResetTargetThrottle)

    def post(self, request, user_id):
        from django.contrib.auth.password_validation import validate_password
        from django.core.exceptions import ValidationError as DjangoValidationError

        from core.phone import normalize_phone
        from students.services import generate_temporary_password, reset_student_password

        student = get_object_or_404(User, not_erased(), pk=user_id, user_type='STUDENT')
        profile = student_profile(student)
        track = _track_of(profile)
        ensure_student_visible(request.user, track)  # before anything else: nothing on an unseen track
        if student.is_staff or student.is_superuser:
            raise PermissionDenied('لا يمكن إعادة تعيين كلمة مرور حساب موظف من هنا.')
        if not track or not can_reset_password(request.user, track):
            raise PermissionDenied('ليس لديك صلاحية إعادة تعيين كلمة مرور هذا الطالب.')
        if student.is_suspended:
            raise PermissionDenied('الحساب موقوف: أعد تفعيله أولاً.')
        data = request.data if isinstance(request.data, dict) else {}
        typed = data.get('password')
        generate = data.get('generate')
        if typed not in (None, '') and generate:
            raise ValidationError({'detail': 'اختر إما كلمة مرور مولّدة أو كلمة مرور مكتوبة، لا الاثنتين.'})
        if typed not in (None, ''):
            if not isinstance(typed, str):
                raise ValidationError({'password': ['كلمة مرور غير صالحة.']})
            if normalize_phone(typed) == student.phone_number:
                raise ValidationError({'password': ['لا يمكن استخدام رقم الهاتف ككلمة مرور.']})
            try:
                validate_password(typed, user=student)
            except DjangoValidationError as exc:
                raise ValidationError({'password': list(exc.messages)}) from None
            password, mode = typed, 'typed'
        elif generate is True:
            password, mode = generate_temporary_password(), 'generated'
        else:
            raise ValidationError({'detail': 'أرسل generate=true أو كلمة مرور.'})

        # Throttled only once the request is valid: a refused permission or a password the validators reject uses
        # none of the staff member's or the student's resets (owner's decision); every actual reset counts.
        for throttle in (cls() for cls in self.throttle_scopes):
            if not throttle.allow_request(request, self):
                self.throttled(request, throttle.wait())
        reset_student_password(student, request.user, password, request=request, mode=mode)
        response = Response({'temporary_password': password})
        response['Cache-Control'] = 'no-store'
        response['Pragma'] = 'no-cache'
        return response


# ─── Staff notes ─────────────────────────────────────────────────────────────
def _active_note_categories():
    from settings_app.models import NoteCategory
    return NoteCategory.objects.filter(is_active=True)


class StudentNoteSerializer(serializers.ModelSerializer):
    author_name = serializers.SerializerMethodField()
    can_edit = serializers.SerializerMethodField()
    category_name_ar = serializers.CharField(source='category.name_ar', read_only=True, default=None)
    category_name_en = serializers.CharField(source='category.name_en', read_only=True, default=None)

    class Meta:
        model = StudentNote
        fields = ['id', 'student', 'category', 'category_name_ar', 'category_name_en', 'body', 'visible_to_family',
                  'author', 'author_name', 'created_at', 'updated_at', 'can_edit']

    def validate_category(self, value):
        # New / changed notes need an active category; an existing note may keep its (now inactive) one.
        if value is not None and not value.is_active and getattr(self.instance, 'category_id', None) != value.pk:
            raise ValidationError('هذا التصنيف غير مفعّل.')
        return value

    def create(self, validated_data):
        if validated_data.get('category') is None:
            validated_data['category'] = _active_note_categories().first()
        return super().create(validated_data)
        read_only_fields = ['author', 'created_at', 'updated_at']

    def get_author_name(self, obj):
        u = obj.author
        return ((getattr(u, 'full_name', '') or u.phone_number) if u else None)

    def get_can_edit(self, obj):
        user = self.context['request'].user
        return obj.author_id == user.id or _can(user, MANAGE_ALL_NOTES)

    def validate_body(self, value):
        value = value.strip()
        if not value:
            raise ValidationError('لا يمكن أن تكون الملاحظة فارغة.')
        if len(value) > 5000:
            raise ValidationError('الملاحظة طويلة جداً (5000 حرف كحد أقصى).')
        return value

    def validate_student(self, value):
        if value.user_type != 'STUDENT' or value.erased_at is not None:
            raise ValidationError('يجب أن يكون المستخدم طالباً.')
        if self.instance is not None and value.pk != self.instance.student_id:
            raise ValidationError('لا يمكن نقل الملاحظة إلى طالب آخر.')
        return value


class StudentNoteViewSet(ModelViewSet):
    """Notes about one student: list requires ?student=<user id>. Server-paged with ?page."""
    serializer_class = StudentNoteSerializer
    permission_classes = [StaffPermission]
    pagination_class = OptionalPagination
    queryset = StudentNote.objects.none()  # model for StaffPermission

    def get_queryset(self):
        qs = StudentNote.objects.select_related('author', 'category').order_by('-created_at', '-id')
        if self.action == 'list':
            student = self.request.query_params.get('student', '')
            if not student.isdigit():
                raise ValidationError({'student': 'مطلوب.'})
            qs = qs.filter(student_id=int(student))
        return qs

    @transaction.atomic
    def perform_create(self, serializer):
        hold_account(serializer.validated_data['student'].pk)
        note = serializer.save(author=self.request.user)
        if note.visible_to_family:
            from notifications.services import note_shared
            note_shared(note)

    def _check_owner(self, note):
        user = self.request.user
        if note.author_id != user.id and not _can(user, MANAGE_ALL_NOTES):
            raise PermissionDenied('يمكنك تعديل أو حذف ملاحظاتك فقط.')

    @transaction.atomic
    def perform_update(self, serializer):
        self._check_owner(serializer.instance)
        hold_account(serializer.instance.student_id)   # erased with the note: saving would bring it back
        was_shared = serializer.instance.visible_to_family
        note = serializer.save()
        from notifications.services import note_shared, withdraw_note
        if note.visible_to_family and not was_shared:
            note_shared(note)
        elif was_shared and not note.visible_to_family:
            withdraw_note(note.pk)  # hidden again: the student's bell no longer shows it

    def perform_destroy(self, instance):
        self._check_owner(instance)
        from notifications.services import withdraw_note
        note_id = instance.pk
        instance.delete()
        withdraw_note(note_id)
