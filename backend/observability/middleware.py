import time

from observability import metrics


class RequestMetricsMiddleware:
    """Times every request and records it (observability/metrics.py). First in MIDDLEWARE, so it sees the whole
    stack. It never changes the request or the response, and any failure inside it is swallowed."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        start = time.perf_counter()
        response = self.get_response(request)
        try:
            ms = (time.perf_counter() - start) * 1000
            route, url_name = metrics.route_of(request)
            if url_name not in metrics.SKIP_URL_NAMES:
                metrics.recorder.record(request.method, route, response.status_code, ms,
                                        getattr(request, '_obs_exception', None))
        except Exception:  # noqa: BLE001 - metrics never break a request
            pass
        return response
