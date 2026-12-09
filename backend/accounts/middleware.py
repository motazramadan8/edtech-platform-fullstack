"""SEC-6 cookie mode only (installed by project/auth_cookie.py when AUTH_REFRESH_COOKIE is on).

CORS_ALLOW_CREDENTIALS is global in django-cors-headers, and CORS_URLS_REGEX would switch off ALL CORS outside the
match. So credentials are allowed only where the refresh cookie lives: this drops Access-Control-Allow-Credentials
from every response outside /api/auth/ (Django admin and its sessionid, every other API endpoint). A browser then
refuses a credentialed cross-origin read there; non-credentialed CORS is unchanged.
"""

AUTH_PREFIX = '/api/auth/'
HEADER = 'Access-Control-Allow-Credentials'


class AuthOnlyCredentialsMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        response = self.get_response(request)
        if not request.path.startswith(AUTH_PREFIX) and response.has_header(HEADER):
            del response[HEADER]
        return response
