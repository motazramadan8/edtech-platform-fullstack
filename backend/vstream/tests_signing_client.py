"""Pure unit tests for vstream.signing and vstream.client: no database, no network, no VStream key.

The golden vectors below were computed OUTSIDE the code under test (plain hmac/base64/json, see
`_independent_*`). They prove the layout the design documents, NOT VStream's real behaviour: the real vector must be
confirmed in the VStream sandbox before the feature leaves OFF (design section 18, ASSUMPTION list).
A webhook for the WRONG LIBRARY is a higher-layer check (needs the parsed body: view/service in a later PR), so it
is not tested here.
"""
import base64
import hashlib
import hmac
import json
import logging
import socket
import time
from unittest import mock

from django.core.cache import cache
from django.test import SimpleTestCase, override_settings

from . import client as vc, factory
from . import signing as sg

WSECRET = 'whsec_golden_test_secret'
SSECRET = 'vss_golden_test_secret'
T0 = 1766577600
BODY = b'{"id":"evt_golden","event":"video.ready"}'
GOLDEN_WEBHOOK_V1 = '724389998bc30893986ccc6236f2d1ac658af399d22c393d95f9cca39b411567'
GOLDEN_TOKEN = ('vst.eyJraWQiOiJ2c2tpZF9nb2xkZW4iLCJsaWIiOiIxMTExMTExMS0xMTExLTQxMTEtODExMS0xMTExMTExMTExMTEiLCJ2aWQiOiIyMj'
                'IyMjIyMi0yMjIyLTQyMjItODIyMi0yMjIyMjIyMjIyMjIiLCJzdWIiOiJsbXMtdTQyIiwid21rIjoidTQyIiwiZG9tIjoic3R1ZGVudC'
                '5leGFtcGxlLnRlc3QiLCJpYXQiOjE3NjY1Nzc2MDAsImV4cCI6MTc2NjU3ODIwMH0.6kFw8FYqmBvj4xsmcflQprPB-kT0kpP0yOSAinYcC9M')
TOKEN_KW = dict(signing_secret=SSECRET, key_id='vskid_golden', library_uuid='11111111-1111-4111-8111-111111111111',
                video_uuid='22222222-2222-4222-8222-222222222222', user_id=42, domain='student.example.test')


def _independent_webhook(secret, t, body):
    return hmac.new(secret.encode(), str(t).encode() + b'.' + body, hashlib.sha256).hexdigest()


def _b64u(raw):
    return base64.urlsafe_b64encode(raw).rstrip(b'=').decode()


def _independent_token(secret, claims):
    part = _b64u(json.dumps(claims, ensure_ascii=False, separators=(',', ':')).encode())
    return 'vst.' + part + '.' + _b64u(hmac.new(secret.encode(), part.encode(), hashlib.sha256).digest())


def _header(t=T0, body=BODY, secret=WSECRET):
    return f't={t},v1={_independent_webhook(secret, t, body)}'


