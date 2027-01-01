"""Server-side content protection: catching download managers (IDM, ffmpeg, yt-dlp, curl…).

Browsers attach `Sec-Fetch-*` metadata to every request and an `Origin` to cross-origin XHR; page
scripts cannot forge or remove them. hls.js loads the playlists and the AES key with XHR, so a
legitimate request has `Sec-Fetch-Mode: cors` (or, on browsers older than Sec-Fetch, an `Origin`).
iOS's native player (AVFoundation) identifies itself as `AppleCoreMedia`.

A download manager that lifts the stream URL out of the page fetches the key/playlists with its
own HTTP stack: no Sec-Fetch headers and no Origin (yt-dlp sends `Sec-Fetch-Mode: navigate`).
Such requests are refused, and the student is flagged so the site blocks until the tool is removed.

This raises the bar; it is not DRM. A determined user can forge headers with a custom tool.
"""
from datetime import timedelta

from django.conf import settings
from django.core.cache import cache
from django.db import transaction
from django.utils import timezone

DOWNLOAD_TOOL = 'download_tool_detected'
BLOCK_SECONDS = 180          # how long a detection keeps the student blocked
BROWSER_FETCH_MODES = {'cors', 'same-origin'}


def enabled():
    from core.feature_flags import is_enabled
    return is_enabled('content_protection')


def looks_like_player(request):
    meta = request.META
    mode = meta.get('HTTP_SEC_FETCH_MODE')
    if mode is not None:
        return mode in BROWSER_FETCH_MODES
    if 'AppleCoreMedia' in meta.get('HTTP_USER_AGENT', ''):
        return True  # iOS / Safari native HLS player
    return bool(meta.get('HTTP_ORIGIN'))  # browsers older than Sec-Fetch still send Origin on XHR


def flag_download_tool(user_id, request, lecture_id):
    """Record a detection (at most one row per user per minute)."""
    if not user_id or not cache.add(f'protect:dl:{user_id}', 1, timeout=60):
        return
    from accounts.erasure import AccountErased, hold_account

    from .models import BehaviorEvent
    try:
        with transaction.atomic():
            hold_account(user_id)   # a signed playlist link may outlive the account
            BehaviorEvent.objects.create(
                user_id=user_id, session_key='server', event_type=DOWNLOAD_TOOL, page=request.path[:500],
                timestamp=timezone.now(),
                metadata={'lecture_id': lecture_id, 'user_agent': request.META.get('HTTP_USER_AGENT', '')[:300],
                          'sec_fetch_mode': request.META.get('HTTP_SEC_FETCH_MODE')},
            )
    except AccountErased:
        return


def active_download_block(user):
    """The latest detection still within BLOCK_SECONDS, or None."""
    from .models import BehaviorEvent
    since = timezone.now() - timedelta(seconds=BLOCK_SECONDS)
    return (BehaviorEvent.objects.filter(user=user, event_type=DOWNLOAD_TOOL, timestamp__gte=since)
            .order_by('-timestamp').values_list('timestamp', flat=True).first())
