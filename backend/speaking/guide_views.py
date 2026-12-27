"""Staff: the pronunciation guide of a SPEAKING question (flag `pronunciation_reference`, docs/PRONUNCIATION_GUIDE.md).

GET    /api/dashboard/speaking/questions/<id>/guide/        the guide; an empty one when there is none yet
PUT    /api/dashboard/speaking/questions/<id>/guide/        {rhythm, show_when}: replaces the marks and notes
POST   /api/dashboard/speaking/questions/<id>/guide/audio/  multipart `audio`: WAV PCM16, 16 kHz, mono, up to 30 s
DELETE /api/dashboard/speaking/questions/<id>/guide/audio/  the guide goes on without a recording
"""
import uuid

from django.core.files.base import ContentFile
from django.core.files.storage import default_storage
from django.shortcuts import get_object_or_404
from rest_framework import status
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import SAFE_METHODS
from rest_framework.response import Response
from rest_framework.views import APIView

from core.feature_flags import requires_flag
from core.permissions import StaffPermission, can_manage_object
from courses.models import Question
from media_access.signing import signed_name_url

from . import rhythm, services
from .models import PronunciationGuide

AUDIO_DIR = 'speaking/references'
MAX_SECONDS = 30


def guide_payload(question, guide, request):
    """`stale` / `audio_stale`: the question's text changed since the marks / the recording were made, so they are not
    shown to students until the teacher does them again."""
    words = rhythm.split_words(question.speaking_config.reference_text)
    guide = guide or PronunciationGuide(question=question)
    has_marks = bool(guide.rhythm.get('marks') or guide.rhythm.get('notes'))
    return {
        'words': words, 'rhythm': rhythm.cleaned(guide.rhythm), 'show_when': guide.show_when,
        'stale': has_marks and guide.words != words,
        'audio_url': signed_name_url(guide.audio_path, default_storage, request) if guide.audio_path else None,
        'audio_seconds': guide.audio_seconds, 'audio_stale': bool(guide.audio_path) and guide.audio_words != words,
        'updated_at': guide.updated_at,
    }


class _GuideView(APIView):
    queryset = Question.objects.all()   # StaffPermission reads the model's permissions from it
    action_permissions = {'edit': 'courses.change_question'}   # recording or removing the audio edits the question too

    @property
    def action(self):
        return None if self.request.method in SAFE_METHODS else 'edit'

    def get_permissions(self):
        from .views import FeatureOn
        return [requires_flag('pronunciation_reference')(), FeatureOn(), StaffPermission()]

    def question(self, request, pk):
        question = get_object_or_404(Question.objects.select_related('speaking_config'), pk=pk, question_type='SPEAKING',
                                     speaking_config__isnull=False)
        if request.method not in SAFE_METHODS and not can_manage_object(request.user, question):
            raise PermissionDenied('لا تملك صلاحية تعديل هذا السؤال.')
        return question

    def answer(self, request, question):
        guide = PronunciationGuide.objects.filter(question=question).first()
        return Response(guide_payload(question, guide, request))


class GuideView(_GuideView):
    def get(self, request, pk):
        return self.answer(request, self.question(request, pk))

    def put(self, request, pk):
        question = self.question(request, pk)
        words = rhythm.split_words(question.speaking_config.reference_text)
        value, show_when = request.data.get('rhythm', {}), request.data.get('show_when', 'BEFORE')
        found = rhythm.errors(value, words)
        if not isinstance(show_when, str) or show_when not in dict(PronunciationGuide.SHOW_CHOICES):
            found.append({'path': 'show_when', 'code': 'wrong_type'})
        if found:
            return Response({'code': 'bad_rhythm', 'detail': 'علامات الإيقاع أو نطق الكلمات فيها خطأ.', 'errors': found},
                            status=status.HTTP_400_BAD_REQUEST)
        PronunciationGuide.objects.update_or_create(question=question, defaults={
            'rhythm': rhythm.cleaned(value), 'words': words, 'show_when': show_when, 'updated_by': request.user})
        return self.answer(request, question)


class GuideAudioView(_GuideView):
    def post(self, request, pk):
        question = self.question(request, pk)
        upload = request.FILES.get('audio')
        if upload is None:
            return Response({'code': 'audio_required', 'detail': 'ملف التسجيل مطلوب.'}, status=400)
        try:
            data, seconds = services.check_wav(upload)
        except services.SpeakingError as exc:
            return Response({'code': exc.code, 'detail': exc.message}, status=exc.status)
        if seconds > MAX_SECONDS:
            return Response({'code': 'recording_too_long', 'detail': f'أقصى مدة للتسجيل {MAX_SECONDS} ثانية.'}, status=400)
        path = default_storage.save(f'{AUDIO_DIR}/{question.pk}-{uuid.uuid4().hex}.wav', ContentFile(data))
        PronunciationGuide.objects.update_or_create(question=question, defaults={
            'audio_path': path, 'audio_seconds': round(seconds, 2), 'updated_by': request.user,
            'audio_words': rhythm.split_words(question.speaking_config.reference_text)})
        return self.answer(request, question)

    def delete(self, request, pk):
        question = self.question(request, pk)
        PronunciationGuide.objects.filter(question=question).update(
            audio_path='', audio_seconds=None, audio_words=[], updated_by=request.user)   # the file itself is kept
        return self.answer(request, question)
