"""Lecture studio API, /api/dashboard/studio/ (docs/design/interactive-lectures.md §2, §5).

Every view: `lecture_studio` FIRST and, for chapters / questions, that feature too (404 while either is off), then
LectureStudioPermission, then (writes) require_edit on the lecture. Attaching a question also needs
courses.view_question. The staff payloads here DO carry answers and feedback: they are for people who may edit the
lecture.
"""
from django.db import transaction
from django.shortcuts import get_object_or_404
from rest_framework import status
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.parsers import JSONParser, MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView

from core.feature_entitlements import is_feature_enabled, requires_feature
from core.permissions import can_manage_object
from courses import hls
from courses.hls_views import PREVIEW_COURSE_ID
from courses.models import Lecture, Question
from courses.question_types import normalize_question_type
from courses.tasks import minutes_for, schedule_video_metadata
from courses.video import apply_video_source
from media_access.signing import signed_url
from media_access.validators import validate_video_upload
from media_access.video_storage import video_storage

from . import services
from .models import LectureChapter, LectureCheckpoint
from .permissions import LectureStudioPermission, require_edit
from .results import results_for_lecture

MAX_EXTERNAL_DURATION = 24 * 3600


STUDIO = 'lecture_studio'


def studio_feature_gates(feature):
    """`lecture_studio` always, plus the view's own feature (chapters / questions) when it is another one."""
    keys = [STUDIO] + ([feature] if feature != STUDIO else [])
    return [requires_feature(k)() for k in keys]


class _Studio(APIView):
    feature = STUDIO

    def get_permissions(self):
        return [*studio_feature_gates(self.feature), LectureStudioPermission()]

    def lecture(self, *, edit=False):
        lecture = get_object_or_404(Lecture, pk=self.kwargs['pk'])
        if edit:
            require_edit(self.request.user, lecture)
        return lecture


def _preview(lecture, request):
    if lecture.video_source == 'UPLOAD':
        if lecture.hls_status == 'READY' and lecture.hls_dir:
            token = hls.make_token(lecture, request.user, PREVIEW_COURSE_ID)
            return {'kind': 'hls', 'src': request.build_absolute_uri(f'/api/courses/hls/{token}/master.m3u8')}
        if lecture.video_file:
            return {'kind': 'file', 'src': video_storage().signed_url(lecture.video_file, request=request)}
        return None
    if lecture.video_source == 'VSTREAM':
        video = lecture.vstream_video if is_feature_enabled('vstream_video') else None
        # no address here: the player asks for one (vstream.playback.StaffPlaybackView). `src` only names the video.
        return {'kind': 'vstream', 'src': video.uuid} if video and video.status == 'READY' else None
    if lecture.video_source == 'EXTERNAL':
        provider = (lecture.video_provider or '').lower()
        if provider in ('youtube', 'vimeo') and lecture.external_video_id:
            return {'kind': provider, 'src': lecture.external_video_id}
        return {'kind': 'url', 'src': lecture.video_url} if lecture.video_url else None
    return None


def status_payload(lecture):
    return {'metadata_status': lecture.metadata_status, 'hls_status': lecture.hls_status,
            'duration_seconds': lecture.duration_seconds, 'renditions': lecture.hls_renditions or [],
            'video_source': lecture.video_source}


def past_end(at_seconds, duration):
    return bool(duration) and at_seconds >= duration


def out_of_range(lecture):
    """Chapters / active questions that start at or after the end of the current video (it was replaced by a
    shorter one). Students are still asked such a question, just before the end (services.effective_at); the
    studio shows these so staff move them."""
    duration = services.lecture_duration(lecture)
    if not duration:
        return {'chapters': 0, 'checkpoints': 0}
    return {'chapters': LectureChapter.objects.filter(lecture=lecture, start_seconds__gte=duration).count(),
            'checkpoints': LectureCheckpoint.objects.filter(lecture=lecture, is_active=True,
                                                            at_seconds__gte=duration).count()}


