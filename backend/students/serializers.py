import re
from django.contrib.auth import get_user_model
from django.utils.timezone import now
from rest_framework import serializers
from settings_app.serializers import (
    NationalitySerializer, GovernorateSerializer,
    EducationSystemSerializer, ContactTimeSlotSerializer, EnglishLevelSerializer,
)
from .models import GeneralSecondaryStudent, IGStudent, AdultLearner

User = get_user_model()

EGYPTIAN_NATIONALITY_NAME = 'مصرية'


def validate_egyptian_phone(value):
    if not re.match(r'^01[0-9]{9}$', value):
        raise serializers.ValidationError('رقم الهاتف يجب أن يبدأ بـ 01 ويتكون من 11 رقم')
    return value


# ─── General Secondary Student ─────────────────────────────────────────────

class GeneralSecondaryStudentRegistrationSerializer(serializers.ModelSerializer):
    confirm_password = serializers.CharField(write_only=True)

    class Meta:
        model = GeneralSecondaryStudent
        exclude = ['user', 'is_approved', 'approved_by', 'approved_at', 'created_at', 'updated_at']
        extra_kwargs = {
            'birth_certificate': {'required': True},
            'national_id_card': {'required': True},
        }

    def validate_personal_phone(self, value):
        return validate_egyptian_phone(value)

    def validate_father_phone(self, value):
        return validate_egyptian_phone(value)

    def validate_mother_phone(self, value):
        return validate_egyptian_phone(value)

    def validate(self, data):
        # confirm_password is not a model field, just used for frontend consistency
        data.pop('confirm_password', None)

        nationality = data.get('nationality')
        is_egyptian = nationality and nationality.name_ar == EGYPTIAN_NATIONALITY_NAME

        if not is_egyptian:
            missing = []
            if not data.get('residence_permit'):
                missing.append('residence_permit')
            if not data.get('original_nationality_doc'):
                missing.append('original_nationality_doc')
            if not data.get('passport_copy'):
                missing.append('passport_copy')
            if missing:
                raise serializers.ValidationError({
                    field: 'هذا الحقل مطلوب للطلاب غير المصريين' for field in missing
                })
        return data

    def create(self, validated_data):
        from django.contrib.auth import get_user_model
        User = get_user_model()
        phone = validated_data['personal_phone']
        user, created = User.objects.get_or_create(
            phone_number=phone,
            defaults={'user_type': 'STUDENT', 'student_type': 'SCHOOL', 'is_active': True}
        )
        if created:
            user.set_password(phone)
            user.save()
        student = GeneralSecondaryStudent.objects.create(user=user, **validated_data)
        return student


class GeneralSecondaryStudentSerializer(serializers.ModelSerializer):
    nationality = NationalitySerializer(read_only=True)
    governorate = GovernorateSerializer(read_only=True)
    education_system = EducationSystemSerializer(read_only=True)
    preferred_contact_time = ContactTimeSlotSerializer(read_only=True)
    full_name = serializers.CharField(read_only=True)

    class Meta:
        model = GeneralSecondaryStudent
        fields = '__all__'


# ─── IG Student ────────────────────────────────────────────────────────────

class IGStudentRegistrationSerializer(serializers.ModelSerializer):
    class Meta:
        model = IGStudent
        exclude = ['user', 'is_approved', 'approved_by', 'approved_at', 'created_at']
        extra_kwargs = {
            'birth_certificate': {'required': True},
            'national_id_card': {'required': True},
        }

    def validate_whatsapp_number(self, value):
        return validate_egyptian_phone(value)

    def create(self, validated_data):
        from django.contrib.auth import get_user_model
        User = get_user_model()
        phone = validated_data['whatsapp_number']
        user, created = User.objects.get_or_create(
            phone_number=phone,
            defaults={'user_type': 'STUDENT', 'student_type': 'IG', 'is_active': True}
        )
        if created:
            user.set_password(phone)
            user.save()
        student = IGStudent.objects.create(user=user, **validated_data)
        return student


class IGStudentSerializer(serializers.ModelSerializer):
    nationality = NationalitySerializer(read_only=True)
    full_name = serializers.CharField(read_only=True)

    class Meta:
        model = IGStudent
        fields = '__all__'


# ─── Adult Learner ─────────────────────────────────────────────────────────

class AdultLearnerRegistrationSerializer(serializers.ModelSerializer):
    confirm_password = serializers.CharField(write_only=True)

    class Meta:
        model = AdultLearner
        exclude = ['user', 'is_approved', 'approved_by', 'approved_at', 'created_at', 'updated_at']

    def validate_phone_number(self, value):
        return validate_egyptian_phone(value)

    def validate_age(self, value):
        if value < 18:
            raise serializers.ValidationError('يجب أن يكون عمر المتعلم البالغ 18 سنة أو أكثر')
        return value

    def validate(self, data):
        data.pop('confirm_password', None)
        return data

    def create(self, validated_data):
        from django.contrib.auth import get_user_model
        User = get_user_model()
        phone = validated_data['phone_number']
        user, created = User.objects.get_or_create(
            phone_number=phone,
            defaults={'user_type': 'STUDENT', 'student_type': 'ADULT', 'is_active': True}
        )
        if created:
            user.set_password(phone)
            user.save()
        learner = AdultLearner.objects.create(user=user, **validated_data)
        return learner


class AdultLearnerSerializer(serializers.ModelSerializer):
    nationality = NationalitySerializer(read_only=True)
    governorate = GovernorateSerializer(read_only=True)
    preferred_contact_time = ContactTimeSlotSerializer(read_only=True)
    current_english_level = EnglishLevelSerializer(read_only=True)

    class Meta:
        model = AdultLearner
        fields = '__all__'
