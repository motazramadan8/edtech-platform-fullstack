"""vstream_webhook_check: the signed test event reaches the real view, is accepted, and stores nothing."""
import io
from unittest import mock

import urllib3
from django.core.management import call_command
from django.test import override_settings

from interactive.testing import features
from vstream.models import VStreamWebhookEvent
from vstream.tests_models_webhook import _Base, cfg

ADDRESS = 'https://api.school.example'


class WebhookCheckCommandTests(_Base):
    def run_check(self, address=ADDRESS, **answer):
        """Runs the command; its one request goes to the real webhook view, unless `answer` says what comes back."""
        sent = []

        def request(_pool, method, url, *, body, headers, redirect):
            sent.append((method, url, redirect))
            if 'error' in answer:
                raise answer['error']
            if answer:
                return mock.Mock(**answer)
            r = self.client.post(self.URL, data=body, content_type=headers['Content-Type'],
                                 HTTP_X_VSTREAM_SIGNATURE=headers['X-VStream-Signature'])
            return mock.Mock(status=r.status_code, data=r.content)
        out, err = io.StringIO(), io.StringIO()
        with mock.patch.object(urllib3.PoolManager, 'request', request):
            call_command('vstream_webhook_check', address=address, stdout=out, stderr=err)
        self.assertNotIn(self.fake.webhook_secret, out.getvalue() + err.getvalue())
        self.assertEqual(err.getvalue(), '')
        return out.getvalue(), sent

    def test_the_view_accepts_the_event_and_nothing_is_stored(self):
        self.assertEqual(self.run_check(ADDRESS + '/'), ('ok\n', [('POST', ADDRESS + '/api/vstream/webhook/', False)]))
        self.assertFalse(VStreamWebhookEvent.objects.exists())

    def test_another_secret_in_the_running_app_is_failed(self):
        from vstream import signing
        real = signing.sign_webhook
        with mock.patch('vstream.signing.sign_webhook', lambda body, secret: real(body, 'whsec_another_secret')):
            self.assertEqual(self.run_check()[0], 'failed\n')

    def test_no_answer_or_a_wrong_one_is_failed(self):
        for answer in ({'error': urllib3.exceptions.ProtocolError('x')}, {'error': OSError()},
                       {'status': 301, 'data': b''}, {'status': 200, 'data': b'<html>'}, {'status': 200, 'data': b'{"ok": true}'},
                       {'status': 502, 'data': b'{"ok": true, "result": "rejected"}'}):
            with self.subTest(answer=answer):
                self.assertEqual(self.run_check(**answer)[0], 'failed\n')

    def test_not_run_sends_nothing(self):
        for address in ('', 'http://api.school.example', 'https://', 'https://a.example/path', 'https://u:p@a.example',
                        'https://a.example\nx'):
            with self.subTest(address=address):
                self.assertEqual(self.run_check(address), ('not_run\n', []))
        with features('lecture_studio'):
            self.assertEqual(self.run_check(), ('not_run\n', []))
        for key in ('WEBHOOK_SECRET', 'LIBRARY_UUID'):
            with self.subTest(empty=key), override_settings(VSTREAM={**cfg(self.fake), key: ''}):
                self.assertEqual(self.run_check(), ('not_run\n', []))
