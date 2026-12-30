"""The VStream service as the LMS sees it: one real client, a fake for tests, a demo for local demos.

Pattern of backend/speaking/client.py: typed errors, a real class on urllib3 (the HTTP library the repo already
ships), `FakeVStreamClient` in memory, `DemoVStreamClient` canned and offline. NO factory here: `get_client()` (read
the VSTREAM_* settings, None when incomplete) belongs to the module row PR (V1); this file only offers `demo_mode()`
and the classes. Nothing in this module touches the network at import time.

Paths follow the OpenAPI as summarised in the design (base `https://api.v-stream.net/api/v1`, key in the `AccessKey`
header). Request/response field names are the design's reading of the OAS and guide: confirm each in the sandbox
(design section 18). Single-object calls return the `data` object; `list_videos` returns `{'items': [...], 'meta': {}}`.
"""
import functools
import json
import logging
import time
import uuid
from urllib.parse import quote, urlencode, urlsplit

from . import signing

logger = logging.getLogger(__name__)

DEFAULT_BASE = 'https://api.v-stream.net/api/v1'
CONNECT_TIMEOUT = 3
READ_TIMEOUT = 8
MAX_RATE_WAIT = 120   # never trust a Retry-After beyond this many seconds


class VStreamError(Exception):
    """The service could not be reached or refused the call. `transient`: unreachable, timeout, 429 or a 5xx (retry
    later); other refusals concern this request only. The message never holds a URL query, header, body or secret."""
    transient = False

    def __init__(self, message='vstream error', *, status=None, op=''):
        super().__init__(message)
        self.status = status
        self.op = op


class NotConfigured(VStreamError):
    """URL, key or library missing: the feature cannot talk to VStream."""


class KeyRejected(VStreamError):
    """401 / 403: the library key is wrong, revoked, expired or lacks the scope. Staff screens say "VStream key
    rejected"; students already holding a token keep playing until exp (design section 14)."""


class NotFound(VStreamError):
    """404: the video / library does not exist (deleted behind our back)."""


class Rejected(VStreamError):
    """400 / 422 (and other 4xx): the request itself was refused; never retry unchanged."""


class RateLimited(VStreamError):
    """429: 600 req/min per key and library (2400 for uploads and status). `retry_after` seconds, as told or 60."""
    transient = True

    def __init__(self, message='rate limited', *, retry_after=60, **kw):
        super().__init__(message, **kw)
        self.retry_after = retry_after


class Unavailable(VStreamError):
    """5xx, unreachable, timeout, unreadable answer: the service is unwell."""
    transient = True


class Timeout(Unavailable):
    """Connect or read timeout."""


def _hide(secret):
    return '<set>' if secret else '<unset>'


class VStreamClient:
    """The interface (documentation and isinstance checks); every client below has these methods."""

    def create_upload_session(self, *, title, original_filename, size_bytes, checksum_sha256=None):
        raise NotImplementedError

    def get_video(self, video_uuid):
        raise NotImplementedError

    def get_status(self, video_uuid):
        raise NotImplementedError

    def list_videos(self, *, status=None, search=None, page=1, per_page=100):
        raise NotImplementedError

    def update_video(self, video_uuid, *, title=None, drm_enabled=None):
        raise NotImplementedError

    def delete_video(self, video_uuid):
        raise NotImplementedError

    def reprocess_video(self, video_uuid):
        raise NotImplementedError

    def analytics(self):
        raise NotImplementedError

    def create_playback_token(self, video_uuid, *, viewer_id, watermark_text, allowed_domain, ttl_seconds):
        """-> {'embed_url', 'token'?}: a protected player address for one viewer."""
        raise NotImplementedError

    def signing_credentials(self):
        """Setup only: {signing_key_id, signing_secret, webhook_secret}. Never shown to a browser or logged."""
        raise NotImplementedError

    def get_library(self):
        raise NotImplementedError

    def send_test_webhook(self):
        raise NotImplementedError


