"""Speaking endpoints. Every view puts the signed feature `ai_speaking` FIRST (404 while it is off)."""
import logging
import re
from decimal import Decimal

from django.db.models import Q
from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from rest_framework import status
from rest_framework.exceptions import NotFound, PermissionDenied
from rest_framework.permissions import SAFE_METHODS, BasePermission
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.access import IsApprovedStudentOrStaff, student_profile
from accounts.erasure import not_erased
from core.feature_entitlements import requires_feature
from core.permissions import NO_ROLE_DENIAL, has_dashboard_access, is_content_staff
from courses import locks, tree
from courses.assessment_rules import start_refusal
from courses.grading import sitting_to_record_in
from courses.models import Assessment, Course
from payments.access import HasCourseAccess, access_denied, has_course_access

from . import client as reviewer
from . import services
from .models import POLICY_CHOICES, SpeakingAttempt, SpeakingSettings

logger = logging.getLogger(__name__)
FeatureOn = requires_feature('ai_speaking')
NOT_CONFIGURED = {'code': 'not_configured', 'detail': 'خدمة مراجعة النطق غير مفعّلة على هذه المنصة.'}
UNAVAILABLE = {'code': 'service_unavailable', 'detail': 'خدمة مراجعة النطق غير متاحة الآن، حاول بعد قليل.'}


def _client_or_none():
    return reviewer.get_client()


def _unconfigured():
    return Response(NOT_CONFIGURED, status=status.HTTP_503_SERVICE_UNAVAILABLE)


def _unavailable():
    return Response(UNAVAILABLE, status=status.HTTP_503_SERVICE_UNAVAILABLE)


def _error(exc):
    return Response({'code': exc.code, 'detail': exc.message, **exc.extra}, status=exc.status)


# ── student ──────────────────────────────────────────────────────────────────
class _StudentRecording(APIView):
    """Course access + the exam's own guards (visible in the course, not locked, rules still open)."""

    def get_permissions(self):
        return [FeatureOn(), IsApprovedStudentOrStaff(), HasCourseAccess()]

    def setup_exam(self, request, course_pk, pk, question_pk):
        user = request.user
        if user.user_type != 'STUDENT' or user.is_staff:
            raise PermissionDenied('التسجيل متاح للطلاب فقط.')
        course = get_object_or_404(Course, pk=course_pk)
        if not has_course_access(user, course):
            raise access_denied(user, course.pk, 'يجب شراء هذا الكورس لتقديم هذا الاختبار.')
        if not tree.course_contains(course.pk, 'assessment', pk, active_only=True):
            raise NotFound('الاختبار غير موجود.')
        locks.ensure_open(user, course.pk, 'assessment', pk)
        assessment = get_object_or_404(Assessment, pk=pk, is_active=True)
        link = services.speaking_link(assessment, question_pk)
        if link is None:
            raise NotFound('السؤال غير موجود.')
        return course, assessment, link


