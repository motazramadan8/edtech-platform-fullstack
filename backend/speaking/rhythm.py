"""The marks and word notes of a pronunciation guide: how words are numbered and what may be saved.

The AI service follows the same rules (its docs/PRONUNCIATION.md and pronunciation.schema.json): the text is split at
white space, a piece without a letter or a digit is no word, and the first word is 0. The codes are the service's.
"""
import json

MARKS = ('short_pause', 'long_pause', 'link', 'end')
MAX_BYTES = 32 * 1024
HINT_MAX, IPA_MAX, SYLLABLE_MAX, SYLLABLES_MAX, ITEMS_MAX = 40, 60, 40, 12, 1000


def split_words(text):
    return [piece for piece in (text or '').split() if any(c.isalnum() for c in piece)]


def bare(word):
    """A word without the punctuation around it (`two,` -> `two`; `well-known` stays)."""
    start, end = 0, len(word)
    while start < end and not word[start].isalnum():
        start += 1
    while end > start and not word[end - 1].isalnum():
        end -= 1
    return word[start:end]


def word_key(word):
    """The same word whatever its case and punctuation: `Two,` and `two`."""
    return bare(word).casefold()


def _index(value, words):
    if isinstance(value, bool) or not isinstance(value, int):
        return 'wrong_type'
    return None if 0 <= value < len(words) else 'no_such_word'


def _note_errors(note, words, path):
    index = note.get('index')
    code = _index(index, words)
    if code:
        yield f'{path}.index', code
    if set(note) - {'index', 'hint', 'ipa', 'syllables', 'stress'}:
        yield path, 'wrong_type'
    if not any(note.get(k) not in (None, '', []) for k in ('hint', 'ipa', 'syllables')):
        yield path, 'empty_note'
    for key, limit in (('hint', HINT_MAX), ('ipa', IPA_MAX)):
        if key in note:
            value = note[key]
            if not isinstance(value, str) or not value.strip() or (key == 'ipa' and '/' in value):
                yield f'{path}.{key}', 'wrong_type'
            elif len(value) > limit:
                yield f'{path}.{key}', 'too_long'
    parts, stress = note.get('syllables'), note.get('stress')
    if ('syllables' in note) != ('stress' in note):
        yield path, 'wrong_type'
    elif 'syllables' in note:
        if not isinstance(parts, list) or not parts or not all(isinstance(p, str) and p for p in parts):
            yield f'{path}.syllables', 'wrong_type'
        elif len(parts) > SYLLABLES_MAX or any(len(p) > SYLLABLE_MAX for p in parts):
            yield f'{path}.syllables', 'too_long'
        else:
            if code is None and ''.join(parts).casefold() != bare(words[index]).casefold():
                yield f'{path}.syllables', 'syllables_do_not_match'
            if isinstance(stress, bool) or not isinstance(stress, int):
                yield f'{path}.stress', 'wrong_type'
            elif not 0 <= stress < len(parts):
                yield f'{path}.stress', 'no_such_syllable'


def errors(rhythm, words):
    """[{path, code}] of everything wrong with `rhythm` for a text of these words; [] = it can be saved."""
    if not isinstance(rhythm, dict) or set(rhythm) - {'marks', 'notes', 'count_in_fluency'}:
        return [{'path': '', 'code': 'wrong_type'}]
    if len(json.dumps(rhythm, ensure_ascii=False).encode()) > MAX_BYTES:
        return [{'path': '', 'code': 'too_big'}]
    found = []
    if not isinstance(rhythm.get('count_in_fluency', False), bool):
        found.append(('count_in_fluency', 'wrong_type'))
    for name, key in (('marks', 'after'), ('notes', 'index')):
        items = rhythm.get(name, [])
        if not isinstance(items, list) or len(items) > ITEMS_MAX:
            found.append((name, 'wrong_type'))
            continue
        seen = set()
        for i, item in enumerate(items):
            path = f'{name}[{i}]'
            if not isinstance(item, dict):
                found.append((path, 'wrong_type'))
                continue
            where = item.get(key)
            if isinstance(where, int) and not isinstance(where, bool):
                if where in seen:
                    found.append((f'{path}.{key}', 'repeated'))
                seen.add(where)
            if name == 'notes':
                found.extend(_note_errors(item, words, path))
                continue
            code = _index(where, words)
            if code:
                found.append((f'{path}.after', code))
            if set(item) - {'after', 'mark'}:
                found.append((path, 'wrong_type'))
            if item.get('mark') not in MARKS:
                found.append((f'{path}.mark', 'unknown_mark'))
            elif code is None and where == len(words) - 1 and item['mark'] != 'end':
                found.append((f'{path}.mark', 'only_end_here'))
    return [{'path': p, 'code': c} for p, c in found]


def cleaned(rhythm):
    """What is stored: every key present, marks and notes in the order of the text."""
    return {'marks': sorted(rhythm.get('marks', []), key=lambda m: m['after']),
            'notes': sorted(rhythm.get('notes', []), key=lambda n: n['index']),
            'count_in_fluency': rhythm.get('count_in_fluency', False)}
