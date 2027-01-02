from django.db import transaction
from rest_framework import serializers
from rest_framework.exceptions import AuthenticationFailed, PermissionDenied
from rest_framework_simplejwt.serializers import TokenObtainPairSerializer, TokenRefreshSerializer

from core.phone import normalize_phone
from .models import User


class CustomTokenObtainPairSerializer(TokenObtainPairSerializer):
    username_field = 'phone_number'

    def validate(self, attrs):
        from devices import services as devices
        if not devices.enabled():
            return self._sign_in(attrs)
        with transaction.atomic():   # a sign-in refused for its device leaves nothing behind
            data = self._sign_in(attrs)
            if devices.applies_to(self.user):
                refresh = devices.sign_in(self.user, data['refresh'], self.initial_data, self.context.get('request'))
                data.update(refresh=str(refresh), access=str(refresh.access_token))
            return data

    def _sign_in(self, attrs):
        attrs['phone_number'] = normalize_phone(attrs.get('phone_number'))
        try:
            data = super().validate(attrs)
        except AuthenticationFailed:
            # Only reveal the suspension AFTER the password was verified (no account enumeration).
            user = User.objects.filter(phone_number=attrs['phone_number'], is_suspended=True).first()
            if user is not None and user.check_password(attrs.get('password') or ''):
                raise AuthenticationFailed(
                    'تم إيقاف حسابك من قبل الإدارة. يرجى التواصل مع الدعم لمزيد من المعلومات.',
                    code='account_suspended')
            raise
        # Staff accounts exist only to use the dashboard; without a role there is nothing they may do.
        # Checked after the password, so it reveals nothing to someone who doesn't know it.
        from core.permissions import NO_ROLE_DENIAL, has_dashboard_access
        if self.user.is_staff and not has_dashboard_access(self.user):
            raise PermissionDenied(NO_ROLE_DENIAL)
        # Set by a staff password reset: the student app sends the user to the change-password screen.
        data['must_change_password'] = bool(self.user.must_change_password)
        return data

    @classmethod
    def get_token(cls, user):
        token = super().get_token(user)
        token['user_type'] = user.user_type
        token['student_type'] = user.student_type
        return token


class DeviceTokenRefreshSerializer(TokenRefreshSerializer):
    """simplejwt's refresh; with the signed feature `device_limit` a signed-out device is refused (devices/services.py)."""

    def validate(self, attrs):
        from devices import services as devices
        if not devices.enabled():
            return super().validate(attrs)
        with transaction.atomic():
            attrs['refresh'], extra = devices.before_refresh(attrs['refresh'], self.initial_data)
            return {**super().validate(attrs), **extra}


class UserSerializer(serializers.ModelSerializer):
    is_approved = serializers.SerializerMethodField()
    display_name = serializers.SerializerMethodField()
    grade_label = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = ['id', 'phone_number', 'display_name', 'user_type', 'student_type', 'is_active', 'is_staff',
                  'is_superuser', 'date_joined', 'is_approved', 'is_suspended', 'grade_label', 'must_change_password']
        read_only_fields = fields

    def get_display_name(self, obj):
        """Student's name (used in the lecture watermark), else the account name."""
        from accounts.access import display_name
        return display_name(obj)

    def get_grade_label(self, obj):
        """The school student's grade as shown to them (e.g. "الصف الثاني الثانوي"), for the v2 header's identity
        card; '' for other accounts and profiles without a grade."""
        from accounts.access import student_profile
        profile = student_profile(obj) if obj.user_type == 'STUDENT' else None
        if profile is None or not getattr(profile, 'academic_grade', None):
            return ''
        return str(profile.get_academic_grade_display())

    def get_is_approved(self, obj):
        from accounts.access import student_profile
        if obj.user_type != 'STUDENT':
            return None
        profile = student_profile(obj)
        return profile.is_approved if profile else None
