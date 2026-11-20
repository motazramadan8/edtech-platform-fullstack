"""Legacy dashboard serializers (module-centric editor) + students, staff, orders, behavior."""
import secrets

from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group
from django.contrib.auth.password_validation import validate_password
from rest_framework import serializers

from core.phone import is_valid_phone, normalize_phone
from courses.models import CourseModule, Document, Lecture, Question, QuestionChoice, Assessment
from courses.question_types import normalize_question_type
from media_access.signing import public_url, signed_url
from payments.models import Enrollment, Order, OrderItem
from settings_app.models import ContactTimeSlot, EducationSystem, EnglishLevel, Governorate, Nationality
from students.models import GeneralSecondaryStudent
from tracking.models import BehaviorEvent, BehaviorSession
from .library_serializers import LibraryDocumentSerializer, LibraryLectureSerializer

User = get_user_model()


# ─── Settings ──────────────────────────────────────────────────────────────
class NationalitySerializer(serializers.ModelSerializer):
    class Meta:
        model = Nationality
        fields = ['id', 'name_ar', 'name_en', 'is_active', 'order']


class GovernorateSerializer(serializers.ModelSerializer):
    class Meta:
        model = Governorate
        fields = ['id', 'name_ar', 'name_en', 'is_active', 'order']


class EducationSystemSerializer(serializers.ModelSerializer):
    class Meta:
        model = EducationSystem
        fields = ['id', 'name_ar', 'name_en', 'is_active', 'order']


class ContactTimeSlotSerializer(serializers.ModelSerializer):
    class Meta:
        model = ContactTimeSlot
        fields = ['id', 'label_ar', 'label_en', 'is_active', 'order']


class EnglishLevelSerializer(serializers.ModelSerializer):
    class Meta:
        model = EnglishLevel
        fields = ['id', 'name_ar', 'name_en', 'is_active', 'order']


# ─── Staff users ────────────────────────────────────────────────────────────
class StaffUserSerializer(serializers.ModelSerializer):
    password = serializers.CharField(write_only=True, required=False, trim_whitespace=False)
    roles = serializers.SlugRelatedField(source='groups', many=True, slug_field='name',
                                         queryset=Group.objects.all(), required=False)

    class Meta:
        model = User
        fields = ['id', 'phone_number', 'user_type', 'is_staff', 'is_superuser', 'is_active', 'date_joined',
                  'password', 'roles']
        read_only_fields = ['id', 'date_joined', 'is_staff']

    def validate_phone_number(self, value):
        phone = normalize_phone(value)
        if not is_valid_phone(phone):
            raise serializers.ValidationError('رقم هاتف غير صالح.')
        return phone

    def validate_is_superuser(self, value):
        request = self.context.get('request')
        current = self.instance.is_superuser if self.instance else False
        if value != current and not (request and request.user.is_superuser):
            raise serializers.ValidationError('منح صلاحية مدير النظام متاح لمدير النظام فقط.')
        return value

    def validate_password(self, value):
        if value:
            validate_password(value)
        return value

    def create(self, validated_data):
        password = validated_data.pop('password', None) or secrets.token_urlsafe(24)
        groups = validated_data.pop('groups', None)
        validated_data.setdefault('user_type', 'ADMIN')
        user = User(**validated_data)
        user.set_password(password)
        user.save()
        if groups is not None:
            user.groups.set(groups)
        return user

    def update(self, instance, validated_data):
        password = validated_data.pop('password', None)
        groups = validated_data.pop('groups', None)
        for attr, val in validated_data.items():
            setattr(instance, attr, val)
        if password:
            instance.set_password(password)
        instance.save()
        if groups is not None:
            instance.groups.set(groups)
        return instance