class WebhookVerifyTests(SimpleTestCase):
    def check(self, body=BODY, header=None, secret=WSECRET, now=T0):
        return sg.verify_webhook(body, _header() if header is None else header, secret, now=now)

    def test_golden_vector(self):
        self.assertEqual(_independent_webhook(WSECRET, T0, BODY), GOLDEN_WEBHOOK_V1)
        self.assertEqual(sg.sign_webhook(BODY, WSECRET, now=T0), f't={T0},v1={GOLDEN_WEBHOOK_V1}')

    def test_valid(self):
        res = self.check()
        self.assertTrue(res.ok)
        self.assertTrue(res)
        self.assertEqual((res.reason, res.timestamp), (sg.OK, T0))

    def test_valid_uppercase_hex_and_str_body(self):
        self.assertTrue(sg.verify_webhook(BODY.decode(), f't={T0},v1={GOLDEN_WEBHOOK_V1.upper()}', WSECRET, now=T0).ok)

    def test_wrong_secret(self):
        self.assertEqual(self.check(secret='whsec_other').reason, sg.BAD_SIGNATURE)

    def test_tampered_body(self):
        self.assertEqual(self.check(body=BODY + b' ').reason, sg.BAD_SIGNATURE)
        self.assertEqual(self.check(body=b'').reason, sg.BAD_SIGNATURE)

    def test_tampered_timestamp(self):
        header = f't={T0 + 1},v1={GOLDEN_WEBHOOK_V1}'
        self.assertEqual(self.check(header=header, now=T0 + 1).reason, sg.BAD_SIGNATURE)

    def test_window_boundaries(self):
        self.assertTrue(self.check(now=T0 + 300).ok)                       # exactly 300 s old: accepted
        self.assertEqual(self.check(now=T0 + 301).reason, sg.STALE)        # 301 s old: refused
        self.assertEqual(self.check(now=T0 + 301).timestamp, T0)

    def test_future_timestamp(self):
        self.assertTrue(self.check(now=T0 - 30).ok)                        # small clock skew tolerated
        self.assertEqual(self.check(now=T0 - 31).reason, sg.FUTURE)
        self.assertEqual(self.check(now=T0 - 3600).reason, sg.FUTURE)

    def test_missing_header(self):
        for header in (None, ''):
            self.assertEqual(sg.verify_webhook(BODY, header, WSECRET, now=T0).reason, sg.MISSING_HEADER)

    def test_header_with_spaces_is_refused(self):
        v1 = GOLDEN_WEBHOOK_V1
        for header in (f't={T0}, v1={v1}', f' t={T0},v1={v1}', f't={T0},v1={v1} ', f't = {T0},v1={v1}', f't={T0} ,v1={v1}'):
            self.assertEqual(self.check(header=header).reason, sg.MALFORMED_HEADER, header)

    def test_bad_hex_and_shapes(self):
        v1 = GOLDEN_WEBHOOK_V1
        bad = [f't={T0},v1={"z" * 64}', f't={T0},v1={v1[:-1]}', f't={T0},v1={v1}00', f't={T0},v1=', f't={T0}', f'v1={v1}',
               f'v1={v1},t={T0}', f't=abc,v1={v1}', f't=-5,v1={v1}', f't={T0},v1={v1},v1={v1}', f't={T0};v1={v1}', 'garbage']
        for header in bad:
            self.assertEqual(self.check(header=header).reason, sg.MALFORMED_HEADER, header)

    def test_never_raises(self):
        for header in (b'bytes', 123, ['x'], object()):
            self.assertFalse(sg.verify_webhook(BODY, header, WSECRET, now=T0).ok)
        self.assertFalse(sg.verify_webhook(None, _header(), WSECRET, now=T0).ok)
        self.assertFalse(sg.verify_webhook(12, _header(), WSECRET, now=T0).ok)

    def test_not_configured(self):
        for secret in ('', None, b''):
            self.assertEqual(sg.verify_webhook(BODY, _header(), secret, now=T0).reason, sg.NOT_CONFIGURED)

    def test_constant_time_compare_is_used(self):
        with mock.patch.object(sg.hmac, 'compare_digest', wraps=hmac.compare_digest) as spy:
            self.check()
        self.assertEqual(spy.call_count, 1)

    def test_reason_and_repr_carry_no_secret(self):
        res = self.check(secret='whsec_other')
        self.assertNotIn(WSECRET, repr(res))
        self.assertNotIn('whsec_other', repr(res))


