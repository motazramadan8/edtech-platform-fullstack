"""The student's pauses against the teacher's marks (flag `pronunciation_reference`, docs/PRONUNCIATION_GUIDE.md).

EVERYTHING here that depends on the AI service's DRAFT contract (rhythm_version 1, its PR #54) is in this file:
- the answer of GET /v1/assessments/{id} may carry `rhythm_version: 1` and `rhythm: [{index, mark, status, pause_ms,
  azure_break}]`, one item per word of the text, numbered as `rhythm.split_words` numbers them;
- `pause_ms` is the silence after that word; null = cannot be measured (the last word, a word beside it not read,
  something said in between).
Only `pause_ms` is used. The service's own `mark`, `status` and `rhythm_score` judge against the text's punctuation,
not against the teacher's marks, so the judging against the marks is done here, with the service's two limits.
"""
from django.conf import settings

from . import rhythm

VERSION = 1
EXPECTED_MS = 200     # a shorter silence where a pause is expected counts as none
UNEXPECTED_MS = 400   # this much silence between two words to be joined is a pause
LINK = 'link'


def read(answer):
    """[pause_ms or None for each word] of a service answer, or None when it says nothing we can read."""
    items = answer.get('rhythm')
    if answer.get('rhythm_version') != VERSION or not isinstance(items, list) or not 0 < len(items) <= rhythm.ITEMS_MAX:
        return None
    out = []
    for place, item in enumerate(items):
        if not isinstance(item, dict) or item.get('index') != place:
            return None
        ms = item.get('pause_ms')
        usable = isinstance(ms, (int, float)) and not isinstance(ms, bool) and 0 <= ms < 1e7
        out.append(int(ms) if usable else None)
    return out


def stored(answer_pauses, text):
    """What is kept on a recording's result: the pauses with the words they were measured between, so that a later
    edit of the question's text cannot move them onto other words. {} when there is nothing to keep."""
    words = rhythm.split_words(text)
    if not answer_pauses or len(answer_pauses) != len(words):
        return {}
    return {'pauses': {'words': words, 'ms': answer_pauses}}


def _verdict(mark, ms):
    """True: read as marked; False: not; None: cannot say."""
    if ms is None:
        return None
    return ms < UNEXPECTED_MS if mark == LINK else ms >= EXPECTED_MS


def compare(marks, words, kept):
    """{words, marks: [{after, mark, ok}]} of the teacher's marks, or None when not one of them can be judged."""
    if not isinstance(kept, dict) or kept.get('words') != words:
        return None
    ms = kept.get('ms')
    if not isinstance(ms, list) or len(ms) != len(words):
        return None
    out = [{'after': m['after'], 'mark': m['mark'], 'ok': _verdict(m['mark'], ms[m['after']])}
           for m in marks if 0 <= m['after'] < len(words)]
    if all(m['ok'] is None for m in out):
        return None
    return {'words': words, 'marks': out}


def shown():
    """The service's draft says the two limits are a first guess: a student must not be told of a mistake from them
    before real recordings have confirmed them. Until then SPEAKING_SHOW_PAUSES stays off on a server."""
    return bool(settings.AI_SPEAKING.get('SHOW_PAUSES'))
