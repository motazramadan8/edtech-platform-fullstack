from rest_framework import serializers
from .models import Course, CourseModule, Lecture, Document, Assessment, Question, QuestionChoice


class CourseAccessMixin(serializers.Serializer):
    """Adds pricing / access flags to a course serializer, scoped to the request user."""
    is_free = serializers.BooleanField(read_only=True)
    has_access = serializers.SerializerMethodField()
    is_enrolled = serializers.SerializerMethodField()
    in_cart = serializers.SerializerMethodField()

    def _user(self):
        request = self.context.get('request')
        return getattr(request, 'user', None)

    def get_has_access(self, obj):
        from payments.access import has_course_access
        return has_course_access(self._user(), obj)

    def get_is_enrolled(self, obj):
        user = self._user()
        if not (user and user.is_authenticated):
            return False
        from payments.models import Enrollment
        return Enrollment.objects.filter(user=user, course=obj).exists()

    def get_in_cart(self, obj):
        user = self._user()
        if not (user and user.is_authenticated):
            return False
        from payments.models import CartItem
        return CartItem.objects.filter(cart__user=user, course=obj).exists()


class QuestionChoiceSerializer(serializers.ModelSerializer):
    class Meta:
        model = QuestionChoice
        fields = ('id', 'text', 'is_correct', 'order')


class QuestionSerializer(serializers.ModelSerializer):
    choices = QuestionChoiceSerializer(many=True, read_only=True)

    class Meta:
        model = Question
        fields = ('id', 'question_type', 'text', 'image', 'order', 'max_selections', 'choices')


class AssessmentSerializer(serializers.ModelSerializer):
    questions = QuestionSerializer(many=True, read_only=True)
    question_count = serializers.IntegerField(source='questions.count', read_only=True)

    class Meta:
        model = Assessment
        fields = ('id', 'title', 'description', 'assessment_type', 'time_limit', 'order', 'question_count', 'questions')


class AssessmentListSerializer(serializers.ModelSerializer):
    question_count = serializers.IntegerField(source='questions.count', read_only=True)

    class Meta:
        model = Assessment
        fields = ('id', 'title', 'description', 'assessment_type', 'time_limit', 'order', 'question_count')


class LectureSerializer(serializers.ModelSerializer):
    class Meta:
        model = Lecture
        fields = ('id', 'title', 'description', 'video_url', 'video_file', 'duration', 'order')


class DocumentSerializer(serializers.ModelSerializer):
    class Meta:
        model = Document
        fields = ('id', 'title', 'description', 'file', 'order')


class CourseModuleSerializer(serializers.ModelSerializer):
    lectures = LectureSerializer(many=True, read_only=True)
    documents = DocumentSerializer(many=True, read_only=True)
    assessments = AssessmentListSerializer(many=True, read_only=True)
    children = serializers.SerializerMethodField()
    lecture_count = serializers.IntegerField(source='lectures.count', read_only=True)
    document_count = serializers.IntegerField(source='documents.count', read_only=True)
    assessment_count = serializers.IntegerField(source='assessments.count', read_only=True)

    class Meta:
        model = CourseModule
        fields = (
            'id', 'title', 'description', 'image', 'order',
            'lecture_count', 'document_count', 'assessment_count',
            'lectures', 'documents', 'assessments', 'children',
        )

    def get_children(self, obj):
        qs = obj.children.filter(is_active=True).order_by('order', 'title')
        return CourseModuleSerializer(qs, many=True, context=self.context).data


class CourseModuleSummarySerializer(serializers.ModelSerializer):
    lecture_count = serializers.IntegerField(source='lectures.count', read_only=True)
    document_count = serializers.IntegerField(source='documents.count', read_only=True)
    assessment_count = serializers.IntegerField(source='assessments.count', read_only=True)

    class Meta:
        model = CourseModule
        fields = ('id', 'title', 'description', 'image', 'order', 'lecture_count', 'document_count', 'assessment_count')


class CourseSerializer(CourseAccessMixin, serializers.ModelSerializer):
    modules = CourseModuleSummarySerializer(many=True, read_only=True)
    education_systems = serializers.SerializerMethodField()
    english_level_name = serializers.CharField(source='english_level.name_ar', read_only=True, default=None)
    module_count = serializers.IntegerField(source='modules.count', read_only=True)

    class Meta:
        model = Course
        fields = (
            'id', 'title', 'description', 'thumbnail',
            'price', 'is_free', 'has_access', 'is_enrolled', 'in_cart',
            'is_for_all_systems', 'education_systems', 'english_level', 'english_level_name',
            'order', 'module_count', 'modules', 'created_at',
        )

    def get_education_systems(self, obj):
        return [{'id': es.id, 'name_ar': es.name_ar, 'name_en': es.name_en} for es in obj.education_systems.all()]


class CourseListSerializer(CourseAccessMixin, serializers.ModelSerializer):
    education_systems = serializers.SerializerMethodField()
    english_level_name = serializers.CharField(source='english_level.name_ar', read_only=True, default=None)
    module_count = serializers.IntegerField(source='modules.count', read_only=True)
    top_module_count = serializers.SerializerMethodField()
    modules_preview = serializers.SerializerMethodField()

    class Meta:
        model = Course
        fields = (
            'id', 'title', 'description', 'thumbnail',
            'price', 'is_free', 'has_access', 'is_enrolled', 'in_cart',
            'is_for_all_systems', 'education_systems', 'english_level', 'english_level_name',
            'order', 'module_count', 'top_module_count', 'modules_preview', 'created_at',
        )

    def get_education_systems(self, obj):
        return [{'id': es.id, 'name_ar': es.name_ar, 'name_en': es.name_en} for es in obj.education_systems.all()]

    def get_top_module_count(self, obj):
        return obj.modules.filter(parent=None, is_active=True).count()

    def get_modules_preview(self, obj):
        # Only the first few top-level modules — the card shows a short preview.
        mods = (
            obj.modules.filter(parent=None, is_active=True)
            .order_by('order', 'title')
            .values('id', 'title')[:5]
        )
        return list(mods)
