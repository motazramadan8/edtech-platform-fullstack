"""What a student gets of a question's pronunciation guide (flag `pronunciation_reference`, docs/PRONUNCIATION_GUIDE.md)."""
from django.conf import settings
from django.core.files.storage import default_storage

from core.feature_flags import is_enabled
from media_access.signing import signed_name_url

from . import rhythm
from .models import PronunciationGuide


def before_recording(question, request):
    """{rhythm, audio_url, audio_seconds} for a question whose guide shows before recording, else None. A part made for
    another text than today's is left out: it would teach the wrong words."""
    if not is_enabled('pronunciation_reference'):
        return None
    guide = PronunciationGuide.objects.filter(question=question, show_when='BEFORE').first()
    if guide is None:
        return None
    words = rhythm.split_words(question.speaking_config.reference_text)
    marks = rhythm.cleaned(guide.rhythm if guide.words == words else {})
    # whether pauses count in the mark is the teacher's business, not a hint for the student
    marks.pop('count_in_fluency')
    # an exam lasts longer than the usual link: the same life as a video's
    audio = (signed_name_url(guide.audio_path, default_storage, request, ttl=settings.MEDIA_VIDEO_SIGNED_URL_TTL)
             if guide.audio_path and guide.audio_words == words else None)
    if audio is None and not marks['marks'] and not marks['notes']:
        return None
    return {'rhythm': marks, 'audio_url': audio, 'audio_seconds': guide.audio_seconds if audio else None}
