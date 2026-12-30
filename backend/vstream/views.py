"""VStream endpoints. Every view puts the signed feature `vstream_video` FIRST (404 while it is off, before any
authentication, so a stray unsigned POST learns nothing)."""
import json
import logging
from pathlib import Path

from django.conf import settings
from django.core.cache import cache
from django.http import Http404, HttpResponse
from django.shortcuts import get_object_or_404
from rest_framework import status
from rest_framework.exceptions import ValidationError
from rest_framework.generics import ListAPIView, RetrieveAPIView, RetrieveDestroyAPIView
from rest_framework.parsers import JSONParser
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from core.feature_entitlements import requires_feature
from interactive.permissions import LectureStudioPermission, require_edit
from media_access.video_storage import vstream_video_storage

from . import client as vc, services, signing, upload
from .models import VStreamVideo
from .serializers import VStreamVideoSerializer

logger = logging.getLogger(__name__)
FeatureOn = requires_feature('vstream_video')
MAX_BODY = 256 * 1024


def _count_refusal(reason):
    """A counter only (design 6.2): never the body, the header or the secret."""
    key = f'vstream:webhook_refused:{reason}'
    try:
        cache.add(key, 0, timeout=86400)
        cache.incr(key)
    except Exception:   # a broken cache never turns a refusal into a 500
        pass
    logger.warning('vstream webhook refused: %s', reason)


