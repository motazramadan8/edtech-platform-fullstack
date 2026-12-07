"""Refresh token in an httpOnly cookie (SEC-6, docs/design/refresh-token-cookie.md).

Off (settings.AUTH_REFRESH_COOKIE False, the default): every function here is a no-op and the auth views behave
exactly as before. On: a request that names its app in the X-Auth-App header gets its refresh token in that app's
cookie instead of the response body, and refresh/logout read it from there. A request without the header (an old
app build) keeps the body token, so turning the switch on never logs anyone out.
"""
from django.conf import settings
from rest_framework.exceptions import PermissionDenied

HEADER = 'HTTP_X_AUTH_APP'
APPS = {'student': 'edtech_rt_student', 'staff': 'edtech_rt_staff'}
PATH = '/api/auth/'


def enabled():
    return bool(getattr(settings, 'AUTH_REFRESH_COOKIE', False))


def cookie_name(request):
    """The cookie of the app this request names, or None (switch off, header absent or unknown)."""
    if not enabled():
        return None
    return APPS.get((request.META.get(HEADER) or '').strip().lower())


def check_origin(request):
    """Cookie mode only: a browser Origin, when sent, must be one of the configured web origins (CSRF)."""
    origin = request.META.get('HTTP_ORIGIN')
    if origin and origin not in set(getattr(settings, 'CORS_ALLOWED_ORIGINS', ()) or ()):
        raise PermissionDenied('Origin not allowed.')


def token_from_cookie(request):
    """The refresh token from the named app's cookie, or None. Never reads a cookie while the switch is off."""
    name = cookie_name(request)
    if not name:
        return None
    check_origin(request)
    return request.COOKIES.get(name) or None


def move_to_cookie(request, response):
    """Cookie mode: move `refresh` from a successful response body into the app's cookie."""
    name = cookie_name(request)
    data = getattr(response, 'data', None)
    if not name or response.status_code != 200 or not isinstance(data, dict) or 'refresh' not in data:
        return response
    check_origin(request)
    token = data.pop('refresh')
    data['refresh_in_cookie'] = True
    response.set_cookie(
        name, token,
        max_age=int(settings.SIMPLE_JWT['REFRESH_TOKEN_LIFETIME'].total_seconds()),
        path=PATH, secure=not settings.DEBUG, httponly=True, samesite='Strict',
    )
    return response


def clear(request, response):
    name = cookie_name(request)
    if name:
        response.delete_cookie(name, path=PATH, samesite='Strict')
    return response
