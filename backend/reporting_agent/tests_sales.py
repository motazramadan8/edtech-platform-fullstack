"""The agent's sales sender (sales.py). Plain unittest (no database): a real Ed25519 key in a temp folder, a fake
outbox and a fake panel. The envelope is checked the way the panel checks F2's (control-plane
backend/finance/monthly_schema.py parse_envelope + report_signature.verify): exact keys, b64url without padding,
"sha256:<hex>" of the raw public key, the signature over PREFIX + the exact payload bytes."""
import base64
import hashlib
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

from reporting_agent import sales as sl

SERVER = '00000000-0000-4000-8000-000000000001'
CFG = {'server': SERVER, 'token': 'abcdefghijkl.' + 'A' * 43, 'stats_secret': 's' * 40, 'stats_host': 'localhost'}


def unb64(text):
    assert '=' not in text
    return base64.urlsafe_b64decode(text + '=' * (-len(text) % 4))


def event(seq):
    return {'event_id': f'00000000-0000-4000-8000-{seq:012d}', 'seq': seq, 'order_ref': f'{seq:010x}', 'kind': 'paid',
            'amount_minor': 15000, 'currency': 'EGP', 'exponent': 2, 'occurred_at': '2026-12-16T10:00:00Z',
            'order_status': 'PAID'}


class FakeOutbox:
    def __init__(self, events=(), client='awaad-english'):
        self.events, self.client, self.acked, self.readable, self.ack_ok = list(events), client, [], True, True

    def read(self):
        return (self.client, [e for e in self.events if e['event_id'] not in self.acked]) if self.readable else None

    def ack(self, ids):
        if self.ack_ok:
            self.acked += ids
        return self.ack_ok


class FakePanel:
    def __init__(self, *answers):
        self.answers, self.bodies = list(answers), []

    def post(self, body):
        self.bodies.append(body)
        return self.answers.pop(0) if self.answers else (200, {'accepted_through': 10 ** 9})


class Clock:
    def __init__(self):
        self.t = 1_800_000_000.0

    def __call__(self):
        return self.t


def make_key(folder):
    path = os.path.join(folder, 'ed25519.key')
    subprocess.run(['ssh-keygen', '-q', '-t', 'ed25519', '-N', '', '-C', 'test', '-f', path], check=True)
    return path


class SalesTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = tmp.name
        self.key = make_key(self.dir)
        self.signer = sl.Signer(self.key)
        self.clock = Clock()

    def sender(self, outbox, panel):
        return sl.SalesSender(server=SERVER, signer=self.signer, outbox=outbox, panel=panel,
                              state=sl.SalesState(self.dir), clock=self.clock)

    def verify(self, body):
        """What the panel does with the body; returns the parsed payload and whether `public` was sent."""
        env = json.loads(body)
        self.assertTrue({'payload', 'signed_by', 'sig'} <= set(env) <= {'payload', 'signed_by', 'sig', 'public'})
        payload = unb64(env['payload'])
        self.assertEqual(env['signed_by'], 'sha256:' + hashlib.sha256(self.signer.public).hexdigest())
        Ed25519PublicKey.from_public_bytes(self.signer.public).verify(unb64(env['sig']), b'edtech-sales/1\n' + payload)
        if 'public' in env:
            self.assertEqual(unb64(env['public']), self.signer.public)
        return json.loads(payload), 'public' in env

    def test_fingerprint_matches_ssh_keygen(self):
        pub = subprocess.run(['ssh-keygen', '-y', '-f', self.key], check=True, capture_output=True, text=True).stdout
        raw = base64.b64decode(pub.split()[1])[-32:]
        self.assertEqual(self.signer.fingerprint, 'sha256:' + hashlib.sha256(raw).hexdigest())

    @unittest.skipUnless(sys.platform.startswith('linux'), 'a pipe is 0600 on Linux (the servers); macOS pipes are not')
    def test_fingerprint_matches_the_installer(self):
        # edtech-ops-setup.sh's own pipeline on a 0640 key (ssh-keygen refuses such a FILE: the key goes via a pipe),
        # then sha256 of the last 32 bytes of the OpenSSH wire form
        os.chmod(self.key, 0o640)
        pub = subprocess.run(['bash', '-c', 'cat "$1" | ssh-keygen -y -P "" -f /dev/stdin', '_', self.key],
                             check=True, capture_output=True, text=True).stdout
        raw = base64.b64decode(pub.split()[1])[-32:]
        self.assertEqual(self.signer.fingerprint, 'sha256:' + hashlib.sha256(raw).hexdigest())

    def test_a_batch_is_signed_sent_and_acked(self):
        outbox, panel = FakeOutbox([event(1), event(2)]), FakePanel((200, {'accepted_through': 2}))
        self.assertEqual(self.sender(outbox, panel).tick(), 0)
        payload, with_public = self.verify(panel.bodies[0])
        self.assertEqual(list(payload), ['schema', 'server', 'client', 'stream', 'events'])
        self.assertEqual((payload['schema'], payload['server'], payload['client']), (sl.SCHEMA, SERVER, 'awaad-english'))
        self.assertEqual([e['seq'] for e in payload['events']], [1, 2])
        self.assertTrue(with_public)
        self.assertEqual(outbox.acked, [event(1)['event_id'], event(2)['event_id']])

    def test_public_is_sent_until_the_panel_accepts_this_key(self):
        outbox = FakeOutbox([event(1), event(2)])
        panel = FakePanel((422, {'code': 'key_pending'}))
        sender = self.sender(outbox, panel)
        self.assertEqual(sender.tick(), sl.KEY_PENDING_RETRY_S)
        self.assertTrue(self.verify(panel.bodies[0])[1])
        self.assertEqual(outbox.acked, [])
        self.assertGreater(sender.tick(), 3000)  # waits the hour
        self.assertEqual(len(panel.bodies), 1)
        self.clock.t += sl.KEY_PENDING_RETRY_S
        panel.answers = [(200, {'accepted_through': 1})]
        sender.tick()
        outbox.events.append(event(3))
        panel.answers = [(200, {'accepted_through': 3})]
        sender.tick()
        self.assertFalse(self.verify(panel.bodies[-1])[1])  # accepted once: no more public
        # a new sender (restart) remembers the accepted key
        self.assertEqual(sl.SalesState(self.dir).accepted_key, self.signer.fingerprint)

    def test_only_accepted_events_are_acked(self):
        outbox, panel = FakeOutbox([event(1), event(2), event(3)]), FakePanel((200, {'accepted_through': 2}))
        self.assertEqual(self.sender(outbox, panel).tick(), sl.IDLE_S)
        self.assertEqual(outbox.acked, [event(1)['event_id'], event(2)['event_id']])

    def test_nothing_to_send_posts_nothing(self):
        panel = FakePanel()
        self.assertEqual(self.sender(FakeOutbox(), panel).tick(), sl.IDLE_S)
        self.assertEqual(panel.bodies, [])

    def test_at_most_50_events_and_32_kb(self):
        outbox, panel = FakeOutbox([event(i) for i in range(1, 121)]), FakePanel()
        self.sender(outbox, panel).tick()
        self.assertEqual(len(self.verify(panel.bodies[0])[0]['events']), 50)
        self.assertLessEqual(len(panel.bodies[0]), sl.BODY_MAX)

    def test_an_oversized_batch_is_split(self):
        outbox, panel = FakeOutbox([event(i) for i in range(1, 51)]), FakePanel()
        with mock.patch.object(sl, 'BODY_MAX', 4000):
            self.sender(outbox, panel).tick()
        self.assertLessEqual(len(panel.bodies[0]), 4000)
        self.assertLess(len(self.verify(panel.bodies[0])[0]['events']), 50)

    def test_a_single_event_too_big_is_never_sent(self):
        outbox, panel = FakeOutbox([event(1)]), FakePanel()
        sender = self.sender(outbox, panel)
        with mock.patch.object(sl, 'BODY_MAX', 100):
            sender.tick()
        self.assertEqual((sender.stopped, panel.bodies), ('bad_outbox_row:size', []))

    def test_a_malformed_outbox_row_is_never_signed(self):
        rows = {
            'keys': [{'seq': 1}], 'not_dict': ['x'],
            'bool_seq': [dict(event(1), seq=True)], 'str_seq': [dict(event(1), seq='1')],
            'nan': [dict(event(1), amount_minor=float('nan'))], 'event_id': [dict(event(1), event_id='x')],
            'stamp': [dict(event(1), occurred_at='2026-12-16 10:00')], 'order': [event(2), event(1)],
            'dup': [event(1), event(1)],
        }
        for name, batch in rows.items():
            with self.subTest(name):
                outbox, panel = FakeOutbox(), FakePanel()
                outbox.events = batch
                outbox.read = lambda b=batch: ('awaad-english', b)
                sender = self.sender(outbox, panel)
                sender.tick()
                self.assertTrue(sender.stopped and sender.stopped.startswith('bad_outbox_row'), sender.stopped)
                self.assertEqual(panel.bodies, [])

    def test_no_progress_backs_off(self):
        outbox, panel = FakeOutbox([event(5)]), FakePanel((200, {'accepted_through': 3}))
        self.assertEqual(self.sender(outbox, panel).tick(), 10)
        self.assertEqual(outbox.acked, [])

    def test_a_forgotten_key_is_presented_again(self):
        for code in ('key_pending', 'unknown_key'):
            with self.subTest(code):
                state = sl.SalesState(self.dir)
                state.accepted_key = self.signer.fingerprint
                state.save()
                outbox, panel = FakeOutbox([event(1)]), FakePanel((422, {'code': code}))
                sender = self.sender(outbox, panel)
                self.assertEqual(sender.tick(), sl.KEY_PENDING_RETRY_S)
                self.assertFalse(self.verify(panel.bodies[0])[1])  # sent without public (it was accepted) ...
                self.assertIsNone(sl.SalesState(self.dir).accepted_key)  # ... so it is forgotten here too
                self.clock.t += sl.KEY_PENDING_RETRY_S
                panel.answers = [(422, {'code': code})]
                sender.tick()
                self.assertTrue(self.verify(panel.bodies[1])[1])  # and presented again
                self.assertIsNone(sender.stopped)

    def test_a_refused_key_waits_hourly_never_stops(self):
        for code in ('key_retired', 'key_revoked', 'key_limit', 'key_mismatch'):
            with self.subTest(code):
                outbox, panel = FakeOutbox([event(1)]), FakePanel((422, {'code': code}))
                sender = self.sender(outbox, panel)
                with self.assertLogs('reporting_agent.sales', 'ERROR'):
                    self.assertEqual(sender.tick(), sl.KEY_PENDING_RETRY_S)
                self.assertIsNone(sender.stopped)

    def test_unreachable_backs_off_and_keeps_everything(self):
        outbox, panel = FakeOutbox([event(1)]), FakePanel((None, {}), (503, {}), (429, {}))
        sender = self.sender(outbox, panel)
        self.assertEqual([sender.tick() for _ in range(1)], [10])
        self.clock.t += 10
        self.assertEqual(sender.tick(), 30)
        self.clock.t += 30
        self.assertEqual(sender.tick(), 60)
        self.assertEqual(outbox.acked, [])

    def test_a_refused_batch_stops_sending(self):
        for status, code in ((422, 'bad_signature'), (400, None), (413, None), (422, 'bad_payload')):
            with self.subTest(status=status, code=code):
                outbox, panel = FakeOutbox([event(1)]), FakePanel((status, {'code': code} if code else {}))
                sender = self.sender(outbox, panel)
                sender.tick()
                self.assertEqual(sender.stopped, code or f'http_{status}')
                sender.tick()
                self.assertEqual(len(panel.bodies), 1)
                self.assertEqual(outbox.acked, [])

    def test_auth_and_disabled_wait(self):
        for answer, wait in (((401, {}), sl.AUTH_RETRY_S), ((403, {'code': 'wrong_source'}), sl.AUTH_RETRY_S),
                             ((410, {'code': 'sales_disabled'}), sl.DISABLED_RETRY_S)):
            with self.subTest(answer=answer):
                outbox, panel = FakeOutbox([event(1)]), FakePanel(answer)
                sender = self.sender(outbox, panel)
                self.assertEqual(sender.tick(), wait)
                self.assertGreater(sender.tick(), wait - 1)
                self.assertEqual(len(panel.bodies), 1)

    def test_a_failed_ack_resends_later(self):
        outbox, panel = FakeOutbox([event(1)]), FakePanel((200, {'accepted_through': 1}))
        outbox.ack_ok = False
        sender = self.sender(outbox, panel)
        self.assertEqual(sender.tick(), 10)
        outbox.ack_ok = True
        self.clock.t += 10
        sender.tick()
        self.assertEqual(len(panel.bodies), 2)  # the same event again: the panel takes a duplicate as accepted
        self.assertEqual(outbox.acked, [event(1)['event_id']])

    def test_an_unreadable_outbox_backs_off(self):
        outbox, panel = FakeOutbox([event(1)]), FakePanel()
        outbox.readable = False
        self.assertEqual(self.sender(outbox, panel).tick(), 10)
        self.assertEqual(panel.bodies, [])

    def test_a_bad_200_stops(self):
        outbox, panel = FakeOutbox([event(1)]), FakePanel((200, {'accepted_through': '1'}))
        sender = self.sender(outbox, panel)
        sender.tick()
        self.assertEqual(sender.stopped, 'bad_answer')
        self.assertEqual(outbox.acked, [])

    def test_the_stream_is_kept(self):
        first = sl.SalesState(self.dir).stream
        self.assertRegex(first, sl.STREAM_RE)
        self.assertEqual(sl.SalesState(self.dir).stream, first)


