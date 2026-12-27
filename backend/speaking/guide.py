"""What a student gets of a question's pronunciation guide (flag `pronunciation_reference`, docs/PRONUNCIATION_GUIDE.md)."""
from django.conf import settings
from django.core.files.storage import default_storage

from core.feature_flags import is_enabled
from media_access.signing import signed_name_url

from . import rhythm
from .models import PronunciationGuide

FLAG = 'pronunciation_reference'


def _url(path, request):
    # an exam lasts longer than the usual link: the same life as a video's
    return signed_name_url(path, default_storage, request, ttl=settings.MEDIA_VIDEO_SIGNED_URL_TTL)


def word_audio(guide, words, request):
    """{word key: {url, seconds}} of the recorded words that stand in the text of now."""
    keys = {rhythm.word_key(w) for w in words}
    return {key: {'url': _url(entry['path'], request), 'seconds': entry['seconds']}
            for key, entry in guide.word_audio.items() if key in keys}


def _payload(question, guide, request):
    """A part made for another text than today's is left out: it would teach the wrong words. None: nothing to show."""
    words = rhythm.split_words(question.speaking_config.reference_text)
    marks = rhythm.cleaned(guide.rhythm if guide.words == words else {})
    marks.pop('count_in_fluency')   # whether pauses count in the mark is the teacher's business, not a hint for the student
    audio = _url(guide.audio_path, request) if guide.audio_path and guide.audio_words == words else None
    single = word_audio(guide, words, request)
    if audio is None and not marks['marks'] and not marks['notes'] and not single:
        return None
    return {'rhythm': marks, 'audio_url': audio, 'audio_seconds': guide.audio_seconds if audio else None, 'word_audio': single}


def before_recording(question, request):
    if not is_enabled(FLAG):
        return None
    guide = PronunciationGuide.objects.filter(question=question, show_when='BEFORE').first()
    return None if guide is None else _payload(question, guide, request)


def with_result(sa, config, request):
    """With the result of a recording: always, except that WITH_DETAILS waits until the exam is handed in (and, as the
    result itself, until the exam's answer details are open)."""
    if not is_enabled(FLAG):
        return None
    guide = PronunciationGuide.objects.filter(question_id=sa.question_id).first()
    if guide is None:
        return None
    if guide.show_when == 'WITH_DETAILS' and sa.exam_attempt_id is None:
        return None
    return _payload(config.question, guide, request)
