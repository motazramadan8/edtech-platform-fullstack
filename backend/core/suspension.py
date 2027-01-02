"""Service paused ("suspended") mode: the one answer to "is this server paused?" (design: P2 "service paused" §1).

    from core.suspension import is_suspended

    if is_suspended(): ...

Read it through is_suspended(), never as a feature: never is_feature_enabled('suspended_mode') or
useFeature('suspended_mode'). Once a suspended file is past its grace, or invalid, the verdict is empty and only the
host marker still says "suspended".

    suspended = the host marker <features folder>/suspended exists (any entry: fail closed)
             OR the accepted flags file (valid, or in its 7-day grace) enables suspended_mode
             (the backend latch, phase-3 §4.3 item 1, joins this OR when it is built)

Cached per process for feature_entitlements.CACHE_SECONDS, like the verdict: the marker is lexists()ed at most once
per CACHE_SECONDS. Never raises: on an unexpected error it logs and returns the last known answer, or False (with an
ERROR line) when there is none, so a broken check never locks staff out. With FEATURES_FILE_PATH unset (local
development, tests) the answer is False.

The support WhatsApp link (support_link()) is a join credential: it is shown only to staff with dashboard access
(GET /api/dashboard/features-state/), never in a public endpoint, a log line or the student app.
"""
import logging
import os
import threading

from django.conf import settings

from core import feature_entitlements as fe
from core import feature_file, feature_trust

logger = logging.getLogger('features')

# The allow-list, the same rule as the control plane's fleet/validators.py SUPPORT_WHATSAPP. It lives in the
# Django-free core/feature_file.py (the verifier reads the payload field); re-exported here.
SUPPORT_WHATSAPP = feature_file.SUPPORT_WHATSAPP
SUPPORT_WHATSAPP_MAX = feature_file.SUPPORT_WHATSAPP_MAX
valid_support_link = feature_file.support_link

_lock = threading.Lock()
_value: bool | None = None       # the last answer
_checked_at: float | None = None  # fe._mono() when it was computed


def _compute() -> bool:
    # The host marker first and on its own: when it exists the answer is True whatever happens in the verdict path
    # (an exception there can never hide a marker). A failing marker check still lets the verdict say True.
    marker_error = None
    try:
        if fe.suspended_marker_present():
            return True
    except Exception as exc:   # noqa: BLE001 — re-raised below unless the verdict says paused
        marker_error = exc
    v = fe.accepted_verdict()
    if v is not None and 'suspended_mode' in v.enabled:
        return True
    if marker_error is not None:
        raise marker_error
    return False


def is_suspended() -> bool:
    """True while this server is paused (module docstring). Cached for fe.CACHE_SECONDS; never raises."""
    global _value, _checked_at
    with _lock:
        now = fe._mono()
        if _value is not None and _checked_at is not None and 0 <= now - _checked_at < fe.CACHE_SECONDS:
            return _value
        try:
            value = _compute()
        except Exception as exc:   # noqa: BLE001 — never break a request because of this check
            if _value is None:
                logger.exception('suspension: cannot tell whether the service is paused (%s); answering not paused',
                                 exc.__class__.__name__)
                return False
            logger.error('suspension: cannot tell whether the service is paused (%s); keeping the last answer (%s)',
                         exc.__class__.__name__, _value)
            return _value
        _value, _checked_at = value, now
        return value


def support_link() -> str | None:
    """The client's support WhatsApp group link from the signed flags file, allow-listed, or None. Never raises.

    From the accepted file (valid, or in its grace). When no file is accepted (past its grace, invalid, or expired and
    never accepted, while the marker keeps the server paused), the installed file is re-read and only its signature
    and client are checked, ignoring expiry and version, as the installer's floor logic does: only root can write it.
    """
    try:
        v = fe.accepted_verdict()
        if v is not None:
            return v.support_whatsapp_url
        return _installed_file_link()
    except Exception as exc:   # noqa: BLE001 — the link is optional
        logger.error('suspension: cannot read the support link (%s)', exc.__class__.__name__)
        return None