class RecordingsView(_StudentRecording):
    """GET .../assessments/<a>/speaking/<q>/recordings/ -> my recordings of this question;
    POST (multipart: audio, optional take_id and attempt_no; WAV 16 kHz mono, <= 2 MiB) -> a new recording."""

    def get(self, request, course_pk, pk, question_pk):
        course, assessment, link = self.setup_exam(request, course_pk, pk, question_pk)
        config = link.question.speaking_config
        rows = list(SpeakingAttempt.objects.filter(user=request.user, assessment=assessment, question_id=question_pk))
        for sa in rows:
            services.refresh(sa)
        left = services.attempts_left(request.user, assessment, question_pk, config)
        return Response({'attempts_left': left, 'max_attempts': config.max_attempts,
                         'max_recording_seconds': config.max_recording_seconds,
                         'results': [services.recording_payload(sa, config, request=request) for sa in rows]})

    def post(self, request, course_pk, pk, question_pk):
        course, assessment, link = self.setup_exam(request, course_pk, pk, question_pk)
        client = _client_or_none()
        if client is None:
            return _unconfigured()
        if start_refusal(request.user, assessment, course) is not None:
            return Response({'code': 'exam_closed', 'detail': 'هذا الاختبار غير متاح للتسجيل الآن.'},
                            status=status.HTTP_403_FORBIDDEN)
        if services.sitting_over(request.user, assessment, course):
            return Response({'code': 'exam_submitted', 'detail': 'سلّمت الاختبار بالفعل، ابدأه من جديد لتسجيل إجابة.'},
                            status=status.HTTP_403_FORBIDDEN)
        if not sitting_to_record_in(request.user, assessment, course):
            return Response({'code': 'start_required', 'detail': 'لم يبدأ الاختبار بعد. حاول مرة أخرى.'},
                            status=status.HTTP_403_FORBIDDEN)
        upload = request.FILES.get('audio')
        if upload is None:
            return Response({'code': 'audio_required', 'detail': 'ملف التسجيل مطلوب.'}, status=400)
        attempt_no = _int_or_none(request.data.get('attempt_no'))
        take_id = str(request.data.get('take_id') or '')
        if not re.fullmatch(r'[A-Za-z0-9-]{0,64}', take_id):
            return Response({'code': 'bad_take_id', 'detail': 'معرّف التسجيل غير صالح.'}, status=400)
        try:
            sa, created = services.submit_recording(user=request.user, course=course, assessment=assessment,
                                                    link=link, upload=upload, client=client, attempt_no=attempt_no,
                                                    take_id=take_id)
        except services.SpeakingError as exc:
            return _error(exc)
        config = link.question.speaking_config
        left = services.attempts_left(request.user, assessment, question_pk, config)
        return Response(services.recording_payload(sa, config, attempts_left_=left, request=request),
                        status=status.HTTP_201_CREATED if created else status.HTTP_200_OK)


class RecordingDetailView(_StudentRecording):
    """GET .../recordings/<id>/ -> status; the result when ready (asks the service when still pending)."""

    def get(self, request, course_pk, pk, question_pk, recording_pk):
        course, assessment, link = self.setup_exam(request, course_pk, pk, question_pk)
        sa = get_object_or_404(SpeakingAttempt, pk=recording_pk, user=request.user, assessment=assessment,
                               question_id=question_pk)
        services.refresh(sa)
        config = link.question.speaking_config
        return Response(services.recording_payload(
            sa, config, attempts_left_=services.attempts_left(request.user, assessment, question_pk, config), request=request))


class MyUsageView(APIView):
    """GET /api/students/me/speaking-usage/ -> {used_minutes, remaining_minutes, allowance_minutes, resets_on}."""

    def get_permissions(self):
        return [FeatureOn(), IsApprovedStudentOrStaff()]

    def get(self, request):
        if request.user.is_staff or not SpeakingSettings.load().show_usage_page:
            raise NotFound()
        client = _client_or_none()
        if client is None:
            return _unconfigured()
        try:
            return Response({**services.usage_payload(request.user, client),
                             'recent_recordings': services.recent_recordings(request.user)})
        except reviewer.ReviewerError:
            return _unavailable()


def _int_or_none(value):
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


# ── staff ────────────────────────────────────────────────────────────────────
class SpeakingStaffPermission(BasePermission):
    """Dashboard access; reads need courses.view_course, writes courses.change_course (no new role or permission)."""
    message = 'ليس لديك صلاحية لتنفيذ هذا الإجراء.'

    def has_permission(self, request, view):
        user = request.user
        if not has_dashboard_access(user):
            self.message = NO_ROLE_DENIAL
            return False
        if user.is_superuser:
            return True
        return user.has_perm('courses.view_course' if request.method in SAFE_METHODS else 'courses.change_course')


class _Staff(APIView):
    def get_permissions(self):
        return [FeatureOn(), SpeakingStaffPermission()]


