"""POST /internal/learning/: the reporting agent's way to the daily learning document (services.py). The same controls as
/internal/stats/ (observability/views.py): internal network, no proxy headers, the shared secret; any refusal is a plain
404. A count that fails answers 503 `count_failed`, with the class of the error in the log and never its text."""
import json
import logging
import re
from datetime import date

from django.http import Http404, HttpResponseNotAllowed, JsonResponse
from django.utils.cache import add_never_cache_headers
from django.views.decorators.csrf import csrf_exempt

from learning_report import services
from observability.views import authorized

logger = logging.getLogger(__name__)
CODE_RE = re.compile(r'[a-z0-9_]{1,40}')


def _answer(data, status=200):
    response = JsonResponse(data, status=status)
    add_never_cache_headers(response)
    return response


@csrf_exempt  # no session: the agent's shared secret is the only credential, as for the other /internal/ paths
def internal_learning(request):
    """{"step": "start"} -> {"days": [...]}; {"step": "day", "day"} -> {"document": {...} | null};
    {"step": "result", "day", "revision", "outcome", "code"?, "highest_revision"?} -> {}"""
    if not authorized(request):
        raise Http404
    if request.method != 'POST':
        return HttpResponseNotAllowed(['POST'])
    try:
        data = json.loads(request.body)
        step = data['step']
        day = None if step == 'start' else date.fromisoformat(data['day'])
    except (ValueError, KeyError, TypeError):
        return _answer({'code': 'bad_request'}, 400)
    try:
        if step == 'start':
            return _answer({'days': [d.isoformat() for d in services.start()]})
        if step == 'day':
            return _answer({'document': services.prepare(day)})
        code = data.get('code') or ''
        if step != 'result' or type(data.get('revision')) is not int or not isinstance(code, str) or (
                code and not CODE_RE.fullmatch(code)):
            raise services.BadRequest
        services.settle(day, data['revision'], data.get('outcome'), code=code, highest=data.get('highest_revision'))
        return _answer({})
    except services.BadRequest:
        return _answer({'code': 'bad_request'}, 400)
    except Exception as exc:  # noqa: BLE001 - the text of a database error may hold a value: only its class is logged
        logger.error('event=learning_count_failed step=%s day=%s error=%s', step, day, type(exc).__name__)
        return _answer({'code': 'count_failed'}, 503)
