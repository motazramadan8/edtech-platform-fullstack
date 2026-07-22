from django.contrib import admin
from .models import Course, CourseModule, Lecture, Document, Assessment, Question, QuestionChoice


class QuestionChoiceInline(admin.TabularInline):
    model = QuestionChoice
    extra = 2
    fields = ('text', 'is_correct', 'order')


@admin.register(Question)
class QuestionAdmin(admin.ModelAdmin):
    list_display = ('assessment', 'question_type', 'order', 'text_preview')
    list_filter = ('question_type', 'assessment__module__course')
    inlines = [QuestionChoiceInline]

    def text_preview(self, obj):
        return obj.text[:80]
    text_preview.short_description = 'نص السؤال'


class QuestionInline(admin.StackedInline):
    model = Question
    extra = 1
    fields = ('question_type', 'text', 'image', 'max_selections', 'order')
    show_change_link = True


@admin.register(Assessment)
class AssessmentAdmin(admin.ModelAdmin):
    list_display = ('title', 'module', 'assessment_type', 'time_limit', 'order', 'is_active')
    list_filter = ('assessment_type', 'is_active', 'module__course')
    list_editable = ('order', 'is_active')
    inlines = [QuestionInline]


class LectureInline(admin.StackedInline):
    model = Lecture
    extra = 1
    fields = ('title', 'description', 'video_url', 'video_file', 'duration', 'order', 'is_active')


class DocumentInline(admin.StackedInline):
    model = Document
    extra = 1
    fields = ('title', 'description', 'file', 'order', 'is_active')


class AssessmentInline(admin.StackedInline):
    model = Assessment
    extra = 0
    fields = ('title', 'assessment_type', 'time_limit', 'order', 'is_active')
    show_change_link = True


class ChildModuleInline(admin.TabularInline):
    model = CourseModule
    fk_name = 'parent'
    extra = 0
    fields = ('title', 'description', 'order', 'is_active')
    show_change_link = True
    verbose_name = 'وحدة فرعية'
    verbose_name_plural = 'الوحدات الفرعية'


@admin.register(CourseModule)
class CourseModuleAdmin(admin.ModelAdmin):
    list_display = ('title', 'course', 'parent', 'order', 'is_active')
    list_filter = ('is_active', 'course')
    list_editable = ('order', 'is_active')
    list_select_related = ('course', 'parent')
    search_fields = ('title', 'course__title')
    inlines = [LectureInline, DocumentInline, AssessmentInline, ChildModuleInline]
    fieldsets = (
        (None, {
            'fields': ('course', 'parent', 'title', 'description', 'order', 'is_active')
        }),
    )

    def save_formset(self, request, form, formset, change):
        """Auto-assign parent's course to child modules created via inline."""
        instances = formset.save(commit=False)
        for instance in instances:
            if isinstance(instance, CourseModule) and not instance.course_id:
                instance.course = form.instance.course
            instance.save()
        formset.save_m2m()
        for obj in formset.deleted_objects:
            obj.delete()


class CourseModuleInline(admin.TabularInline):
    model = CourseModule
    fk_name = 'course'
    extra = 0
    fields = ('title', 'description', 'order', 'is_active')
    show_change_link = True
    verbose_name = 'وحدة رئيسية'
    verbose_name_plural = 'الوحدات الرئيسية'

    def get_queryset(self, request):
        return super().get_queryset(request).filter(parent=None)


@admin.register(Course)
class CourseAdmin(admin.ModelAdmin):
    list_display = ('title', 'price', 'is_for_all_systems', 'english_level', 'order', 'is_active', 'created_at')
    list_filter = ('is_active', 'is_for_all_systems', 'english_level', 'education_systems')
    list_editable = ('price', 'order', 'is_active')
    search_fields = ('title',)
    filter_horizontal = ('education_systems',)
    inlines = [CourseModuleInline]
    fieldsets = (
        (None, {
            'fields': ('title', 'description', 'thumbnail', 'price', 'order', 'is_active')
        }),
        ('الجمهور المستهدف', {
            'fields': ('is_for_all_systems', 'education_systems', 'english_level'),
            'description': 'إذا كان "لجميع الأنظمة التعليمية" مفعلاً، لا داعي لاختيار أنظمة بعينها.'
        }),
    )
