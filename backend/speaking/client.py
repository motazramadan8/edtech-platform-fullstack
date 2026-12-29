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
from django.core.cache import cache
from django.utils import timezone

logger = logging.getLogger(__name__)


class ReviewerError(Exception):
    """The service could not be reached or refused the call. `transient`: unreachable or a 5xx (the whole service is
    unwell, so a batch stops); other refusals concern one request only."""
    transient = False


class QuotaExhausted(ReviewerError):
    """429: the student's or the client's minutes are used up. `code` is the service's code."""

    def __init__(self, code='quota'):
        super().__init__(code)
        self.code = code


class AudioRejected(ReviewerError):
    """The service refused the audio itself (400/422 bad request or not 16 kHz mono WAV, 413 too large, 415 wrong type): never retry."""

    def __init__(self, status):
        super().__init__(f'audio rejected {status}')
        self.status = status


class TextRejected(ReviewerError):
    """422 "reference_text has no words": the question is wrong, not the student's recording."""


class NotAvailable(ReviewerError):
    """The service does not offer this call yet (404/405/501)."""


class ReviewerClient:
    def __init__(self, base_url, api_key, timeout=8):
        import urllib3
        self.base_url = base_url.rstrip('/')
        self.api_key = api_key
        self.timeout = urllib3.Timeout(connect=3, read=timeout)   # a slow service must not hold a request
        self._http = urllib3.PoolManager(retries=False)

    def _call(self, method, path, *, fields=None, body=None, raw=False, key=None):
        headers = {'X-Api-Key': self.api_key}
        if key:
            headers['Idempotency-Key'] = key
        kwargs = {}
        if body is not None:
            headers['Content-Type'] = 'application/json'
            kwargs['body'] = json.dumps(body).encode()
        try:
            resp = self._http.request(method, self.base_url + path, headers=headers, fields=fields,
                                      timeout=self.timeout, **kwargs)
        except Exception as exc:   # connection, DNS, timeout, TLS: never leak the URL or key
            logger.warning('reviewer unreachable: %s', type(exc).__name__)
            err = ReviewerError('unreachable')
            err.transient = True
            raise err from None
        if resp.status == 429:
            raise QuotaExhausted(_detail(resp) or 'quota')
        if resp.status in (400, 413, 415, 422) and method == 'POST' and path == '/v1/assessments':
            if resp.status == 422 and 'no words' in _detail(resp):
                raise TextRejected('no words')
            raise AudioRejected(resp.status)
        if resp.status in (404, 405, 501):
            raise NotAvailable(path)
        if resp.status >= 400:
            logger.warning('reviewer answered %s on %s %s', resp.status, method, path)
            err = ReviewerError(f'status {resp.status}')
            err.transient = resp.status >= 500
            raise err
        if raw:
            return resp.data, (resp.headers.get('Content-Type') or 'application/octet-stream').split(';')[0].strip()
        return json.loads(resp.data or b'null')

    def submit(self, *, audio, content_type, student_ref, attempt_id, reference_text, locale, criteria):
        fields = {'audio': ('recording', audio, content_type), 'student_ref': student_ref, 'attempt_id': attempt_id,
                  'reference_text': reference_text, 'locale': locale, 'criteria': json.dumps(criteria)}
        return self._call('POST', '/v1/assessments', fields=fields)

    def get_assessment(self, remote_id):
        return self._call('GET', f'/v1/assessments/{remote_id}')

    def locales(self):
        """GET /v1/locales -> {default, locales: [{locale, language, label}]}: the languages a question can be assessed in."""
        return self._call('GET', '/v1/locales')

    def quota(self):
        return self._call('GET', '/v1/quota')

    def student_quota(self, student_ref):
        return self._call('GET', f'/v1/students/{student_ref}/quota')

    def students_quota(self, refs):
        """Standings of many students in ONE call (GET /v1/students/quota?refs=u1,u2): {ref: standing}. Assumed to
        exist (asked of the service): NotAvailable until it does; callers fall back to their cached values."""
        data = self._call('GET', '/v1/students/quota?refs=' + ','.join(refs))
        if isinstance(data, dict) and 'results' in data:
            data = {row.get('student_ref'): row for row in data['results']}
        return data

    def set_default_allowance(self, minutes):
        """The per-student default allowance of this client (the service owns quotas). ISOLATED: the endpoint is not
        shipped yet (PUT /v1/default-student-limit is the assumed path); NotAvailable until then."""
        return self._call('PUT', '/v1/default-student-limit', body={'minutes': int(minutes)})

    def set_student_limit(self, student_ref, minutes):
        return self._call('PUT', f'/v1/students/{student_ref}/limit', body={'minutes': int(minutes)})

    def request_extra(self, minutes, note='', pack_id=None, key=None):
        """With `pack_id` the service stores the pack's price with the request. `key`: a repeated send (a double click,
        a lost answer) gets the first request back instead of a second one."""
        body = {'minutes': int(minutes), 'note': note, **({'pack_id': pack_id} if pack_id else {})}
        return self._call('POST', '/v1/extra-requests', body=body, key=key)

    def extra_requests(self):
        return self._call('GET', '/v1/extra-requests')

    def packs(self):
        """{version, currency, packs: [{id, minutes, price_minor}]}; `packs` is empty until Khatwa sets them."""
        return self._call('GET', '/v1/packs')

    def audio(self, remote_id):
        """(bytes, response content type) of the stored recording; NotAvailable until the service offers it."""
        return self._call('GET', f'/v1/assessments/{remote_id}/audio', raw=True)