class RealVStreamClient(VStreamClient):
    """HTTP client on urllib3: connect 3 s / read 8 s, no retries, NO redirects (a redirect would carry the key to
    another host: a 3xx is an error), `AccessKey` header, https only (plain http just for localhost, tests)."""

    def __init__(self, base_url, api_key, library_uuid, timeout=READ_TIMEOUT, *, http=None, clock=time.monotonic,
                 gate=None):
        if not base_url or not api_key or not library_uuid:
            raise NotConfigured('url, key and library are required')
        parts = urlsplit(base_url)
        if parts.scheme != 'https' and parts.hostname not in ('localhost', '127.0.0.1'):
            raise NotConfigured('https is required')
        self.base_url = base_url.rstrip('/')
        self.library_uuid = library_uuid
        self._api_key = api_key
        self._clock = clock
        self._blocked_until = 0.0
        self._gate = gate   # a wait shared by every request and process of this server (factory.SharedWait)
        if http is None:   # `http` is injectable: tests pass a mocked transport and never open a socket
            import urllib3
            http = _pool()
            self._timeout = urllib3.Timeout(connect=CONNECT_TIMEOUT, read=timeout)
        else:
            self._timeout = (CONNECT_TIMEOUT, timeout)
        self._http = http

    def __repr__(self):
        return f'RealVStreamClient(base_url={self.base_url!r}, library={self.library_uuid!r}, key={_hide(self._api_key)})'

    __str__ = __repr__

    def _lib(self, suffix=''):
        return f'/libraries/{quote(self.library_uuid, safe="")}{suffix}'

    def _vid(self, video_uuid, suffix=''):
        return self._lib(f'/videos/{quote(str(video_uuid), safe="")}{suffix}')

    def _call(self, op, method, path, *, query=None, body=None, again=0):
        """`again`: how often to repeat a call that got no answer. Only for calls that are safe to repeat."""
        for left in range(again, -1, -1):
            try:
                return self._once(op, method, path, query=query, body=body)
            except Unavailable as exc:   # Timeout too; an answer with a status is never asked for again here
                if not left or exc.status:
                    raise

    def _once(self, op, method, path, *, query=None, body=None):
        now = self._clock()
        shared = self._gate.left() if self._gate else 0
        if shared > 0:
            raise RateLimited('rate limited (waiting)', retry_after=shared, op=op, status=429)
        if now < self._blocked_until:   # rate-limit awareness: do not hammer while told to wait
            raise RateLimited('rate limited (waiting)', retry_after=max(1, int(self._blocked_until - now)), op=op, status=429)
        url = self.base_url + path
        if query:
            url += '?' + urlencode({k: v for k, v in query.items() if v is not None})
        headers = {'AccessKey': self._api_key, 'Accept': 'application/json'}
        kwargs = {}
        if body is not None:
            headers['Content-Type'] = 'application/json'
            kwargs['body'] = json.dumps(body).encode()
        try:
            resp = self._http.request(method, url, headers=headers, timeout=self._timeout, redirect=False,
                                      retries=False, **kwargs)
        except Exception as exc:   # connection, DNS, TLS, timeout: log the kind only, never the URL or key
            name = type(exc).__name__
            cause = exc.args[0] if exc.args else None   # for TLS: why, e.g. "unable to get local issuer certificate"
            logger.warning('vstream %s unreachable: %s %s', op, name, getattr(cause, 'verify_message', ''))
            if 'Timeout' in name or isinstance(exc, TimeoutError):
                raise Timeout('timeout', op=op) from None
            raise Unavailable('unreachable', op=op) from None
        status = resp.status
        if status < 300:
            return self._parse(op, resp)
        logger.warning('vstream %s answered %s', op, status)   # op name and status only
        if status in (401, 403):
            raise KeyRejected('key rejected', status=status, op=op)
        if status == 404:
            raise NotFound('not found', status=status, op=op)
        if status == 429:
            wait = _retry_after(resp)
            self._blocked_until = self._clock() + wait
            if self._gate:
                self._gate.hold(wait)
            raise RateLimited('rate limited', retry_after=wait, status=status, op=op)
        if status >= 500:
            raise Unavailable(f'status {status}', status=status, op=op)
        if 300 <= status < 400:
            raise VStreamError('unexpected redirect', status=status, op=op)   # never followed
        raise Rejected(f'status {status}', status=status, op=op)

    @staticmethod
    def _parse(op, resp):
        if resp.status == 204 or not resp.data:
            return None
        try:
            return json.loads(resp.data)
        except ValueError:
            raise Unavailable('unreadable answer', status=resp.status, op=op) from None

    @staticmethod
    def _data(payload):
        return payload.get('data', payload) if isinstance(payload, dict) else payload

    def create_upload_session(self, *, title, original_filename, size_bytes, checksum_sha256=None):
        body = {'title': title, 'original_filename': original_filename, 'size_bytes': int(size_bytes)}
        if checksum_sha256:
            body['checksum_sha256'] = checksum_sha256
        return self._data(self._call('create_upload_session', 'POST', self._lib('/uploads/sessions'), body=body))

    def get_video(self, video_uuid):
        return self._data(self._call('get_video', 'GET', self._vid(video_uuid)))

    def get_status(self, video_uuid):
        return self._data(self._call('get_status', 'GET', self._vid(video_uuid, '/status')))

    def list_videos(self, *, status=None, search=None, page=1, per_page=100):
        out = self._call('list_videos', 'GET', self._lib('/videos'),
                         query={'status': status, 'search': search, 'page': page, 'per_page': per_page})
        if isinstance(out, dict):
            return {'items': out.get('data') or [], 'meta': out.get('meta') or {}}
        return {'items': [], 'meta': {}}

    def update_video(self, video_uuid, *, title=None, drm_enabled=None):
        body = {k: v for k, v in (('title', title), ('drm_enabled', drm_enabled)) if v is not None}
        return self._data(self._call('update_video', 'PATCH', self._vid(video_uuid), body=body))

    def delete_video(self, video_uuid):
        self._call('delete_video', 'DELETE', self._vid(video_uuid))

    def reprocess_video(self, video_uuid):
        return self._data(self._call('reprocess_video', 'POST', self._vid(video_uuid, '/reprocess')))

    def analytics(self):
        return self._data(self._call('analytics', 'GET', self._lib('/analytics')))

    def create_playback_token(self, video_uuid, *, viewer_id, watermark_text, allowed_domain, ttl_seconds):
        body = {'video_uuid': str(video_uuid), 'viewer_id': viewer_id, 'watermark_text': watermark_text[:190],
                'allowed_domain': allowed_domain, 'ttl_seconds': int(ttl_seconds)}
        return self._data(self._call('create_playback_token', 'POST', self._lib('/playback-tokens'), body=body, again=1))

    def signing_credentials(self):
        return self._data(self._call('signing_credentials', 'GET', self._lib('/signing-credentials')))

    def get_library(self):
        return self._data(self._call('get_library', 'GET', self._lib()))

    def send_test_webhook(self):
        return self._data(self._call('send_test_webhook', 'POST', self._lib('/webhooks/test'), body={}))


