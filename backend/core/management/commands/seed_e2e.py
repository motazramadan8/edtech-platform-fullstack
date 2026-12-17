"""Build the course used by the local browser smoke test."""
import json
from pathlib import Path
from uuid import uuid4

from django.contrib.contenttypes.models import ContentType
from django.core.files import File
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.db.models.deletion import get_candidate_relations_to_delete

from core.dev_seed import refuse_in_production
from core.models import DemoRecord
from courses import hls, tasks
from courses.models import (
    Assessment, AssessmentQuestion, ContentPlacement, Course, CourseModule, Lecture, Question, QuestionChoice,
)
from interactive.models import LectureCheckpoint

TITLE = 'E2E smoke course'
DESCRIPTION = 'Browser smoke test fixture managed by seed_e2e.'
CHECKPOINT_SECONDS = 2


def track(obj):
    DemoRecord.objects.create(content_type=ContentType.objects.get_for_model(obj), object_id=obj.pk)
    return obj


def tracked(model):
    records = DemoRecord.objects.filter(content_type=ContentType.objects.get_for_model(model))
    return model.objects.filter(pk__in=records.values('object_id'))


def create_question(prompt, correct, distractors):
    question = track(Question.objects.create(text=prompt, question_type='MCQ'))
    for order, text in enumerate((correct, *distractors)):
        track(QuestionChoice.objects.create(question=question, text=text, is_correct=(order == 0), order=order))
    return question


def create_fixture():
    course = track(Course.objects.create(title=TITLE, description=DESCRIPTION, price=150, is_active=True,
                                         is_for_all_systems=True))
    module = track(CourseModule.objects.create(title='E2E smoke module'))
    lecture = track(Lecture.objects.create(title='E2E smoke lecture', video_source='UPLOAD'))
    exam = track(Assessment.objects.create(title='E2E smoke exam', assessment_type='EXAM', time_limit=10,
                                           max_attempts=2, is_active=True))
    track(ContentPlacement.objects.create(course=course, module=module, order=0))
    track(ContentPlacement.objects.create(parent_module=module, lecture=lecture, order=0))
    track(ContentPlacement.objects.create(parent_module=module, assessment=exam, order=1))

    question = create_question('Which word is a color?', 'Blue', ('Table', 'Seven'))
    track(LectureCheckpoint.objects.create(lecture=lecture, at_seconds=CHECKPOINT_SECONDS, question=question))
    for order, question in enumerate((
        create_question('Which word is an animal?', 'Cat', ('Chair', 'Book')),
        create_question('Which word is a number?', 'Three', ('Green', 'Door')),
    )):
        track(AssessmentQuestion.objects.create(assessment=exam, question=question, marks=1, order=order))
    return course


def question_result(question):
    return {'prompt': question.text, 'correct': question.choices.get(is_correct=True).text}


def delete_owned(obj):
    record = DemoRecord.objects.filter(content_type=ContentType.objects.get_for_model(obj), object_id=obj.pk)
    if not record.exists():
        raise CommandError(f'Cannot reset seed_e2e: {obj._meta.object_name} {obj.pk} is outside the fixture.')
    # Owned dependents are deleted first. Any remaining reverse relation could cause a
    # cascade, a SET_NULL update, or a protected-object error on a row we do not own.
    for relation in get_candidate_relations_to_delete(obj._meta):
        field = relation.field
        if relation.related_model._base_manager.filter(**{field.name: obj}).exists():
            raise CommandError(f'Cannot reset seed_e2e: {obj._meta.object_name} {obj.pk} has related '
                               f'{relation.related_model._meta.object_name} data outside the fixture.')
    obj.delete()
    record.delete()


def hls_ready(lecture):
    # The status and directory are the checks in courses.hls.playback_url().
    return (lecture.video_source == 'UPLOAD' and bool(lecture.video_file)
            and lecture.hls_status == 'READY' and bool(lecture.hls_dir))


