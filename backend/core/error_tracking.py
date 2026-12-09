"""Optional error tracking with Sentry (settings.py calls init_error_tracking).

Off unless SENTRY_DSN is set: then nothing is initialised and nothing is sent anywhere.
When on, no personal data leaves the server:
  - send_default_pii=False: no user, IP address, cookies or auth headers from the SDK itself;
  - max_request_body_size="never" and include_local_variables=False: no request bodies, no variable values;
  - scrub() then keeps only the request method and the URL path of each event (no query string, headers,
    cookies, body or env) and drops the user block, in case an integration or a future SDK adds them;
  - tokens in URL paths are redacted (scrub_url): the HLS playback and signed-file views are authorised by the
    token in their path, so the path alone would leak it. Same rules as the browser apps'
    src/lib/errorReporting/scrub.ts (docs/ERROR_MONITORING.md): change both together.
"""
import re

from django.core.exceptions import ImproperlyConfigured

# Request fields an event may keep. Everything else (query_string, headers, cookies, data, env) is dropped.
_REQUEST_KEEP = ('method', 'url')

REDACTED = '[redacted]'
_TOKEN_RUN = re.compile(r'^[A-Za-z0-9_-]{24,}$')
_SIGNED = re.compile(r':|%3a', re.I)
_JWT = re.compile(r'^[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}$')
_ORIGIN = re.compile(r'^([a-z][a-z0-9+.-]*://[^/]*)(.*)$', re.I | re.S)
# A URL inside free text: absolute ("https://host/p?x") or a path ("/api/x?y"), up to a space, quote or bracket.
_URL_IN_TEXT = re.compile(r'\b[a-z][a-z0-9+.-]*://[^\s"\'`<>()\[\]{},;]+|/[^\s"\'`<>()\[\]{},;]+', re.I)


def looks_like_token(segment):
    """A long base64url run, a Django-signed value (':' or '%3A') or a JWT-like a.b.c."""
    return bool(_TOKEN_RUN.match(segment) or _SIGNED.search(segment) or _JWT.match(segment))


def _scrub_path(path):
    parts = path.split('/')
    out = []
    for i, seg in enumerate(parts):
        route_token = i >= 1 and (parts[i - 1] == 'hls' or (parts[i - 1] == 'f' and i >= 2 and parts[i - 2] == 'media'))
        out.append(REDACTED if seg and (route_token or looks_like_token(seg)) else seg)
    return '/'.join(out)


def scrub_url(url):
    """The URL without query string or fragment, with the token segments of its path redacted: the segment after
    /hls/ (/api/courses/hls/<token>/...) and after /media/f/ (/api/media/f/<token>/), and any token-like one."""
    bare = re.split(r'[?#]', url, maxsplit=1)[0]
    origin = _ORIGIN.match(bare)
    return origin.group(1) + _scrub_path(origin.group(2)) if origin else _scrub_path(bare)


def scrub_text(text):
    """Free text with every URL in it passed through scrub_url; nothing else is changed."""
    return _URL_IN_TEXT.sub(lambda m: scrub_url(m.group(0)), text)


def _scrub_breadcrumbs(crumbs):
    values = crumbs.get('values') if isinstance(crumbs, dict) else crumbs
    for crumb in values if isinstance(values, list) else []:
        if not isinstance(crumb, dict):
            continue
        if isinstance(crumb.get('message'), str):
            crumb['message'] = scrub_text(crumb['message'])
        data = crumb.get('data')
        if isinstance(data, dict) and isinstance(data.get('url'), str):
            data['url'] = scrub_url(data['url'])


def scrub(event, hint=None):
    """before_send / before_send_transaction: strip request details and the user from every event, and redact
    URL-path tokens from the request URL, the transaction name, breadcrumbs, the message and exception values."""
    request = event.get('request')
    if isinstance(request, dict):
        kept = {k: request[k] for k in _REQUEST_KEEP if k in request}
        if 'url' in kept and isinstance(kept['url'], str):
            kept['url'] = scrub_url(kept['url'])
        event['request'] = kept
    event.pop('user', None)
    if isinstance(event.get('transaction'), str):
        event['transaction'] = scrub_url(event['transaction'])
    if 'breadcrumbs' in event:
        _scrub_breadcrumbs(event['breadcrumbs'])
    if isinstance(event.get('message'), str):
        event['message'] = scrub_text(event['message'])
    logentry = event.get('logentry')
    if isinstance(logentry, dict):
        for key in ('message', 'formatted'):
            if isinstance(logentry.get(key), str):
                logentry[key] = scrub_text(logentry[key])
        logentry.pop('params', None)  # format arguments: values, not code
    exception = event.get('exception')
    for value in (exception.get('values') or []) if isinstance(exception, dict) else []:
        if isinstance(value, dict) and isinstance(value.get('value'), str):
            value['value'] = scrub_text(value['value'])
    return event


def parse_rate(name, raw):
    try:
        rate = float(raw)
    except (TypeError, ValueError):
        raise ImproperlyConfigured(f'{name} must be a number between 0 and 1, got {raw!r}.') from None
    if not 0.0 <= rate <= 1.0:
        raise ImproperlyConfigured(f'{name} must be between 0 and 1, got {raw!r}.')
    return rate


def init_error_tracking(dsn, *, environment, release, traces_sample_rate):
    """Initialise Sentry when a DSN is given. Returns True when tracking is on."""
    if not dsn:
        return False
    import sentry_sdk  # in requirements.txt: a DSN without the SDK is an error, never a silent no-op
    from sentry_sdk.integrations.celery import CeleryIntegration
    from sentry_sdk.integrations.django import DjangoIntegration

    sentry_sdk.init(
        dsn=dsn,
        environment=environment,
        release=release,
        send_default_pii=False,
        max_request_body_size='never',
        include_local_variables=False,
        sample_rate=1.0,                       # every error: they are rare and each one matters
        traces_sample_rate=traces_sample_rate,  # performance traces: a small share (SENTRY_TRACES_SAMPLE_RATE)
        before_send=scrub,
        before_send_transaction=scrub,
        integrations=[DjangoIntegration(), CeleryIntegration()],
    )
    return True