# ─── Legacy content serializers ─────────────────────────────────────────────
class DashModuleSerializer(serializers.ModelSerializer):
    children_count = serializers.SerializerMethodField()
    lecture_count = serializers.SerializerMethodField()
    doc_count = serializers.SerializerMethodField()
    assessment_count = serializers.SerializerMethodField()

    class Meta:
        model = CourseModule
        fields = ['id', 'course', 'parent', 'title', 'description', 'image', 'order',
                  'is_active', 'children_count', 'lecture_count', 'doc_count', 'assessment_count']

    def _count(self, obj, kind):
        return obj.child_placements.filter(**{f'{kind}__isnull': False}).count()

    def get_children_count(self, obj):
        return self._count(obj, 'module')

    def get_lecture_count(self, obj):
        return self._count(obj, 'lecture')

    def get_doc_count(self, obj):
        return self._count(obj, 'document')

    def get_assessment_count(self, obj):
        return self._count(obj, 'assessment')

    def to_representation(self, instance):
        data = super().to_representation(instance)
        data['image'] = public_url(instance.image, self.context.get('request'))
        # Report the parent within the requested course tree (first placement), for the legacy editor.
        placement = instance.placements.select_related('parent_module').first()
        if placement is not None:
            data['parent'] = placement.parent_module_id
            course_pk = self.context.get('course_pk')
            data['course'] = placement.course_id or (int(course_pk) if course_pk else None)
            data['order'] = placement.order
        return data


class DashLectureSerializer(LibraryLectureSerializer):
    class Meta(LibraryLectureSerializer.Meta):
        fields = LibraryLectureSerializer.Meta.fields + ('module', 'order')
        extra_kwargs = dict(LibraryLectureSerializer.Meta.extra_kwargs, module={'required': False})

    def to_representation(self, instance):
        data = super().to_representation(instance)
        data['video_file'] = data.get('video_file_url')  # legacy editor expects a URL here
        return data


class DashDocumentSerializer(LibraryDocumentSerializer):
    class Meta(LibraryDocumentSerializer.Meta):
        fields = LibraryDocumentSerializer.Meta.fields + ('module', 'order')
        extra_kwargs = dict(LibraryDocumentSerializer.Meta.extra_kwargs, module={'required': False})

    def to_representation(self, instance):
        data = super().to_representation(instance)
        data['file'] = data.get('file_url')
        return data


class DashChoiceSerializer(serializers.ModelSerializer):
    class Meta:
        model = QuestionChoice
        fields = ['id', 'question', 'text', 'is_correct', 'order']


class DashQuestionSerializer(serializers.ModelSerializer):
    choices = DashChoiceSerializer(many=True, read_only=True)

    class Meta:
        model = Question
        fields = ['id', 'assessment', 'question_type', 'text', 'image', 'order', 'max_selections',
                  'default_marks', 'choices']

    def to_internal_value(self, data):
        if hasattr(data, 'get') and data.get('question_type'):
            data = data.copy()
            data['question_type'] = normalize_question_type(data['question_type'])  # accept legacy values
        return super().to_internal_value(data)

    def to_representation(self, instance):
        data = super().to_representation(instance)
        data['image'] = signed_url(instance.image, self.context.get('request'))
        return data


class DashAssessmentSerializer(serializers.ModelSerializer):
    question_count = serializers.SerializerMethodField()
    questions = serializers.SerializerMethodField()
    module_title = serializers.CharField(source='module.title', read_only=True, default=None)
    course_title = serializers.CharField(source='module.course.title', read_only=True, default=None)

    class Meta:
        model = Assessment
        fields = ['id', 'module', 'module_title', 'course_title', 'title', 'description', 'assessment_type',
                  'time_limit', 'reveal_answers', 'order', 'is_active', 'question_count', 'questions']
        extra_kwargs = {'module': {'required': False}}

    def get_question_count(self, obj):
        return obj.assessment_questions.count()

    def get_questions(self, obj):
        out = []
        for link in obj.assessment_questions.all():
            q = DashQuestionSerializer(link.question, context=self.context).data
            q['marks'] = str(link.marks)
            q['link_id'] = link.pk
            out.append(q)
        return out


