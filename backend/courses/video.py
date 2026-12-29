"""Explicit, validated video source model shared by backend and frontend.

A lecture has exactly one source:
  * NONE      – no video
  * UPLOAD    – `video_file` hosted by us (private storage, signed delivery)
  * EXTERNAL  – `video_url` on a supported provider (YouTube) or any https URL ("OTHER")
  * VSTREAM   – `vstream_video` hosted on VStream (set only by vstream.services.attach, never typed in a form)
New providers: add a parser to PROVIDERS and a renderer in the frontend VideoPlayer.

Vimeo is no longer a lecture video source (YouTube + upload). It stays a valid stored provider so an existing Vimeo
lecture is still read, saved and shown as before, but no lecture can be created with, or changed to, a Vimeo link
(is_retired_host, validate_video_source).
"""
import re
from urllib.parse import urlparse

from django.core.exceptions import ValidationError

YOUTUBE_RE = re.compile(r'(?:youtu\.be/|youtube\.com/(?:watch\?(?:.*&)?v=|embed/|v/|shorts/|live/))([A-Za-z0-9_-]{11})')
VIMEO_RE = re.compile(r'vimeo\.com/(?:video/)?(\d+)')

PROVIDERS = (
    ('YOUTUBE', YOUTUBE_RE),
    ('VIMEO', VIMEO_RE),  # still parsed: existing rows keep their provider and id
)
RETIRED_PROVIDER_MESSAGE = 'لم يعد Vimeo مصدرًا لفيديو المحاضرات. استخدم رابط YouTube أو ارفع ملف الفيديو.'


def parse_external_url(url):
    """Return (provider, external_id). Raises ValidationError for unusable URLs."""
    url = (url or '').strip()
    if not url.lower().startswith('https://'):
        raise ValidationError({'video_url': 'يجب أن يبدأ رابط الفيديو بـ https://'})
    for provider, pattern in PROVIDERS:
        match = pattern.search(url)
        if match:
            return provider, match.group(1)
    return 'OTHER', ''


def is_retired_host(url):
    """True for a link on a retired provider's host (vimeo.com or any subdomain), any case or path. By host, not by
    text: https://example.com/vimeo.com/1 is not Vimeo; https://VIMEO.com/channels/x/1 is."""
    try:
        host = (urlparse((url or '').strip()).hostname or '').lower()
    except ValueError:
        return False
    return host == 'vimeo.com' or host.endswith('.vimeo.com')


def apply_video_source(lecture):
    """Normalize provider metadata from the chosen source (call before save)."""
    if lecture.video_source != 'VSTREAM':
        lecture.vstream_video = None
    if lecture.video_source == 'EXTERNAL':
        lecture.video_provider, lecture.external_video_id = parse_external_url(lecture.video_url)
    else:
        lecture.video_provider, lecture.external_video_id = '', ''


def validate_video_source(lecture, previous_url=None):
    """`previous_url`: the stored link of the lecture being edited (None for a new one). A link on a retired provider
    (Vimeo) is refused unless it is exactly the stored one, so editing an existing Vimeo lecture's title still works."""
    has_url = bool((lecture.video_url or '').strip())
    has_file = bool(lecture.video_file)
    source = lecture.video_source
    if source == 'NONE' and (has_url or has_file):
        raise ValidationError('اختر مصدر الفيديو (رابط أو ملف).')
    if source == 'EXTERNAL':
        if not has_url:
            raise ValidationError({'video_url': 'رابط الفيديو مطلوب.'})
        if has_file:
            raise ValidationError('لا يمكن تحديد رابط خارجي وملف فيديو في نفس الوقت.')
        parse_external_url(lecture.video_url)  # https:// check
        if is_retired_host(lecture.video_url) and lecture.video_url.strip() != (previous_url or '').strip():
            raise ValidationError({'video_url': RETIRED_PROVIDER_MESSAGE})
    if source == 'UPLOAD':
        if not has_file:
            raise ValidationError({'video_file': 'ملف الفيديو مطلوب.'})
        if has_url:
            raise ValidationError('لا يمكن تحديد رابط خارجي وملف فيديو في نفس الوقت.')
    if source == 'VSTREAM':
        if not lecture.vstream_video_id:
            raise ValidationError('فيديو VStream مطلوب.')
        if has_url or has_file:
            raise ValidationError('لا يمكن الجمع بين فيديو VStream ورابط أو ملف فيديو.')
