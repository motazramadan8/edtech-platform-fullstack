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

PHONE_ERROR = 'رقم الهاتف يجب أن يبدأ بـ 01 ويتكون من 11 رقم'
DOC_FIELDS = ('birth_certificate', 'national_id_card', 'residence_permit',
              'original_nationality_doc', 'passport_copy')

# Required identity documents per nationality (school track). Mirrored in
# frontend/src/lib/registerValidation.ts (requiredDocuments).
LOCAL_REQUIRED_DOCS = ('birth_certificate', 'national_id_card')
FOREIGN_REQUIRED_DOCS = ('birth_certificate', 'passport_copy', 'residence_permit', 'original_nationality_doc')
DOC_REQUIRED_MESSAGES = {
    'birth_certificate': 'يرجى رفع صورة شهادة الميلاد',
    'national_id_card': 'يرجى رفع صورة بطاقة الرقم القومي',
    'passport_copy': 'يرجى رفع صورة جواز السفر (مطلوب للطلاب غير المصريين)',
    'residence_permit': 'يرجى رفع صورة تصريح الإقامة (مطلوب للطلاب غير المصريين)',
    'original_nationality_doc': 'يرجى رفع وثيقة الجنسية الأصلية (مطلوبة للطلاب غير المصريين)',
}
DUPLICATE_PHONE_MESSAGES = {
    'father_phone': 'رقم هاتف الأب لا يمكن أن يكون نفس رقم هاتف الطالب',
    'mother_phone_student': 'رقم هاتف الأم لا يمكن أن يكون نفس رقم هاتف الطالب',
    'mother_phone_father': 'رقم هاتف الأم لا يمكن أن يكون نفس رقم هاتف الأب',
}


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


ACCEPT_TERMS_ERROR = 'يجب الموافقة على الشروط والأحكام وسياسة الخصوصية لإتمام التسجيل'


class RegistrationPasswordMixin(serializers.Serializer):
    """Students must choose a password that passes Django's validators, and accept the terms and privacy policy.

    The previous behaviour (blank password ⇒ password = phone number) was removed
    for students. It is intentionally kept ONLY for auto-created parent accounts.
    """
    password = serializers.CharField(write_only=True, required=True, trim_whitespace=False)
    confirm_password = serializers.CharField(write_only=True, required=False, allow_blank=True,
                                             trim_whitespace=False)
    # Required and must be true; register_student() records the time (User.accepted_terms_at).
    accept_terms = serializers.BooleanField(write_only=True, required=True,
                                            error_messages={'required': ACCEPT_TERMS_ERROR})

    def to_internal_value(self, data):
        # Strict: only JSON true or the multipart string "true" count (DRF's BooleanField would also take 1, "on", "yes").
        raw = data.get('accept_terms') if hasattr(data, 'get') else None
        if raw is not None and raw is not True and raw != 'true':
            raise serializers.ValidationError({'accept_terms': [ACCEPT_TERMS_ERROR]})
        return super().to_internal_value(data)

    def validate_accept_terms(self, value):
        if value is not True:
            raise serializers.ValidationError(ACCEPT_TERMS_ERROR)
        return value

    def _check_password(self, data, phone):
        data.pop('accept_terms', None)  # validated above; not a profile field (every track's validate() calls this)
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
        # Document requirements depend on nationality — enforced in validate().
        extra_kwargs = {
            'birth_certificate': {'required': False},
            'national_id_card': {'required': False},
            'personal_phone': {'validators': []},
        }

    def validate_personal_phone(self, value):
        return validate_unregistered_phone(value)

    def validate_father_phone(self, value):
        return validate_phone_value(value)

    def validate_mother_phone(self, value):
        return validate_phone_value(value)

    def _check_distinct_phones(self, data):
        """Student, father and mother must each use a different phone number (compared normalized)."""
        student, father, mother = (data.get(f) for f in ('personal_phone', 'father_phone', 'mother_phone'))
        errors = {}
        if father and father == student:
            errors['father_phone'] = DUPLICATE_PHONE_MESSAGES['father_phone']
        if mother and mother == student:
            errors['mother_phone'] = DUPLICATE_PHONE_MESSAGES['mother_phone_student']
        elif mother and mother == father:
            errors['mother_phone'] = DUPLICATE_PHONE_MESSAGES['mother_phone_father']
        if errors:
            raise serializers.ValidationError(errors)

    def validate(self, data):
        self._check_distinct_phones(data)
        data = self._check_password(data, data.get('personal_phone', ''))
        nationality = data.get('nationality')
        required = LOCAL_REQUIRED_DOCS if nationality and nationality.is_local else FOREIGN_REQUIRED_DOCS
        missing = {f: DOC_REQUIRED_MESSAGES[f] for f in required if not data.get(f)}
        if missing:
            raise serializers.ValidationError(missing)
        # Never store documents that do not apply to the chosen nationality.
        for field in set(DOC_FIELDS) - set(required):
            data.pop(field, None)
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