def _installed_file_link() -> str | None:
    path = getattr(settings, 'FEATURES_FILE_PATH', '') or ''
    if not path or not os.path.isfile(path):
        return None
    trust = fe._read_trust()
    if isinstance(trust, feature_trust.TrustError) or trust.key is None:
        return None
    try:
        with open(path, 'rb') as fh:
            raw = fh.read(feature_file.MAX_FILE_BYTES + 1)
        data = feature_file.read_signed_payload(raw, trust.key)
    except (OSError, feature_file.FeatureFileError):
        return None
    if data.get('client') != settings.CLIENT['SLUG']:
        return None
    return valid_support_link(data.get('support_whatsapp_url'))


def reset_cache() -> None:
    """Forget the cached answer (tests, settings changes; called by feature_entitlements.reset_cache)."""
    global _value, _checked_at
    with _lock:
        _value = _checked_at = None


# ---------------------------------------------------------------------------------------------------------------------
# The read-only gate (design P2 §2, PR P2-2). Data first, then the middleware. Keyed by URL name, like core/modules.py.
# ---------------------------------------------------------------------------------------------------------------------

# Shown to every caller the gate refuses, students included (a form or a notice before the student page flips), so it
# names no vendor and no client and promises nothing about reading: the staff banner (dashboard) names the vendor's
# support itself, the student page says the rest.
SUSPENDED_MESSAGE = 'الخدمة متوقفة مؤقتًا، ولا يمكن تنفيذ هذا الطلب الآن.'
SUSPENDED_DENIAL = {'detail': SUSPENDED_MESSAGE, 'code': 'service_suspended'}

# Any caller, any method.
ALWAYS = frozenset({
    'health', 'features', 'client-config', 'service-status',   # plumbing (service-status: the student paused page)
    'auth-login', 'auth-token-refresh', 'auth-logout',          # sign in and out (login writes last_login: allowed)
    'internal-stats',                                           # its own shared secret; the panel agent's numbers
    'internal-sales-events', 'internal-sales-events-ack', 'internal-sales-totals',      # the same secret; sales made before a pause still go out
    'internal-learning',                                        # the same secret; the days before a pause still go out
})
# Unsafe methods allowed for staff with dashboard access only (safe methods are open to staff anyway).
STAFF_UNSAFE = frozenset({
    'auth-change-password',   # account security, not business data
})
# The Django admin (namespace 'admin') is read-only for everyone, superusers included; only its own sign in and out
# accept a write. Emergency changes go through `manage.py shell` on the host.
ADMIN_ALWAYS = frozenset({'admin:login', 'admin:logout'})
# Routes the middleware lets through for any caller because the view itself decides (no JWT on these: a signed token
# is the authorisation). Each has its reason; the walker test (core/tests_suspension_gate.py) checks both.
VIEW_DECIDES = {
    'hls-master': 'user-bound token; courses.hls_views._resolve refuses non content staff while paused (404)',
    'hls-key': 'user-bound token; courses.hls_views._resolve refuses non content staff while paused (404)',
    'hls-variant': 'no access check by design: segments are useless without the key, which hls-key refuses',
    'media-signed-file': 'tokens are not bound to a user and staff screens need them; new ones are minted only by '
                         'endpoints the gate refuses to students, so the tail is at most the signed-URL TTL (1 h)',
}
SAFE_METHODS = frozenset({'GET', 'HEAD', 'OPTIONS'})


def suspended_response():
    """The refusal: 403 (not 503: a paused client must not page anyone or trip the panel's 5xx rules), the same
    {detail, code} shape as core.permissions.NO_ROLE_DENIAL. CORS headers are added on the way out by CorsMiddleware,
    which sits above this middleware."""
    from django.http import JsonResponse
    response = JsonResponse(SUSPENDED_DENIAL, status=403)
    response['Cache-Control'] = 'no-store'
    return response