class TokenTests(SimpleTestCase):
    def sign(self, **kw):
        return sg.sign_playback_token(now=T0, **{**TOKEN_KW, **kw})

    def test_golden_vector(self):
        res = self.sign()
        self.assertEqual(res.token, GOLDEN_TOKEN)
        claims = {'kid': 'vskid_golden', 'lib': TOKEN_KW['library_uuid'], 'vid': TOKEN_KW['video_uuid'], 'sub': 'lms-u42',
                  'wmk': 'u42', 'dom': 'student.example.test', 'iat': T0, 'exp': T0 + 600}
        self.assertEqual(_independent_token(SSECRET, claims), GOLDEN_TOKEN)
        self.assertEqual((res.issued_at, res.expires_at, res.ttl_seconds), (T0, T0 + 600, 600))

    def test_claims_set_exactly_equal(self):
        claims = sg.decode_token_claims(self.sign().token)
        self.assertEqual(set(claims), {'kid', 'lib', 'vid', 'sub', 'wmk', 'dom', 'iat', 'exp'})
        self.assertEqual(claims['sub'], 'lms-u42')
        self.assertEqual(claims['wmk'], 'u42')                   # u<id> only, no phone digits
        self.assertNotIn('dl', claims)
        self.assertNotIn('device_id', claims)

    def test_format_and_no_padding(self):
        for uid in range(1, 40):
            token = self.sign(user_id=uid).token
            head, payload, sig = token.split('.')
            self.assertEqual(head, 'vst')
            self.assertNotIn('=', token)
            self.assertNotIn('+', token)
            self.assertNotIn('/', token)
            raw_sig = base64.urlsafe_b64decode(sig + '=' * (-len(sig) % 4))
            self.assertEqual(len(raw_sig), 32)                   # the RAW digest, not hex
            self.assertEqual(raw_sig, hmac.new(SSECRET.encode(), payload.encode(), hashlib.sha256).digest())

    def test_compact_json_non_ascii_kept(self):
        token = self.sign(domain='طالب.example.test').token
        raw = base64.urlsafe_b64decode(token.split('.')[1] + '==').decode('utf-8')
        self.assertNotIn(' ', raw.replace('طالب', ''))
        self.assertIn('طالب', raw)                                # ensure_ascii=False

    def test_ttl_default_floor_cap(self):
        self.assertEqual(sg.effective_ttl(), 600)
        self.assertEqual(sg.effective_ttl(10**6), 15 * 60)                # hard ceiling
        self.assertEqual(sg.effective_ttl(10), 60)                        # floor
        self.assertEqual(sg.effective_ttl(600, access_seconds_left=None), 600)   # unlimited access
        self.assertEqual(sg.effective_ttl(600, access_seconds_left=300), 300)    # cap = access left
        self.assertEqual(sg.effective_ttl(600, access_seconds_left=45), 60)      # floor wins over a tiny cap
        self.assertEqual(sg.effective_ttl(600, access_seconds_left=100000), 600)

    def test_access_ended_raises_typed(self):
        for left in (0, -1):
            with self.assertRaises(sg.AccessEnded):
                self.sign(access_seconds_left=left)
        self.assertTrue(issubclass(sg.AccessEnded, sg.SigningError))

    def test_exp_minus_iat_never_over_the_ceiling(self):
        for ttl in (1, 60, 599, 600, 601, 86400):
            for left in (None, 30, 61, 600, 10**9):
                res = self.sign(ttl_seconds=ttl, access_seconds_left=left)
                self.assertLessEqual(res.expires_at - res.issued_at, sg.MAX_TTL_SECONDS)
                self.assertGreaterEqual(res.expires_at - res.issued_at, 60)

    def test_bad_input_is_a_typed_error(self):
        for kw in ({'signing_secret': ''}, {'signing_secret': None}, {'key_id': ''}, {'library_uuid': ' '}, {'video_uuid': None},
                   {'domain': ''}, {'user_id': 0}, {'user_id': '42'}, {'user_id': True}, {'ttl_seconds': '600'}):
            with self.assertRaises(sg.SigningError, msg=kw):
                self.sign(**kw)

    def test_error_and_repr_hide_secrets(self):
        with self.assertRaises(sg.SigningError) as ctx:
            self.sign(user_id=0)
        self.assertNotIn(SSECRET, str(ctx.exception))
        res = self.sign()
        self.assertNotIn(res.token, repr(res))
        self.assertNotIn(SSECRET, repr(res))

    def test_decode_garbage(self):
        with self.assertRaises(sg.SigningError):
            sg.decode_token_claims('nope')


class _Resp:
    def __init__(self, status=200, body=None, headers=None):
        self.status = status
        self.data = b'' if body is None else (body if isinstance(body, bytes) else json.dumps(body).encode())
        self.headers = headers or {}


class _Transport:
    """A mocked urllib3 pool: records every request, answers from a queue. No socket."""

    def __init__(self, *answers):
        self.answers = list(answers)
        self.requests = []

    def request(self, method, url, **kw):
        self.requests.append((method, url, kw))
        item = self.answers.pop(0)
        if isinstance(item, Exception):
            raise item
        return item


KEY = 'vsk_live_FAKE_FOR_TESTS_ONLY'
LIB = '33333333-3333-4333-8333-333333333333'


class NoSocketMixin:
    """Real client tests run with every socket connect forbidden: a leak into the network fails the test."""

    def setUp(self):
        super().setUp()
        patcher = mock.patch.object(socket.socket, 'connect', side_effect=AssertionError('network used in a unit test'))
        patcher.start()
        self.addCleanup(patcher.stop)