@functools.lru_cache(maxsize=1)
def _pool():
    """One pool per process: a client lives for one request, and a new TLS connection each time cost a student opening a
    lecture several round trips. The pinned certificate list, not the system's: a Python without one refuses every
    https host."""
    import certifi
    import urllib3
    return urllib3.PoolManager(retries=False, cert_reqs='CERT_REQUIRED', ca_certs=certifi.where(), maxsize=8)


def _retry_after(resp):
    try:
        value = int(float((resp.headers or {}).get('Retry-After', 60)))
    except (TypeError, ValueError):
        value = 60
    return max(1, min(value, MAX_RATE_WAIT))


_NS = uuid.UUID('6f1d2c3a-0000-4000-8000-00000000d00d')   # fixed namespace: fake uuids are deterministic


class FakeVStreamClient(VStreamClient):
    """In-memory VStream for tests: same methods and errors, nothing on the network. `calls` records (op, args).
    Script a failure with `fail_with` (every call) or `fail_next(exc)` (the next call only). `emit_webhook` builds a
    signed delivery with `signing.sign_webhook` and a TEST secret."""

    LIBRARY = '00000000-0000-4000-8000-0000000000aa'

    def __init__(self, *, library_uuid=LIBRARY, webhook_secret='whsec_fake_test_secret',
                 signing_secret='vss_fake_test_secret', signing_key_id='vskid_fake'):
        self.library_uuid = library_uuid
        self.webhook_secret = webhook_secret
        self.signing_secret = signing_secret
        self.signing_key_id = signing_key_id
        self.videos = {}
        self.calls = []
        self.fail_with = None
        self._next_failures = []
        self._seq = 0
        self.test_webhooks = 0

    def __repr__(self):
        return f'{type(self).__name__}(library={self.library_uuid!r}, videos={len(self.videos)})'

    def fail_next(self, exc):
        self._next_failures.append(exc)

    def _enter(self, op, *args):
        self.calls.append((op, args))
        if self._next_failures:
            raise self._next_failures.pop(0)
        if self.fail_with:
            raise self.fail_with

    def _new_uuid(self):
        self._seq += 1
        return str(uuid.uuid5(_NS, f'{self.library_uuid}:{self._seq}'))

    def _video(self, video_uuid):
        if video_uuid not in self.videos:
            raise NotFound('not found', status=404)
        return self.videos[video_uuid]

    def create_upload_session(self, *, title, original_filename, size_bytes, checksum_sha256=None):
        self._enter('create_upload_session', title, original_filename, size_bytes)
        if size_bytes <= 0:
            raise Rejected('size', status=422)
        vid = self._new_uuid()
        self.videos[vid] = {'uuid': vid, 'title': title, 'status': 'uploading', 'progress': 0, 'failed_reason': '',
                            'duration_seconds': None, 'size_bytes': size_bytes, 'drm_enabled': None}
        return {'video': {'uuid': vid}, 'tus_upload_url': f'https://tus.fake.invalid/files/{vid}',
                'tus_metadata': {'filename': original_filename}}

    def get_video(self, video_uuid):
        self._enter('get_video', video_uuid)
        return dict(self._video(video_uuid))

    def get_status(self, video_uuid):
        self._enter('get_status', video_uuid)
        v = self._video(video_uuid)
        return {'uuid': v['uuid'], 'status': v['status'], 'progress': v['progress'], 'failed_reason': v['failed_reason']}

    def list_videos(self, *, status=None, search=None, page=1, per_page=100):
        self._enter('list_videos', status, search, page)
        rows = [dict(v) for v in self.videos.values()
                if (not status or v['status'] == status) and (not search or search.lower() in v['title'].lower())]
        chunk = rows[(page - 1) * per_page: page * per_page]
        return {'items': chunk, 'meta': {'page': page, 'per_page': per_page, 'total': len(rows)}}

    def update_video(self, video_uuid, *, title=None, drm_enabled=None):
        self._enter('update_video', video_uuid)
        v = self._video(video_uuid)
        if title is not None:
            v['title'] = title
        if drm_enabled is not None:
            v['drm_enabled'] = drm_enabled
        return dict(v)

    def delete_video(self, video_uuid):
        self._enter('delete_video', video_uuid)
        self._video(video_uuid)
        del self.videos[video_uuid]

    def reprocess_video(self, video_uuid):
        self._enter('reprocess_video', video_uuid)
        v = self._video(video_uuid)
        if v['status'] != 'failed':
            raise Rejected('not failed', status=422)
        v.update(status='processing', progress=0, failed_reason='')
        return dict(v)

    def create_playback_token(self, video_uuid, *, viewer_id, watermark_text, allowed_domain, ttl_seconds):
        self.playback_calls = [*getattr(self, 'playback_calls', []), {
            'video_uuid': str(video_uuid), 'viewer_id': viewer_id, 'watermark_text': watermark_text,
            'allowed_domain': allowed_domain, 'ttl_seconds': ttl_seconds}]
        return {'embed_url': f'https://player.example.test/player/{video_uuid}?token=vst.fake', 'token': 'vst.fake',
                'claims': {'wmk': watermark_text}}

    def analytics(self):
        self._enter('analytics')
        return {'storage_bytes': sum(v['size_bytes'] for v in self.videos.values()), 'bandwidth_bytes': 0,
                'views_count': 0, 'play_duration_seconds': 0, 'bandwidth_trend_daily': []}

    def signing_credentials(self):
        self._enter('signing_credentials')
        return {'signing_key_id': self.signing_key_id, 'signing_secret': self.signing_secret,
                'webhook_secret': self.webhook_secret}

    def get_library(self):
        self._enter('get_library')
        return {'uuid': self.library_uuid, 'name': 'fake'}

    def send_test_webhook(self):
        self._enter('send_test_webhook')
        self.test_webhooks += 1
        return {'queued': True}

    # test helpers
    def finish(self, video_uuid, *, status='active', duration_seconds=120, failed_reason=''):
        v = self._video(video_uuid)
        v.update(status=status, progress=100 if status == 'active' else v['progress'],
                 duration_seconds=duration_seconds if status == 'active' else None, failed_reason=failed_reason)

    def emit_webhook(self, event, video_uuid, *, now=None, library_uuid=None, secret=None, event_id=None):
        """(raw_body bytes, header value) of a delivery signed as VStream would sign it."""
        now = int(time.time() if now is None else now)
        v = self.videos.get(video_uuid, {})
        body = json.dumps({'id': event_id or f'evt_{self._new_uuid()[:8]}', 'event': event,
                           'created_at': now, 'library_uuid': library_uuid or self.library_uuid,
                           'data': {'video_uuid': video_uuid, 'title': v.get('title', ''),
                                    'duration_seconds': v.get('duration_seconds')}},
                          separators=(',', ':')).encode()
        return body, signing.sign_webhook(body, secret or self.webhook_secret, now=now)


