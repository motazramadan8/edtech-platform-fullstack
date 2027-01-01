"""Legacy dashboard serializers (module-centric editor) + students, staff, orders, behavior."""

from django.contrib.auth import get_user_model
from rest_framework import serializers

from core.feature_entitlements import is_feature_enabled
from core.phone import is_valid_phone, normalize_phone
from courses.answer_key import ensure_shape_unchanged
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


class NoteCategorySerializer(serializers.ModelSerializer):
    usage_count = serializers.IntegerField(read_only=True, default=0)

    class Meta:
        from settings_app.models import NoteCategory
        model = NoteCategory
        fields = ['id', 'name_ar', 'name_en', 'is_active', 'order', 'usage_count']


class QuestionTopicSettingsSerializer(serializers.ModelSerializer):
    usage_count = serializers.IntegerField(read_only=True, default=0)

    class Meta:
        from courses.models import QuestionTopic
        model = QuestionTopic
        fields = ['id', 'name', 'name_ar', 'is_active', 'order', 'usage_count']

    def validate_name(self, value):
        value = value.strip()
        if not value:
            raise serializers.ValidationError('الاسم مطلوب.')
        return value


# ─── Staff users ────────────────────────────────────────────────────────────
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

    def validate(self, attrs):
        if attrs.get('question_type') == 'SPEAKING':   # needs its config: made in the question bank only
            raise serializers.ValidationError({'question_type': 'أسئلة النطق تُنشأ من بنك الأسئلة.'})
        if self.instance is not None:
            ensure_shape_unchanged(self.instance, attrs)   # answered questions keep type + limit (400)
        return attrs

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
    is_active = serializers.BooleanField(source='user.is_active', read_only=True)
    is_suspended = serializers.BooleanField(source='user.is_suspended', read_only=True)
    suspended_at = serializers.DateTimeField(source='user.suspended_at', read_only=True)
    suspension_reason = serializers.CharField(source='user.suspension_reason', read_only=True)
    status = serializers.SerializerMethodField()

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
            'is_active', 'is_suspended', 'suspended_at', 'suspension_reason', 'status',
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

    # ── Staff edits ──────────────────────────────────────────────────────────
    def _phone(self, value, label, required=True):
        from core.phone import is_valid_phone, normalize_phone
        phone = normalize_phone(value)
        if not phone:
            if required:
                raise serializers.ValidationError(f'يرجى إدخال {label}.')
            return phone
        if not is_valid_phone(phone):
            raise serializers.ValidationError(f'{label} غير صحيح — يجب أن يبدأ بـ 01 ويتكون من 11 رقمًا.')
        return phone

    def validate_personal_phone(self, value):
        from django.contrib.auth import get_user_model
        phone = self._phone(value, 'رقم هاتف الطالب')
        others = get_user_model().objects.filter(phone_number=phone)
        if self.instance is not None:
            others = others.exclude(pk=self.instance.user_id)
        if others.exists():
            raise serializers.ValidationError('هذا الرقم مستخدم بالفعل لحساب آخر على المنصة.')
        dup = GeneralSecondaryStudent.objects.filter(personal_phone=phone)
        if self.instance is not None:
            dup = dup.exclude(pk=self.instance.pk)
        if dup.exists():
            raise serializers.ValidationError('هذا الرقم مسجل لطالب آخر.')
        return phone

    def validate_father_phone(self, value):
        return self._phone(value, 'رقم هاتف الأب')

    def validate_mother_phone(self, value):
        return self._phone(value, 'رقم هاتف الأم')

    def validate_age(self, value):
        if value is not None and not 10 <= value <= 30:
            raise serializers.ValidationError('السن يجب أن يكون بين 10 و 30 سنة.')
        return value

    def validate(self, attrs):
        inst = self.instance
        get = lambda f: attrs.get(f, getattr(inst, f, None) if inst else None)  # noqa: E731
        student, father, mother = get('personal_phone'), get('father_phone'), get('mother_phone')
        errors = {}
        if father and father == student:
            errors['father_phone'] = 'رقم هاتف الأب لا يمكن أن يكون نفس رقم هاتف الطالب.'
        if mother and mother == student:
            errors['mother_phone'] = 'رقم هاتف الأم لا يمكن أن يكون نفس رقم هاتف الطالب.'
        elif mother and mother == father:
            errors['mother_phone'] = 'رقم هاتف الأم لا يمكن أن يكون نفس رقم هاتف الأب.'
        if errors:
            raise serializers.ValidationError(errors)
        return attrs

    def update(self, instance, validated_data):
        from django.db import transaction
        from accounts.erasure import hold_account
        from accounts.security_log import log_event
        from students.services import sync_parent_links

        old = {f: getattr(instance, f) for f in ('personal_phone', 'father_phone', 'mother_phone')}
        with transaction.atomic():
            hold_account(instance.user_id)   # erased since it was read: saving would bring the profile back
            instance = super().update(instance, validated_data)
            # The student's phone is also their login: keep the account in sync.
            if instance.personal_phone != old['personal_phone']:
                instance.user.phone_number = instance.personal_phone
                instance.user.save(update_fields=['phone_number'])
            if (instance.father_phone, instance.mother_phone) != (old['father_phone'], old['mother_phone']):
                sync_parent_links(instance)
        request = self.context.get('request')
        changed = sorted(k for k in validated_data)
        log_event('student_edited_by_staff', request, user=instance.user,
                  by=getattr(getattr(request, 'user', None), 'pk', None), fields=','.join(changed))
        return instance

    def get_status(self, obj):
        if obj.user.is_suspended:
            return 'suspended'
        return 'approved' if obj.is_approved else 'pending'


