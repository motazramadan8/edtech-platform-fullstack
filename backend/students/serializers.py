from django.conf import settings
from django.contrib.auth import get_user_model
from django.contrib.auth.password_validation import validate_password
from rest_framework import serializers

from core.phone import is_valid_phone, normalize_phone
from media_access.validators import validate_image_upload
from settings_app.serializers import (
    ContactTimeSlotSerializer, EducationSystemSerializer, EnglishLevelSerializer,
    GovernorateSerializer, NationalitySerializer,
)
from .models import AdultLearner, GeneralSecondaryStudent, IGStudent
from .services import register_student

User = get_user_model()

LOCAL_NATIONALITY_NAME = getattr(settings, 'LOCAL_NATIONALITY_NAME', 'مصرية')
PHONE_ERROR = 'رقم الهاتف يجب أن يبدأ بـ 01 ويتكون من 11 رقم'
DOC_FIELDS = ('birth_certificate', 'national_id_card', 'residence_permit',
              'original_nationality_doc', 'passport_copy')


def validate_phone_value(value):
    phone = normalize_phone(value)
    if not is_valid_phone(phone):
        raise serializers.ValidationError(PHONE_ERROR)
    return phone


def validate_unregistered_phone(value):
    phone = validate_phone_value(value)
    if User.objects.filter(phone_number=phone).exists():
        # Unavoidable enumeration signal on sign-up; mitigated by the register throttle.
        raise serializers.ValidationError('هذا الرقم مسجل بالفعل. يرجى تسجيل الدخول.')
    return phone


class RegistrationPasswordMixin(serializers.Serializer):
    """Students must choose a password that passes Django's validators.

    The previous behaviour (blank password ⇒ password = phone number) was removed
    for students. It is intentionally kept ONLY for auto-created parent accounts.
    """
    password = serializers.CharField(write_only=True, required=True, trim_whitespace=False)
    confirm_password = serializers.CharField(write_only=True, required=False, allow_blank=True,
                                             trim_whitespace=False)

    def _check_password(self, data, phone):
        password = data.pop('password')
        confirm = data.pop('confirm_password', None)
        if confirm not in (None, '') and confirm != password:
            raise serializers.ValidationError({'confirm_password': 'كلمتا المرور غير متطابقتين'})
        if normalize_phone(password) == phone:
            raise serializers.ValidationError({'password': 'لا يمكن استخدام رقم الهاتف ككلمة مرور'})
        try:
            validate_password(password, user=User(phone_number=phone))
        except Exception as exc:  # django ValidationError
            raise serializers.ValidationError({'password': list(getattr(exc, 'messages', [str(exc)]))})
        self.context['password'] = password
        return data

    def _validate_documents(self, data):
        for field in DOC_FIELDS:
            if data.get(field):
                validate_image_upload(data[field])


class RegistrationResponseSerializer(serializers.Serializer):
    """Minimal response — never echo identity-document URLs back to the client."""
    id = serializers.IntegerField()
    is_approved = serializers.BooleanField()
    created_at = serializers.DateTimeField()


# ─── General Secondary Student ─────────────────────────────────────────────

class GeneralSecondaryStudentRegistrationSerializer(RegistrationPasswordMixin, serializers.ModelSerializer):
    class Meta:
        model = GeneralSecondaryStudent
        exclude = ['user', 'is_approved', 'approved_by', 'approved_at', 'created_at', 'updated_at']
        extra_kwargs = {
            'birth_certificate': {'required': True},
            'national_id_card': {'required': True},
            'personal_phone': {'validators': []},
        }

    def validate_personal_phone(self, value):
        return validate_unregistered_phone(value)

    def validate_father_phone(self, value):
        return validate_phone_value(value)

    def validate_mother_phone(self, value):
        return validate_phone_value(value)

    def validate(self, data):
        data = self._check_password(data, data.get('personal_phone', ''))
        nationality = data.get('nationality')
        is_local = nationality and nationality.name_ar == LOCAL_NATIONALITY_NAME
        if not is_local:
            missing = [f for f in ('residence_permit', 'original_nationality_doc', 'passport_copy') if not data.get(f)]
            if missing:
                raise serializers.ValidationError({f: 'هذا الحقل مطلوب للطلاب غير المصريين' for f in missing})
        self._validate_documents(data)
        return data

    def create(self, validated_data):
        return register_student(
            profile_model=GeneralSecondaryStudent, phone_field='personal_phone', student_type='SCHOOL',
            validated_data=validated_data, password=self.context['password'],
        )


class GeneralSecondaryStudentSerializer(serializers.ModelSerializer):
    nationality = NationalitySerializer(read_only=True)
    governorate = GovernorateSerializer(read_only=True)
    education_system = EducationSystemSerializer(read_only=True)
    preferred_contact_time = ContactTimeSlotSerializer(read_only=True)
    full_name = serializers.CharField(read_only=True)

    class Meta:
        model = GeneralSecondaryStudent
        exclude = DOC_FIELDS


# ─── IG Student ────────────────────────────────────────────────────────────

class IGStudentRegistrationSerializer(RegistrationPasswordMixin, serializers.ModelSerializer):
    class Meta:
        model = IGStudent
        exclude = ['user', 'is_approved', 'approved_by', 'approved_at', 'created_at']
        extra_kwargs = {
            'birth_certificate': {'required': True},
            'national_id_card': {'required': True},
            'whatsapp_number': {'validators': []},
        }

    def validate_whatsapp_number(self, value):
        return validate_unregistered_phone(value)

    def validate(self, data):
        data = self._check_password(data, data.get('whatsapp_number', ''))
        self._validate_documents(data)
        return data

    def create(self, validated_data):
        return register_student(
            profile_model=IGStudent, phone_field='whatsapp_number', student_type='IG',
            validated_data=validated_data, password=self.context['password'],
        )


class IGStudentSerializer(serializers.ModelSerializer):
    nationality = NationalitySerializer(read_only=True)
    full_name = serializers.CharField(read_only=True)

    class Meta:
        model = IGStudent
        exclude = ('birth_certificate', 'national_id_card')


# ─── Adult Learner ─────────────────────────────────────────────────────────

class AdultLearnerRegistrationSerializer(RegistrationPasswordMixin, serializers.ModelSerializer):
    class Meta:
        model = AdultLearner
        exclude = ['user', 'is_approved', 'approved_by', 'approved_at', 'created_at', 'updated_at']
        extra_kwargs = {'phone_number': {'validators': []}}

    def validate_phone_number(self, value):
        return validate_unregistered_phone(value)

    def validate_whatsapp_number(self, value):
        return validate_phone_value(value) if value else value

    def validate_age(self, value):
        if value < 18:
            raise serializers.ValidationError('يجب أن يكون عمر المتعلم البالغ 18 سنة أو أكثر')
        return value

    def validate(self, data):
        return self._check_password(data, data.get('phone_number', ''))

    def create(self, validated_data):
        return register_student(
            profile_model=AdultLearner, phone_field='phone_number', student_type='ADULT',
            validated_data=validated_data, password=self.context['password'],
        )


class AdultLearnerSerializer(serializers.ModelSerializer):
    nationality = NationalitySerializer(read_only=True)
    governorate = GovernorateSerializer(read_only=True)
    preferred_contact_time = ContactTimeSlotSerializer(read_only=True)
    current_english_level = EnglishLevelSerializer(read_only=True)

    class Meta:
        model = AdultLearner
        fields = '__all__'