def studio_payload(lecture, request):
    vstream = {}
    if is_feature_enabled('vstream_video'):   # the key exists only while the feature is on
        from vstream.upload import latest_for
        vstream = {'vstream': latest_for(lecture)}
    return {'id': lecture.pk, 'title': lecture.title, 'description': lecture.description,
            'video_source': lecture.video_source, 'video_provider': lecture.video_provider,
            'has_video': (bool(lecture.video_file) or bool(lecture.video_url)
                          or (lecture.video_source == 'VSTREAM' and lecture.vstream_video_id is not None)),
            **status_payload(lecture), 'preview': _preview(lecture, request),
            'can_edit': can_manage_object(request.user, lecture), 'out_of_range': out_of_range(lecture),
            'published': lecture.is_active, **vstream}


class StudioLectureCreateView(_Studio):
    """POST /api/dashboard/studio/lectures/ {title, description, is_active?}: a draft lecture to upload into.

    `is_active` is optional (the redesigned studio sends false so a new lecture starts hidden until published).
    Absent, the lecture gets the model default exactly as before; present, it must be a JSON boolean."""
    write_permission = 'courses.add_lecture'

    def post(self, request):
        title = (request.data.get('title') or '').strip()
        if not title or len(title) > 200:
            raise ValidationError({'title': 'العنوان مطلوب (حتى 200 حرف).'})
        extra = {}
        if 'is_active' in request.data:
            is_active = request.data.get('is_active')
            if type(is_active) is not bool:
                raise ValidationError({'is_active': 'قيمة غير صالحة.'})
            extra['is_active'] = is_active
        lecture = Lecture.objects.create(title=title, description=str(request.data.get('description') or ''),
                                         video_source='NONE', created_by=request.user, **extra)
        return Response(studio_payload(lecture, request), status=status.HTTP_201_CREATED)


class StudioLectureView(_Studio):
    """GET / PATCH /api/dashboard/studio/lectures/<pk>/"""

    def get(self, request, pk):
        return Response(studio_payload(self.lecture(), request))

    def patch(self, request, pk):
        lecture = self.lecture(edit=True)
        if 'title' in request.data:
            title = (request.data.get('title') or '').strip()
            if not title or len(title) > 200:
                raise ValidationError({'title': 'العنوان مطلوب (حتى 200 حرف).'})
            lecture.title = title
        if 'description' in request.data:
            lecture.description = str(request.data.get('description') or '')
        lecture.save(update_fields=['title', 'description', 'updated_at'])
        return Response(studio_payload(lecture, request))


class StudioPublishView(_Studio):
    """POST /api/dashboard/studio/lectures/<pk>/publish/ {published: bool}: show the lecture to students or hide it.

    Publishing is the lecture's existing `is_active` (an inactive lecture is left out of every course tree for
    students, courses.tree.reachable_many); no new field. The same rule as the other studio writes:
    courses.change_lecture and may-edit-this-lecture."""
    parser_classes = [JSONParser]

    def post(self, request, pk):
        lecture = self.lecture(edit=True)
        published = request.data.get('published') if isinstance(request.data, dict) else None
        if type(published) is not bool:
            raise ValidationError({'published': 'قيمة غير صالحة.'})
        if lecture.is_active != published:
            lecture.is_active = published
            lecture.save(update_fields=['is_active', 'updated_at'])
        return Response(studio_payload(lecture, request))


class StudioUploadTicketView(_Studio):
    """POST /api/dashboard/studio/lectures/<pk>/upload/ {filename, size}: where and how the browser uploads."""

    def post(self, request, pk):
        lecture = self.lecture(edit=True)
        size = request.data.get('size')
        return Response(video_storage().begin_upload(
            lecture, request=request, filename=str(request.data.get('filename') or ''),
            size=size if type(size) is int else 0))


class StudioUploadFileView(_Studio):
    """POST /api/dashboard/studio/lectures/<pk>/upload/file/ (multipart video_file): the "proxy" ticket target.
    Same validation and the same processing (metadata + encrypted HLS) as the Library form."""
    parser_classes = [MultiPartParser]

    def post(self, request, pk):
        lecture = self.lecture(edit=True)
        upload = request.FILES.get('video_file')
        if upload is None:
            raise ValidationError({'video_file': 'الملف مطلوب.'})
        try:
            validate_video_upload(upload)
        except Exception as exc:   # Django ValidationError → 400 with its messages
            raise ValidationError({'video_file': getattr(exc, 'messages', [str(exc)])})
        with transaction.atomic():
            video_storage().save_upload(lecture, upload)
            lecture.video_source, lecture.video_url = 'UPLOAD', ''
            apply_video_source(lecture)
            lecture.save()
            schedule_video_metadata(lecture)
        lecture.refresh_from_db()
        return Response(studio_payload(lecture, request), status=status.HTTP_201_CREATED)