# ─── Behavior Tracking ──────────────────────────────────────────────────────
class BehaviorSessionSerializer(serializers.ModelSerializer):
    user_phone = serializers.CharField(source='user.phone_number', read_only=True)
    user_name = serializers.CharField(read_only=True, default=None)  # annotated (tracking.naming)

    class Meta:
        model = BehaviorSession
        fields = ['id', 'user', 'user_name', 'user_phone', 'session_id', 'started_at', 'ended_at',
                  'total_idle_seconds', 'page_views', 'ip_address']


class BehaviorEventSerializer(serializers.ModelSerializer):
    user_phone = serializers.CharField(source='user.phone_number', read_only=True)
    user_name = serializers.CharField(read_only=True, default=None)  # annotated (tracking.naming)

    class Meta:
        model = BehaviorEvent
        fields = ['id', 'user', 'user_name', 'user_phone', 'session_key', 'event_type', 'page', 'metadata',
                  'timestamp']


# ─── Orders / Sales ─────────────────────────────────────────────────────────
class DashOrderItemSerializer(serializers.ModelSerializer):
    class Meta:
        model = OrderItem
        fields = ['id', 'course', 'title', 'price']


class DashOrderSerializer(serializers.ModelSerializer):
    items = DashOrderItemSerializer(many=True, read_only=True)
    user_phone = serializers.CharField(source='user.phone_number', read_only=True)
    user_name = serializers.SerializerMethodField()
    user_erased = serializers.SerializerMethodField()
    status_display = serializers.CharField(source='get_status_display', read_only=True)
    payment_method_display = serializers.CharField(source='get_payment_method_display', read_only=True)

    class Meta:
        model = Order
        fields = ['id', 'reference', 'user', 'user_phone', 'user_name', 'user_erased', 'status', 'status_display',
                  'payment_method', 'payment_method_display', 'total_amount', 'created_at', 'paid_at', 'items',
                  'proof_status', 'proof_url', 'proof_is_pdf', 'proof_uploaded_at', 'payment_reference', 'proof_note',
                  'proof_rejection_reason', 'reviewed_by_name', 'reviewed_at']

    proof_url = serializers.SerializerMethodField()
    proof_is_pdf = serializers.SerializerMethodField()
    reviewed_by_name = serializers.SerializerMethodField()

    def get_user_erased(self, obj):
        return obj.user.erased_at is not None

    def get_proof_url(self, obj):
        return signed_url(obj.payment_proof, self.context.get('request'))

    def get_proof_is_pdf(self, obj):
        return bool(obj.payment_proof) and obj.payment_proof.name.lower().endswith('.pdf')

    def get_reviewed_by_name(self, obj):
        u = obj.reviewed_by
        return (getattr(u, 'full_name', '') or u.phone_number) if u else None

    def get_user_name(self, obj):
        from accounts.access import student_profile
        profile = student_profile(obj.user)
        if profile is None:
            return obj.user.full_name if obj.user.erased_at else None   # 'deleted account'; its number is the phone
        return getattr(profile, 'full_name', None) or f'{profile.first_name} {profile.last_name}'


