"""Staff serializers for the content library, question bank, placements and courses."""
from decimal import Decimal

from django.db import transaction
from django.db.models import Sum
from rest_framework import serializers

from core.feature_entitlements import is_feature_enabled
from courses.models import (
    Assessment, AssessmentQuestion, ContentPlacement, Course, CourseAudience, CourseModule, Document, Lecture,
    Question, QuestionChoice, QuestionTopic,
)
from courses.answer_key import ensure_key_unchanged, ensure_shape_unchanged
from courses.question_types import TYPE_RULES, normalize_question_type, question_issues, speaking_enabled
from courses.choices import RESULTS_DETAIL_CHOICES
from courses.results_detail import NO_ANSWERS, columns_for, details_hidden, record_change, snapshot, staff_choice
from courses.tasks import clear_hls, schedule_video_metadata
from courses.video import apply_video_source, validate_video_source
from media_access.signing import public_url, signed_url, video_url
from speaking.models import SpeakingConfig
from speaking.serializers import SpeakingConfigSerializer
from speaking.text import text_issues
from media_access.validators import validate_document_upload, validate_image_upload, validate_video_upload


def _req(ctx):
    return ctx.get('request')


class OwnerFieldsMixin(serializers.Serializer):
    created_by_phone = serializers.CharField(source='created_by.phone_number', read_only=True, default=None)
    can_edit = serializers.SerializerMethodField()

    def get_can_edit(self, obj):
        from core.permissions import can_manage_object
        request = _req(self.context)
        return bool(request and can_manage_object(request.user, obj))


# ── Library entities ────────────────────────────────────────────────────────

class LibraryModuleSerializer(OwnerFieldsMixin, serializers.ModelSerializer):
    image_url = serializers.SerializerMethodField()
    child_count = serializers.IntegerField(read_only=True, default=0)
    usage_count = serializers.IntegerField(read_only=True, default=0)

    class Meta:
        model = CourseModule
        fields = ('id', 'title', 'description', 'image', 'image_url', 'is_active', 'child_count', 'usage_count',
                  'created_by', 'created_by_phone', 'can_edit', 'created_at', 'updated_at')
        read_only_fields = ('created_by', 'created_at', 'updated_at')
        extra_kwargs = {'image': {'write_only': True, 'required': False}}

    def validate_image(self, value):
        if value:
            validate_image_upload(value)
        return value

    def get_image_url(self, obj):
        return public_url(obj.image, _req(self.context))


class LibraryLectureSerializer(OwnerFieldsMixin, serializers.ModelSerializer):
    video_file_url = serializers.SerializerMethodField()
    thumbnail_url = serializers.SerializerMethodField()
    usage_count = serializers.IntegerField(read_only=True, default=0)

    class Meta:
        model = Lecture
        fields = ('id', 'title', 'description', 'thumbnail', 'thumbnail_url', 'video_source', 'video_provider',
                  'external_video_id', 'video_url', 'video_file', 'video_file_url', 'duration', 'duration_seconds',
                  'video_width', 'video_height', 'video_size_bytes', 'metadata_status', 'hls_status', 'hls_renditions',
                  'is_active', 'usage_count',
                  'created_by', 'created_by_phone', 'can_edit', 'created_at', 'updated_at')
        read_only_fields = ('video_provider', 'external_video_id', 'duration_seconds', 'video_width',
                            'video_height', 'video_size_bytes', 'metadata_status', 'hls_status', 'hls_renditions', 'created_by',
                            'created_at',
                            'updated_at')
        extra_kwargs = {'video_file': {'write_only': True, 'required': False},
                        'thumbnail': {'write_only': True, 'required': False}}

    def validate_video_file(self, value):
        if value:
            validate_video_upload(value)
        return value

    def validate_thumbnail(self, value):
        if value:
            validate_image_upload(value)
        return value

    def validate(self, attrs):
        from django.core.exceptions import ValidationError as DjangoValidationError
        instance = self.instance or Lecture()
        probe = Lecture(**{f.name: getattr(instance, f.name) for f in Lecture._meta.concrete_fields
                           if f.name not in ('id',)})
        for k, v in attrs.items():
            setattr(probe, k, v)
        if 'video_source' not in attrs and not self.instance:
            probe.video_source = 'UPLOAD' if attrs.get('video_file') else ('EXTERNAL' if attrs.get('video_url')
                                                                         else 'NONE')
            attrs['video_source'] = probe.video_source
        # Switching source clears the other one (explicit single source).
        if probe.video_source == 'EXTERNAL' and 'video_file' not in attrs:
            attrs['video_file'] = None
            probe.video_file = None
        if probe.video_source == 'UPLOAD' and 'video_url' not in attrs:
            attrs['video_url'] = ''
            probe.video_url = ''
        if probe.video_source == 'NONE':
            attrs['video_url'], attrs['video_file'] = '', None
            probe.video_url, probe.video_file = '', None
        try:
            validate_video_source(probe, previous_url=self.instance.video_url if self.instance else None)
        except DjangoValidationError as exc:
            raise serializers.ValidationError(exc.message_dict if hasattr(exc, 'message_dict') else exc.messages)
        return attrs

    def _save(self, instance):
        apply_video_source(instance)
        instance.save()
        return instance

    def create(self, validated_data):
        lecture = self._save(Lecture(**validated_data))
        schedule_video_metadata(lecture)
        return lecture

    def update(self, instance, validated_data):
        file_changed = 'video_file' in validated_data and validated_data['video_file'] != instance.video_file
        for k, v in validated_data.items():
            setattr(instance, k, v)
        if instance.video_source != 'UPLOAD':
            instance.metadata_status = 'NA'
        self._save(instance)
        if instance.video_source != 'UPLOAD':
            clear_hls(instance)
        elif file_changed:
            schedule_video_metadata(instance)
        return instance

    def get_video_file_url(self, obj):
        return video_url(obj.video_file, _req(self.context)) if obj.video_source == 'UPLOAD' else None

    def get_thumbnail_url(self, obj):
        return public_url(obj.thumbnail, _req(self.context))


