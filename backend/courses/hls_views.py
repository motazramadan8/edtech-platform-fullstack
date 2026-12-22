"""Token-authorised HLS endpoints (see courses.hls).

The <video> element / hls.js / Safari's native player cannot send our JWT, so the URL
carries a short-lived token bound to (user, course, lecture, stream version). Access is
re-checked on the master playlist and on the AES key, so a suspended student, a revoked
enrollment or a replaced video stops playback at the next load. While the service is paused
(core.suspension.is_suspended()) only content staff pass that check: student playback stops
at the next master or key load, staff previews keep playing.
"""
import binascii

from django.contrib.auth import get_user_model
from django.core import signing
from django.http import Http404, HttpResponse
from rest_framework.decorators import api_view, authentication_classes, permission_classes, throttle_classes
from rest_framework.permissions import AllowAny

from accounts.access import is_approved_student
from core import suspension
from core.permissions import is_content_staff
from media_access.views import MediaThrottle
from payments.access import has_course_access
from . import locks, hls, tree
from .models import Lecture

PLAYLIST_TYPE = 'application/vnd.apple.mpegurl'
# Lecture studio preview (interactive.studio_views): a token with course id 0, which no real course has. Such a
# token plays only for content staff who may view lectures, and only while the lecture_studio feature is on.
# Tokens with a real course id take the unchanged path below.
PREVIEW_COURSE_ID = 0


def _preview_allowed(user):
    from core.feature_entitlements import is_feature_enabled
    return (is_feature_enabled('lecture_studio') and is_content_staff(user)
            and (user.is_superuser or user.has_perm('courses.view_lecture')))


def _resolve(token, *, check_access):
    try:
        data = hls.read_token(token)
    except (signing.BadSignature, ValueError, KeyError):
        raise Http404
    lecture = Lecture.objects.filter(pk=data['l'], hls_status='READY', hls_dir=data['d']).first()
    if lecture is None:
        raise Http404  # stream replaced / removed since the token was issued
    if check_access:
        user = get_user_model().objects.filter(pk=data['u']).first()
        if user is None or not user.is_active or user.is_suspended:
            raise Http404
        staff = is_content_staff(user)
        if not staff and suspension.is_suspended():
            raise Http404   # service paused (design P2 §2.5): the module's existing refusal
        if int(data['c']) == PREVIEW_COURSE_ID:
            if not _preview_allowed(user):
                raise Http404
            return lecture
        if not (staff or is_approved_student(user)) or not has_course_access(user, data['c']):
            raise Http404
        if not tree.course_contains(data['c'], 'lecture', lecture.pk, active_only=not staff):
            raise Http404
        if not locks.is_open(user, data['c'], 'lecture', lecture.pk):   # an exam lock set after the token was issued
            raise Http404
    return lecture


def _guard_download_tools(request, token):
    """Refuse requests that don't come from the in-page player (see tracking.protection)."""
    from rest_framework.exceptions import PermissionDenied
    from tracking import protection
    if not protection.enabled() or protection.looks_like_player(request):
        return
    try:
        data = hls.read_token(token)
    except (signing.BadSignature, ValueError, KeyError):
        raise Http404
    protection.flag_download_tool(data.get('u'), request, data.get('l'))
    raise PermissionDenied('download_tool_detected')


def _private(response):
    response['Cache-Control'] = 'no-store, private'
    response['X-Content-Type-Options'] = 'nosniff'
    return response


@api_view(['GET'])
@authentication_classes([])
@permission_classes([AllowAny])  # the signed, user-bound token is the authorisation
@throttle_classes([MediaThrottle])
def master_playlist(request, token):
    lecture = _resolve(token, check_access=True)
    _guard_download_tools(request, token)
    text = hls.rewrite_master(hls.read_text(f'{lecture.hls_dir}/master.m3u8'))
    return _private(HttpResponse(text, content_type=PLAYLIST_TYPE))


@api_view(['GET'])
@authentication_classes([])
@permission_classes([AllowAny])
@throttle_classes([MediaThrottle])
def variant_playlist(request, token, height):
    lecture = _resolve(token, check_access=False)
    _guard_download_tools(request, token)
    if height not in (lecture.hls_renditions or []):
        raise Http404
    text = hls.rewrite_variant(hls.read_text(f'{lecture.hls_dir}/{height}/index.m3u8'),
                               lecture.hls_dir, height, request)
    return _private(HttpResponse(text, content_type=PLAYLIST_TYPE))


@api_view(['GET'])
@authentication_classes([])
@permission_classes([AllowAny])
@throttle_classes([MediaThrottle])
def decryption_key(request, token):
    lecture = _resolve(token, check_access=True)
    _guard_download_tools(request, token)
    try:
        key = binascii.unhexlify(lecture.hls_key)
    except (binascii.Error, ValueError):
        raise Http404
    if len(key) != 16:
        raise Http404
    return _private(HttpResponse(key, content_type='application/octet-stream'))