class _TokenRefused(Exception):
    """A Bearer token was sent and refused (expired, invalid, wrong type, inactive user): answer what DRF answers."""

    def __init__(self, exc):
        super().__init__(str(exc))
        self.exc = exc


def _jwt_user(request):
    """The API caller from its Bearer token, or None for an anonymous caller (no Authorization header, or one that is
    not a Bearer token: DRF treats both as unauthenticated).

    A Bearer token that is PRESENT but refused (expired, invalid, the wrong token type, an inactive or unknown user)
    raises _TokenRefused: the middleware then answers the same 401 DRF would give, not `service_suspended`, so the
    apps' normal 401 -> refresh -> retry restores a staff member's reads after the 30-minute access lifetime.
    Any other failure (a database error, say) still counts as anonymous: refused, never a crash."""
    from rest_framework.exceptions import AuthenticationFailed
    from rest_framework.request import Request
    from rest_framework_simplejwt.authentication import JWTAuthentication
    from rest_framework_simplejwt.exceptions import InvalidToken
    try:
        result = JWTAuthentication().authenticate(Request(request))
    except (InvalidToken, AuthenticationFailed) as exc:
        raise _TokenRefused(exc) from exc
    except Exception:   # noqa: BLE001 — anything else means "anonymous"
        return None
    return result[0] if result else None


def token_refused_response(exc):
    """DRF's own answer to an authentication failure (rest_framework.views.exception_handler): its status (401), its
    body ({detail} or simplejwt's {detail, code, messages}) and the WWW-Authenticate header JWTAuthentication sends."""
    from django.http import JsonResponse
    from rest_framework_simplejwt.authentication import JWTAuthentication
    detail = exc.detail
    data = detail if isinstance(detail, (dict, list)) else {'detail': detail}
    response = JsonResponse(data, status=exc.status_code, safe=not isinstance(data, list))
    response['WWW-Authenticate'] = JWTAuthentication().authenticate_header(None)
    response['Cache-Control'] = 'no-store'
    return response


def decide(request, url_name: str, namespace: str = '') -> bool:
    """True when this request may go on while the service is paused (design P2 §2.2). url_name is the resolver's
    URL name ('' for an unnamed route, which only the generic rule covers); namespace e.g. 'admin'."""
    from core.permissions import has_dashboard_access
    method = request.method.upper()
    if namespace.split(':')[0] == 'admin':
        if f'{namespace}:{url_name}' in ADMIN_ALWAYS:
            return True
        user = getattr(request, 'user', None)   # the admin's session user (AuthenticationMiddleware)
        return (method in SAFE_METHODS and user is not None and user.is_authenticated
                and user.is_active and user.is_staff)
    if url_name in ALWAYS or url_name in VIEW_DECIDES:
        return True
    user = _jwt_user(request)
    if user is None or not has_dashboard_access(user):
        return False   # students, parents, staff with no role, anonymous: only ALWAYS answers
    return method in SAFE_METHODS or url_name in STAFF_UNSAFE


class SuspensionMiddleware:
    """Service paused: staff read-only, everyone else refused (design P2 §2). Sits right after AuthenticationMiddleware.

    Not paused, it does nothing at all: the first line is the cached is_suspended() (no database hit, no token
    decode). The rule (ALWAYS, STAFF_UNSAFE, ADMIN_ALWAYS, VIEW_DECIDES) sits on top of the module gates and the
    view permissions; it never allows what they refuse.
    """

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        return self.get_response(request)

    def process_view(self, request, view_func, view_args, view_kwargs):
        if not is_suspended():
            return None
        match = request.resolver_match
        try:
            allowed = decide(request, (match.url_name if match else '') or '', (match.namespace if match else '') or '')
        except _TokenRefused as refused:
            return token_refused_response(refused.exc)   # a stale token: 401, so the app refreshes and retries
        if allowed:
            return None
        return suspended_response()