class LibraryDocumentSerializer(OwnerFieldsMixin, serializers.ModelSerializer):
    file_url = serializers.SerializerMethodField()
    usage_count = serializers.IntegerField(read_only=True, default=0)

    class Meta:
        model = Document
        fields = ('id', 'title', 'description', 'file', 'file_url', 'file_size', 'content_type', 'is_active',
                  'usage_count', 'created_by', 'created_by_phone', 'can_edit', 'created_at', 'updated_at')
        read_only_fields = ('file_size', 'content_type', 'created_by', 'created_at', 'updated_at')
        extra_kwargs = {'file': {'write_only': True}}

    def validate_file(self, value):
        self._content_type = validate_document_upload(value)
        return value

    def _apply_meta(self, validated_data):
        f = validated_data.get('file')
        if f:
            validated_data['file_size'] = f.size
            validated_data['content_type'] = getattr(self, '_content_type', '')
        return validated_data

    def create(self, validated_data):
        return super().create(self._apply_meta(validated_data))

    def update(self, instance, validated_data):
        return super().update(instance, self._apply_meta(validated_data))

    def get_file_url(self, obj):
        return signed_url(obj.file, _req(self.context))


class AssessmentQuestionSerializer(serializers.ModelSerializer):
    question_text = serializers.CharField(source='question.text', read_only=True)
    question_type = serializers.SerializerMethodField()
    default_marks = serializers.DecimalField(source='question.default_marks', max_digits=6, decimal_places=2,
                                             read_only=True)
    issues = serializers.SerializerMethodField()

    class Meta:
        model = AssessmentQuestion
        fields = ('id', 'assessment', 'question', 'question_text', 'question_type', 'default_marks', 'marks',
                  'order', 'issues')
        read_only_fields = ('assessment',)
        extra_kwargs = {'marks': {'required': False}, 'order': {'required': False}}

    def get_question_type(self, obj):
        return normalize_question_type(obj.question.question_type)

    def get_issues(self, obj):
        return question_issues(normalize_question_type(obj.question.question_type), obj.question.choices.all()) + text_issues(obj.question)

    def validate_marks(self, value):
        if value is None or value <= 0:
            raise serializers.ValidationError('يجب أن تكون الدرجة أكبر من صفر.')
        if value > Decimal('1000'):
            raise serializers.ValidationError('الدرجة كبيرة جداً.')
        return value


