from django.contrib.auth import get_user_model
from django.db import transaction
from rest_framework import status
from rest_framework.exceptions import AuthenticationFailed, Throttled, ValidationError
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework_simplejwt.authentication import JWTAuthentication
from rest_framework_simplejwt.exceptions import InvalidToken, TokenError
from rest_framework_simplejwt.tokens import RefreshToken
from rest_framework_simplejwt.views import TokenObtainPairView, TokenRefreshView

from . import refresh_cookie
from .erasure import hold_account
from .security_log import log_event
from .serializers import CustomTokenObtainPairSerializer, DeviceTokenRefreshSerializer, UserSerializer
from .throttling import LoginFailureGuard, LoginIPThrottle, PasswordChangeThrottle, TokenRefreshThrottle


def _body_phone(request):
    data = request.data
    return data.get('phone_number', '') if isinstance(data, dict) else ''


class LoginView(TokenObtainPairView):
    permission_classes = [AllowAny]
    serializer_class = CustomTokenObtainPairSerializer
    throttle_classes = [LoginIPThrottle]

    def post(self, request, *args, **kwargs):
        refresh_cookie.check_origin(request)   # cookie mode: the app's own origin, before any password check
        if not isinstance(request.data, dict):
            raise ValidationError({'detail': 'يجب إرسال البيانات ككائن JSON.'})
        phone = request.data.get('phone_number', '')
        if not isinstance(phone, str):
            raise ValidationError({'phone_number': 'رقم الهاتف غير صالح.'})

        guard = LoginFailureGuard(request, phone)
        wait = guard.blocked_for()
        if wait:
            raise Throttled(wait=wait)

        try:
            response = super().post(request, *args, **kwargs)
        except AuthenticationFailed:
            guard.record_failure()
            raise
        if response.status_code == 200:
            guard.record_success()
            from django.contrib.auth import get_user_model
            user = get_user_model().objects.filter(phone_number=guard.phone).first()
            log_event('login_success', request, user=user)
        return refresh_cookie.move_to_cookie(request, response)

    def handle_exception(self, exc):
        response = super().handle_exception(exc)
        event = 'login_throttled' if response.status_code == 429 else 'login_failed'
        log_event(event, self.request, phone=_body_phone(self.request), status=response.status_code)
        if isinstance(exc, Throttled):
            # Exact seconds left so the login pages can show a live countdown (also in Retry-After).
            import math
            wait = max(1, math.ceil(exc.wait or 1))
            minutes = math.ceil(wait / 60)
            response.data = {
                'detail': f'تم إيقاف تسجيل الدخول مؤقتاً بسبب محاولات خاطئة متكررة. حاول مرة أخرى بعد {minutes} دقيقة.',
                'code': 'login_locked',
                'retry_after': wait,
            }
            response['Retry-After'] = str(wait)
        return response


class ThrottledTokenRefreshView(TokenRefreshView):
    serializer_class = DeviceTokenRefreshSerializer
    throttle_classes = [TokenRefreshThrottle]

    def get_serializer(self, *args, **kwargs):
        # Cookie mode (SEC-6): an app that names itself and sends no body token refreshes with its cookie.
        data = kwargs.get('data')
        if not (isinstance(data, dict) and data.get('refresh')):
            token = refresh_cookie.token_from_cookie(self.request)
            if token:
                kwargs['data'] = {**(data if isinstance(data, dict) else {}), 'refresh': token}
        return super().get_serializer(*args, **kwargs)

    def post(self, request, *args, **kwargs):
        refresh_cookie.check_origin(request)
        try:
            response = super().post(request, *args, **kwargs)
        except get_user_model().DoesNotExist:
            # The account is gone (deleted, or another database): simplejwt lets this escape as a 500, which the apps
            # read as "server trouble, keep the session" and ask again for ever. 401 ends the session: sign-in page.
            raise InvalidToken from None
        return refresh_cookie.move_to_cookie(request, response)

    def handle_exception(self, exc):
        response = super().handle_exception(exc)
        if response.status_code == 401:   # expired or revoked: drop the app's cookie with it
            refresh_cookie.clear(self.request, response)
        return response


class MeView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        return Response(UserSerializer(request.user).data)


User = get_user_model()


class _OptionalJWTAuthentication(JWTAuthentication):
    """Like JWTAuthentication, but an expired/invalid access token means "anonymous" instead of 401."""

    def authenticate(self, request):
        try:
            return super().authenticate(request)
        except (InvalidToken, AuthenticationFailed):
            return None


class LogoutView(APIView):
    """Revokes the supplied refresh token (blacklist). Idempotent.

    Works without an access token: possessing a valid refresh token is proof enough to revoke
    it, and the client often has no access token in memory (e.g. after a page reload). When an
    access token *is* sent, the refresh token must belong to the same user.
    """
    permission_classes = [AllowAny]
    authentication_classes = [_OptionalJWTAuthentication]  # no session auth / CSRF; bad access token ≠ 401

    def post(self, request):
        refresh_cookie.check_origin(request)
        # Cookie mode: revoke the app's cookie token too when a body token is also sent (both end with this logout).
        body = request.data.get('refresh') if isinstance(request.data, dict) else None
        candidates = [t for t in (body, refresh_cookie.token_from_cookie(request)) if t]
        owner_id = None
        authed = request.user and request.user.is_authenticated
        for raw in dict.fromkeys(candidates):
            try:
                token = RefreshToken(raw)
                token_owner = token.get('user_id')
                if not authed or str(token_owner) == str(request.user.pk):
                    token.blacklist()
                owner_id = owner_id or token_owner
            except TokenError:
                pass
        user = request.user if request.user and request.user.is_authenticated else (
            User.objects.filter(pk=owner_id).first() if owner_id else None)
        if user is not None:
            log_event('logout', request, user=user)
        return refresh_cookie.clear(request, Response({'detail': 'تم تسجيل الخروج بنجاح'}, status=status.HTTP_200_OK))