class RealClientTests(NoSocketMixin, SimpleTestCase):
    def make(self, *answers, clock=None, gate=None):
        self.http = _Transport(*answers)
        kw = {'clock': clock} if clock else {}
        return vc.RealVStreamClient(vc.DEFAULT_BASE, KEY, LIB, http=self.http, gate=gate, **kw)

    def test_request_shape(self):
        c = self.make(_Resp(200, {'data': {'uuid': 'v1', 'status': 'active'}}))
        self.assertEqual(c.get_video('v1'), {'uuid': 'v1', 'status': 'active'})
        method, url, kw = self.http.requests[0]
        self.assertEqual((method, url), ('GET', f'{vc.DEFAULT_BASE}/libraries/{LIB}/videos/v1'))
        self.assertEqual(kw['headers']['AccessKey'], KEY)
        self.assertIs(kw['redirect'], False)
        self.assertEqual(kw['timeout'], (3, 8))

    def test_path_segments_are_quoted(self):
        c = self.make(_Resp(200, {'data': {}}))
        c.get_video('../x?y=1')
        self.assertTrue(self.http.requests[0][1].endswith('/videos/..%2Fx%3Fy%3D1'))

    def test_all_operations_hit_the_documented_paths(self):
        c = self.make(*[_Resp(200, {'data': {}})] * 10, _Resp(204))
        c.create_upload_session(title='t', original_filename='a.mp4', size_bytes=5, checksum_sha256='ab')
        c.get_status('v')
        c.list_videos(status='active', search='x', page=2)
        c.update_video('v', title='n', drm_enabled=False)
        c.reprocess_video('v')
        c.analytics()
        c.signing_credentials()
        c.get_library()
        c.send_test_webhook()
        c.get_video('v')
        c.delete_video('v')
        seen = [(m, u.replace(vc.DEFAULT_BASE, '').replace(LIB, 'L').split('?')[0]) for m, u, _ in self.http.requests]
        self.assertEqual(seen, [('POST', '/libraries/L/uploads/sessions'), ('GET', '/libraries/L/videos/v/status'),
                                ('GET', '/libraries/L/videos'), ('PATCH', '/libraries/L/videos/v'),
                                ('POST', '/libraries/L/videos/v/reprocess'), ('GET', '/libraries/L/analytics'),
                                ('GET', '/libraries/L/signing-credentials'), ('GET', '/libraries/L'),
                                ('POST', '/libraries/L/webhooks/test'), ('GET', '/libraries/L/videos/v'),
                                ('DELETE', '/libraries/L/videos/v')])
        self.assertIn('status=active', self.http.requests[2][1])
        self.assertEqual(json.loads(self.http.requests[0][2]['body']),
                         {'title': 't', 'original_filename': 'a.mp4', 'size_bytes': 5, 'checksum_sha256': 'ab'})

    def test_list_videos_shape(self):
        c = self.make(_Resp(200, {'data': [{'uuid': 'a'}], 'meta': {'total': 1}}))
        self.assertEqual(c.list_videos(), {'items': [{'uuid': 'a'}], 'meta': {'total': 1}})

    def test_told_to_wait_the_whole_server_waits_not_one_request(self):
        cache.delete(factory.SharedWait.KEY)
        self.addCleanup(cache.delete, factory.SharedWait.KEY)
        first = self.make(_Resp(429, headers={'Retry-After': '30'}), gate=factory.SharedWait())
        with self.assertRaises(vc.RateLimited):
            first.get_status('v')
        second = self.make(_Resp(200, {'data': {}}), gate=factory.SharedWait())   # the next request's own client
        with self.assertRaises(vc.RateLimited) as ctx:
            second.get_status('v')
        self.assertTrue(28 <= ctx.exception.retry_after <= 30)
        self.assertEqual(self.http.requests, [])
        with mock.patch('vstream.factory.time') as clock:
            clock.time.return_value = time.time() + 31
            second.get_status('v')
        self.assertEqual(len(self.http.requests), 1)

    def test_a_ticket_that_got_no_answer_is_asked_for_once_more(self):
        kw = dict(viewer_id='u', watermark_text='w', allowed_domain='x.test', ttl_seconds=60)
        ok = _Resp(200, {'data': {'embed_url': 'https://p/'}})
        self.assertEqual(self.make(TimeoutError(), ok).create_playback_token('v', **kw), {'embed_url': 'https://p/'})
        with self.assertRaises(vc.Timeout):
            self.make(TimeoutError(), TimeoutError(), ok).create_playback_token('v', **kw)
        self.assertEqual(len(self.http.requests), 2)
        with self.assertRaises(vc.Unavailable):          # an answer is an answer
            self.make(_Resp(500), ok).create_playback_token('v', **kw)
        self.assertEqual(len(self.http.requests), 1)
        with self.assertRaises(vc.Timeout):              # other calls are never repeated
            self.make(TimeoutError(), ok).reprocess_video('v')

    def test_error_mapping(self):
        cases = [(401, vc.KeyRejected), (403, vc.KeyRejected), (404, vc.NotFound), (422, vc.Rejected), (400, vc.Rejected),
                 (429, vc.RateLimited), (500, vc.Unavailable), (503, vc.Unavailable), (302, vc.VStreamError)]
        for status, exc_type in cases:
            c = self.make(_Resp(status, {'message': 'secret detail'}))
            with self.assertRaises(exc_type, msg=status) as ctx:
                c.get_status('v')
            self.assertEqual(ctx.exception.status, status)
            self.assertNotIn('secret detail', str(ctx.exception))
        self.assertFalse(vc.KeyRejected().transient)
        self.assertFalse(vc.Rejected().transient)
        self.assertTrue(vc.RateLimited().transient)
        self.assertTrue(vc.Unavailable().transient)

    def test_redirect_is_an_error_not_followed(self):
        c = self.make(_Resp(302, headers={'Location': 'https://evil.example/'}))
        with self.assertRaises(vc.VStreamError):
            c.get_video('v')
        self.assertEqual(len(self.http.requests), 1)

    def test_timeout_and_unreachable(self):
        import urllib3
        c = self.make(urllib3.exceptions.ReadTimeoutError(None, 'https://x/?secret=1', 'slow'))
        with self.assertRaises(vc.Timeout) as ctx:
            c.get_video('v')
        self.assertTrue(ctx.exception.transient)
        self.assertNotIn('secret', str(ctx.exception))
        self.assertIsNone(ctx.exception.__cause__)
        c = self.make(ConnectionError('boom ' + KEY))
        with self.assertRaises(vc.Unavailable) as ctx:
            c.get_video('v')
        self.assertNotIn(KEY, str(ctx.exception))
        self.assertTrue(ctx.exception.transient)

    def test_unreadable_answer(self):
        with self.assertRaises(vc.Unavailable):
            self.make(_Resp(200, b'<html>')).get_video('v')

    def test_rate_limit_awareness(self):
        now = [100.0]
        c = self.make(_Resp(429, headers={'Retry-After': '30'}), _Resp(200, {'data': {}}), clock=lambda: now[0])
        with self.assertRaises(vc.RateLimited) as ctx:
            c.get_status('v')
        self.assertEqual(ctx.exception.retry_after, 30)
        with self.assertRaises(vc.RateLimited):               # still blocked: no request leaves
            c.get_status('v')
        self.assertEqual(len(self.http.requests), 1)
        now[0] = 131.0
        c.get_status('v')
        self.assertEqual(len(self.http.requests), 2)

    def test_retry_after_is_clamped_and_defaults(self):
        for header, want in (({'Retry-After': '99999'}, vc.MAX_RATE_WAIT), ({'Retry-After': 'soon'}, 60), ({}, 60)):
            with self.assertRaises(vc.RateLimited) as ctx:
                self.make(_Resp(429, headers=header)).get_status('v')
            self.assertEqual(ctx.exception.retry_after, want)

    def test_repr_and_logs_never_show_the_key(self):
        c = self.make(_Resp(401), _Resp(500), ConnectionError(KEY))
        self.assertNotIn(KEY, repr(c))
        self.assertNotIn(KEY, str(c))
        self.assertIn('<set>', repr(c))
        with self.assertLogs('vstream.client', level=logging.DEBUG) as logs:
            for _ in range(3):
                with self.assertRaises(vc.VStreamError):
                    c.get_status('v')
        text = '\n'.join(logs.output)
        self.assertNotIn(KEY, text)
        self.assertNotIn(LIB, text)
        self.assertNotIn('AccessKey', text)
        self.assertIn('get_status', text)

    def test_signing_credentials_result_is_not_logged(self):
        c = self.make(_Resp(200, {'data': {'signing_secret': SSECRET, 'webhook_secret': WSECRET}}))
        with self.assertNoLogs('vstream.client', level=logging.DEBUG):
            creds = c.signing_credentials()
        self.assertEqual(creds['signing_secret'], SSECRET)

    def test_config_guards(self):
        for args in (('', KEY, LIB), (vc.DEFAULT_BASE, '', LIB), (vc.DEFAULT_BASE, KEY, ''), ('http://api.example.com', KEY, LIB)):
            with self.assertRaises(vc.NotConfigured):
                vc.RealVStreamClient(*args, http=_Transport())
        vc.RealVStreamClient('http://localhost:9/api', KEY, LIB, http=_Transport())   # plain http only for localhost

    def test_construction_and_import_do_not_connect(self):
        vc.RealVStreamClient(vc.DEFAULT_BASE, KEY, LIB)   # default pool created, no socket opened (connect is forbidden)