class LibraryAssessmentSerializer(OwnerFieldsMixin, serializers.ModelSerializer):
    question_count = serializers.SerializerMethodField()
    total_marks = serializers.SerializerMethodField()
    usage_count = serializers.IntegerField(read_only=True, default=0)
    attempt_count = serializers.IntegerField(read_only=True, default=0)
    details_hidden = serializers.SerializerMethodField()
    # ONE setting for the staff: what the columns results_detail and reveal_answers say together (owner, 27 Dec 2026)
    results_detail = serializers.ChoiceField(choices=[*dict(RESULTS_DETAIL_CHOICES), NO_ANSWERS], required=False)

    class Meta:
        model = Assessment
        fields = ('id', 'title', 'description', 'assessment_type', 'time_limit', 'reveal_answers', 'is_active',
                  'closes_at', 'max_attempts', 'pass_mark_pct',
                  'results_detail', 'results_detail_at', 'results_released_at', 'details_hidden',
                  'question_count', 'total_marks', 'usage_count', 'attempt_count', 'created_by',
                  'created_by_phone', 'can_edit', 'created_at', 'updated_at')
        read_only_fields = ('created_by', 'created_at', 'updated_at', 'results_released_at')

    def get_details_hidden(self, obj):
        return details_hidden(obj)

    def to_representation(self, obj):
        return {**super().to_representation(obj), 'results_detail': staff_choice(obj)}

    def validate(self, attrs):
        attrs = super().validate(attrs)
        attrs.update(columns_for(attrs.get('results_detail'), attrs.get('reveal_answers'), self.instance))
        get = lambda k: attrs[k] if k in attrs else getattr(self.instance, k, None)  # noqa: E731
        if attrs.get('results_detail') == 'AFTER_DATE' and not get('results_detail_at') and get('closes_at'):
            attrs['results_detail_at'] = get('closes_at')   # the default date: when the exam closes
        if get('results_detail') == 'AFTER_DATE' and not get('results_detail_at'):
            raise serializers.ValidationError({'results_detail_at': 'حدد الموعد الذي تظهر فيه تفاصيل الإجابات.'})
        return attrs

    def create(self, validated_data):
        obj = super().create(validated_data)
        self._audit(obj, {'results_detail': 'IMMEDIATE', 'results_detail_at': None, 'results_released_at': None,
                          'reveal_answers': 'AFTER_SUBMIT'})
        return obj

    def update(self, instance, validated_data):
        before = snapshot(instance)
        # A new choice starts over: an earlier release belongs to the old one.
        if any(k in validated_data and validated_data[k] != getattr(instance, k)
               for k in ('results_detail', 'results_detail_at', 'reveal_answers')):
            validated_data['results_released_at'] = None
        obj = super().update(instance, validated_data)
        self._audit(obj, before)
        return obj

    def _audit(self, obj, before):
        request = self.context.get('request')
        record_change(obj, before, request.user if request is not None else None)

    def get_question_count(self, obj):
        return obj.assessment_questions.count()

    def get_total_marks(self, obj):
        from courses.grading import fmt
        return fmt(obj.assessment_questions.aggregate(s=Sum('marks'))['s'])


class LibraryAssessmentDetailSerializer(LibraryAssessmentSerializer):
    questions = serializers.SerializerMethodField()

    class Meta(LibraryAssessmentSerializer.Meta):
        fields = LibraryAssessmentSerializer.Meta.fields + ('questions',)

    def get_questions(self, obj):
        links = obj.assessment_questions.select_related('question__speaking_config').prefetch_related('question__choices')
        return AssessmentQuestionSerializer(links, many=True, context=self.context).data


# ── Question bank ───────────────────────────────────────────────────────────

class QuestionTopicSerializer(serializers.ModelSerializer):
    class Meta:
        model = QuestionTopic
        fields = ('id', 'name', 'name_ar', 'is_active')


class BankChoiceSerializer(serializers.ModelSerializer):
    id = serializers.IntegerField(required=False)

    class Meta:
        model = QuestionChoice
        fields = ('id', 'text', 'is_correct', 'order')