# ─── My account ─────────────────────────────────────────────────────────────

# Profile fields shown on "My account", per profile model (documents & system fields never exposed).
PROFILE_FIELDS = {
    'GeneralSecondaryStudent': ['first_name', 'second_name', 'third_name', 'last_name', 'age', 'gender',
                                'nationality', 'governorate', 'academic_grade', 'education_system', 'school_name',
                                'email', 'father_phone', 'mother_phone', 'guardian_occupation',
                                'preferred_contact_day', 'preferred_contact_time'],
    'IGStudent': ['first_name', 'second_name', 'third_name', 'last_name', 'age', 'nationality', 'whatsapp_number'],
    'AdultLearner': ['first_name', 'last_name', 'age', 'gender', 'nationality', 'governorate', 'whatsapp_number',
                     'email', 'occupation', 'current_english_level', 'learning_goal',
                     'preferred_contact_day', 'preferred_contact_time'],
}


def _display(obj, field_name):
    field = obj._meta.get_field(field_name)
    if field.choices:
        return getattr(obj, f'get_{field_name}_display')()
    value = getattr(obj, field_name)
    return '' if value is None else str(value)


class ProfileView(APIView):
    """Read-only profile for the logged-in student or parent (no identity documents)."""
    permission_classes = [IsAuthenticated]

    def get(self, request):
        from accounts.access import student_profile
        user = request.user
        data = {
            'phone_number': user.phone_number,
            'user_type': user.user_type,
            'student_type': user.student_type,
            'date_joined': user.date_joined,
            'full_name': '',
            'is_approved': None,
            'details': [],
            'children': [],
        }
        profile = student_profile(user) if user.user_type == 'STUDENT' else None
        if profile is not None:
            names = [profile.first_name, getattr(profile, 'second_name', ''), getattr(profile, 'third_name', ''),
                     profile.last_name]
            data['full_name'] = ' '.join(n for n in names if n)
            data['is_approved'] = profile.is_approved
            for name in PROFILE_FIELDS.get(type(profile).__name__, []):
                value = _display(profile, name)
                if value:
                    data['details'].append({'key': name, 'label': str(profile._meta.get_field(name).verbose_name),
                                            'value': value})
        if user.user_type == 'PARENT':
            for link in user.child_links.select_related('student'):
                st = link.student
                data['children'].append({'name': f'{st.first_name} {st.last_name}', 'relation': link.get_relation_display(),
                                         'grade': st.get_academic_grade_display(), 'school': st.school_name})
        return Response(data)


class ChangePasswordView(APIView):
    """Change own password. Revokes every other session and returns a fresh token pair."""
    permission_classes = [IsAuthenticated]
    throttle_classes = [PasswordChangeThrottle]

    def post(self, request):
        refresh_cookie.check_origin(request)   # cookie mode: the app's own origin
        from django.contrib.auth.password_validation import validate_password
        from django.core.exceptions import ValidationError as DjangoValidationError

        from core.phone import normalize_phone
        from devices.services import keep_device
        from students.services import revoke_user_tokens

        user = request.user
        data = request.data if isinstance(request.data, dict) else {}
        current = data.get('current_password') or ''
        new = data.get('new_password') or ''
        confirm = data.get('confirm_password') or ''
        if not isinstance(current, str) or not user.check_password(current):
            log_event('password_change_failed', request, user=user)
            raise ValidationError({'current_password': ['كلمة المرور الحالية غير صحيحة.']})
        if not isinstance(new, str) or not new:
            raise ValidationError({'new_password': ['يرجى إدخال كلمة المرور الجديدة.']})
        if new != confirm:
            raise ValidationError({'confirm_password': ['كلمتا المرور غير متطابقتين.']})
        if new == current:
            raise ValidationError({'new_password': ['كلمة المرور الجديدة يجب أن تختلف عن الحالية.']})
        if normalize_phone(new) == user.phone_number:
            raise ValidationError({'new_password': ['لا يمكن استخدام رقم الهاتف ككلمة مرور.']})
        try:
            validate_password(new, user=user)
        except DjangoValidationError as exc:
            raise ValidationError({'new_password': list(exc.messages)})

        user.set_password(new)
        user.must_change_password = False  # the student chose their own after a staff reset
        with transaction.atomic():
            hold_account(user.pk)   # an erased account gets no password back
            user.save(update_fields=['password', 'must_change_password'])
            revoke_user_tokens(user)
        refresh = CustomTokenObtainPairSerializer.get_token(user)  # same claims as a login
        keep_device(request.auth, refresh)
        log_event('password_changed', request, user=user)
        return refresh_cookie.move_to_cookie(request, Response({
            'detail': 'تم تغيير كلمة المرور بنجاح.', 'access': str(refresh.access_token), 'refresh': str(refresh)}))
