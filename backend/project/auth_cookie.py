"""Settings for SEC-6 cookie mode (AUTH_REFRESH_COOKIE on; docs/design/refresh-token-cookie.md §2.2).

Only used while the switch is on: settings.py calls `cookie_mode_settings` and applies what it returns; off, none of
these settings exist and the API behaves exactly as before. Kept out of settings.py so the tests build the same
settings and check the startup refusals.

Each app may refresh only from its own web origin(s): AUTH_COOKIE_STUDENT_ORIGINS for the student site,
AUTH_COOKIE_STAFF_ORIGINS for the dashboard. The sites are subdomains of one registrable domain, so SameSite=Strict
does not separate them; the Origin check does (a script on the student site cannot ask for the staff cookie).
"""
from urllib.parse import urlsplit

from django.core.exceptions import ImproperlyConfigured

APPS = ('student', 'staff')
CORS_MIDDLEWARE = 'corsheaders.middleware.CorsMiddleware'
CREDENTIALS_MIDDLEWARE = 'accounts.middleware.AuthOnlyCredentialsMiddleware'


def cookie_mode_settings(*, debug, cors_allowed_origins, app_origins, middleware):
    """The settings cookie mode adds, or ImproperlyConfigured when the configuration would be unsafe."""
    if not cors_allowed_origins:
        raise ImproperlyConfigured('AUTH_REFRESH_COOKIE needs an explicit CORS_ALLOWED_ORIGINS list.')
    allowed = set(cors_allowed_origins)
    origins = {}
    for app in APPS:
        env = f'AUTH_COOKIE_{app.upper()}_ORIGINS'
        listed = tuple(o.strip() for o in (app_origins.get(app) or ()) if o and o.strip())
        if not listed:
            raise ImproperlyConfigured(f'AUTH_REFRESH_COOKIE needs {env}: the {app} web origin(s).')
        for origin in listed:
            parts = urlsplit(origin)
            if origin != f'{parts.scheme}://{parts.netloc}' or not parts.netloc:
                raise ImproperlyConfigured(f'{env}: {origin!r} must be a bare origin (scheme://host[:port]).')
            if parts.scheme != 'https' and not debug:
                raise ImproperlyConfigured(f'{env}: {origin!r} must be https when DEBUG is off.')
            if origin not in allowed:
                raise ImproperlyConfigured(f'{env}: {origin!r} is not in CORS_ALLOWED_ORIGINS.')
        origins[app] = listed
    shared = set(origins['student']) & set(origins['staff'])
    if shared:
        raise ImproperlyConfigured(f'An origin cannot serve both apps in cookie mode: {sorted(shared)}.')

    from corsheaders.defaults import default_headers
    mw = list(middleware)
    if CREDENTIALS_MIDDLEWARE not in mw:
        # before CorsMiddleware in the list = after it on the way out: it sees the CORS headers CorsMiddleware set
        mw.insert(mw.index(CORS_MIDDLEWARE), CREDENTIALS_MIDDLEWARE)
    return {
        'AUTH_COOKIE_APP_ORIGINS': origins,
        'CORS_ALLOW_CREDENTIALS': True,
        'CORS_ALLOW_HEADERS': (*default_headers, 'x-auth-app'),
        'MIDDLEWARE': mw,
    }