def _settings_payload(row):
    return {'default_student_minutes': row.default_student_minutes, 'show_usage_page': row.show_usage_page,
            'out_of_minutes_policy': row.out_of_minutes_policy}


def _sync_allowance(minutes):
    """Tell the service the new default allowance (it owns quotas). False while it cannot (not configured, down, or
    the endpoint is not shipped yet): the value is then only the LMS's display copy."""
    client = _client_or_none()
    if client is None:
        return False
    try:
        client.set_default_allowance(minutes)
        return True
    except reviewer.ReviewerError:
        return False


class SettingsView(_Staff):
    """GET/PUT /api/dashboard/speaking/settings/"""

    def get(self, request):
        return Response(_settings_payload(SpeakingSettings.load()))

    def put(self, request):
        row = SpeakingSettings.load()
        errors = {}
        synced = None
        data = request.data
        if 'default_student_minutes' in data:
            minutes = _int_or_none(data['default_student_minutes'])
            if minutes is None or not 1 <= minutes <= 10_000:
                errors['default_student_minutes'] = 'يجب أن تكون عددًا من 1 إلى 10000.'
            else:
                changed = minutes != row.default_student_minutes
                row.default_student_minutes = minutes   # a cached display value: the service owns the quota
                if changed:
                    synced = _sync_allowance(minutes)
        if 'show_usage_page' in data:
            if not isinstance(data['show_usage_page'], bool):
                errors['show_usage_page'] = 'قيمة غير صالحة.'
            else:
                row.show_usage_page = data['show_usage_page']
        if 'out_of_minutes_policy' in data:
            if data['out_of_minutes_policy'] not in dict(POLICY_CHOICES):
                errors['out_of_minutes_policy'] = 'قيمة غير صالحة.'
            else:
                row.out_of_minutes_policy = data['out_of_minutes_policy']
        if errors:
            return Response(errors, status=status.HTTP_400_BAD_REQUEST)
        row.save()
        return Response({**_settings_payload(row), 'allowance_synced': synced})


class _NeedsClient(_Staff):
    def client(self):
        return _client_or_none()


class PoolView(_NeedsClient):
    """GET /api/dashboard/speaking/pool/ -> the client's minutes this cycle."""

    def get(self, request):
        client = self.client()
        if client is None:
            return _unconfigured()
        try:
            return Response(services.pool_payload(client))
        except reviewer.ReviewerError:
            return _unavailable()