MS = 60_000
FAKE_LOCALES = [('en-US', 'English (United States)'), ('en-GB', 'English (United Kingdom)'), ('fr-FR', 'French (France)'),
                ('de-DE', 'German (Germany)'), ('es-ES', 'Spanish (Spain)'), ('it-IT', 'Italian'), ('ar-EG', 'Arabic (Egypt)')]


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
        self.result = result or {   # the service's fixed shape: scores 0-100
            'scores': {'accuracy': 80, 'fluency': 50, 'completeness': 100, 'overall': 77},
            'transcript': 'I have been studying English', 'evaluation': 'أداء جيد، ركّز على الطلاقة.',
            'word_errors': [{'word': 'studying', 'type': 'mispronunciation', 'index': 3}], 'billed_seconds': 6,
        }
        self.default_limit_minutes = None
        self.bulk_calls = 0
        self.fail_with = None          # an exception raised by submit / get_assessment
        self.extra = []
        self.pack_list = [{'id': 'p1000', 'minutes': 1000, 'price_minor': 3000},
                          {'id': 'p5000', 'minutes': 5000, 'price_minor': 15000}]
        self.extra_keys = {}           # Idempotency-Key -> the request it made
        self.audio_available = False
        self.reject_audio = None
        self.locale_payload = None     # GET /v1/locales answer; None = the default list
        self.locales_fail = None       # an exception raised by locales()
        self.locales_calls = 0

    def _limit(self, ref):
        return self.student_limit_ms.get(ref, self.default_student_ms)

    def submit(self, *, audio, content_type, student_ref, attempt_id, reference_text, locale, criteria):
        if self.fail_with:
            raise self.fail_with
        self.calls.append({'student_ref': student_ref, 'attempt_id': attempt_id, 'reference_text': reference_text,
                           'locale': locale, 'criteria': criteria, 'content_type': content_type,
                           'bytes': len(audio)})
        if attempt_id in self.jobs:    # the service's idempotency: same job, nothing charged again
            return self._out(self.jobs[attempt_id])
        if self.used_ms.get(student_ref, 0) >= self._limit(student_ref):
            raise QuotaExhausted('student_quota_exceeded')
        if self._standing(student_ref)['tenant_remaining_ms'] <= 0:
            raise QuotaExhausted('tenant_quota_exceeded')
        if self.reject_audio:
            raise AudioRejected(self.reject_audio)
        job = {'id': str(uuid.uuid4()), 'attempt_id': attempt_id, 'status': 'done' if self.auto_done else 'queued',
               'result': self.result if self.auto_done else None, 'error': '', 'student_ref': student_ref, 'locale': locale}
        self.jobs[attempt_id] = job
        return self._out(job)

    @staticmethod
    def _out(job):
        """The real service's answer (its AssessmentOut): the result fields at the top level, null or empty until done."""
        empty = {'locale': job.get('locale', 'en-US'), 'scores': None, 'word_errors': [], 'evaluation': None, 'transcript': None, 'billed_seconds': None}
        return {**{k: job[k] for k in ('id', 'attempt_id', 'status', 'error')}, **empty, **(job['result'] or {})}

    def finish(self, attempt_id, result=None, status='done', error=''):
        """Test helper: the worker finished (or gave up on) a job."""
        job = self.jobs[attempt_id]
        job.update(status=status, result=(result or self.result) if status == 'done' else None, error=error)

    def locales(self):
        if self.locales_fail:
            raise self.locales_fail
        self.locales_calls += 1
        return self.locale_payload or {'default': 'en-US', 'locales': [
            {'locale': c, 'language': l.split(' (')[0], 'label': l} for c, l in FAKE_LOCALES]}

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

    def students_quota(self, refs):
        if self.fail_with:
            raise self.fail_with
        self.bulk_calls += 1
        return {ref: self._standing(ref) for ref in refs}

    def set_default_allowance(self, minutes):
        if not getattr(self, 'allowance_supported', False):
            raise NotAvailable('default-student-limit')
        self.default_limit_minutes = int(minutes)
        self.default_student_ms = int(minutes) * MS
        return {'minutes': int(minutes)}

    def set_student_limit(self, student_ref, minutes):
        self.student_limit_ms[student_ref] = int(minutes) * MS
        return self._standing(student_ref)

    def request_extra(self, minutes, note='', pack_id=None, key=None):
        if key and key in self.extra_keys:
            return self.extra_keys[key]
        pack = next((p for p in self.pack_list if p['id'] == pack_id), None)
        if pack_id and (pack is None or pack['minutes'] != minutes):
            raise ReviewerError('status 422')
        row = {'id': str(uuid.uuid4()), 'ms': int(minutes) * MS, 'status': 'pending', 'note': note,
               'cycle_start': None, 'created_at': '2026-12-22T10:00:00Z', 'decided_at': None, 'pack_id': pack_id,
               'price_minor': pack['price_minor'] if pack else None, 'currency': 'USD' if pack else None}
        self.extra.append(row)
        if key:
            self.extra_keys[key] = row
        return row

    def extra_requests(self):
        return list(self.extra)

    def packs(self):
        return {'version': 1, 'currency': 'USD', 'packs': list(self.pack_list)}

    def audio(self, remote_id):
        if not self.audio_available:
            raise NotAvailable('audio')
        return b'RIFFfake', 'audio/wav'


