"""The AI Speaking Reviewer service as the LMS sees it: one class, a fake for tests, one factory.

Real API (khatwa-ai src/speaking_reviewer/api): tenant key in the `X-Api-Key` header; POST /v1/assessments (multipart,
202), GET /v1/assessments/{id}, GET /v1/quota, GET /v1/students/{ref}/quota, PUT /v1/students/{ref}/limit,
POST/GET /v1/extra-requests. 429 on a new attempt = out of minutes. The packs list and the audio fetch do not exist
there yet (asked of the AI session): the client calls GET /v1/packs and GET /v1/assessments/{id}/audio and the LMS
degrades cleanly while the service answers 404.

Settings (env AISR_URL / AISR_API_KEY, project/settings.py AI_SPEAKING): not configured means `get_client()` is None
and every endpoint answers 503 `{code: 'not_configured'}`; it never raises into a request.
"""
import json
import logging
import uuid

from django.conf import settings

logger = logging.getLogger(__name__)


class ReviewerError(Exception):
    """The service could not be reached or refused the call (transient, retry later)."""


class QuotaExhausted(ReviewerError):
    """429: the student's or the client's minutes are used up. `code` is the service's code."""

    def __init__(self, code='quota'):
        super().__init__(code)
        self.code = code


class NotAvailable(ReviewerError):
    """The service does not offer this call yet (404/405/501)."""


class ReviewerClient:
    def __init__(self, base_url, api_key, timeout=20):
        import urllib3
        self.base_url = base_url.rstrip('/')
        self.api_key = api_key
        self.timeout = timeout
        self._http = urllib3.PoolManager(retries=False)

    def _call(self, method, path, *, fields=None, body=None, raw=False):
        headers = {'X-Api-Key': self.api_key}
        kwargs = {}
        if body is not None:
            headers['Content-Type'] = 'application/json'
            kwargs['body'] = json.dumps(body).encode()
        try:
            resp = self._http.request(method, self.base_url + path, headers=headers, fields=fields,
                                      timeout=self.timeout, **kwargs)
        except Exception as exc:   # connection, DNS, timeout, TLS: never leak the URL or key
            logger.warning('reviewer unreachable: %s', type(exc).__name__)
            raise ReviewerError('unreachable') from None
        if resp.status == 429:
            raise QuotaExhausted(_detail(resp) or 'quota')
        if resp.status in (404, 405, 501):
            raise NotAvailable(path)
        if resp.status >= 400:
            logger.warning('reviewer answered %s on %s %s', resp.status, method, path)
            raise ReviewerError(f'status {resp.status}')
        return resp.data if raw else json.loads(resp.data or b'null')

    def submit(self, *, audio, content_type, student_ref, attempt_id, reference_text, language, criteria):
        fields = {'audio': ('recording', audio, content_type), 'student_ref': student_ref, 'attempt_id': attempt_id,
                  'reference_text': reference_text, 'language': language, 'criteria': json.dumps(criteria)}
        return self._call('POST', '/v1/assessments', fields=fields)

    def get_assessment(self, remote_id):
        return self._call('GET', f'/v1/assessments/{remote_id}')

    def quota(self):
        return self._call('GET', '/v1/quota')

    def student_quota(self, student_ref):
        return self._call('GET', f'/v1/students/{student_ref}/quota')

    def set_student_limit(self, student_ref, minutes):
        return self._call('PUT', f'/v1/students/{student_ref}/limit', body={'minutes': int(minutes)})

    def request_extra(self, minutes, note=''):
        return self._call('POST', '/v1/extra-requests', body={'minutes': int(minutes), 'note': note})

    def extra_requests(self):
        return self._call('GET', '/v1/extra-requests')

    def packs(self):
        return self._call('GET', '/v1/packs')

    def audio(self, remote_id):
        """(bytes, content_type) of the stored recording; NotAvailable until the service offers it."""
        return self._call('GET', f'/v1/assessments/{remote_id}/audio', raw=True), 'audio/webm'


MS = 60_000