class StudentsView(_NeedsClient):
    """GET /api/dashboard/speaking/students/?search=&page= -> students who recorded (or match the search) with
    their used minutes and limit. One bulk service call per page (page size 20), last known values as the fallback."""

    def get(self, request):
        client = self.client()
        if client is None:
            return _unconfigured()
        from accounts.models import User
        from dashboard_api.academic_views import _display_name
        search = (request.query_params.get('search') or '').strip()
        users = User.objects.filter(not_erased(), user_type='STUDENT', is_staff=False)
        if search:
            users = users.filter(Q(phone_number__icontains=search) | Q(full_name__icontains=search)
                                 | Q(student_profile__first_name__icontains=search)
                                 | Q(student_profile__last_name__icontains=search)
                                 | Q(ig_student_profile__first_name__icontains=search)
                                 | Q(ig_student_profile__last_name__icontains=search)
                                 | Q(adult_learner_profile__first_name__icontains=search)
                                 | Q(adult_learner_profile__last_name__icontains=search)).distinct()
        else:
            users = users.filter(speaking_attempts__isnull=False).distinct()
        page = max(1, _int_or_none(request.query_params.get('page')) or 1)
        total = users.count()
        page_users = list(users.order_by('id')[(page - 1) * 20: page * 20])
        refs = [services.student_ref(u) for u in page_users]
        try:   # ONE bulk call; never a call per row
            standings = client.students_quota(refs) if refs else {}
            for ref, st in (standings or {}).items():
                services.remember_standing(ref, st)
        except reviewer.ReviewerError:   # not shipped yet or down: the last known values (the page still loads)
            standings = {}
        rows = []
        for user, ref in zip(page_users, refs):
            st = (standings or {}).get(ref) or services.recall_standing(ref) or {}
            rows.append({'user_id': user.pk, 'name': _display_name(user, student_profile(user)),
                         'used_minutes': services._minutes(st.get('student_used_ms')),
                         'limit_minutes': services._minutes(st.get('student_limit_ms')),
                         'remaining_minutes': services._minutes(st.get('student_remaining_ms'))})
        return Response({'count': total, 'page': page, 'total_pages': max(1, -(-total // 20)), 'results': rows})


class StudentLimitView(_NeedsClient):
    """PUT /api/dashboard/speaking/students/<user_id>/limit/ {minutes}"""

    def put(self, request, user_id):
        client = self.client()
        if client is None:
            return _unconfigured()
        from accounts.models import User
        user = get_object_or_404(User, not_erased(), pk=user_id, user_type='STUDENT', is_staff=False)
        minutes = _int_or_none(request.data.get('minutes'))
        if minutes is None or not 1 <= minutes <= 100_000:
            return Response({'minutes': 'يجب أن تكون عددًا من 1 إلى 100000.'}, status=400)
        try:
            st = client.set_student_limit(services.student_ref(user), minutes)
        except reviewer.ReviewerError:
            return _unavailable()
        return Response({'user_id': user.pk, 'limit_minutes': services._minutes(st.get('student_limit_ms')),
                         'used_minutes': services._minutes(st.get('student_used_ms'))})


PACKS = (1000, 5000)   # the standard sizes, shown while the service has no packs for this academy
EXTRA_KEY = re.compile(r'[A-Za-z0-9_-]{8,64}')


def offered_packs(client):
    """[{id, minutes, price_usd}] in the service's order. It has no packs for this academy yet (an empty list, or an older
    service without the call): the standard sizes without a price, so that running out of minutes is never a dead end."""
    try:
        data = client.packs()
    except reviewer.NotAvailable:
        data = None
    data = data if isinstance(data, dict) else {}
    rows = []
    for p in data.get('packs') or []:
        minutes, price = p.get('minutes'), p.get('price_minor')
        if type(minutes) is not int or minutes <= 0:
            continue
        # an exact decimal string ("12.50"), never a float: it is also compared with what the person saw
        usd = f'{Decimal(price) / 100:.2f}' if data.get('currency') == 'USD' and type(price) is int else None
        rows.append({'id': p.get('id'), 'minutes': minutes, 'price_usd': usd})
    return rows or [{'id': None, 'minutes': m, 'price_usd': None} for m in PACKS]


class PacksView(_NeedsClient):
    """GET /api/dashboard/speaking/packs/ -> [{id, minutes, price_usd}]: set by Khatwa in the service (control panel)."""

    def get(self, request):
        client = self.client()
        if client is None:
            return _unconfigured()
        try:
            return Response({'results': offered_packs(client)})
        except reviewer.ReviewerError:
            return _unavailable()


class LocalesView(_Staff):
    """GET /api/dashboard/speaking/locales/ -> {default, results: [{code, native_name, label}]}: what the question
    editor's language dropdown offers. Never fails because the service is down: the last good list or a built-in set."""

    def get(self, request):
        from . import locales
        return Response({'default': locales.DEFAULT_LOCALE, 'results': locales.available()})


class ExtraRequestsView(_NeedsClient):
    """GET/POST /api/dashboard/speaking/extra-requests/ {pack_id or minutes, price_usd, note, key}: asks Khatwa for more minutes; nothing is charged."""

    def get(self, request):
        client = self.client()
        if client is None:
            return _unconfigured()
        try:
            return Response({'results': client.extra_requests()})
        except reviewer.ReviewerError:
            return _unavailable()

    def post(self, request):
        client = self.client()
        if client is None:
            return _unconfigured()
        minutes, pack_id = _int_or_none(request.data.get('minutes')), request.data.get('pack_id')
        note = str(request.data.get('note') or '')[:500]
        key = str(request.data.get('key') or '')
        try:
            pack = next((p for p in offered_packs(client)
                         if (p['id'] == pack_id if pack_id else p['minutes'] == minutes)), None)
            if pack is None:
                return Response({'minutes': 'الباقة دي مش متاحة. اختار باقة من القائمة.'}, status=400)
            seen = request.data.get('price_usd')   # what the person was shown; the service stores today's price
            if seen is not None and str(seen) != pack['price_usd']:
                return Response({'price_usd': 'سعر الباقة اتغيّر. راجع السعر الجديد وابعت الطلب تاني.'}, status=400)
            return Response(client.request_extra(pack['minutes'], note, pack_id=pack['id'],
                                                 key=key if EXTRA_KEY.fullmatch(key) else None),
                            status=status.HTTP_201_CREATED)
        except reviewer.ReviewerError:
            return _unavailable()


class CourseEstimateView(_Staff):
    """GET /api/dashboard/speaking/courses/<id>/estimate/ -> "this course uses ≈ X minutes per student"."""

    def get(self, request, course_id):
        from courses.models import AssessmentQuestion
        course = get_object_or_404(Course, pk=course_id)
        ids = tree.reachable(course.pk, active_only=False).assessments
        links = AssessmentQuestion.objects.filter(assessment_id__in=list(ids), question__question_type='SPEAKING',
                                                  question__is_active=True).select_related('question__speaking_config')
        seconds = sum(l.question.speaking_config.max_recording_seconds * l.question.speaking_config.max_attempts
                      for l in links if hasattr(l.question, 'speaking_config'))
        return Response({'questions': len(links), 'minutes_per_student': round(seconds / 60, 1)})


class AudioView(APIView):
    """GET /api/dashboard/speaking/audio/<token>/: the stored recording, proxied from the service. The token is a
    short-lived signed capability issued only inside the staff review payload (an <audio> tag cannot send a
    bearer header); the staff member it was issued to is re-checked (active, may view courses) on every request. Until the service offers the audio call this answers 404 `audio_unavailable`."""
    permission_classes = [FeatureOn]
    authentication_classes = []

    def get(self, request, token):
        pk, staff_id = services.read_audio_token(token)
        # the service still keeps the recording of an erased account (it has no delete call): it is never played again
        sa = SpeakingAttempt.objects.filter(not_erased('user__'), pk=pk).first() if pk else None
        if sa is None or not sa.remote_id:
            raise NotFound()
        # The token alone is the capability (an <audio> tag sends no bearer header, so request.user is anonymous):
        # re-check on the server that the staff member it was issued to is still active staff who may view courses.
        from accounts.models import User
        staff = User.objects.filter(pk=staff_id).first()
        if staff is None or not is_content_staff(staff):
            raise PermissionDenied()
        logger.info('speaking audio played: recording=%s staff=%s', sa.pk, staff_id)
        client = _client_or_none()
        if client is None:
            return _unconfigured()
        try:
            data, ctype = client.audio(sa.remote_id)
        except reviewer.NotAvailable:
            return Response({'code': 'audio_unavailable', 'detail': 'التسجيل غير متاح للتشغيل الآن.'}, status=404)
        except reviewer.ReviewerError:
            return _unavailable()
        if not str(ctype).startswith('audio/'):   # never relay anything else (html, json ...) to the browser
            return _unavailable()
        if len(data) > services.MAX_AUDIO_RESPONSE:   # the service accepts 2 MiB: anything bigger is not ours
            return _unavailable()
        response = HttpResponse(data, content_type=ctype)
        response['Cache-Control'] = 'no-store, private'
        response['X-Content-Type-Options'] = 'nosniff'
        return response
