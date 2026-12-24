"""VStream endpoints. Every view puts the signed feature `vstream_video` FIRST (404 while it is off, before any
authentication, so a stray unsigned POST learns nothing)."""
import json
import logging

from django.conf import settings
from django.core.cache import cache
from rest_framework import status
from rest_framework.generics import ListAPIView, RetrieveAPIView
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from core.feature_entitlements import requires_feature
from interactive.permissions import LectureStudioPermission

from . import services, signing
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


class VideoDetailView(_Staff, RetrieveAPIView):
    """GET /api/vstream/videos/<uuid>/: one video's status (staff, read only)."""
    serializer_class = VStreamVideoSerializer
    queryset = VStreamVideo.objects.all()
    lookup_field = 'uuid'
