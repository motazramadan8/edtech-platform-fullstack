from django import forms
from django.contrib import admin
from django.core.exceptions import ValidationError
from django.forms.models import BaseInlineFormSet

from core.feature_entitlements import GatedAdminMixin, is_feature_enabled

from .answer_key import (
    LOCKED_MESSAGE, SHAPE_LOCKED_MESSAGE, key_changes, question_has_attempts, shape_changes,
)
from .models import (
    Assessment, AssessmentAttempt, AssessmentQuestion, AssessmentStart, ContentPlacement, Course, CourseAudience,
    CourseModule, Document, Lecture, Question, QuestionChoice, QuestionTopic,
)


class CourseAudienceInline(admin.TabularInline):
    model = CourseAudience
    extra = 0


class RootPlacementInline(admin.TabularInline):
    """Course / module contents. While `exams` is OFF the inline offers no assessment and leaves the assessment
    placements out (they stay in the database, untouched; docs/design/all-modules-behind-flags.md §3.1)."""
    model = ContentPlacement
    fk_name = 'course'
    extra = 0
    fields = ('module', 'lecture', 'document', 'assessment', 'order')
    raw_id_fields = ('module', 'lecture', 'document', 'assessment')

    def get_fields(self, request, obj=None):
        fields = super().get_fields(request, obj)
        return fields if is_feature_enabled('exams') else [f for f in fields if f != 'assessment']

    def get_queryset(self, request):
        qs = super().get_queryset(request)
        return qs if is_feature_enabled('exams') else qs.filter(assessment__isnull=True)


class ChildPlacementInline(RootPlacementInline):
    fk_name = 'parent_module'


@admin.register(Course)
class CourseAdmin(admin.ModelAdmin):
    list_display = ('title', 'price', 'is_active', 'is_for_all_systems', 'order')
    list_filter = ('is_active', 'is_for_all_systems')
    search_fields = ('title',)
    exclude = ('education_systems',)  # deprecated; audience rows are the source of truth
    inlines = [CourseAudienceInline, RootPlacementInline]


@admin.register(CourseModule)
class CourseModuleAdmin(admin.ModelAdmin):
    list_display = ('title', 'is_active', 'created_by', 'updated_at')
    search_fields = ('title',)
    exclude = ('course', 'parent', 'order')
    inlines = [ChildPlacementInline]


@admin.register(Lecture)
class LectureAdmin(admin.ModelAdmin):
    list_display = ('title', 'video_source', 'video_provider', 'metadata_status', 'is_active')
    list_filter = ('video_source', 'is_active')
    search_fields = ('title',)
    exclude = ('module', 'order')
    readonly_fields = ('video_provider', 'external_video_id', 'duration_seconds', 'video_width', 'video_height',
                       'video_size_bytes', 'metadata_status')


@admin.register(Document)
class DocumentAdmin(admin.ModelAdmin):
    list_display = ('title', 'content_type', 'file_size', 'is_active')
    search_fields = ('title',)
    exclude = ('module', 'order')


class AssessmentQuestionInline(admin.TabularInline):
    model = AssessmentQuestion
    extra = 0
    raw_id_fields = ('question',)


@admin.register(Assessment)
class AssessmentAdmin(GatedAdminMixin, admin.ModelAdmin):
    feature_key = 'exams'
    list_display = ('title', 'assessment_type', 'time_limit', 'is_active')
    list_filter = ('assessment_type', 'is_active')
    search_fields = ('title',)
    exclude = ('module', 'order')
    inlines = [AssessmentQuestionInline]


class QuestionChoiceFormSet(BaseInlineFormSet):
    """Answered questions keep their answer key here too (courses.answer_key)."""

    def clean(self):
        super().clean()
        incoming = []
        for form in self.forms:
            data = getattr(form, 'cleaned_data', None)
            if not data or data.get('DELETE'):
                continue
            incoming.append({'id': form.instance.pk, 'is_correct': bool(data.get('is_correct'))})
        if key_changes(self.instance, incoming) and question_has_attempts(self.instance.pk):
            raise ValidationError(str(LOCKED_MESSAGE))


class QuestionChoiceInline(admin.TabularInline):
    model = QuestionChoice
    formset = QuestionChoiceFormSet
    extra = 0


class QuestionAdminForm(forms.ModelForm):
    """Answered questions keep their type and multi-select limit here too (courses.answer_key)."""

    def clean(self):
        cleaned = super().clean()
        shape = {k: cleaned[k] for k in ('question_type', 'max_selections') if k in cleaned}
        # self.instance still holds the saved values here (the form copies cleaned_data onto it only after clean)
        if shape_changes(self.instance, shape) and question_has_attempts(self.instance.pk):
            raise ValidationError(str(SHAPE_LOCKED_MESSAGE))
        if cleaned.get('image') is False:   # "clear" ticked: the description goes with the picture
            cleaned['image_alt'] = ''
        return cleaned


@admin.register(Question)
class QuestionAdmin(admin.ModelAdmin):
    form = QuestionAdminForm
    list_display = ('__str__', 'question_type', 'difficulty', 'default_marks', 'topic', 'is_active')
    list_filter = ('question_type', 'difficulty', 'topic', 'is_active')
    search_fields = ('text',)
    exclude = ('assessment', 'order')
    inlines = [QuestionChoiceInline]


admin.site.register(QuestionTopic)


@admin.register(AssessmentAttempt)
class AssessmentAttemptAdmin(GatedAdminMixin, admin.ModelAdmin):
    feature_key = 'exams'
    list_display = ('user', 'assessment', 'score_pct', 'marks_awarded', 'total_marks', 'submitted_at')
    readonly_fields = [f.name for f in AssessmentAttempt._meta.fields]

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False  # historical records are immutable


@admin.register(AssessmentStart)
class AssessmentStartAdmin(GatedAdminMixin, admin.ModelAdmin):
    feature_key = 'exams'
    """Read-only: written by the start/submit API only (SEC-3)."""
    list_display = ('user', 'assessment', 'course', 'started_at', 'attempt', 'submitted_late', 'made_at_submit')
    list_filter = ('submitted_late', 'made_at_submit')
    readonly_fields = [f.name for f in AssessmentStart._meta.fields]

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False