class BankQuestionSerializer(OwnerFieldsMixin, serializers.ModelSerializer):
    """Question-bank entry with nested choices (staff only — includes answer keys)."""
    choices = BankChoiceSerializer(many=True, required=False)
    image_url = serializers.SerializerMethodField()
    topic_name = serializers.CharField(source='topic.name', read_only=True, default=None)
    issues = serializers.SerializerMethodField()
    usage_count = serializers.IntegerField(read_only=True, default=0)
    # SPEAKING questions only (and only while `ai_speaking` is on): see speaking/serializers.py
    speaking = SpeakingConfigSerializer(source='speaking_config', required=False)

    class Meta:
        model = Question
        fields = ('id', 'question_type', 'text', 'image', 'image_url', 'image_alt', 'topic', 'topic_name',
                  'difficulty', 'default_marks', 'expected_time_seconds', 'max_selections', 'is_active', 'choices', 'issues',
                  'usage_count', 'speaking', 'created_by', 'created_by_phone', 'can_edit', 'created_at', 'updated_at')
        read_only_fields = ('created_by', 'created_at', 'updated_at')
        extra_kwargs = {'image': {'write_only': True, 'required': False}}

    def get_fields(self):
        fields = super().get_fields()
        if not speaking_enabled():   # feature OFF: no field, no query (the Captain payload is unchanged)
            fields.pop('speaking', None)
        return fields

    def get_image_url(self, obj):
        return signed_url(obj.image, _req(self.context))

    def to_representation(self, instance):
        # A row still holding a legacy type (seeded before Question.save normalised it) is shown as its canonical
        # type, so the bank editors recognise MULTI_SELECT and keep its limit on a wording-only save (QUESTIONS §16).
        data = super().to_representation(instance)
        if data.get('question_type'):
            data['question_type'] = normalize_question_type(data['question_type'])
        if not is_feature_enabled('exams'):   # left out, never a 0 that would read as "in no assessment"
            data.pop('usage_count', None)
        if not speaking_enabled():
            data.pop('speaking', None)
        return data

    def get_issues(self, obj):
        return question_issues(normalize_question_type(obj.question_type), obj.choices.all()) + text_issues(obj)

    def to_internal_value(self, data):
        if hasattr(data, 'get') and data.get('question_type'):
            data = data.copy()
            data['question_type'] = normalize_question_type(data['question_type'])
        return super().to_internal_value(data)

    def validate_image(self, value):
        if value:
            validate_image_upload(value)
        return value

    def validate(self, attrs):
        qtype = attrs.get('question_type') or (self.instance and self.instance.question_type)
        speaking = attrs.get('speaking_config')
        if qtype == 'SPEAKING':
            if not speaking_enabled():
                raise serializers.ValidationError({'question_type': 'نوع السؤال غير متاح.'})
            if speaking is None and (self.instance is None or not hasattr(self.instance, 'speaking_config')):
                raise serializers.ValidationError({'speaking': 'إعدادات سؤال النطق مطلوبة.'})
            if (self.instance and self.instance.question_type != 'SPEAKING'
                    and self.instance.checkpoints.filter(is_active=True).exists()):
                raise serializers.ValidationError({'question_type': 'السؤال مستخدم داخل فيديو محاضرة، ولا يمكن تحويله إلى سؤال نطق.'})
            if speaking is not None:   # the question's marks are the sum of its criteria points
                attrs['default_marks'] = sum((Decimal(v) for v in speaking['criteria_points'].values()), Decimal('0'))
        elif speaking is not None:
            raise serializers.ValidationError({'speaking': 'إعدادات النطق لسؤال من نوع نطق فقط.'})
        if 'image' in attrs and not (attrs['image'] and 'image_alt' in attrs):
            attrs['image_alt'] = ''   # a description belongs to one picture: it goes with it, and a new one brings its own
        choices = attrs.get('choices')
        if choices is not None:
            issues = question_issues(qtype, self._effective_choices(choices))
            if issues:
                raise serializers.ValidationError({'choices': issues})
        if qtype == 'TRUE_FALSE' and choices is not None and len(choices) != 2:
            raise serializers.ValidationError({'choices': 'سؤال صح/خطأ يجب أن يحتوي على خيارين فقط.'})
        if not TYPE_RULES[qtype]['uses_choices']:
            attrs['max_selections'] = None
        if self.instance is not None:
            ensure_shape_unchanged(self.instance, attrs)   # ... and their type and multi-select limit (400)
        if self.instance is not None and choices is not None:
            ensure_key_unchanged(self.instance, choices)   # answered questions keep their answer key (400)
        return attrs

    def _effective_choices(self, choices):
        """Each incoming choice's correctness as it will be saved: a choice that omits `is_correct` keeps its
        current value if it is an existing choice of this question (as `_write_choices` leaves it untouched),
        and is False if it is new (the model default), like any other omitted field on a partial update."""
        rows = dict(self.instance.choices.values_list('pk', 'is_correct')) if self.instance is not None else {}
        return [{'is_correct': bool(c['is_correct']) if 'is_correct' in c else rows.get(c.get('id'), False)}
                for c in choices]

    def _write_choices(self, question, choices):
        if choices is None:
            return
        keep = []
        for index, data in enumerate(choices):
            cid = data.pop('id', None)
            data.setdefault('order', index)
            if cid and question.choices.filter(pk=cid).exists():
                QuestionChoice.objects.filter(pk=cid).update(**data)
                keep.append(cid)
            else:
                keep.append(QuestionChoice.objects.create(question=question, **data).pk)
        question.choices.exclude(pk__in=keep).delete()

    @transaction.atomic
    def create(self, validated_data):
        choices = validated_data.pop('choices', None)
        speaking = validated_data.pop('speaking_config', None)
        question = Question.objects.create(**validated_data)
        self._write_choices(question, choices)
        if speaking is not None:
            SpeakingConfig.objects.create(question=question, **speaking)
        return question

    @transaction.atomic
    def update(self, instance, validated_data):
        choices = validated_data.pop('choices', None)
        speaking = validated_data.pop('speaking_config', None)
        instance = super().update(instance, validated_data)
        self._write_choices(instance, choices)
        if speaking is not None:
            # set on the instance: validation may have read the old row, and the answer shows this one
            instance.speaking_config = SpeakingConfig.objects.update_or_create(question=instance, defaults=speaking)[0]
        return instance