class StudioStatusView(_Studio):
    """GET /api/dashboard/studio/lectures/<pk>/status/: polled by the studio while processing."""

    def get(self, request, pk):
        return Response(status_payload(self.lecture()))


class StudioDurationView(_Studio):
    """POST /api/dashboard/studio/lectures/<pk>/duration/ {duration_seconds}: an external (YouTube / Vimeo) video's
    length as the studio player reports it (design Q5). Only when the server does not know it yet."""

    def post(self, request, pk):
        lecture = self.lecture(edit=True)
        value = request.data.get('duration_seconds')
        if lecture.video_source != 'EXTERNAL':
            raise ValidationError({'detail': 'مدة الفيديو المرفوع تُستخرج تلقائياً.'})
        if type(value) is not int or not 1 <= value <= MAX_EXTERNAL_DURATION:
            raise ValidationError({'duration_seconds': 'قيمة غير صالحة.'})
        if lecture.duration_seconds is None:
            # the minutes follow the real length (design audit finding #1)
            Lecture.objects.filter(pk=lecture.pk, duration_seconds__isnull=True).update(
                duration_seconds=value, duration=minutes_for(value))
            lecture.refresh_from_db()
        return Response(status_payload(lecture))


class StudioChaptersView(_Studio):
    """GET / PUT (replace all) /api/dashboard/studio/lectures/<pk>/chapters/"""
    feature = 'lecture_chapters'
    parser_classes = [JSONParser]

    def get(self, request, pk):
        return Response(services.chapter_payload(self.lecture()))

    def put(self, request, pk):
        lecture = self.lecture(edit=True)
        items = request.data.get('chapters') if isinstance(request.data, dict) else None
        clean = services.validate_chapters(items, services.lecture_duration(lecture))
        with transaction.atomic():
            LectureChapter.objects.filter(lecture=lecture).delete()
            LectureChapter.objects.bulk_create([LectureChapter(lecture=lecture, created_by=request.user, **c)
                                                for c in clean])
        return Response(services.chapter_payload(lecture))


def staff_checkpoint_payload(cp, attempts=0, *, request=None):
    q = cp.question
    return {'id': cp.id, 'at_seconds': cp.at_seconds, 'on_wrong': cp.on_wrong, 'is_active': cp.is_active,
            'past_end': past_end(cp.at_seconds, services.lecture_duration(cp.lecture)),
            'feedback_correct': cp.feedback_correct, 'feedback_wrong': cp.feedback_wrong, 'attempts': attempts,
            'question': {'id': q.id, 'question_type': normalize_question_type(q.question_type), 'text': q.text,
                         # Absolute: the dashboard is another origin and uses it as an <img src>.
                         'image_url': signed_url(q.image, request),
                         'image_alt': q.image_alt,
                         'max_selections': q.max_selections,
                         'choices': [{'id': c.id, 'text': c.text, 'order': c.order, 'is_correct': c.is_correct}
                                     for c in q.choices.all()]}}


def _checkpoint_fields(data, *, partial, user):
    out = {}
    for key in ('at_seconds', 'question', 'on_wrong', 'feedback_correct', 'feedback_wrong'):
        if key in data:
            out[key] = data[key]
        elif not partial and key in ('at_seconds', 'question'):
            raise ValidationError({key: 'مطلوب.'})
    if 'question' in out:
        qid = out['question']
        if type(qid) is not int:
            raise ValidationError({'question': 'قيمة غير صالحة.'})
        # The staff payload returns the question's correct choices: only for someone who may read the bank.
        # (Django model permission: the bank has no per-question visibility rule.)
        if not (user.is_superuser or user.has_perm('courses.view_question')):
            raise PermissionDenied('لا تملك صلاحية عرض بنك الأسئلة.')
        out['question'] = get_object_or_404(Question, pk=qid)
    for key in ('feedback_correct', 'feedback_wrong'):
        if key in out:
            if not isinstance(out[key], str) or len(out[key]) > 2000:
                raise ValidationError({key: 'نص غير صالح (حتى 2000 حرف).'})
    return out


