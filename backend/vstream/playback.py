"""Student playback (PR-V5, docs/VSTREAM_VIDEO.md): a signed player address for one student and one lecture, issued
only after the same checks as opening the lecture. The token is signed here (no call to VStream per play); it is never
stored or logged, only who asked for which video and until when (VStreamPlaybackGrant, kept like every VStream row)."""
import datetime
from urllib.parse import urlencode

from django.conf import settings
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework.exceptions import NotFound
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.access import is_content_staff
from core.feature_entitlements import requires_feature
from courses.models import Lecture
from courses.views import STUDENT_PERMS, HasCourseAccess, PlaybackRenewThrottle, _CourseContentMixin
from payments.access import valid_enrollments

from . import client as vclient
from . import signing
from .models import VStreamPlaybackGrant

DEFAULT_PLAYER_ORIGIN = 'https://app.v-stream.net'   # their guide's address; confirm on the first real test
TTL_MARGIN_SECONDS = 15 * 60   # the lecture's length plus this, so pausing does not cut a sitting short


def _config(video):
    """What signing needs, or None when this server is not set up for it."""
    if vclient.demo_mode():
        return {'secret': 'demo-signing-secret', 'key_id': 'vskid_demo', 'library': video.library_uuid,
                'domain': 'localhost', 'origin': 'http://localhost'}
    cfg = getattr(settings, 'VSTREAM', {}) or {}
    out = {'secret': cfg.get('SIGNING_SECRET'), 'key_id': cfg.get('SIGNING_KEY_ID'), 'library': cfg.get('LIBRARY_UUID'),
           'domain': cfg.get('ALLOWED_DOMAIN'), 'origin': (cfg.get('PLAYER_ORIGIN') or DEFAULT_PLAYER_ORIGIN).rstrip('/')}
    return out if all(str(v or '').strip() for v in out.values()) else None


def _access_seconds_left(user, course):
    """Seconds until this student's access to the course ends; None when it has no end."""
    if user.is_staff or course.is_free and course.is_active:
        return None
    ends = list(valid_enrollments(user=user, course=course).values_list('expires_at', flat=True))
    if not ends or None in ends:
        return None
    return int((max(ends) - timezone.now()).total_seconds())


class PlaybackView(_CourseContentMixin, APIView):
    """GET /api/courses/<course_pk>/lectures/<pk>/vstream/ -> {status: 'READY', embed_url, token_expires_at}, or
    {status} alone while the video is not ready. 404 when the feature is off, as for every other VStream route."""
    permission_classes = [requires_feature('vstream_video'), *STUDENT_PERMS, HasCourseAccess]
    throttle_classes = [PlaybackRenewThrottle]

    def get(self, request, course_pk, pk):
        course = self.course()
        self.require_in_course('lecture', pk)
        lecture = get_object_or_404(Lecture.objects.select_related('vstream_video'), pk=pk)
        video = lecture.vstream_video
        if lecture.video_source != 'VSTREAM' or video is None:
            raise NotFound
        if video.status != 'READY':
            return self._answer({'status': video.status})
        cfg = _config(video)
        if cfg is None:
            return Response({'code': 'not_configured', 'detail': 'مشغّل الفيديو لسه مش متظبط على السيرفر.'}, status=503)
        if video.library_uuid != cfg['library']:
            raise NotFound   # a video of another library cannot be played with this server's key
        user = request.user
        length = video.duration_seconds or lecture.duration_seconds
        watermark = ' '.join(p for p in (user.full_name.strip(), user.phone_number) if p)
        try:
            token = signing.sign_playback_token(
                signing_secret=cfg['secret'], key_id=cfg['key_id'], library_uuid=cfg['library'], video_uuid=video.uuid,
                user_id=user.pk, domain=cfg['domain'], watermark=None if is_content_staff(user) else watermark,
                ttl_seconds=int(length) + TTL_MARGIN_SECONDS if length else signing.DEFAULT_TTL_SECONDS,
                access_seconds_left=_access_seconds_left(user, course))
        except signing.AccessEnded:
            raise NotFound from None
        issued = datetime.datetime.fromtimestamp(token.issued_at, tz=datetime.timezone.utc)
        expires = datetime.datetime.fromtimestamp(token.expires_at, tz=datetime.timezone.utc)
        VStreamPlaybackGrant.objects.create(user=user, lecture=lecture, user_ref=user.pk, lecture_ref=lecture.pk,
                                            video_uuid=video.uuid, issued_at=issued, expires_at=expires)
        return self._answer({'status': 'READY', 'token_expires_at': expires.isoformat(),
                             'embed_url': f"{cfg['origin']}/player/{video.uuid}?{urlencode({'token': token.token})}"})

    @staticmethod
    def _answer(body):
        response = Response(body)
        response['Cache-Control'] = 'no-store, private'
        return response