def demo_mode():
    """True only for a LOCAL DEMO that asked for it: setting VSTREAM_MODE == 'demo' (added by the module PR, absent
    means off), DEBUG on, and never on a deployed stack (DEPLOY_CLIENT_SLUG set). The guards of speaking.client."""
    from django.conf import settings
    if getattr(settings, 'VSTREAM_MODE', '') != 'demo' or not settings.DEBUG:
        return False
    from decouple import config
    return not config('DEPLOY_CLIENT_SLUG', default='')


class DemoVStreamClient(FakeVStreamClient):
    """LOCAL DEMO ONLY (the factory returns it just when demo_mode() is true). Deterministic and offline: an
    "upload" is ready once the local stub route (`/api/vstream/demo-tus/<uuid>/`) received all of it, the library holds a few canned videos. It talks to nothing and holds no secret."""

    def __init__(self):
        super().__init__(library_uuid='00000000-0000-4000-8000-00000000de30', webhook_secret='whsec_demo',
                         signing_secret='vss_demo', signing_key_id='vskid_demo')
        for title, status, progress, reason, dur in (
                ('Demo lecture: grammar', 'active', 100, '', 754), ('Demo lecture: listening', 'processing', 60, '', None),
                ('Demo lecture: broken file', 'failed', 20, 'unsupported codec', None)):
            vid = self._new_uuid()
            self.videos[vid] = {'uuid': vid, 'title': title, 'status': status, 'progress': progress,
                                'failed_reason': reason, 'duration_seconds': dur, 'size_bytes': 50_000_000, 'drm_enabled': None}

    @staticmethod
    def _cache_key(video_uuid):
        return f'vstream:demo-video:{video_uuid}'

    def create_playback_token(self, video_uuid, *, viewer_id, watermark_text, allowed_domain, ttl_seconds):
        """The local stand-in player (vstream/views.py DemoPlayerView); the caller makes the path absolute."""
        return {'embed_url': f'/api/vstream/demo-player/{video_uuid}/'}

    def create_upload_session(self, *, title, original_filename, size_bytes, checksum_sha256=None):
        """The factory makes a new Demo client per call, so an upload lives in the cache, under a random uuid."""
        from django.core.cache import cache
        self._enter('create_upload_session', title, original_filename, size_bytes)
        if size_bytes <= 0:
            raise Rejected('size', status=422)
        vid = str(uuid.uuid4())
        cache.set(self._cache_key(vid), {'title': title, 'size_bytes': size_bytes}, timeout=86400)
        return {'video': {'uuid': vid}, 'tus_upload_url': f'/api/vstream/demo-tus/{vid}/',
                'tus_metadata': {'filename': original_filename}}

    def _video(self, video_uuid):
        """An uploaded video is ready as soon as the stub route received all of it."""
        from django.core.cache import cache
        kept = None if video_uuid in self.videos else cache.get(self._cache_key(video_uuid))
        if kept:
            done = cache.get(f'vstream:demo-tus:{video_uuid}', 0) >= kept['size_bytes']
            self.videos[video_uuid] = {'uuid': video_uuid, **kept, 'status': 'active' if done else 'uploading',
                                       'progress': 100 if done else 0, 'failed_reason': '',
                                       'duration_seconds': 300 if done else None, 'drm_enabled': None}
        return super()._video(video_uuid)

    def delete_video(self, video_uuid):
        from django.core.cache import cache
        super().delete_video(video_uuid)
        cache.set(self._cache_key(video_uuid), None)

    def analytics(self):
        self._enter('analytics')
        trend = [{'date': f'2026-12-{d:02d}', 'bandwidth_bytes': 1_000_000_000 * (d % 5 + 1), 'views': 10 + d}
                 for d in range(1, 31)]
        return {'storage_bytes': 150_000_000, 'bandwidth_bytes': sum(t['bandwidth_bytes'] for t in trend),
                'views_count': sum(t['views'] for t in trend), 'play_duration_seconds': 90_000,
                'bandwidth_trend_daily': trend}
