import posixpath

from django.conf import settings
from django.core import signing
from django.core.files.storage import default_storage
from django.http import FileResponse, Http404, HttpResponse
from rest_framework.decorators import api_view, authentication_classes, permission_classes, throttle_classes
from rest_framework.permissions import AllowAny
from rest_framework.throttling import AnonRateThrottle

from .signing import guess_type, load_token


class MediaThrottle(AnonRateThrottle):
    scope = 'media_sign'


@api_view(['GET', 'HEAD'])
@authentication_classes([])
@permission_classes([AllowAny])  # the signed, expiring token IS the authorization
@throttle_classes([MediaThrottle])
def serve_signed_file(request, token):
    try:
        name, download = load_token(token)
    except (signing.BadSignature, ValueError, KeyError):
        raise Http404
    disposition = 'attachment' if download else 'inline'
    filename = posixpath.basename(name)
    if settings.MEDIA_USE_X_ACCEL:
        response = HttpResponse(content_type=guess_type(name))
        response['X-Accel-Redirect'] = settings.MEDIA_X_ACCEL_PREFIX + name
    else:
        if not default_storage.exists(name):
            raise Http404
        response = FileResponse(default_storage.open(name, 'rb'), content_type=guess_type(name))
    response['Content-Disposition'] = f'{disposition}; filename="{filename}"'
    response['Cache-Control'] = 'private, max-age=300'
    response['X-Content-Type-Options'] = 'nosniff'
    return response
