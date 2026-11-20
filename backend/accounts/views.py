from rest_framework import status
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework_simplejwt.exceptions import TokenError
from rest_framework_simplejwt.tokens import RefreshToken
from rest_framework_simplejwt.views import TokenObtainPairView, TokenRefreshView

from .security_log import log_event
from .serializers import CustomTokenObtainPairSerializer, UserSerializer
from .throttling import LoginIPThrottle, LoginPhoneThrottle, TokenRefreshThrottle


class LoginView(TokenObtainPairView):
    permission_classes = [AllowAny]
    serializer_class = CustomTokenObtainPairSerializer
    throttle_classes = [LoginIPThrottle, LoginPhoneThrottle]

    def post(self, request, *args, **kwargs):
        phone = request.data.get('phone_number', '')
        response = super().post(request, *args, **kwargs)
        if response.status_code == 200:
            from django.contrib.auth import get_user_model
            from core.phone import normalize_phone
            user = get_user_model().objects.filter(phone_number=normalize_phone(phone)).first()
            log_event('login_success', request, user=user)
        return response

    def handle_exception(self, exc):
        response = super().handle_exception(exc)
        event = 'login_throttled' if response.status_code == 429 else 'login_failed'
        log_event(event, self.request, phone=self.request.data.get('phone_number', ''),
                  status=response.status_code)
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
