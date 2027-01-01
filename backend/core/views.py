from django.conf import settings
from django.http import JsonResponse
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_safe
from rest_framework.decorators import api_view, authentication_classes, permission_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from core.feature_entitlements import enabled_features, file_state, powered_by_khatwa
from core.feature_flags import public_flags
from accounts import refresh_cookie
from core.permissions import DashboardAccess


@api_view(['GET'])
@permission_classes([AllowAny])
def client_config(request):
    """Non-secret runtime client settings (white-label). Never add secrets here."""
    c = settings.CLIENT
    return Response({
        'slug': c['SLUG'], 'brand_name': c['BRAND_NAME'], 'legal_name': c['LEGAL_NAME'],
        'currency': c['CURRENCY'], 'phone_country': c['PHONE_COUNTRY'],
        # Every flag a frontend reads (core/flags.py apps "student"/"dashboard"); the frontends' useFlag() hook.
        'flags': public_flags(),
        # The "Powered by Khatwa" footer switch from the signed flags file (core.feature_entitlements); True when no
        # file is accepted. Answered from the verdict's own 30 s in-process cache.
        'powered_by_khatwa': powered_by_khatwa(),
        # SEC-6: only while the refresh-token cookie is on, so the apps know before login to send credentials
        # (docs/design/refresh-token-cookie.md §2.3). Off: the key is absent and the response is as before.
        **({'auth_refresh_cookie': True} if refresh_cookie.enabled() else {}),
        # The contact details set on this server (client-config.json); absent when none are, as before.
        **({'contact': c['CONTACT']} if c.get('CONTACT') else {}),
    })


FEATURES_MAX_AGE = 30   # seconds browsers may reuse GET /api/features/


@api_view(['GET'])
@authentication_classes([])   # public and identical for everyone: a stale token must never turn it into a 401
@permission_classes([AllowAny])
def features(request):
    """GET /api/features/: the sorted list of catalog features ON on this server, and nothing else (no version,
    no signature, no expiry). Only hides UI in the frontends; the backend gates enforce (core/feature_entitlements.py)."""
    response = Response(sorted(enabled_features()))
    response['Cache-Control'] = f'max-age={FEATURES_MAX_AGE}'
    return response


class FeaturesStateView(APIView):
    """GET /api/dashboard/features-state/: core, staff only (any dashboard role). The flags file's state and the
    days left, for the staff banner (core.feature_entitlements.file_state). Never the file, its version or a key."""
    permission_classes = [DashboardAccess]
    http_method_names = ['get', 'head', 'options']

    def get(self, request):
        from core.suspension import is_suspended, support_link
        # suspended: core.suspension.is_suspended(). support_whatsapp_url: the signed file's allow-listed support
        # link or None; a join credential, so it is shown here (staff only) and in no public endpoint.
        response = Response({**file_state(), 'suspended': is_suspended(), 'support_whatsapp_url': support_link()})
        response['Cache-Control'] = 'private, no-store'
        return response


@api_view(['GET'])
@authentication_classes([])   # public: it must answer signed out and with a stale token, never a 401
@permission_classes([AllowAny])
def service_status(request):
    """GET /api/status/: {"suspended": bool} (core.suspension.is_suspended) and nothing else, for the student app's
    paused page. Never cached. Never the support link, the flags file or anything about it."""
    from core.suspension import is_suspended
    response = Response({'suspended': is_suspended()})
    response['Cache-Control'] = 'no-store'
    return response


@never_cache
@require_safe
def health(request):
    """GET /api/health/ (core/health.py). A plain Django view on purpose: no DRF authentication, permission
    or throttle classes, no session or tracking, so nothing but a real dependency failure can make it fail."""
    from core import health as h
    checks = h.run_checks()
    ok = all(c['ok'] for c in checks.values())
    body = {'status': 'ok' if ok else 'error'}
    token = h.token_ok(request)
    if token or h.is_internal(request):
        from core.feature_entitlements import health_block
        # The installed envelope only behind X-Health-Token (the control plane), not for in-container callers.
        body.update(version=settings.APP_VERSION, checks=checks, features=health_block(include_envelope=token))
    return JsonResponse(body, status=200 if ok else 503)