def demo_mode():
    """True only for a LOCAL DEMO that asked for it: the explicit setting SPEAKING_DEMO (env SPEAKING_DEMO=1, never on
    by default), with DEBUG on, and never on a deployed stack (DEPLOY_CLIENT_SLUG set). The same guards as seed_demo."""
    if not getattr(settings, 'SPEAKING_DEMO', False) or not settings.DEBUG:
        return False
    from decouple import config
    return not config('DEPLOY_CLIENT_SLUG', default='')


def get_client():
    """The configured client, or None (feature on but AISR_URL / AISR_API_KEY unset). Tests patch this function.
    Local demo mode (SPEAKING_DEMO, see demo_mode) serves canned data instead of calling any service."""
    if demo_mode():
        return DemoReviewerClient()
    cfg = getattr(settings, 'AI_SPEAKING', {}) or {}
    if not cfg.get('URL') or not cfg.get('API_KEY'):
        return None
    return ReviewerClient(cfg['URL'], cfg['API_KEY'], cfg.get('TIMEOUT', 8))


def demo_wav(seconds=2, rate=16000, hz=440):
    """A tiny generated tone (16 kHz mono PCM WAV): what the demo audio proxy plays. No real recording is stored."""
    import io
    import math
    import struct
    import wave
    frames = b''.join(struct.pack('<h', int(9000 * math.sin(2 * math.pi * hz * i / rate))) for i in range(rate * seconds))
    out = io.BytesIO()
    with wave.open(out, 'wb') as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(frames)
    return out.getvalue()


