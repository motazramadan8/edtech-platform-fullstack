"""Explicit, validated video source model shared by backend and frontend.

A lecture has exactly one source:
  * NONE      – no video
  * UPLOAD    – `video_file` hosted by us (private storage, signed delivery)
  * EXTERNAL  – `video_url` on a supported provider (YouTube/Vimeo) or any https URL ("OTHER")
New providers: add a parser to PROVIDERS and a renderer in the frontend VideoPlayer.
"""
import re

from django.core.exceptions import ValidationError

YOUTUBE_RE = re.compile(r'(?:youtu\.be/|youtube\.com/(?:watch\?(?:.*&)?v=|embed/|v/|shorts/|live/))([A-Za-z0-9_-]{11})')
VIMEO_RE = re.compile(r'vimeo\.com/(?:video/)?(\d+)')

PROVIDERS = (
    ('YOUTUBE', YOUTUBE_RE),
    ('VIMEO', VIMEO_RE),
)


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


def apply_video_source(lecture):
    """Normalize provider metadata from the chosen source (call before save)."""
    if lecture.video_source == 'EXTERNAL':
        lecture.video_provider, lecture.external_video_id = parse_external_url(lecture.video_url)
    else:
        lecture.video_provider, lecture.external_video_id = '', ''


def validate_video_source(lecture):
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
        parse_external_url(lecture.video_url)
    if source == 'UPLOAD':
        if not has_file:
            raise ValidationError({'video_file': 'ملف الفيديو مطلوب.'})
        if has_url:
            raise ValidationError('لا يمكن تحديد رابط خارجي وملف فيديو في نفس الوقت.')
