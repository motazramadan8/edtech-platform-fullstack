"""Optional error tracking with Sentry (settings.py calls init_error_tracking).

Off unless SENTRY_DSN is set: then nothing is initialised and nothing is sent anywhere.
When on, no personal data leaves the server:
  - send_default_pii=False: no user, IP address, cookies or auth headers from the SDK itself;
  - max_request_body_size="never" and include_local_variables=False: no request bodies, no variable values;
  - scrub() then keeps only the request method and the URL path of each event (no query string, headers,
    cookies, body or env) and drops the user block, in case an integration or a future SDK adds them.
"""
from django.core.exceptions import ImproperlyConfigured

# Request fields an event may keep. Everything else (query_string, headers, cookies, data, env) is dropped.
_REQUEST_KEEP = ('method', 'url')


def scrub(event, hint=None):
    """before_send / before_send_transaction: strip request details and the user from every event."""
    request = event.get('request')
    if isinstance(request, dict):
        kept = {k: request[k] for k in _REQUEST_KEEP if k in request}
        if 'url' in kept and isinstance(kept['url'], str):
            kept['url'] = kept['url'].split('?', 1)[0]
        event['request'] = kept
    event.pop('user', None)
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