class FakeAndDemoClientTests(NoSocketMixin, SimpleTestCase):
    def test_fake_lifecycle_and_scripted_failures(self):
        f = vc.FakeVStreamClient()
        out = f.create_upload_session(title='L1', original_filename='a.mp4', size_bytes=10)
        vid = out['video']['uuid']
        self.assertEqual(f.get_status(vid)['status'], 'uploading')
        f.finish(vid)
        self.assertEqual(f.get_video(vid)['duration_seconds'], 120)
        self.assertEqual(f.list_videos(status='active')['meta']['total'], 1)
        with self.assertRaises(vc.Rejected):
            f.reprocess_video(vid)
        f.finish(vid, status='failed', failed_reason='codec')
        self.assertEqual(f.reprocess_video(vid)['status'], 'processing')
        f.fail_next(vc.RateLimited(retry_after=5))
        with self.assertRaises(vc.RateLimited):
            f.get_status(vid)
        f.get_status(vid)
        f.fail_with = vc.KeyRejected()
        with self.assertRaises(vc.KeyRejected):
            f.analytics()
        f.fail_with = None
        f.delete_video(vid)
        with self.assertRaises(vc.NotFound):
            f.get_video(vid)

    def test_fake_uuids_are_deterministic(self):
        a, b = vc.FakeVStreamClient(), vc.FakeVStreamClient()
        self.assertEqual(a.create_upload_session(title='x', original_filename='f', size_bytes=1)['video']['uuid'],
                         b.create_upload_session(title='y', original_filename='g', size_bytes=1)['video']['uuid'])

    def test_fake_webhook_verifies_with_signing(self):
        f = vc.FakeVStreamClient()
        vid = f.create_upload_session(title='x', original_filename='f', size_bytes=1)['video']['uuid']
        body, header = f.emit_webhook('video.ready', vid, now=T0)
        self.assertTrue(sg.verify_webhook(body, header, f.webhook_secret, now=T0).ok)
        self.assertFalse(sg.verify_webhook(body, header, 'whsec_other', now=T0).ok)
        self.assertEqual(json.loads(body)['library_uuid'], f.library_uuid)

    def test_fake_repr_has_no_secret(self):
        f = vc.FakeVStreamClient()
        self.assertNotIn(f.signing_secret, repr(f))
        self.assertNotIn(f.webhook_secret, repr(f))

    def test_demo_is_canned_and_offline(self):
        d1, d2 = vc.DemoVStreamClient(), vc.DemoVStreamClient()
        self.assertEqual([v['uuid'] for v in d1.list_videos()['items']], [v['uuid'] for v in d2.list_videos()['items']])
        self.assertEqual({v['status'] for v in d1.list_videos()['items']}, {'active', 'processing', 'failed'})
        out = d1.create_upload_session(title='x', original_filename='f.mp4', size_bytes=9)
        vid = out['video']['uuid']
        self.assertEqual(d2.get_status(vid)['status'], 'uploading')     # another client knows the upload too
        cache.set(f'vstream:demo-tus:{vid}', 9)                         # the stub route received all of it
        self.assertEqual(vc.DemoVStreamClient().get_status(vid)['status'], 'active')
        d1.delete_video(vid)
        with self.assertRaises(vc.NotFound):
            vc.DemoVStreamClient().get_status(vid)
        self.assertTrue(out['tus_upload_url'].startswith('/api/vstream/demo-tus/'))
        self.assertEqual(len(d1.analytics()['bandwidth_trend_daily']), 30)

    def test_demo_mode_gates(self):
        with override_settings(DEBUG=True, VSTREAM_MODE='demo'):
            with mock.patch('decouple.config', return_value=''):
                self.assertTrue(vc.demo_mode())
            with mock.patch('decouple.config', return_value='awaad'):
                self.assertFalse(vc.demo_mode())     # a deployed stack never runs the demo
        with override_settings(DEBUG=False, VSTREAM_MODE='demo'):
            self.assertFalse(vc.demo_mode())
        with override_settings(DEBUG=True):
            self.assertFalse(vc.demo_mode())         # setting absent / not 'demo': off
        with override_settings(DEBUG=True, VSTREAM_MODE=''):
            self.assertFalse(vc.demo_mode())
