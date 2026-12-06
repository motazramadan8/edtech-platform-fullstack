"""GET /internal/stats/: aggregates for the server's reporting agent (control-plane design
docs/design/observability.md §8.1 A1). Never for a browser, never for the internet.

Two controls keep it unreachable from outside, and BOTH must hold:
  1. Network. The host Nginx never proxies /internal/ (deploy/nginx/api.conf answers 404 itself;
     scripts/check-nginx-templates.sh checks it), and the agent reaches Django over a dedicated internal Docker
     network that only the backend and the agent join (`internal_stats` in docker-compose.prod.yml,
     `internal: true`). As a second line here, a request that carries the proxy headers the host Nginx always
     sets (X-Forwarded-For, X-Real-IP) is refused.
  2. A shared random secret in the `X-Internal-Stats-Secret` header, equal to the INTERNAL_STATS_SECRET env value
     (at least 32 characters), compared in constant time (hmac.compare_digest).
Every refusal is a plain 404, the same answer as any unknown URL, so a caller cannot even learn that the endpoint
exists. With INTERNAL_STATS_SECRET empty (the default) the endpoint is disabled: always 404.

The answer holds aggregates only (observability/stats.py), never a name, phone, email, id, path or error text.

Calling it (the agent, platform PR A3): plain HTTP to the backend container on the internal network, with
`Host:` an ALLOWED_HOSTS entry and `X-Forwarded-Proto: https` (as backend/healthcheck.py does, for
SECURE_SSL_REDIRECT), plus the secret header; never X-Forwarded-For or X-Real-IP.
"""
import hmac
import logging

from django.conf import settings
from django.http import Http404, HttpResponseNotAllowed, JsonResponse
from django.utils.cache import add_never_cache_headers
from django.views.decorators.csrf import csrf_exempt

from observability import stats

logger = logging.getLogger('security')

SECRET_HEADER = 'HTTP_X_INTERNAL_STATS_SECRET'
PROXY_HEADERS = ('HTTP_X_FORWARDED_FOR', 'HTTP_X_REAL_IP')


def authorized(request):
    expected = settings.INTERNAL_STATS_SECRET
    if not expected:
        return False  # not configured: disabled
    if any(request.META.get(h) for h in PROXY_HEADERS):
        return False  # came through the host Nginx: from outside by definition
    given = request.META.get(SECRET_HEADER)
    if given is None:
        return False
    if hmac.compare_digest(given.encode(), expected.encode()):
        return True
    logger.warning('event=internal_stats_secret_rejected')
    return False


@csrf_exempt  # a POST without the secret must get the same 404 as everything else, not a CSRF 403
def internal_stats(request):
    if not authorized(request):
        raise Http404
    if request.method != 'GET':
        return HttpResponseNotAllowed(['GET'])
    response = JsonResponse(stats.collect())
    add_never_cache_headers(response)
    return response
