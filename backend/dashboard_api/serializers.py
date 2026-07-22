from rest_framework import serializers
from django.contrib.auth import get_user_model
from courses.models import Course, CourseModule, Lecture, Document, Assessment, Question, QuestionChoice
from students.models import GeneralSecondaryStudent
from settings_app.models import Nationality, Governorate, EducationSystem, ContactTimeSlot, EnglishLevel
from tracking.models import BehaviorSession, BehaviorEvent
from payments.models import Order, OrderItem, Enrollment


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
    password = serializers.CharField(write_only=True, required=False, min_length=6)

    class Meta:
        model = User
        fields = ['id', 'phone_number', 'user_type', 'is_staff', 'is_superuser',
                  'is_active', 'date_joined', 'password']
        read_only_fields = ['id', 'date_joined']

    def create(self, validated_data):
        password = validated_data.pop('password', None)
        user = User(**validated_data)
        user.set_password(password or User.objects.make_random_password())
        user.save()
        return user

    def update(self, instance, validated_data):
        password = validated_data.pop('password', None)
        for attr, val in validated_data.items():
            setattr(instance, attr, val)
        if password:
            instance.set_password(password)
        instance.save()
        return instance


# ─── Courses ────────────────────────────────────────────────────────────────
class DashCourseSerializer(serializers.ModelSerializer):
    module_count = serializers.IntegerField(source='modules.count', read_only=True)

    class Meta:
        model = Course
        fields = ['id', 'title', 'description', 'thumbnail', 'price', 'is_active',
                  'is_for_all_systems', 'education_systems', 'english_level',
                  'order', 'module_count', 'created_at', 'updated_at']


class DashModuleSerializer(serializers.ModelSerializer):
    children_count = serializers.IntegerField(source='children.count', read_only=True)
    lecture_count   = serializers.IntegerField(source='lectures.count', read_only=True)
    doc_count       = serializers.IntegerField(source='documents.count', read_only=True)
    assessment_count= serializers.IntegerField(source='assessments.count', read_only=True)

    class Meta:
        model = CourseModule
        fields = ['id', 'course', 'parent', 'title', 'description', 'image', 'order',
                  'is_active', 'children_count', 'lecture_count', 'doc_count', 'assessment_count']


class DashLectureSerializer(serializers.ModelSerializer):
    class Meta:
        model = Lecture
        fields = ['id', 'module', 'title', 'description', 'video_url',
                  'video_file', 'duration', 'order', 'is_active']


class DashDocumentSerializer(serializers.ModelSerializer):
    class Meta:
        model = Document
        fields = ['id', 'module', 'title', 'file', 'description', 'order', 'is_active']


class DashChoiceSerializer(serializers.ModelSerializer):
    class Meta:
        model = QuestionChoice
        fields = ['id', 'question', 'text', 'is_correct', 'order']


class DashQuestionSerializer(serializers.ModelSerializer):
    choices = DashChoiceSerializer(many=True, read_only=True)

    class Meta:
        model = Question
        fields = ['id', 'assessment', 'question_type', 'text', 'image',
                  'order', 'max_selections', 'choices']


class DashAssessmentSerializer(serializers.ModelSerializer):
    question_count = serializers.IntegerField(source='questions.count', read_only=True)
    questions = DashQuestionSerializer(many=True, read_only=True)
    module_title = serializers.CharField(source='module.title', read_only=True)
    course_title = serializers.CharField(source='module.course.title', read_only=True)

    class Meta:
        model = Assessment
        fields = ['id', 'module', 'module_title', 'course_title', 'title',
                  'description', 'assessment_type', 'time_limit', 'order',
                  'is_active', 'question_count', 'questions']


# ─── Students ───────────────────────────────────────────────────────────────
class DashStudentSerializer(serializers.ModelSerializer):
    full_name    = serializers.CharField(read_only=True)
    phone_number = serializers.CharField(source='user.phone_number', read_only=True)
    # Resolve FK names
    nationality_name       = serializers.CharField(source='nationality.name_ar', read_only=True)
    governorate_name       = serializers.CharField(source='governorate.name_ar', read_only=True)
    education_system_name  = serializers.CharField(source='education_system.name_ar', read_only=True)
    contact_time_label     = serializers.CharField(source='preferred_contact_time.label_ar', read_only=True)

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
        fields = [
            'id', 'reference', 'user', 'user_phone', 'user_name',
            'status', 'status_display', 'payment_method', 'payment_method_display',
            'total_amount', 'created_at', 'paid_at', 'items',
        ]

    def get_user_name(self, obj):
        student = getattr(obj.user, 'student_profile', None)
        if student is not None:
            return getattr(student, 'full_name', None) or None
        return None


class DashEnrollmentSerializer(serializers.ModelSerializer):
    user_phone = serializers.CharField(source='user.phone_number', read_only=True)
    course_title = serializers.CharField(source='course.title', read_only=True)

    class Meta:
        model = Enrollment
        fields = ['id', 'user', 'user_phone', 'course', 'course_title', 'source', 'created_at']
