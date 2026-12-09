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


def app_name(request):
    """The app this request names in X-Auth-App ('student' or 'staff'), or None (switch off, header absent/unknown)."""
    if not enabled():
        return None
    name = (request.META.get(HEADER) or '').strip().lower()
    return name if name in APPS else None


def cookie_name(request):
    """The cookie of the app this request names, or None."""
    app = app_name(request)
    return APPS[app] if app else None


def check_origin(request):
    """Cookie mode, a request naming its app: it must come from that app's own web origin (CSRF, and isolation of
    the two apps, which share one registrable domain so SameSite does not separate them). A missing Origin is
    refused too: browsers send one on these cross-origin POSTs. No-op for requests that name no app (old builds)."""
    app = app_name(request)
    if not app:
        return
    origin = request.META.get('HTTP_ORIGIN')
    allowed = (getattr(settings, 'AUTH_COOKIE_APP_ORIGINS', None) or {}).get(app, ())
    if not origin or origin not in allowed:
        raise PermissionDenied('Origin not allowed for this app.')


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
