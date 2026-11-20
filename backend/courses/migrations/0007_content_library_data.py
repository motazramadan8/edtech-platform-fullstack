"""Data migration: legacy course structure → content library (non-destructive).

Forward:
  1. Legacy question types → canonical (CHOICES→MCQ, MULTI_CHOICES→MULTI_SELECT, REWRITE→SHORT_ANSWER).
  2. Course.education_systems (M2M) → CourseAudience(system, grade='' = all grades).
  3. Legacy tree (CourseModule.course/parent, Lecture/Document/Assessment.module) → ContentPlacement.
     Sibling order inside a module: sub-modules, lectures, documents, assessments; each by (order, title).
  4. Question.assessment → AssessmentQuestion(marks=1, order=question.order)  (1 mark = old scoring).
  5. Lecture video source: file ⇒ UPLOAD, else URL ⇒ EXTERNAL (+provider), else NONE.
Legacy columns are left untouched (rollback = reverse migration + old code).
Idempotent: rows are created with get_or_create / existence checks.
"""
import re

from django.db import migrations

LEGACY = {'CHOICES': 'MCQ', 'MULTI_CHOICES': 'MULTI_SELECT', 'REWRITE': 'SHORT_ANSWER'}
YOUTUBE_RE = re.compile(r'(?:youtu\.be/|youtube\.com/(?:watch\?(?:.*&)?v=|embed/|v/|shorts/|live/))([A-Za-z0-9_-]{11})')
VIMEO_RE = re.compile(r'vimeo\.com/(?:video/)?(\d+)')


def _key(obj):
    return (obj.order, obj.title or '', obj.pk)


def forwards(apps, schema_editor):
    Course = apps.get_model('courses', 'Course')
    CourseAudience = apps.get_model('courses', 'CourseAudience')
    CourseModule = apps.get_model('courses', 'CourseModule')
    Lecture = apps.get_model('courses', 'Lecture')
    Document = apps.get_model('courses', 'Document')
    Assessment = apps.get_model('courses', 'Assessment')
    Question = apps.get_model('courses', 'Question')
    AssessmentQuestion = apps.get_model('courses', 'AssessmentQuestion')
    ContentPlacement = apps.get_model('courses', 'ContentPlacement')

    # 1. question types
    for old, new in LEGACY.items():
        Question.objects.filter(question_type=old).update(question_type=new)

    # 2. audiences
    for course in Course.objects.prefetch_related('education_systems'):
        for es in course.education_systems.all():
            CourseAudience.objects.get_or_create(course=course, education_system=es, academic_grade='')

    # 3. placements
    def place(container, kind, obj, order):
        lookup = dict(container, **{kind: obj})
        if not ContentPlacement.objects.filter(**lookup).exists():
            ContentPlacement.objects.create(order=order, **lookup)

    roots = {}
    for m in CourseModule.objects.filter(parent__isnull=True, course__isnull=False):
        roots.setdefault(m.course_id, []).append(m)
    for course_id, modules in roots.items():
        for i, m in enumerate(sorted(modules, key=_key)):
            place({'course_id': course_id}, 'module', m, i * 10)

    for parent in CourseModule.objects.all():
        children = []
        children += [('module', m) for m in sorted(CourseModule.objects.filter(parent=parent).exclude(pk=parent.pk),
                                                   key=_key)]
        children += [('lecture', o) for o in sorted(Lecture.objects.filter(module=parent), key=_key)]
        children += [('document', o) for o in sorted(Document.objects.filter(module=parent), key=_key)]
        children += [('assessment', o) for o in sorted(Assessment.objects.filter(module=parent), key=_key)]
        for i, (kind, obj) in enumerate(children):
            place({'parent_module_id': parent.pk}, kind, obj, i * 10)

    # 4. assessment questions
    for q in Question.objects.filter(assessment__isnull=False):
        AssessmentQuestion.objects.get_or_create(
            assessment_id=q.assessment_id, question_id=q.pk, defaults={'order': q.order, 'marks': 1})

    # 5. video source
    for lec in Lecture.objects.all():
        if lec.video_file:
            lec.video_source, lec.metadata_status = 'UPLOAD', 'PENDING'
            lec.video_provider, lec.external_video_id = '', ''
        elif (lec.video_url or '').strip():
            lec.video_source = 'EXTERNAL'
            yt, vm = YOUTUBE_RE.search(lec.video_url), VIMEO_RE.search(lec.video_url)
            if yt:
                lec.video_provider, lec.external_video_id = 'YOUTUBE', yt.group(1)
            elif vm:
                lec.video_provider, lec.external_video_id = 'VIMEO', vm.group(1)
            else:
                lec.video_provider, lec.external_video_id = 'OTHER', ''
        else:
            lec.video_source = 'NONE'
        lec.save(update_fields=['video_source', 'video_provider', 'external_video_id', 'metadata_status'])


def backwards(apps, schema_editor):
    # Restore the legacy type names the pre-library grader/UI understood.
    Question = apps.get_model('courses', 'Question')
    for old, new in LEGACY.items():
        Question.objects.filter(question_type=new).update(question_type=old)
    # Placements / audiences / assessment-question rows are removed by reversing 0006.


class Migration(migrations.Migration):
    dependencies = [
        ('courses', '0006_content_library_schema'),
    ]

    operations = [
        migrations.RunPython(forwards, backwards),
    ]
