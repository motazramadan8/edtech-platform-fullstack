from rest_framework import serializers
from rest_framework_simplejwt.serializers import TokenObtainPairSerializer
from .models import User


class CustomTokenObtainPairSerializer(TokenObtainPairSerializer):
    username_field = 'phone_number'

    @classmethod
    def get_token(cls, user):
        token = super().get_token(user)
        token['phone_number'] = user.phone_number
        token['user_type'] = user.user_type
        token['student_type'] = user.student_type
        return token


class UserSerializer(serializers.ModelSerializer):
    is_approved = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = ['id', 'phone_number', 'user_type', 'student_type', 'is_active', 'is_staff', 'is_superuser', 'date_joined', 'is_approved']
        read_only_fields = ['id', 'date_joined']

    def get_is_approved(self, obj):
        if obj.user_type != 'STUDENT':
            return None
        if obj.student_type == 'SCHOOL':
            profile = getattr(obj, 'student_profile', None)
        elif obj.student_type == 'IG':
            profile = getattr(obj, 'ig_student_profile', None)
        elif obj.student_type == 'ADULT':
            profile = getattr(obj, 'adult_learner_profile', None)
        else:
            return None
        if profile:
            return profile.is_approved
        return None