# ─── Students ───────────────────────────────────────────────────────────────
STUDENT_DOCS = ('birth_certificate', 'national_id_card', 'residence_permit', 'original_nationality_doc',
                'passport_copy')


class DashStudentSerializer(serializers.ModelSerializer):
    full_name = serializers.CharField(read_only=True)
    phone_number = serializers.CharField(source='user.phone_number', read_only=True)
    nationality_name = serializers.CharField(source='nationality.name_ar', read_only=True)
    governorate_name = serializers.CharField(source='governorate.name_ar', read_only=True)
    education_system_name = serializers.CharField(source='education_system.name_ar', read_only=True)
    contact_time_label = serializers.CharField(source='preferred_contact_time.label_ar', read_only=True)

    class Meta:
        model = GeneralSecondaryStudent
        fields = [
            'id', 'full_name', 'first_name', 'second_name', 'third_name', 'last_name',
            'age', 'gender', 'phone_number', 'personal_phone', 'father_phone', 'mother_phone',
            'email', 'guardian_occupation',
            'academic_grade', 'school_name', 'education_system', 'education_system_name',
            'nationality', 'nationality_name', 'governorate', 'governorate_name',
            'preferred_contact_day', 'preferred_contact_time', 'contact_time_label',
            'birth_certificate', 'national_id_card',
            'residence_permit', 'original_nationality_doc', 'passport_copy',
            'is_approved', 'approved_at', 'created_at', 'user',
        ]
        read_only_fields = ['is_approved', 'approved_at', 'created_at', 'user'] + list(STUDENT_DOCS)

    def to_representation(self, instance):
        data = super().to_representation(instance)
        request = self.context.get('request')
        allowed = bool(request and (request.user.is_superuser
                                    or request.user.has_perm('media_access.view_student_documents')))
        for field in STUDENT_DOCS:
            data[field] = signed_url(getattr(instance, field), request) if allowed else None
        return data


# ─── Behavior Tracking ──────────────────────────────────────────────────────
class BehaviorSessionSerializer(serializers.ModelSerializer):
    user_phone = serializers.CharField(source='user.phone_number', read_only=True)

    class Meta:
        model = BehaviorSession
        fields = ['id', 'user', 'user_phone', 'session_id', 'started_at', 'ended_at',
                  'total_idle_seconds', 'page_views', 'ip_address']


class BehaviorEventSerializer(serializers.ModelSerializer):
    class Meta:
        model = BehaviorEvent
        fields = ['id', 'user', 'session_key', 'event_type', 'page', 'metadata', 'timestamp']


# ─── Orders / Sales ─────────────────────────────────────────────────────────
class DashOrderItemSerializer(serializers.ModelSerializer):
    class Meta:
        model = OrderItem
        fields = ['id', 'course', 'title', 'price']


class DashOrderSerializer(serializers.ModelSerializer):
    items = DashOrderItemSerializer(many=True, read_only=True)
    user_phone = serializers.CharField(source='user.phone_number', read_only=True)
    user_name = serializers.SerializerMethodField()
    status_display = serializers.CharField(source='get_status_display', read_only=True)
    payment_method_display = serializers.CharField(source='get_payment_method_display', read_only=True)

    class Meta:
        model = Order
        fields = ['id', 'reference', 'user', 'user_phone', 'user_name', 'status', 'status_display',
                  'payment_method', 'payment_method_display', 'total_amount', 'created_at', 'paid_at', 'items']

    def get_user_name(self, obj):
        from accounts.access import student_profile
        profile = student_profile(obj.user)
        if profile is None:
            return None
        return getattr(profile, 'full_name', None) or f'{profile.first_name} {profile.last_name}'


class DashEnrollmentSerializer(serializers.ModelSerializer):
    user_phone = serializers.CharField(source='user.phone_number', read_only=True)
    course_title = serializers.CharField(source='course.title', read_only=True)

    class Meta:
        model = Enrollment
        fields = ['id', 'user', 'user_phone', 'course', 'course_title', 'source', 'created_at']