# ── Placements / tree ───────────────────────────────────────────────────────

class PlacementSerializer(serializers.ModelSerializer):
    kind = serializers.CharField(read_only=True)
    target_id = serializers.IntegerField(read_only=True)
    title = serializers.SerializerMethodField()

    class Meta:
        model = ContentPlacement
        fields = ('id', 'course', 'parent_module', 'kind', 'target_id', 'title', 'order')

    def get_title(self, obj):
        target = obj.target
        return getattr(target, 'title', None)


def staff_tree_ctx(nodes):
    """One query for the whole tree: the in-video question count of every lecture in it (course builder rows)."""
    from django.db.models import Count

    from interactive.models import LectureCheckpoint
    ids, stack = set(), list(nodes)
    while stack:
        n = stack.pop()
        if n['kind'] == 'lecture':
            ids.add(n['obj'].id)
        stack.extend(n['children'])
    counts = dict(LectureCheckpoint.objects.filter(lecture_id__in=ids).values('lecture_id')
                  .annotate(n=Count('id')).values_list('lecture_id', 'n')) if ids else {}
    return {'checkpoints': counts}


def serialize_staff_node(node, ctx):
    obj, kind = node['obj'], node['kind']
    item = {'id': obj.id, 'title': obj.title, 'is_active': obj.is_active}
    if kind == 'lecture':
        # additive (design fix plan PR 14): the real length and the in-video question count
        item.update(video_source=obj.video_source, video_provider=obj.video_provider, duration=obj.duration,
                    duration_seconds=obj.duration_seconds,
                    checkpoint_count=ctx.get('checkpoints', {}).get(obj.id, 0) if 'checkpoints' in ctx else None)
    elif kind == 'assessment':
        item.update(assessment_type=obj.assessment_type, question_count=getattr(obj, '_question_count', None),
                    total_marks=f"{getattr(obj, '_total_marks', None) or 0:.2f}")
    elif kind == 'document':
        item.update(content_type=obj.content_type, file_size=obj.file_size)
    return {
        'placement_id': node['placement'].pk, 'kind': kind, 'order': node['placement'].order, 'item': item,
        'children': [serialize_staff_node(c, ctx) for c in node['children']],
    }


# ── Courses ─────────────────────────────────────────────────────────────────

class CourseAudienceSerializer(serializers.ModelSerializer):
    education_system_name = serializers.CharField(source='education_system.name_ar', read_only=True)

    class Meta:
        model = CourseAudience
        fields = ('id', 'education_system', 'education_system_name', 'academic_grade')


