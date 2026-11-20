from rest_framework import status
from rest_framework.exceptions import AuthenticationFailed, Throttled, ValidationError
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework_simplejwt.exceptions import TokenError
from rest_framework_simplejwt.tokens import RefreshToken
from rest_framework_simplejwt.views import TokenObtainPairView, TokenRefreshView

from .security_log import log_event
from .serializers import CustomTokenObtainPairSerializer, UserSerializer
from .throttling import LoginFailureGuard, LoginIPThrottle, TokenRefreshThrottle


def _body_phone(request):
    data = request.data
    return data.get('phone_number', '') if isinstance(data, dict) else ''


class LoginView(TokenObtainPairView):
    permission_classes = [AllowAny]
    serializer_class = CustomTokenObtainPairSerializer
    throttle_classes = [LoginIPThrottle]

    def post(self, request, *args, **kwargs):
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
        return response

    def handle_exception(self, exc):
        response = super().handle_exception(exc)
        event = 'login_throttled' if response.status_code == 429 else 'login_failed'
        log_event(event, self.request, phone=_body_phone(self.request), status=response.status_code)
        return response


class ThrottledTokenRefreshView(TokenRefreshView):
    throttle_classes = [TokenRefreshThrottle]


class MeView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        return Response(UserSerializer(request.user).data)


class LogoutView(APIView):
    """Revokes the supplied refresh token (blacklist). Idempotent."""
    permission_classes = [IsAuthenticated]

    def post(self, request):
        refresh_token = request.data.get('refresh')
        if refresh_token:
            try:
                token = RefreshToken(refresh_token)
                if str(token.get('user_id')) == str(request.user.pk):
                    token.blacklist()
            except TokenError:
                pass
        log_event('logout', request, user=request.user)
        return Response({'detail': 'تم تسجيل الخروج بنجاح'}, status=status.HTTP_200_OK)
