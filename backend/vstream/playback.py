"""Student playback (PR-V5, docs/VSTREAM_VIDEO.md): a protected player address for one student and one lecture, asked
from VStream only after the same checks as opening the lecture. The address is never stored or logged, only who asked
for which video and until when (VStreamPlaybackGrant, kept like every VStream row). The lecture studio's preview asks
the same way, under the studio's permission rule (StaffPlaybackView)."""
import datetime
import logging
from urllib.parse import urlsplit

from django.conf import settings
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework.exceptions import NotFound
from rest_framework.response import Response
from rest_framework.throttling import UserRateThrottle
from rest_framework.views import APIView

from accounts.access import display_name
from core.feature_entitlements import requires_feature
from core.feature_flags import is_enabled
from interactive.permissions import LectureStudioPermission
from courses.models import Lecture
from courses.views import STUDENT_PERMS, HasCourseAccess, _CourseContentMixin
from payments.access import valid_enrollments

from . import client as vc, factory, signing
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


STAFF_TTL_SECONDS = signing.DEFAULT_TTL_SECONDS   # the studio preview: short; the dashboard renews it in place
DEMO_PLAYER_PATH = '/api/vstream/demo-player/'   # the local demo's stand-in player (vstream/views.py), never VStream


def _video_of(lecture):
    video = lecture.vstream_video
    if lecture.video_source != 'VSTREAM' or video is None:
        raise NotFound
    return video


def _answer(body):
    response = Response(body)
    response['Cache-Control'] = 'no-store, private'
    return response


def _without_default_port(host, *ports):
    head, sep, port = host.lower().rpartition(':')
    return head if sep and port in (ports or ('80', '443')) else host.lower()


def _site_for(request, value):
    """The site a token is tied to, out of a setting holding `host[:port]` entries separated by commas (a site served
    on two names, e.g. with and without www): the entry the asking page's Origin names, else the first. Their player
    lets only that one site frame it. An Origin that is not listed is never used. '' when the setting is empty."""
    sites = [s for s in (part.strip() for part in str(value or '').split(',')) if s]
    if not sites:
        return ''
    try:
        origin = urlsplit(request.META.get('HTTP_ORIGIN', ''))
    except ValueError:   # a malformed header names no site
        return sites[0]
    asking = _without_default_port(origin.netloc, {'http': '80', 'https': '443'}.get(origin.scheme))
    return next((s for s in sites if _without_default_port(s) == asking), sites[0])


def _issue(request, lecture, video, *, domain_key, viewer_id, watermark, access_seconds):
    """Ask for a player address for one viewer and record the grant. `domain_key`: the VSTREAM setting naming the
    site(s) the address may be tied to (_site_for)."""
    cfg = getattr(settings, 'VSTREAM', {}) or {}
    client = factory.get_client()
    domain = _site_for(request, cfg.get(domain_key))
    demo = vc.demo_mode()
    domain = domain or ('localhost' if demo else '')
    if client is None or not domain:
        return Response({'code': 'not_configured', 'detail': 'مشغّل الفيديو لسه مش متظبط على السيرفر.'}, status=503)
    library = getattr(client, 'library_uuid', None)
    if library and video.library_uuid != library and str(cfg.get('LIBRARY_UUID') or '') == library:
        raise NotFound   # a video of another library cannot be played with this server's key
    try:
        ttl = signing.effective_ttl(signing.MAX_TTL_SECONDS, access_seconds)
    except signing.AccessEnded:
        raise NotFound from None
    issued = timezone.now()
    try:
        ticket = client.create_playback_token(video.uuid, viewer_id=viewer_id, allowed_domain=domain,
                                              ttl_seconds=ttl, watermark_text=watermark)
    except vc.VStreamError as exc:
        return _unavailable(exc)
    embed = ticket.get('embed_url') if isinstance(ticket, dict) else None
    if demo and isinstance(embed, str) and embed.startswith(DEMO_PLAYER_PATH):
        embed = request.build_absolute_uri(embed)
    elif not isinstance(embed, str) or not embed.startswith('https://'):
        # their answer's field names are not documented: say which names came, never the values
        logger.warning('vstream playback: no embed_url in the answer (fields: %s)',
                       sorted(ticket) if isinstance(ticket, dict) else type(ticket).__name__)
        return Response({'code': 'vstream_unavailable', 'detail': 'مشغّل الفيديو مش متاح دلوقتي. جرّب تاني.'}, status=502)
    expires = issued + datetime.timedelta(seconds=ttl)
    user = request.user
    VStreamPlaybackGrant.objects.create(user=user, lecture=lecture, user_ref=user.pk, lecture_ref=lecture.pk,
                                        video_uuid=video.uuid, issued_at=issued, expires_at=expires)
    return _answer({'status': 'READY', 'token_expires_at': expires.isoformat(), 'expires_in': ttl,
                    'embed_url': embed,
                    'watermarked': _watermark_accepted(ticket, watermark)})


WATERMARK_NAME = 20


def _watermark_of(user):
    """Drawn by VStream over the picture, the same words as our own watermark (frontend lib/watermark.ts)."""
    name = ''    # whole words: their player writes one line and cuts what a phone's width does not hold; the phone number tells who it is
    for word in (display_name(user) or user.full_name or '').split():
        if name and len(name) + 1 + len(word) > WATERMARK_NAME:
            break
        name = f'{name} {word}'.strip()[:WATERMARK_NAME]
    return ' · '.join(p for p in (name, user.phone_number, timezone.localdate().strftime('%d/%m/%Y')) if p)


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
        video = _video_of(lecture)
        if video.status != 'READY':
            return _answer({'status': video.status})
        user = request.user
        return _issue(request, lecture, video, domain_key='ALLOWED_DOMAIN', viewer_id=f'lms-u{user.pk}',
                      watermark=_watermark_of(user),
                      access_seconds=_access_seconds_left(user, course))


class StaffPlaybackView(APIView):
    """GET /api/vstream/lectures/<pk>/playback/: the lecture studio's preview. The studio's own read rule (dashboard
    access + courses.view_lecture). Watermarked with the staff member's own name and phone; never counted as a student."""
    permission_classes = [requires_feature('vstream_video'), requires_feature('lecture_studio'), LectureStudioPermission]
    throttle_classes = [TicketThrottle]

    def get(self, request, pk):
        lecture = get_object_or_404(Lecture.objects.select_related('vstream_video'), pk=pk)
        video = _video_of(lecture)
        if video.status != 'READY':
            return _answer({'status': video.status})
        # their player lets only the token's site frame it, so the student domain would not do here
        return _issue(request, lecture, video, domain_key='STAFF_DOMAIN',
                      viewer_id=f'lms-staff{request.user.pk}', watermark=_watermark_of(request.user),
                      access_seconds=STAFF_TTL_SECONDS)