class DashEnrollmentSerializer(serializers.ModelSerializer):
    """Staff grant / revoke of course access. Grants are always recorded as source=ADMIN;
    the student is identified by phone number (any format)."""
    user_phone = serializers.CharField(source='user.phone_number', read_only=True)
    student_name = serializers.SerializerMethodField()
    course_title = serializers.CharField(source='course.title', read_only=True)
    source_display = serializers.CharField(source='get_source_display', read_only=True)
    phone = serializers.CharField(write_only=True)
    is_expired = serializers.BooleanField(read_only=True)

    class Meta:
        model = Enrollment
        fields = ['id', 'user', 'user_phone', 'student_name', 'phone', 'course', 'course_title', 'source',
                  'source_display', 'order', 'created_at', 'expires_at', 'is_expired']
        read_only_fields = ['user', 'source', 'order', 'created_at', 'expires_at']

    def to_representation(self, instance):
        data = super().to_representation(instance)
        from core.feature_flags import is_enabled
        if not is_enabled('course_access_duration'):
            data.pop('expires_at', None)
            data.pop('is_expired', None)
        if not is_feature_enabled('online_sales'):
            data.pop('order', None)     # the order an enrollment came from belongs to online_sales (READS)
        return data

    def get_student_name(self, obj):
        from accounts.access import student_profile
        profile = student_profile(obj.user)
        return f'{profile.first_name} {profile.last_name}' if profile else ''

    def validate(self, attrs):
        from django.contrib.auth import get_user_model
        from core.phone import normalize_phone
        phone = normalize_phone(attrs.pop('phone', ''))
        user = get_user_model().objects.filter(phone_number=phone).first()
        if user is None:
            raise serializers.ValidationError({'phone': 'لا يوجد حساب بهذا الرقم.'})
        if user.user_type != 'STUDENT':
            raise serializers.ValidationError({'phone': 'هذا الرقم ليس لحساب طالب.'})
        existing = Enrollment.objects.filter(user=user, course=attrs['course']).first()
        if existing is not None and not existing.is_expired:
            raise serializers.ValidationError({'phone': 'هذا الطالب مشترك بالفعل في هذا الكورس.'})
        if attrs['course'].access_closed():   # fresh grant or renewal: never create an already-expired licence
            raise serializers.ValidationError({'phone': 'انتهى موعد الاشتراك في هذا الكورس. حدّد تاريخ انتهاء جديداً أولاً.'})
        attrs['user'] = user
        return attrs

    def create(self, validated_data):
        from payments.choices import ENROLLMENT_SOURCE_ADMIN
        existing = Enrollment.objects.filter(user=validated_data['user'], course=validated_data['course']).first()
        if existing is not None:      # an expired one: granting again = a new period from today under the course's rule
            existing.renew(source=ENROLLMENT_SOURCE_ADMIN)
            return existing
        return Enrollment.objects.create(source=ENROLLMENT_SOURCE_ADMIN, **validated_data)