class AgentStartTests(unittest.TestCase):
    def test_a_sales_setup_crash_never_stops_the_reports(self):
        from reporting_agent import agent as ag
        for exc in (OSError('read-only volume'), ImportError('cryptography')):
            with self.subTest(type(exc).__name__):
                ran = []
                with mock.patch.object(ag, 'config_from_env', return_value=(dict(CFG, state_dir='/x'), None)), \
                        mock.patch.object(sl, 'sales_from_env', side_effect=exc), \
                        mock.patch.object(ag, 'Agent') as agent_cls:
                    agent_cls.return_value.run.side_effect = lambda: ran.append(1)
                    ag.main()
                self.assertEqual(ran, [1])


class ConfigTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = tmp.name
        self.cfg = dict(CFG, state_dir=self.dir)

    def test_off_without_the_url(self):
        self.assertIsNone(sl.sales_from_env(self.cfg, {}))

    def test_off_without_a_usable_key(self):
        env = {'EDTECH_SALES_URL': 'https://hooks.example.com/hooks/sales/'}
        with self.assertLogs('reporting_agent.sales', 'WARNING') as logs:
            self.assertIsNone(sl.sales_from_env(self.cfg, dict(env, EDTECH_REPORT_KEY=os.path.join(self.dir, 'none'))))
        self.assertIn('EDTECH_REPORT_KEY', logs.output[0])
        Path(self.dir, 'rsa').write_text('-----BEGIN OPENSSH PRIVATE KEY-----\nnot a key\n')
        self.assertIsNone(sl.sales_from_env(self.cfg, dict(env, EDTECH_REPORT_KEY=os.path.join(self.dir, 'rsa'))))

    def test_refuses_a_non_https_url(self):
        key = make_key(self.dir)
        for url in ('http://hooks.example.com/hooks/sales/', 'https://u:p@hooks.example.com/x/',
                    'https://hooks.example.com/x/?a=1'):
            with self.subTest(url):
                self.assertIsNone(sl.sales_from_env(self.cfg, {'EDTECH_SALES_URL': url, 'EDTECH_REPORT_KEY': key}))

    def test_on_with_url_and_key(self):
        key = make_key(self.dir)
        sender = sl.sales_from_env(self.cfg, {'EDTECH_SALES_URL': 'https://hooks.example.com/hooks/sales/',
                                              'EDTECH_REPORT_KEY': key})
        self.assertIsInstance(sender, sl.SalesSender)
        self.assertEqual(sender.panel.url, 'https://hooks.example.com/hooks/sales/')

    def test_the_key_path_default_is_the_compose_mount(self):
        self.assertEqual(sl.report_key_path({}), '/run/edtech-report-signing/ed25519.key')


if __name__ == '__main__':
    unittest.main()
