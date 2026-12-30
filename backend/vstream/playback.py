"""Student playback (PR-V5, docs/VSTREAM_VIDEO.md): a protected player address for one student and one lecture, asked
from VStream only after the same checks as opening the lecture. The address is never stored or logged, only who asked
for which video and until when (VStreamPlaybackGrant, kept like every VStream row)."""
import datetime
import logging

from django.conf import settings
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework.exceptions import NotFound
from rest_framework.response import Response
from rest_framework.throttling import UserRateThrottle
from rest_framework.views import APIView

from core.feature_entitlements import requires_feature
from core.feature_flags import is_enabled
from courses.models import Lecture
from courses.views import STUDENT_PERMS, HasCourseAccess, _CourseContentMixin
from payments.access import valid_enrollments

from . import factory, signing
from .client import VStreamError
from .models import VStreamPlaybackGrant

logger = logging.getLogger(__name__)


def _unavailable(exc):
    """No address now. `retry_after` (their 429): in the body too, a page on another origin cannot read the header."""
    body = {'code': 'vstream_unavailable', 'detail': 'مشغّل الفيديو مش متاح دلوقتي. جرّب تاني.'}
    wait = getattr(exc, 'retry_after', None)
    if wait:
        body['retry_after'] = int(wait)
    return Response(body, status=503 if exc.transient else 502, headers={'Retry-After': str(int(wait))} if wait else None)


def _access_seconds_left(user, course):
    """Seconds until this student's access to the course ends; None when it has no end."""
    if user.is_staff or course.is_free and course.is_active:
        return None
    if not is_enabled('course_access_duration'):   # as valid_enrollments: an old end date then ends nothing
        return None
    ends = list(valid_enrollments(user=user, course=course).values_list('expires_at', flat=True))
    if not ends or None in ends:
        return None
    return int((max(ends) - timezone.now()).total_seconds())



def _watermark_accepted(ticket, text):
    """True only when VStream's answer carries exactly this viewer's text in the token its player draws from (claim
    `wmk`). Anything else and the page draws our own watermark: a video never plays without one."""
    claims = ticket.get('claims')
    return bool(text) and isinstance(claims, dict) and claims.get('wmk') == text


class TicketThrottle(UserRateThrottle):
    """Per viewer. Opening a lecture asks once and the player renews rarely; nobody may use up the server's key."""
    scope = 'vstream_ticket'


class PlaybackView(_CourseContentMixin, APIView):
    """GET /api/courses/<course_pk>/lectures/<pk>/vstream/ -> {status: 'READY', embed_url, token_expires_at}, or
    {status} alone while the video is not ready. 404 when the feature is off, as for every other VStream route."""
    permission_classes = [requires_feature('vstream_video'), *STUDENT_PERMS, HasCourseAccess]
    throttle_classes = [TicketThrottle]

    def get(self, request, course_pk, pk):
        course = self.course()
        self.require_in_course('lecture', pk)
        lecture = get_object_or_404(Lecture.objects.select_related('vstream_video'), pk=pk)
        video = lecture.vstream_video
        if lecture.video_source != 'VSTREAM' or video is None:
            raise NotFound
        if video.status != 'READY':
            return self._answer({'status': video.status})
        cfg = getattr(settings, 'VSTREAM', {}) or {}
        client, domain = factory.get_client(), str(cfg.get('ALLOWED_DOMAIN') or '').strip()
        if client is None or not domain:
            return Response({'code': 'not_configured', 'detail': 'مشغّل الفيديو لسه مش متظبط على السيرفر.'}, status=503)
        library = getattr(client, 'library_uuid', None)
        if library and video.library_uuid != library and str(cfg.get('LIBRARY_UUID') or '') == library:
            raise NotFound   # a video of another library cannot be played with this server's key
        user = request.user
        # drawn by VStream over the picture, the same words as our own watermark (frontend lib/watermark.ts)
        name = user.full_name.strip()[:120]   # VStream keeps 190 characters: a long name must not push out the phone
        watermark = ' · '.join(p for p in (name, user.phone_number, timezone.localdate().strftime('%d/%m/%Y')) if p)
        try:
            ttl = signing.effective_ttl(signing.MAX_TTL_SECONDS, _access_seconds_left(user, course))
        except signing.AccessEnded:
            raise NotFound from None
        issued = timezone.now()
        try:
            ticket = client.create_playback_token(
                video.uuid, viewer_id=f'lms-u{user.pk}', allowed_domain=domain, ttl_seconds=ttl,
                watermark_text=watermark)
        except VStreamError as exc:
            return _unavailable(exc)
        embed = ticket.get('embed_url') if isinstance(ticket, dict) else None
        if not isinstance(embed, str) or not embed.startswith('https://'):
            # their answer's field names are not documented: say which names came, never the values
            logger.warning('vstream playback: no embed_url in the answer (fields: %s)',
                           sorted(ticket) if isinstance(ticket, dict) else type(ticket).__name__)
            return Response({'code': 'vstream_unavailable', 'detail': 'مشغّل الفيديو مش متاح دلوقتي. جرّب تاني.'}, status=502)
        expires = issued + datetime.timedelta(seconds=ttl)
        VStreamPlaybackGrant.objects.create(user=user, lecture=lecture, user_ref=user.pk, lecture_ref=lecture.pk,
                                            video_uuid=video.uuid, issued_at=issued, expires_at=expires)
        return self._answer({'status': 'READY', 'token_expires_at': expires.isoformat(), 'embed_url': embed,
                             'watermarked': _watermark_accepted(ticket, watermark)})

    @staticmethod
    def _answer(body):
        response = Response(body)
        response['Cache-Control'] = 'no-store, private'
        return response