class WebhookView(APIView):
    """POST /api/vstream/webhook/: authorised only by the HMAC signature over the raw body."""
    authentication_classes = []
    permission_classes = [FeatureOn, AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = 'vstream_webhook'

    def post(self, request):
        cfg = getattr(settings, 'VSTREAM', {}) or {}
        secret, library = cfg.get('WEBHOOK_SECRET') or '', cfg.get('LIBRARY_UUID') or ''
        if not secret or not library:
            return Response({'code': 'not_configured', 'detail': 'VStream is not configured on this platform.'},
                            status=status.HTTP_503_SERVICE_UNAVAILABLE)
        raw = request.body                              # BEFORE request.data: the signature covers these exact bytes
        if len(raw) > MAX_BODY:
            return Response({'code': 'too_large'}, status=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE)
        check = signing.verify_webhook(raw, request.META.get('HTTP_X_VSTREAM_SIGNATURE'), secret)
        if not check.ok:
            _count_refusal(check.reason)
            return Response({'code': 'bad_signature'}, status=status.HTTP_401_UNAUTHORIZED)
        try:
            body = json.loads(raw)
        except ValueError:
            body = None
        if not isinstance(body, dict):
            return Response({'code': 'bad_body'}, status=status.HTTP_400_BAD_REQUEST)
        result, _video = services.apply_event(body, expected_library=library)
        return Response({'ok': True, 'result': result})   # 2xx for duplicates, ignored and other-library events: no retry storm


class _Staff:
    permission_classes = [FeatureOn, LectureStudioPermission]


class VideoListView(_Staff, ListAPIView):
    """GET /api/vstream/videos/?status=READY&search=...: the library as this server knows it (staff, read only)."""
    serializer_class = VStreamVideoSerializer

    def get_queryset(self):
        qs = VStreamVideo.objects.all()
        wanted = (self.request.query_params.get('status') or '').upper()
        if wanted:
            qs = qs.filter(status=wanted)
        term = (self.request.query_params.get('search') or '').strip()
        if term:
            qs = qs.filter(title__icontains=term)
        return qs


class VideoDetailView(_Staff, RetrieveDestroyAPIView):
    """GET /api/vstream/videos/<uuid>/: one video's status (staff). DELETE: detach it from its lectures and mark the row
    DELETED (kept; audited). The copy on VStream goes only with `?remote=1` (the studio's second confirmation)."""
    serializer_class = VStreamVideoSerializer
    queryset = VStreamVideo.objects.all()
    lookup_field = 'uuid'

    def destroy(self, request, *args, **kwargs):
        video = self.get_object()
        _guard_lectures(request, video)
        remote = (request.query_params.get('remote') or '') in ('1', 'true')
        try:
            video = upload.remove(video, request.user, remote=remote)
        except upload.UploadError as exc:
            return _refuse(exc)
        return Response(VStreamVideoSerializer(video).data)


def _refuse(exc):
    body = {'code': exc.code, 'detail': exc.detail, **exc.extra}
    return Response(body, status=exc.http)


def _guard_lectures(request, video):
    """Changing a video changes its lectures: the user must be allowed to edit each one (same rule as the studio)."""
    from courses.models import Lecture
    for lecture in Lecture.objects.filter(vstream_video=video):
        require_edit(request.user, lecture)
    if video.target_lecture_id:
        target = Lecture.objects.filter(pk=video.target_lecture_id).first()
        if target is not None:
            require_edit(request.user, target)


class UploadSessionView(_Staff, APIView):
    """POST /api/vstream/upload-session/ {lecture_id, filename, size_bytes, sha256?} -> {video_uuid, tus_upload_url,
    tus_metadata, expires}: nothing else (never the library key). The studio's write permission and may-edit-this-lecture."""
    parser_classes = [JSONParser]

    def post(self, request):
        from courses.models import Lecture
        data = request.data if isinstance(request.data, dict) else {}
        lecture_id = data.get('lecture_id')
        if type(lecture_id) is not int:
            raise ValidationError({'lecture_id': 'المحاضرة مطلوبة.'})
        lecture = get_object_or_404(Lecture, pk=lecture_id)
        require_edit(request.user, lecture)
        try:
            ticket = vstream_video_storage().begin_upload(
                lecture, request=request, filename=data.get('filename'), size=data.get('size_bytes'),
                sha256=data.get('sha256'))
        except upload.UploadError as exc:
            return _refuse(exc)
        return Response({k: ticket[k] for k in ('video_uuid', 'tus_upload_url', 'tus_metadata', 'expires')},
                        status=status.HTTP_201_CREATED)


class UploadStatusView(_Staff, APIView):
    """GET /api/vstream/upload-status/<uuid>/: what the studio polls. Our row (kept fresh by the webhook); when it is not
    final and was not synced for 30 s, VStream is asked once. `lecture_id` is the lecture the upload is for and `attached`
    says whether that lecture already plays it. `storage_warning` appears only when the (default OFF) threshold is set."""

    def get(self, request, uuid):
        video = get_object_or_404(VStreamVideo, uuid=uuid)
        video = upload.refresh(video)
        from courses.models import Lecture
        attached = (bool(video.target_lecture_id) and Lecture.objects.filter(
            pk=video.target_lecture_id, vstream_video=video, video_source='VSTREAM').exists())
        body = {**VStreamVideoSerializer(video).data, 'lecture_id': video.target_lecture_id, 'attached': attached,
                'original_filename': video.original_filename}
        warn = upload.storage_warning()
        if warn:
            body['storage_warning'] = warn
        return Response(body)


class VideoReprocessView(_Staff, APIView):
    """POST /api/vstream/videos/<uuid>/reprocess/: a FAILED video goes back to VStream's pipeline; a READY
    one that its lecture did not take is put there (audited)."""
    parser_classes = [JSONParser]

    def post(self, request, uuid):
        video = get_object_or_404(VStreamVideo, uuid=uuid)
        _guard_lectures(request, video)
        try:
            video = upload.reprocess(video, request.user)
        except upload.UploadError as exc:
            return _refuse(exc)
        return Response(VStreamVideoSerializer(video).data)


_TUS = {'Tus-Resumable': '1.0.0', 'Cache-Control': 'no-store'}
_TUS_CORS = {'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'HEAD, PATCH, OPTIONS',
             'Access-Control-Allow-Headers': 'Tus-Resumable, Upload-Offset, Upload-Length, Content-Type',
             'Access-Control-Expose-Headers': 'Upload-Offset, Upload-Length, Tus-Resumable'}


class DemoPlayerView(APIView):
    """LOCAL DEMO ONLY (`/api/vstream/demo-player/<uuid>/`): a stand-in for VStream's player page, speaking the same
    postMessage protocol, so the demo's student page and studio preview work with no network. 404 unless
    VSTREAM_MODE=demo with DEBUG on and no deployed stack, and the feature is on. Unauthenticated (an iframe sends no
    token); it holds nothing but the video's length."""
    authentication_classes = []
    permission_classes = [FeatureOn, AllowAny]
    throttle_classes = []

    def get(self, request, uuid):
        if not vc.demo_mode():
            raise Http404()
        video = get_object_or_404(VStreamVideo, uuid=uuid)
        page = (Path(__file__).with_name('demo_player.html').read_text(encoding='utf-8')
                .replace('__DURATION__', str(int(video.duration_seconds or 300))))
        response = HttpResponse(page)
        response.xframe_options_exempt = True   # framed by the dev servers, which are other origins
        response['Cache-Control'] = 'no-store'
        return response


class DemoTusView(APIView):
    """LOCAL DEMO ONLY (`/api/vstream/demo-tus/<uuid>/`): a stub TUS 1.0.0 endpoint for the Demo client's sessions, so the
    upload works with no network. 404 unless VSTREAM_MODE=demo with DEBUG on and no deployed stack (vstream.client.demo_mode)
    and the feature is on. Unauthenticated on purpose: the browser never sends the staff token to a TUS host. It keeps only
    the offset (cache) and discards every byte it is sent."""
    authentication_classes = []
    permission_classes = [FeatureOn, AllowAny]
    throttle_classes = []

    @staticmethod
    def _key(uuid):
        return f'vstream:demo-tus:{uuid}'

    def _video(self, uuid):
        if not vc.demo_mode():
            raise Http404()
        return get_object_or_404(VStreamVideo, uuid=uuid)

    def finalize_response(self, request, response, *args, **kwargs):
        response = super().finalize_response(request, response, *args, **kwargs)
        for k, v in {**_TUS, **_TUS_CORS}.items():
            response[k] = v
        return response

    def options(self, request, uuid):
        self._video(uuid)
        return HttpResponse(status=204)

    def head(self, request, uuid):
        video = self._video(uuid)
        resp = HttpResponse(status=200)
        resp['Upload-Offset'] = str(cache.get(self._key(uuid), 0))
        resp['Upload-Length'] = str(video.size_bytes or 0)
        return resp

    def patch(self, request, uuid):
        video = self._video(uuid)
        offset = cache.get(self._key(uuid), 0)
        try:
            claimed = int(request.META.get('HTTP_UPLOAD_OFFSET', ''))
        except ValueError:
            return HttpResponse(status=400)
        if claimed != offset:
            return HttpResponse(status=409)
        got = 0
        while True:                              # discard the bytes: this stub keeps nothing
            piece = request._request.read(1 << 16)
            if not piece:
                break
            got += len(piece)
        total = video.size_bytes or 0
        new = min(offset + got, total) if total else offset + got
        cache.set(self._key(uuid), new, timeout=86400)
        resp = HttpResponse(status=204)
        resp['Upload-Offset'] = str(new)
        return resp
