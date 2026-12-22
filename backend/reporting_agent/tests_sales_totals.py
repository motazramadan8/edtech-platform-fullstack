"""The agent's totals sender (sales_totals.py). Plain unittest like tests_sales.py: a real Ed25519 key, a fake backend
and a fake panel. The signature is checked the way the panel does (prefix b"edtech-sales-totals/1\\n" + payload)."""
import hashlib
import json
import tempfile
import unittest
from datetime import datetime
from zoneinfo import ZoneInfo

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

from reporting_agent import sales as sl
from reporting_agent import sales_totals as st
from reporting_agent.tests_sales import CFG, SERVER, Clock, FakePanel, make_key, unb64


def totals(period='2026-12', **over):
    data = {'client': 'awaad-english', 'period': period, 'tz': 'Africa/Cairo', 'generated_at': '2026-12-22T10:00:00Z',
            'through_seq': 7, 'outbox_since': '2026-12-01T00:00:00Z',
            'currencies': [{'currency': 'EGP', 'exponent': 2,
                            'events': {'paid_count': 2, 'paid_minor': 30000, 'reversed_count': 1, 'reversed_minor': 100},
                            'orders': {'paid_count': 1, 'paid_minor': 29900}}],
            'checks': {'paid_without_event': 0, 'event_without_paid_order': 0, 'amount_mismatch': 0,
                       'unsequenced': 0, 'undelivered': 3, 'oldest_undelivered_age_s': 12}}
    data.update(over)
    return data


class FakeSource:
    def __init__(self, ok=True):
        self.ok, self.asked = ok, []

    def get(self, period):
        self.asked.append(period)
        return totals(period) if self.ok else None


class Panel204(FakePanel):
    def post(self, body):
        self.bodies.append(body)
        return self.answers.pop(0) if self.answers else (204, {})


def at(y, m, d):  # a Cairo noon as a timestamp
    return datetime(y, m, d, 12, tzinfo=ZoneInfo('Africa/Cairo')).timestamp()


class TotalsTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = tmp.name
        self.key = make_key(self.dir)
        self.signer = sl.Signer(self.key)
        self.clock = Clock()
        self.clock.t = at(2026, 12, 22)

    def sender(self, source, panel):
        return st.TotalsSender(server=SERVER, signer=self.signer, source=source, panel=panel,
                               state=sl.SalesState(self.dir), clock=self.clock)

    def test_signed_with_its_own_prefix_and_not_valid_as_events(self):
        panel = FakePanel((204, {}))
        self.assertEqual(self.sender(FakeSource(), panel).tick(), 0)
        body = panel.bodies[0]
        self.assertLessEqual(len(body), st.BODY_MAX)
        env = json.loads(body)
        self.assertEqual(set(env), {'payload', 'signed_by', 'sig', 'public'})
        payload, sig = unb64(env['payload']), unb64(env['sig'])
        self.assertEqual(len(sig), 64)
        self.assertEqual(env['signed_by'], 'sha256:' + hashlib.sha256(self.signer.public).hexdigest())
        key = Ed25519PublicKey.from_public_bytes(self.signer.public)
        key.verify(sig, b'edtech-sales-totals/1\n' + payload)
        for other in (b'edtech-sales/1\n', b'edtech-monthly/1\n', b''):
            with self.assertRaises(InvalidSignature):
                key.verify(sig, other + payload)

    def test_payload_has_exactly_the_contract_keys_and_integers(self):
        panel = FakePanel((204, {}))
        self.sender(FakeSource(), panel).tick()
        payload = json.loads(unb64(json.loads(panel.bodies[0])['payload']), parse_float=lambda s: self.fail('float'))
        self.assertEqual(set(payload), {'schema', 'server', 'client', 'stream', 'period', 'tz', 'generated_at',
                                        'through_seq', 'outbox_since', 'currencies', 'checks'})
        self.assertEqual((payload['schema'], payload['server']), ('edtech-sales-totals/1', SERVER))
        self.assertTrue(sl.STREAM_RE.match(payload['stream']))
        self.assertIs(type(payload['through_seq']), int)

    def test_public_is_sent_until_accepted_and_the_state_is_shared_with_the_events_sender(self):
        panel = FakePanel((204, {}), (204, {}))
        sender = self.sender(FakeSource(), panel)
        sender.tick()
        sender.next_due.clear()
        sender.tick()
        self.assertIn('public', json.loads(panel.bodies[0]))
        self.assertNotIn('public', json.loads(panel.bodies[1]))
        self.assertEqual(sl.SalesState(self.dir).accepted_key, self.signer.fingerprint)  # saved for the events sender

    def test_schedule_current_month_then_previous_through_day_7_every_6_hours(self):
        self.assertEqual(st.periods_due(at(2026, 12, 22)), ['2026-12'])
        self.assertEqual(st.periods_due(at(2026, 12, 7)), ['2026-12', '2026-11'])
        self.assertEqual(st.periods_due(at(2026, 12, 8)), ['2026-12'])
        self.assertEqual(st.periods_due(at(2027, 1, 3)), ['2027-01', '2026-12'])
        source, panel = FakeSource(), Panel204()
        sender = self.sender(source, panel)
        self.clock.t = at(2027, 1, 3)
        self.assertEqual(sender.tick(), 0)
        self.assertEqual(sender.tick(), 0)
        self.assertEqual(source.asked, ['2027-01', '2026-12'])
        self.assertGreater(sender.tick(), 0)  # both sent: nothing due
        self.assertEqual(len(panel.bodies), 2)
        self.clock.t += st.EVERY_S - 1
        self.assertGreater(sender.tick(), 0)
        self.clock.t += 2
        self.assertEqual(sender.tick(), 0)
        self.assertEqual(len(panel.bodies), 3)

    def test_answers(self):
        cases = {(401, None): st.RETRY_AUTH_S, (403, 'wrong_source'): st.RETRY_AUTH_S, (429, 'blocked'): st.RETRY_AUTH_S,
                 (410, 'sales_disabled'): st.RETRY_DISABLED_S, (404, None): st.RETRY_DISABLED_S,
                 (422, 'key_pending'): st.RETRY_KEY_S, (422, 'key_revoked'): st.RETRY_KEY_S,
                 (500, None): 10, (429, 'busy'): 10, (None, None): 10}
        for (status, code), wait in cases.items():
            panel = FakePanel((status, {'code': code} if code else {}))
            self.assertEqual(self.sender(FakeSource(), panel).tick(), wait, (status, code))

    def test_a_bug_stops_the_totals_sender_only(self):
        for status, code in ((400, 'bad_envelope'), (413, None), (422, 'bad_shape'), (422, 'unknown_field')):
            panel = FakePanel((status, {'code': code} if code else {}))
            sender = self.sender(FakeSource(), panel)
            sender.tick()
            self.assertTrue(sender.stopped)
            sender.tick()
            self.assertEqual(len(panel.bodies), 1)  # nothing more is sent until a restart

    def test_time_refusals_retry_in_an_hour_and_never_stop(self):
        for code in ('bad_period', 'period_too_old', 'future_time'):
            panel = FakePanel((422, {'code': code}))
            sender = self.sender(FakeSource(), panel)
            self.assertEqual(sender.tick(), st.RETRY_KEY_S, code)
            self.assertIsNone(sender.stopped)
            self.assertEqual(sender.not_before, self.clock.t + 3600)
            self.assertEqual(sender.next_due['2026-12'], self.clock.t + 3600)
        panel = FakePanel((422, {'code': 'bad_shape'}))
        sender = self.sender(FakeSource(), panel)
        sender.tick()
        self.assertTrue(sender.stopped)

    def test_a_conflict_goes_on_at_the_next_due_send(self):
        panel = FakePanel((409, {'code': 'conflict'}))
        sender = self.sender(FakeSource(), panel)
        sender.tick()
        self.assertIsNone(sender.stopped)
        self.assertGreater(sender.next_due['2026-12'], self.clock.t)

    def test_key_forgotten_by_the_panel_presents_public_again(self):
        panel = FakePanel((204, {}), (422, {'code': 'unknown_key'}), (204, {}))
        sender = self.sender(FakeSource(), panel)
        sender.tick()
        self.assertEqual(sender.state.accepted_key, self.signer.fingerprint)
        sender.next_due.clear()
        sender.tick()
        self.assertIsNone(sender.state.accepted_key)

    def test_a_malformed_backend_answer_is_never_signed(self):
        for bad in (totals(through_seq=True), totals(through_seq=1.5), totals(extra=1), totals(tz='UTC'),
                    totals(period='2026-11'), totals(checks={'paid_without_event': 0}),
                    totals(currencies=[{'currency': 'egp'}])):
            self.assertIsNotNone(st.bad_totals(bad, '2026-12'), bad)
        self.assertIsNone(st.bad_totals(totals(), '2026-12'))
        self.assertIsNone(st.bad_totals(totals(outbox_since=None, currencies=[]), '2026-12'))
        panel = FakePanel()
        source = FakeSource()
        source.get = lambda period: totals(through_seq=True)
        sender = self.sender(source, panel)
        sender.tick()
        self.assertTrue(sender.stopped)
        self.assertEqual(panel.bodies, [])

    def test_unreadable_backend_backs_off(self):
        panel = FakePanel()
        self.assertEqual(self.sender(FakeSource(ok=False), panel).tick(), 10)
        self.assertEqual(panel.bodies, [])

    def test_urls(self):
        self.assertEqual(st.totals_url('https://hooks.example.com/hooks/sales/'),
                         'https://hooks.example.com/hooks/sales-totals/')
        self.assertEqual(st.totals_url('https://h.example.com/p/hooks/sales'), 'https://h.example.com/p/hooks/sales-totals/')
        self.assertIsNone(st.totals_url('https://h.example.com/hooks/report/'))
        self.assertEqual(st.backend_url('http://django:8000/internal/sales-events/'),
                         'http://django:8000/internal/sales-totals/')

    def test_off_with_the_sales_sender(self):
        self.assertIsNone(st.totals_from_env(CFG, None, {'EDTECH_SALES_URL': 'https://h.example.com/hooks/sales/'}))
        sales = sl.sales_from_env({**CFG, 'state_dir': self.dir}, {
            'EDTECH_SALES_URL': 'https://h.example.com/hooks/sales/', 'EDTECH_REPORT_KEY': self.key})
        self.assertIsNotNone(sales)
        env = {'EDTECH_SALES_URL': 'https://h.example.com/hooks/sales/'}
        sender = st.totals_from_env({**CFG, 'state_dir': self.dir}, sales, env)
        self.assertEqual(sender.panel.url, 'https://h.example.com/hooks/sales-totals/')
        self.assertIs(sender.state, sales.state)
        self.assertIs(sender.signer, sales.signer)
        self.assertIsNone(sl.sales_from_env({**CFG, 'state_dir': self.dir}, {}))  # unset: nothing, so no totals either
