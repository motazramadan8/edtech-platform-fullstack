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


# ── real-time sales events (payments.SaleEvent): read and acked by the reporting agent only ─────────────────────────
SALES_BATCH = 50  # events per read; the agent sends one batch per request to the panel
SALES_ACK_MAX = 200  # ids per ack


@csrf_exempt
def internal_sales_events(request):
    """GET: the oldest undelivered sales events, at most SALES_BATCH, as the panel's event objects. Same controls as
    /internal/stats/ (internal network, no proxy headers, the shared secret; any refusal is a plain 404)."""
    if not authorized(request):
        raise Http404
    if request.method != 'GET':
        return HttpResponseNotAllowed(['GET'])
    from payments.models import SaleEvent  # observability imports payments only here

    SaleEvent.assign_seq()
    # seq__isnull=False: an event committed after assign_seq waits for the next read (never sent without its seq)
    rows = (SaleEvent.objects.filter(delivered_at__isnull=True, seq__isnull=False)
            .order_by('seq')[:SALES_BATCH])
    # client: the slug the panel files the events under (the agent does not know it; settings.CLIENT does)
    response = JsonResponse({'client': settings.CLIENT['SLUG'], 'events': [row.as_event() for row in rows]})
    add_never_cache_headers(response)
    return response


@csrf_exempt
def internal_sales_totals(request):
    """GET ?period=YYYY-MM: the Django-owned fields of the signed `edtech-sales-totals/1` payload (payments/
    sales_totals.py). Same controls as /internal/sales-events/; a bad period is a 400 only AFTER the secret passed."""
    if not authorized(request):
        raise Http404
    if request.method != 'GET':
        return HttpResponseNotAllowed(['GET'])
    from payments import sales_totals

    try:
        data = sales_totals.collect(request.GET.get('period', ''))
    except sales_totals.BadPeriod:
        return JsonResponse({'code': 'bad_period'}, status=400)
    response = JsonResponse(data)
    add_never_cache_headers(response)
    return response


@csrf_exempt
def internal_sales_events_ack(request):
    """POST {"event_ids": [uuid, ...]}: the panel accepted these events; marks them delivered (once: an ack of an
    already delivered or unknown id changes nothing). The rows are never deleted."""
    if not authorized(request):
        raise Http404
    if request.method != 'POST':
        return HttpResponseNotAllowed(['POST'])
    import json
    import uuid

    from django.utils import timezone

    from payments.models import SaleEvent

    try:
        ids = json.loads(request.body or b'{}').get('event_ids')
        if not isinstance(ids, list) or not 0 < len(ids) <= SALES_ACK_MAX:
            raise ValueError
        ids = [uuid.UUID(str(i)) for i in ids]
    except (ValueError, AttributeError, TypeError):
        return JsonResponse({'code': 'bad_request'}, status=400)
    marked = SaleEvent.objects.filter(event_id__in=ids, delivered_at__isnull=True).update(delivered_at=timezone.now())
    return JsonResponse({'marked': marked})
