"""Staff: the pronunciation guide of a SPEAKING question (flag `pronunciation_reference`, docs/PRONUNCIATION_GUIDE.md).

GET    /api/dashboard/speaking/questions/<id>/guide/        the guide; an empty one when there is none yet
PUT    /api/dashboard/speaking/questions/<id>/guide/        {rhythm, show_when}: replaces the marks and notes
POST   /api/dashboard/speaking/questions/<id>/guide/audio/  multipart `audio`: WAV PCM16, 16 kHz, mono, up to 30 s
DELETE /api/dashboard/speaking/questions/<id>/guide/audio/  the guide goes on without a recording
POST   /api/dashboard/speaking/questions/<id>/guide/word/   multipart `word`, `audio`: one word, up to 5 s
DELETE /api/dashboard/speaking/questions/<id>/guide/word/?word=...
"""
import uuid

from django.core.files.base import ContentFile
from django.core.files.storage import default_storage
from django.db import transaction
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
from .guide import word_audio
from .models import PronunciationGuide

AUDIO_DIR = 'speaking/references'
MAX_SECONDS = 30
WORD_MAX_SECONDS = 5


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
        'word_audio': word_audio(guide, words, request), 'updated_at': guide.updated_at,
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
        body = request.data if hasattr(request.data, 'get') else {}   # a JSON list or text is not a guide
        value, show_when = body.get('rhythm'), body.get('show_when', 'BEFORE')
        found = rhythm.errors(value, words)
        if not isinstance(show_when, str) or show_when not in dict(PronunciationGuide.SHOW_CHOICES):
            found.append({'path': 'show_when', 'code': 'wrong_type'})
        if found:
            return Response({'code': 'bad_rhythm', 'detail': 'علامات الإيقاع أو نطق الكلمات فيها خطأ.', 'errors': found},
                            status=status.HTTP_400_BAD_REQUEST)
        PronunciationGuide.objects.update_or_create(question=question, defaults={
            'rhythm': rhythm.cleaned(value), 'words': words, 'show_when': show_when, 'updated_by': request.user})
        return self.answer(request, question)


def _store(request, question, limit):
    """(path, seconds, None) of the uploaded recording, or (None, None, the refusal)."""
    def refuse(code, detail, code_http=400):
        return None, None, Response({'code': code, 'detail': detail}, status=code_http)
    upload = request.FILES.get('audio')
    if upload is None:
        return refuse('audio_required', 'ملف التسجيل مطلوب.')
    try:
        data, seconds = services.check_wav(upload)
    except services.SpeakingError as exc:
        return refuse(exc.code, exc.message, exc.status)
    if seconds > limit:
        return refuse('recording_too_long', f'أقصى مدة للتسجيل {limit} ثانية.')
    path = default_storage.save(f'{AUDIO_DIR}/{question.pk}-{uuid.uuid4().hex}.wav', ContentFile(data))
    return path, round(seconds, 2), None


class GuideAudioView(_GuideView):
    def post(self, request, pk):
        question = self.question(request, pk)
        path, seconds, refusal = _store(request, question, MAX_SECONDS)
        if refusal is not None:
            return refusal
        PronunciationGuide.objects.update_or_create(question=question, defaults={
            'audio_path': path, 'audio_seconds': seconds, 'updated_by': request.user,
            'audio_words': rhythm.split_words(question.speaking_config.reference_text)})
        return self.answer(request, question)

    def delete(self, request, pk):
        question = self.question(request, pk)
        PronunciationGuide.objects.filter(question=question).update(
            audio_path='', audio_seconds=None, audio_words=[], updated_by=request.user)   # the file itself is kept
        return self.answer(request, question)


class GuideWordView(_GuideView):
    def _change(self, request, question, key, value):
        """One word's entry set or removed, under a lock: two words saved at once both stay."""
        with transaction.atomic():
            PronunciationGuide.objects.get_or_create(question=question)
            guide = PronunciationGuide.objects.select_for_update().get(question=question)
            words = {k: v for k, v in guide.word_audio.items() if k != key}
            if value is not None:
                words[key] = value
            guide.word_audio, guide.updated_by = words, request.user   # an older file itself is kept
            guide.save(update_fields=['word_audio', 'updated_by', 'updated_at'])

    def post(self, request, pk):
        question = self.question(request, pk)
        key = rhythm.word_key(str(request.data.get('word', ''))) if hasattr(request.data, 'get') else ''
        if not key or key not in {rhythm.word_key(w) for w in rhythm.split_words(question.speaking_config.reference_text)}:
            return Response({'code': 'no_such_word', 'detail': 'الكلمة دي مش في نص السؤال.'}, status=400)
        path, seconds, refusal = _store(request, question, WORD_MAX_SECONDS)
        if refusal is not None:
            return refusal
        self._change(request, question, key, {'path': path, 'seconds': seconds})
        return self.answer(request, question)

    def delete(self, request, pk):
        question = self.question(request, pk)
        self._change(request, question, rhythm.word_key(request.query_params.get('word', '')), None)
        return self.answer(request, question)
