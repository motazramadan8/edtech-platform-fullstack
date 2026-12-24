"""The languages a Speaking question can be assessed in (the teacher picks one per question).

The service owns the allowlist: GET /v1/locales -> {default, locales: [{locale, language, label}]} (BCP-47 codes,
the academy's languages first). The LMS asks it through `get_client().locales()` and keeps the answer:

* fresh for CACHE_SECONDS (an editor that opens twice does not call the service twice),
* the last good answer for LAST_GOOD_SECONDS, used when the service is unreachable or does not have the endpoint yet,
* and when neither exists, the small BUILTIN set below, so a teacher is never blocked by the service being down.

`native_name` is the name of the language in the language itself ("Français", "English (UK)"), which the LMS adds
(the service only has English labels); a code it does not know falls back to the service's label.
"""
from django.core.cache import cache

from . import client as reviewer

DEFAULT_LOCALE = 'en-US'
CACHE_SECONDS = 300          # a fresh answer
FALLBACK_SECONDS = 30        # how long a fallback is reused before the service is asked again
LAST_GOOD_SECONDS = 7 * 24 * 3600
FRESH_KEY, LAST_KEY = 'speaking:locales:fresh', 'speaking:locales:last'

NATIVE_NAMES = {
    'en-US': 'English (US)', 'en-GB': 'English (UK)', 'fr-FR': 'Français', 'de-DE': 'Deutsch', 'es-ES': 'Español',
    'ar-EG': 'العربية (مصر)', 'ar-SA': 'العربية (السعودية)', 'ca-ES': 'Català', 'zh-CN': '中文 (普通话)',
    'zh-HK': '中文 (粵語)', 'zh-TW': '中文 (台灣)', 'da-DK': 'Dansk', 'nl-NL': 'Nederlands', 'en-AU': 'English (Australia)',
    'en-CA': 'English (Canada)', 'en-IN': 'English (India)', 'fi-FI': 'Suomi', 'fr-CA': 'Français (Canada)',
    'hi-IN': 'हिन्दी', 'it-IT': 'Italiano', 'ja-JP': '日本語', 'ko-KR': '한국어', 'ms-MY': 'Bahasa Melayu',
    'nb-NO': 'Norsk', 'pl-PL': 'Polski', 'pt-BR': 'Português (Brasil)', 'pt-PT': 'Português (Portugal)',
    'ru-RU': 'Русский', 'es-MX': 'Español (México)', 'sv-SE': 'Svenska', 'ta-IN': 'தமிழ்', 'th-TH': 'ไทย',
    'vi-VN': 'Tiếng Việt',
}
BUILTIN_CODES = ('en-US', 'en-GB', 'fr-FR', 'de-DE', 'es-ES', 'it-IT', 'ar-EG')   # the fallback when nothing else is known
BUILTIN_LABELS = {'en-US': 'English (United States)', 'en-GB': 'English (United Kingdom)', 'fr-FR': 'French (France)',
                  'de-DE': 'German (Germany)', 'es-ES': 'Spanish (Spain)', 'it-IT': 'Italian',
                  'ar-EG': 'Arabic (Egypt)'}


def native_name(code, label=''):
    return NATIVE_NAMES.get(code) or label or code


def builtin():
    return [{'code': c, 'label': BUILTIN_LABELS[c], 'native_name': native_name(c)} for c in BUILTIN_CODES]


def _parse(data):
    rows = []
    items = data.get('locales') if isinstance(data, dict) else None
    for item in items if isinstance(items, list) else []:
        code = item.get('locale') if isinstance(item, dict) else None
        if isinstance(code, str) and code:
            label = str(item.get('label') or code)
            rows.append({'code': code, 'label': label, 'native_name': native_name(code, label)})
    return rows


def available():
    """[{code, label, native_name}] the question editor offers, in the service's order."""
    rows = cache.get(FRESH_KEY)
    if rows:
        return rows
    client = reviewer.get_client()
    if client is not None:
        try:
            rows = _parse(client.locales())
        except Exception:   # unreachable, refused, or an answer that is not the documented JSON: never a 500
            rows = []
        if rows:
            cache.set(FRESH_KEY, rows, CACHE_SECONDS)
            cache.set(LAST_KEY, rows, LAST_GOOD_SECONDS)
            return rows
    rows = cache.get(LAST_KEY) or builtin()
    cache.set(FRESH_KEY, rows, FALLBACK_SECONDS)
    return rows


def canonical(code):
    """The listed code a teacher's value means (case-insensitive: 'fr-fr' is 'fr-FR'), or None when it is not offered."""
    wanted = str(code or '').strip().lower()
    rows = available()
    for row in rows:
        if row['code'].lower() == wanted:
            return row['code']
    if wanted and '-' not in wanted:   # a bare language ('fr', 'en'): its first listed locale (the service lists the main one first)
        for row in rows:
            if row['code'].lower().split('-')[0] == wanted:
                return row['code']
    return None


def name_of(code):
    return native_name(code)