class DashCourseSerializer(serializers.ModelSerializer):
    """Course CRUD with audience rows. Accepts legacy `education_systems` ids (→ audience, all grades)."""
    module_count = serializers.SerializerMethodField()
    lecture_count = serializers.SerializerMethodField()
    audiences = CourseAudienceSerializer(many=True, required=False)
    education_systems = serializers.ListField(child=serializers.IntegerField(), required=False, write_only=True)
    thumbnail_url = serializers.SerializerMethodField()
    enrollment_count = serializers.SerializerMethodField()

    class Meta:
        model = Course
        fields = ['id', 'title', 'description', 'thumbnail', 'thumbnail_url', 'price', 'is_active',
                  'access_days', 'access_until', 'is_for_all_systems', 'education_systems', 'audiences', 'english_level',
                  'order', 'module_count', 'lecture_count', 'enrollment_count', 'created_by', 'created_at', 'updated_at']
        read_only_fields = ('created_by', 'created_at', 'updated_at')
        extra_kwargs = {'thumbnail': {'required': False}}

    def to_representation(self, instance):
        data = super().to_representation(instance)
        data['education_systems'] = sorted({a.education_system_id for a in instance.audiences.all()})
        from core.feature_flags import is_enabled
        if not is_enabled('course_access_duration'):
            data.pop('access_days', None)        # flag OFF: the staff UI sees no duration fields at all
            data.pop('access_until', None)
        data['thumbnail'] = data.pop('thumbnail_url')
        data['thumbnail_url'] = data['thumbnail']
        return data

    def get_enrollment_count(self, obj):
        annotated = getattr(obj, 'enrollment_count', None)  # set by the list queryset
        return annotated if annotated is not None else obj.enrollments.count()

    def _reach(self, obj):
        cache = self.context.setdefault('_reach', {})
        if obj.pk not in cache:
            from courses.tree import reachable
            cache[obj.pk] = reachable(obj, active_only=False)
        return cache[obj.pk]

    def get_module_count(self, obj):
        return len(self._reach(obj).modules)

    def get_lecture_count(self, obj):
        return len(self._reach(obj).lectures)

    def get_thumbnail_url(self, obj):
        return public_url(obj.thumbnail, _req(self.context))

    def validate_thumbnail(self, value):
        if value:
            validate_image_upload(value)
        return value

    def validate(self, attrs):
        request = _req(self.context)
        user = getattr(request, 'user', None)
        if user and not (user.is_superuser or user.has_perm('courses.publish_course')):
            current = self.instance.is_active if self.instance else False
            if self.instance is None:
                attrs.setdefault('is_active', False)   # the model's default is active: a new course would go live
            if attrs.get('is_active', current) != current:
                raise serializers.ValidationError({'is_active': 'ليس لديك صلاحية نشر/إخفاء الكورسات.'})
        from core.feature_flags import is_enabled
        if not is_enabled('course_access_duration'):
            attrs.pop('access_days', None)       # flag OFF: the duration fields are not accepted (ignored, lifetime)
            attrs.pop('access_until', None)
        days = attrs.get('access_days', self.instance.access_days if self.instance else None)
        until = attrs.get('access_until', self.instance.access_until if self.instance else None)
        if days and until:
            raise serializers.ValidationError({'access_until': 'اختر مدة بالأيام أو تاريخ انتهاء ثابت، وليس الاثنين معاً.'})
        audiences = attrs.get('audiences')
        if audiences is not None:
            keys = [(a['education_system'].pk, a.get('academic_grade', '')) for a in audiences]
            if len(keys) != len(set(keys)):
                raise serializers.ValidationError({'audiences': 'يوجد جمهور مكرر.'})
        return attrs

    def _write_audiences(self, course, audiences, legacy_systems):
        if audiences is None and legacy_systems is not None:
            audiences = [{'education_system_id': es, 'academic_grade': ''} for es in legacy_systems]
        elif audiences is not None:
            audiences = [{'education_system_id': a['education_system'].pk,
                          'academic_grade': a.get('academic_grade', '')} for a in audiences]
        if audiences is None:
            return
        course.audiences.all().delete()
        CourseAudience.objects.bulk_create([CourseAudience(course=course, **a) for a in audiences])

    @transaction.atomic
    def create(self, validated_data):
        audiences = validated_data.pop('audiences', None)
        legacy = validated_data.pop('education_systems', None)
        course = Course.objects.create(**validated_data)
        self._write_audiences(course, audiences, legacy)
        return course

    @transaction.atomic
    def update(self, instance, validated_data):
        audiences = validated_data.pop('audiences', None)
        legacy = validated_data.pop('education_systems', None)
        instance = super().update(instance, validated_data)
        self._write_audiences(instance, audiences, legacy)
        return instance
