from django.conf import settings
from django.http import JsonResponse
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_safe
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from core.feature_flags import public_flags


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
    })


@never_cache
@require_safe
def health(request):
    """GET /api/health/ (core/health.py). A plain Django view on purpose: no DRF authentication, permission
    or throttle classes, no session or tracking, so nothing but a real dependency failure can make it fail."""
    from core import health as h
    checks = h.run_checks()
    ok = all(c['ok'] for c in checks.values())
    body = {'status': 'ok' if ok else 'error'}
    if h.is_internal(request) or h.token_ok(request):
        body.update(version=settings.APP_VERSION, checks=checks)
    return JsonResponse(body, status=200 if ok else 503)