class DemoReviewerClient(FakeReviewerClient):
    """LOCAL DEMO ONLY (get_client returns it just when demo_mode() is true): canned standings, packs and extra-minute
    requests, minutes worked out from the demo recordings in the database, a new recording scored at once, and a
    generated tone as the audio. It talks to nothing. Seeded pending recordings stay pending (their ids are unknown
    to it, like a job the service has not finished)."""

    def __init__(self):
        super().__init__(auto_done=True)
        from django.db.models import Sum
        from .models import SpeakingAttempt
        self.used_ms = {f'u{row["user_id"]}': (row['s'] or 0) * 1000 for row in
                        SpeakingAttempt.objects.values('user_id').annotate(s=Sum('recording_seconds'))}
        self.default_student_ms = self._default_minutes() * MS
        # a student whose exam answer ran out of minutes has used the whole allowance (on other work: the review's
        # `minutes_used_seconds` counts only the recordings made for that exam, so it stays 0)
        from courses.models import AssessmentAttempt
        for user_id, answers in AssessmentAttempt.objects.filter(
                assessment__assessment_questions__question__question_type='SPEAKING').values_list('user_id', 'answers'):
            if any(isinstance(r, dict) and (r.get('speaking') or {}).get('minutes_used_up') for r in answers or []):
                self.used_ms[f'u{user_id}'] = max(self.used_ms.get(f'u{user_id}', 0), self.default_student_ms)
        self.tenant_limit_ms = 1000 * MS
        self.audio_available = True
        self.extra = [
            {'id': '00000000-0000-4000-8000-000000000001', 'ms': 1000 * MS, 'status': 'approved', 'note': 'باقة الشهر الماضي',
             'cycle_start': None, 'created_at': '2026-11-02T09:30:00Z', 'decided_at': '2026-11-02T11:00:00Z'},
            {'id': '00000000-0000-4000-8000-000000000002', 'ms': 5000 * MS, 'status': 'pending', 'note': 'مجموعة جديدة',
             'cycle_start': None, 'created_at': '2026-12-20T10:15:00Z', 'decided_at': None},
            {'id': '00000000-0000-4000-8000-000000000003', 'ms': 1000 * MS, 'status': 'rejected', 'note': '',
             'cycle_start': None, 'created_at': '2026-10-05T08:00:00Z', 'decided_at': '2026-10-06T08:00:00Z'},
        ] + list(cache.get('speaking:demo:extra', []))

    @staticmethod
    def _default_minutes():
        from .models import SpeakingSettings
        return SpeakingSettings.load().default_student_minutes

    def _limit(self, ref):
        return cache.get(f'speaking:demo:limit:{ref}') or self.default_student_ms

    def _standing(self, ref=None):
        # a student the demo has no recording for still shows a believable figure (a few minutes, from the id)
        base = {}
        if ref is not None and ref not in self.used_ms and ref[1:].isdigit():
            base[ref] = (int(ref[1:]) % 9 + 2) * MS
        self.used_ms = {**self.used_ms, **base}
        out = super()._standing(ref)
        out['tenant_used_ms'] = out['tenant_used_ms'] + 312 * MS   # the rest of the client's students
        out['tenant_remaining_ms'] = max(0, self.tenant_limit_ms - out['tenant_used_ms'])
        out['cycle_start'] = timezone.localdate().replace(day=1).isoformat()
        return out

    def set_student_limit(self, student_ref, minutes):
        cache.set(f'speaking:demo:limit:{student_ref}', int(minutes) * MS, 24 * 3600)
        return self._standing(student_ref)

    def request_extra(self, minutes, note='', pack_id=None, key=None):
        sent = cache.get(f'speaking:demo:extra:{key}') if key else None   # every call makes a new client: kept in the cache
        if sent:
            return sent
        row = super().request_extra(minutes, note, pack_id)
        cache.set('speaking:demo:extra', [*cache.get('speaking:demo:extra', []), row], 24 * 3600)
        if key:
            cache.set(f'speaking:demo:extra:{key}', row, 24 * 3600)
        return row

    def audio(self, remote_id):
        return demo_wav(), 'audio/wav'


def _detail(resp):
    try:
        data = json.loads(resp.data)
        return str(data.get('detail', '')) if isinstance(data, dict) else ''
    except Exception:
        return ''