class Command(BaseCommand):
    help = 'Seed the local browser smoke-test course and print its IDs and answers as JSON.'

    def add_arguments(self, parser):
        parser.add_argument('--video', type=Path, help='Path to an MP4 (required when no ready upload exists).')
        parser.add_argument('--reset', action='store_true', help='Recreate the fixture and transcode the video again.')

    def handle(self, *args, **options):
        refuse_in_production('seed_e2e')
        path = options['video']
        reset = options['reset']
        new_upload = None
        new_hls_dir = ''
        try:
            with transaction.atomic():
                # Serialize seed_e2e runs even before there is a course row to lock.
                course_type = ContentType.objects.get_for_model(Course)
                ContentType.objects.select_for_update().get(pk=course_type.pk)
                course = tracked(Course).filter(title=TITLE, description=DESCRIPTION).first()
                if course is None and path is None:
                    raise CommandError('--video is required to create the seed_e2e lecture.')

                root, video, exam_slot, checkpoint = self.fixture(course or create_fixture())
                lecture = video.lecture
                exam = exam_slot.assessment
                old_upload_name = lecture.video_file.name
                storage = lecture.video_file.storage
                old_hls_dir = lecture.hls_dir

                if not hls_ready(lecture) and path is None:
                    raise CommandError('--video is required when the seed_e2e lecture is not HLS-ready.')
                if reset and course is not None:
                    self.reset_fixture(course, root, video, exam_slot, checkpoint)
                    root, video, exam_slot, checkpoint = self.fixture(create_fixture())
                    lecture, exam = video.lecture, exam_slot.assessment

                if not hls_ready(lecture):
                    if path is not None:
                        new_upload = self.upload(lecture, path)
                    else:
                        lecture.video_file = old_upload_name
                    lecture.hls_status = 'NONE'
                    lecture.hls_dir = ''
                    lecture.hls_key = ''
                    lecture.hls_renditions = []
                    lecture.save(update_fields=['video_file', 'hls_status', 'hls_dir', 'hls_key', 'hls_renditions'])
                    self.process_video(lecture)
                    new_hls_dir = lecture.hls_dir
                    if not hls_ready(lecture):
                        raise CommandError(f'Lecture {lecture.pk} is not HLS-ready ({lecture.hls_status}).')
                    if old_hls_dir and old_hls_dir != new_hls_dir:
                        transaction.on_commit(lambda: hls.delete_dir(old_hls_dir), robust=True)
                    if old_upload_name and old_upload_name != lecture.video_file.name:
                        transaction.on_commit(lambda: storage.delete(old_upload_name), robust=True)

                result = {
                    'course_id': root.course_id,
                    'module_id': root.module_id,
                    'lecture_id': lecture.pk,
                    'exam_id': exam.pk,
                    'checkpoint': {'id': checkpoint.pk, 'at_seconds': checkpoint.at_seconds,
                                   **question_result(checkpoint.question)},
                    'exam': [question_result(link.question) for link in exam.assessment_questions.all()],
                }
        except Exception:
            if new_upload:
                new_upload.storage.delete(new_upload.name)
            hls.delete_dir(new_hls_dir)
            raise
        self.stdout.write(json.dumps(result, ensure_ascii=False))

    @staticmethod
    def upload(lecture, path):
        path = Path(path)
        if path.suffix.lower() != '.mp4':
            raise CommandError('--video must point to an MP4 file.')
        try:
            with path.open('rb') as source:
                lecture.video_file.save(f'seed-e2e-{uuid4().hex}.mp4', File(source), save=False)
        except OSError as exc:
            raise CommandError(f'Could not upload --video {path}: {exc}') from exc
        return lecture.video_file

    @staticmethod
    def process_video(lecture):
        try:
            tasks.extract_video_metadata(lecture.pk)
            tasks.transcode_lecture_hls(lecture.pk)
        except Exception as exc:
            raise CommandError(f'HLS preparation failed for lecture {lecture.pk}: {exc}') from exc
        lecture.refresh_from_db()

    @staticmethod
    def fixture(course):
        placements = tracked(ContentPlacement)
        try:
            root = placements.get(course=course, module_id__in=tracked(CourseModule))
            video = placements.select_related('lecture').get(parent_module_id=root.module_id,
                                                             lecture_id__in=tracked(Lecture))
            exam = placements.select_related('assessment').get(parent_module_id=root.module_id,
                                                               assessment_id__in=tracked(Assessment))
            checkpoint = tracked(LectureCheckpoint).select_related('question').get(lecture=video.lecture)
        except (ContentPlacement.DoesNotExist, ContentPlacement.MultipleObjectsReturned,
                LectureCheckpoint.DoesNotExist, LectureCheckpoint.MultipleObjectsReturned) as exc:
            raise CommandError('The seed_e2e fixture has missing or duplicate placements or checkpoints.') from exc
        return root, video, exam, checkpoint

    @staticmethod
    def reset_fixture(course, root, video, exam_slot, checkpoint):
        exam = exam_slot.assessment
        lecture = video.lecture
        links = list(exam.assessment_questions.select_related('question'))
        questions = [checkpoint.question, *(link.question for link in links)]
        for row in (checkpoint, *links, video, exam_slot, root, lecture, exam, root.module, course):
            delete_owned(row)
        for question in questions:
            for choice in question.choices.all():
                delete_owned(choice)
            delete_owned(question)
