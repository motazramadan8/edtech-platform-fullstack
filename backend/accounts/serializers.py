from rest_framework import serializers
from rest_framework_simplejwt.serializers import TokenObtainPairSerializer

from core.phone import normalize_phone
from .models import User


class CustomTokenObtainPairSerializer(TokenObtainPairSerializer):
    username_field = 'phone_number'

    def validate(self, attrs):
        attrs['phone_number'] = normalize_phone(attrs.get('phone_number'))
        return super().validate(attrs)

    @classmethod
    def get_token(cls, user):
        token = super().get_token(user)
        token['user_type'] = user.user_type
        token['student_type'] = user.student_type
        return token


class UserSerializer(serializers.ModelSerializer):
    is_approved = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = ['id', 'phone_number', 'user_type', 'student_type', 'is_active', 'is_staff',
                  'is_superuser', 'date_joined', 'is_approved']
        read_only_fields = fields

    def get_is_approved(self, obj):
        from accounts.access import student_profile
        if obj.user_type != 'STUDENT':
            return None
        profile = student_profile(obj)
        return profile.is_approved if profile else None