class StudioCheckpointsView(_Studio):
    """GET / POST /api/dashboard/studio/lectures/<pk>/checkpoints/"""
    feature = 'interactive_questions'
    parser_classes = [JSONParser]

    def get(self, request, pk):
        lecture = self.lecture()
        cps = (LectureCheckpoint.objects.filter(lecture=lecture, is_active=True)
               .select_related('question', 'lecture').prefetch_related('question__choices').order_by('at_seconds'))
        counts = {}
        for cp_id in LectureCheckpoint.objects.filter(lecture=lecture).values_list('attempts__checkpoint_id', flat=True):
            if cp_id:
                counts[cp_id] = counts.get(cp_id, 0) + 1
        return Response([staff_checkpoint_payload(cp, counts.get(cp.id, 0), request=request) for cp in cps])

    def post(self, request, pk):
        lecture = self.lecture(edit=True)
        fields = _checkpoint_fields(request.data, partial=False, user=request.user)
        fields.setdefault('on_wrong', 'continue')
        services.validate_checkpoint(lecture=lecture, at_seconds=fields['at_seconds'], question=fields['question'],
                                     on_wrong=fields['on_wrong'])
        cp = LectureCheckpoint.objects.create(lecture=lecture, created_by=request.user, **fields)
        return Response(staff_checkpoint_payload(cp, request=request), status=status.HTTP_201_CREATED)


class StudioCheckpointDetailView(_Studio):
    """PATCH / DELETE /api/dashboard/studio/lectures/<pk>/checkpoints/<cp>/ (delete = deactivate when answered)."""
    feature = 'interactive_questions'
    parser_classes = [JSONParser]

    def checkpoint(self):
        """The checkpoint row, LOCKED until the request's transaction ends: a concurrent edit, removal or first
        student answer waits instead of being overwritten (no stale write)."""
        lecture = self.lecture(edit=True)
        return get_object_or_404(LectureCheckpoint.objects.select_for_update(), pk=self.kwargs['cp'], lecture=lecture,
                                 is_active=True)

    @transaction.atomic
    def patch(self, request, pk, cp):
        checkpoint = self.checkpoint()
        fields = _checkpoint_fields(request.data, partial=True, user=request.user)
        merged = {'at_seconds': checkpoint.at_seconds, 'question': checkpoint.question,
                  'on_wrong': checkpoint.on_wrong, **fields}
        services.validate_checkpoint(lecture=checkpoint.lecture, at_seconds=merged['at_seconds'],
                                     question=merged['question'], on_wrong=merged['on_wrong'], exclude_id=checkpoint.pk)
        if checkpoint.attempts.exists():
            if 'question' in fields and fields['question'].pk != checkpoint.question_id:
                raise ValidationError({'question': 'لا يمكن تغيير سؤال أجاب عليه طلاب؛ احذفه وأضف سؤالاً جديداً.',
                                       'code': 'answered_locked'})
            if 'on_wrong' in fields and fields['on_wrong'] != checkpoint.on_wrong:
                # Students already answered under the current rule (some were shown the answer under
                # `continue`); changing it would reopen or close their question after the fact.
                raise ValidationError({'on_wrong': 'لا يمكن تغيير ما يحدث عند الإجابة الخاطئة بعد أن أجاب طلاب على '
                                                   'هذا السؤال؛ احذفه وأضف سؤالاً جديداً.',
                                       'code': 'answered_locked'})
        for k, v in fields.items():
            setattr(checkpoint, k, v)
        checkpoint.save(update_fields=[*fields, 'updated_at'])   # only what this request changed
        checkpoint.refresh_from_db()
        return Response(staff_checkpoint_payload(checkpoint, checkpoint.attempts.count(), request=request))

    @transaction.atomic
    def delete(self, request, pk, cp):
        checkpoint = self.checkpoint()
        if checkpoint.attempts.exists():
            LectureCheckpoint.objects.filter(pk=checkpoint.pk).update(is_active=False)   # answers are kept
        else:
            checkpoint.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class StudioLectureResultsView(_Studio):
    """GET /api/dashboard/interactive/lectures/<pk>/results/: per-checkpoint success, for the studio."""
    feature = 'interactive_questions'

    def get_permissions(self):
        from .permissions import CanViewResults
        return [*studio_feature_gates(self.feature), CanViewResults()]

    def get(self, request, pk):
        return Response(results_for_lecture(self.lecture()))
