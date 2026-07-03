from rest_framework import serializers
from .models import Course, CourseModule, Lecture, Document, Assessment, Question, QuestionChoice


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


class CourseSerializer(serializers.ModelSerializer):
    modules = CourseModuleSummarySerializer(many=True, read_only=True)
    education_systems = serializers.SerializerMethodField()
    english_level_name = serializers.CharField(source='english_level.name_ar', read_only=True, default=None)
    module_count = serializers.IntegerField(source='modules.count', read_only=True)

    class Meta:
        model = Course
        fields = (
            'id', 'title', 'description', 'thumbnail',
            'is_for_all_systems', 'education_systems', 'english_level', 'english_level_name',
            'order', 'module_count', 'modules', 'created_at',
        )

    def get_education_systems(self, obj):
        return [{'id': es.id, 'name_ar': es.name_ar, 'name_en': es.name_en} for es in obj.education_systems.all()]


class CourseListSerializer(serializers.ModelSerializer):
    education_systems = serializers.SerializerMethodField()
    english_level_name = serializers.CharField(source='english_level.name_ar', read_only=True, default=None)
    module_count = serializers.IntegerField(source='modules.count', read_only=True)

    class Meta:
        model = Course
        fields = (
            'id', 'title', 'description', 'thumbnail',
            'is_for_all_systems', 'education_systems', 'english_level', 'english_level_name',
            'order', 'module_count',
        )

    def get_education_systems(self, obj):
        return [{'id': es.id, 'name_ar': es.name_ar, 'name_en': es.name_en} for es in obj.education_systems.all()]
