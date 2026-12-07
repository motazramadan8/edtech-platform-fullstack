"""In-lesson search for the v2 lecture page (API only).

Searches what a student may already see on the lesson: the lecture's title and description, its chapter titles
(only while the `lecture_chapters` module is ON; each hit carries the time to jump to) and the documents placed
next to the lecture (same course root or same module). Never question texts (no answer hints) and nothing from
other lessons. Matching ignores case, Arabic diacritics (tashkeel), tatweel and the alef / ya / ta-marbuta
spelling variants.
"""
import re

from core.feature_entitlements import enabled_features

from .models import ContentPlacement, Document

MAX_RESULTS = 50
MAX_FIELD = 20000  # characters searched per field (bounds the cost of a very long description)
SNIPPET = 60
_DIACRITICS = re.compile('[\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06ed\u0640]')
_FOLD = str.maketrans({'أ': 'ا', 'إ': 'ا', 'آ': 'ا', 'ٱ': 'ا', 'ى': 'ي', 'ة': 'ه'})


def fold(text):
    """Comparable form: lower case, no tashkeel/tatweel, unified alef/ya/ta-marbuta."""
    return _DIACRITICS.sub('', text or '').translate(_FOLD).lower()


def _find(text, q):
    """(start, end) of q in text using folded comparison, mapped back to the original text; None if absent
    (also for an empty folded query, and beyond the first MAX_FIELD characters of a field)."""
    needle = fold(q)
    if not needle:
        return None
    folded, index = [], []
    for i, ch in enumerate((text or '')[:MAX_FIELD]):
        f = fold(ch)
        folded.append(f)
        index.extend([i] * len(f))
    hay = ''.join(folded)
    pos = hay.find(needle)
    if pos < 0:
        return None
    end = pos + len(needle) - 1
    return index[pos], index[end] + 1


def _snippet(text, span):
    start, end = span
    a, b = max(0, start - SNIPPET), min(len(text), end + SNIPPET)
    return {'text': ('…' if a else '') + text[a:b] + ('…' if b < len(text) else ''),
            'match_start': start - a + (1 if a else 0), 'match_length': end - start}


def search_lesson(course_id, lecture, q, *, active_only=True):
    results = []
    for field in ('title', 'description'):
        value = getattr(lecture, field) or ''
        span = _find(value, q)
        if span:
            results.append({'type': f'lecture_{field}', **_snippet(value, span)})
    if 'lecture_chapters' in enabled_features():
        from interactive.models import LectureChapter
        for ch in LectureChapter.objects.filter(lecture=lecture).order_by('start_seconds'):
            span = _find(ch.title, q)
            if span:
                results.append({'type': 'chapter', 'id': ch.pk, 'start_seconds': ch.start_seconds,
                                **_snippet(ch.title, span)})
    # The containers that hold this lecture inside this course (the course root and/or reachable modules),
    # then the documents placed in those same containers.
    from . import tree
    reach = tree.reachable(course_id, active_only=active_only)
    holders = ContentPlacement.objects.filter(lecture=lecture)
    at_root = holders.filter(course_id=course_id).exists()
    module_ids = [m for m in holders.filter(parent_module__isnull=False).values_list('parent_module_id', flat=True)
                  if m in reach.modules]
    near = ContentPlacement.objects.filter(document__isnull=False, parent_module_id__in=module_ids)
    if at_root:
        near = near | ContentPlacement.objects.filter(document__isnull=False, course_id=course_id)
    doc_ids = set(near.values_list('document_id', flat=True)) & set(reach.documents)
    docs = Document.objects.filter(pk__in=doc_ids)
    if active_only:
        docs = docs.filter(is_active=True)
    for doc in docs.order_by('title'):
        for field in ('title', 'description'):
            value = getattr(doc, field, '') or ''
            span = _find(value, q)
            if span:
                results.append({'type': f'document_{field}', 'id': doc.pk, **_snippet(value, span)})
                break
    return results[:MAX_RESULTS]