class FakeReviewerClient:
    """In-memory reviewer for tests: same methods and failures, nothing on the network. `calls` records every
    submit's fields, so a test can prove what was (not) sent."""

    def __init__(self, *, student_minutes=20, tenant_minutes=20_000, auto_done=False, result=None):
        self.jobs = {}                 # attempt_id -> job dict
        self.calls = []
        self.student_limit_ms = {}
        self.default_student_ms = student_minutes * MS
        self.tenant_limit_ms = tenant_minutes * MS
        self.used_ms = {}              # student_ref -> ms
        self.auto_done = auto_done
        self.result = result or {
            'scores': {'accuracy': 0.8, 'fluency': 0.5, 'completeness': 1.0},
            'transcript': 'I have been studying English', 'evaluation': 'أداء جيد، ركّز على الطلاقة.',
            'word_errors': [{'word': 'studying', 'issue': 'pronunciation'}],
        }
        self.fail_with = None          # an exception raised by submit / get_assessment
        self.extra = []
        self.pack_list = [{'minutes': 1000, 'price_usd': 30}, {'minutes': 5000, 'price_usd': 150}]
        self.audio_available = False

    def _limit(self, ref):
        return self.student_limit_ms.get(ref, self.default_student_ms)

    def submit(self, *, audio, content_type, student_ref, attempt_id, reference_text, language, criteria):
        if self.fail_with:
            raise self.fail_with
        self.calls.append({'student_ref': student_ref, 'attempt_id': attempt_id, 'reference_text': reference_text,
                           'language': language, 'criteria': criteria, 'content_type': content_type,
                           'bytes': len(audio)})
        if attempt_id in self.jobs:    # the service's idempotency: same job, nothing charged again
            return self._out(self.jobs[attempt_id])
        if self.used_ms.get(student_ref, 0) >= self._limit(student_ref):
            raise QuotaExhausted('student_quota_exceeded')
        job = {'id': str(uuid.uuid4()), 'attempt_id': attempt_id, 'status': 'done' if self.auto_done else 'queued',
               'result': self.result if self.auto_done else None, 'error': '', 'student_ref': student_ref}
        self.jobs[attempt_id] = job
        return self._out(job)

    @staticmethod
    def _out(job):
        return {k: job[k] for k in ('id', 'attempt_id', 'status', 'result', 'error')}

    def finish(self, attempt_id, result=None, status='done', error=''):
        """Test helper: the worker finished (or gave up on) a job."""
        job = self.jobs[attempt_id]
        job.update(status=status, result=(result or self.result) if status == 'done' else None, error=error)

    def get_assessment(self, remote_id):
        if self.fail_with:
            raise self.fail_with
        for job in self.jobs.values():
            if job['id'] == remote_id:
                return self._out(job)
        raise NotAvailable(remote_id)

    def _standing(self, ref=None):
        used = sum(self.used_ms.values())
        out = {'cycle_start': '2026-12-01', 'tenant_limit_ms': self.tenant_limit_ms, 'tenant_used_ms': used,
               'tenant_remaining_ms': max(0, self.tenant_limit_ms - used)}
        if ref is not None:
            limit, spent = self._limit(ref), self.used_ms.get(ref, 0)
            out.update(student_limit_ms=limit, student_used_ms=spent, student_remaining_ms=max(0, limit - spent))
        return out

    def quota(self):
        if self.fail_with:
            raise self.fail_with
        return self._standing()

    def student_quota(self, student_ref):
        if self.fail_with:
            raise self.fail_with
        return self._standing(student_ref)

    def set_student_limit(self, student_ref, minutes):
        self.student_limit_ms[student_ref] = int(minutes) * MS
        return self._standing(student_ref)

    def request_extra(self, minutes, note=''):
        row = {'id': str(uuid.uuid4()), 'ms': int(minutes) * MS, 'status': 'pending', 'note': note,
               'cycle_start': None, 'created_at': '2026-12-22T10:00:00Z', 'decided_at': None}
        self.extra.append(row)
        return row

    def extra_requests(self):
        return list(self.extra)

    def packs(self):
        return list(self.pack_list)

    def audio(self, remote_id):
        if not self.audio_available:
            raise NotAvailable('audio')
        return b'RIFFfake', 'audio/wav'


def get_client():
    """The configured client, or None (feature on but AISR_URL / AISR_API_KEY unset). Tests patch this function."""
    cfg = getattr(settings, 'AI_SPEAKING', {}) or {}
    if not cfg.get('URL') or not cfg.get('API_KEY'):
        return None
    return ReviewerClient(cfg['URL'], cfg['API_KEY'], cfg.get('TIMEOUT', 20))


def _detail(resp):
    try:
        data = json.loads(resp.data)
        return str(data.get('detail', '')) if isinstance(data, dict) else ''
    except Exception:
        return ''
