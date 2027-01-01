"""The agent's daily learning document sender (learning.py). Plain unittest like tests_sales.py: a real Ed25519 key, a fake
backend and a fake panel, no network. The shared test vector of the contract is reproduced byte for byte."""
import gzip
import hashlib
import json
import tempfile
import unittest
from datetime import datetime
from pathlib import Path
from unittest import mock

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey

from reporting_agent import agent as ag
from reporting_agent import learning as ln
from reporting_agent import learning_schema as schema
from reporting_agent import sales as sl
from reporting_agent.tests_sales import CFG, SERVER, Clock, make_key, unb64

VECTOR = json.loads((Path(__file__).resolve().parents[1] / 'core/test_vectors/learning_document/learning-v1.json').read_text())
PAYLOAD = VECTOR['payload'].encode()
# The published example key of RFC 8032 §7.1 TEST 1, as the vector says: it protects nothing.
RFC_SEED = '9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60'
HOME = 'https://panel.example'
ENV = {'EDTECH_LEARNING_SCHEMA': 'edtech-learning/1'}


def document(day='2027-01-14', revision=1, **over):
    empty = {'hours': None, 'devices': None, 'exams': [], 'questions': []}
    return {'schema': 'edtech-learning/1', 'client': 'example', 'day': day, 'revision': revision,
            'generated_at': '2027-01-15T00:10:00Z', 'tz': 'Africa/Cairo', 'measured_by': {'tracker': 'off', 'watch': 'none'},
            'truncated': [], 'state': None, 'counts': empty, 'rest': None, **over}


class FakeBackend:
    def __init__(self, *days):
        self._days, self.documents, self.settled, self.asked = list(days), {d: document(d) for d in days}, [], []
        self.fail = 0

    def days(self):
        self.asked.append('start')
        if self.fail:
            self.fail -= 1
            return None
        return list(self._days)

    def document(self, day):
        self.asked.append(day)
        found = self.documents[day]
        return None if found == 'down' else {'document': found}

    def settle(self, day, revision, outcome, **more):
        self.settled.append((day, revision, outcome, *more.values()))
        if outcome == 'conflict':
            self.documents[day] = document(day, more['highest_revision'] + 1)
        elif outcome != 'state_twice':
            self.documents[day] = None
        return True


class FakePanel:
    def __init__(self, *answers):
        self.answers, self.bodies, self.encodings = list(answers), [], []

    def post(self, body, encoding=None):
        self.bodies.append(body)
        self.encodings.append(encoding)
        return self.answers.pop(0) if self.answers else (204, {})


class VectorTests(unittest.TestCase):
    def test_the_document_is_valid_and_canonical(self):
        schema.parse(PAYLOAD)
        data = json.loads(PAYLOAD)
        self.assertEqual(schema.canonical(data), PAYLOAD)
        self.assertEqual(hashlib.sha256(PAYLOAD).hexdigest(), VECTOR['payload_sha256'])
        self.assertEqual(ln.PREFIX, VECTOR['signed_prefix'].encode())
        content = {k: v for k, v in data.items() if k not in ('revision', 'generated_at')}
        self.assertEqual(hashlib.sha256(schema.canonical(content)).hexdigest(), VECTOR['content_sha256'])

    def test_the_signer_makes_the_same_envelope(self):
        key = Ed25519PrivateKey.from_private_bytes(bytes.fromhex(RFC_SEED))
        with tempfile.NamedTemporaryFile() as f:
            f.write(key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.OpenSSH, serialization.NoEncryption()))
            f.flush()
            signer = sl.Signer(f.name)
        self.assertEqual((signer.public.hex(), signer.fingerprint), (VECTOR['public_hex'], VECTOR['signed_by']))
        envelope = json.loads(signer.envelope(PAYLOAD, with_public=True, prefix=ln.PREFIX))
        self.assertEqual(envelope['sig'], VECTOR['sig'])
        self.assertEqual({**VECTOR['envelope'], 'public': VECTOR['public']}, envelope)


class SenderTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = tmp.name
        self.signer = sl.Signer(make_key(self.dir))
        self.clock = Clock()
        self.clock.t = datetime(2027, 1, 15, 0, 30, tzinfo=ln.TZ).timestamp()

    def sender(self, backend, panel):
        return ln.LearningSender(server=SERVER, signer=self.signer, backend=backend, panel=panel, clock=self.clock,
                                 key_state=sl.SalesState(self.dir), state=ln.LearningState(self.dir))

    def opened(self, body):
        """What the panel does with the body: unpack, check the signature, read the document."""
        envelope = json.loads(gzip.decompress(body))
        payload = unb64(envelope['payload'])
        Ed25519PublicKey.from_public_bytes(self.signer.public).verify(unb64(envelope['sig']), b'edtech-learning/1\n' + payload)
        schema.parse(payload)
        return json.loads(payload), envelope

    def run_night(self, sender, ticks=300):
        """Ticks until the night is over, the clock moving as the sender asks. Returns the seconds it took."""
        began = self.clock.t
        for _ in range(ticks):
            wait = sender.tick()
            if sender.state.done == sender.night:
                return self.clock.t - began
            self.clock.t += wait
        self.fail('the night does not end')

    def test_a_night(self):
        backend, panel = FakeBackend('2027-01-12', '2027-01-13', '2027-01-14'), FakePanel()
        backend.documents['2027-01-13'] = None   # nothing new
        sender = self.sender(backend, panel)
        self.run_night(sender)
        sent = [self.opened(body) for body in panel.bodies]
        self.assertEqual([d['day'] for d, _e in sent], ['2027-01-12', '2027-01-14'])
        self.assertEqual({d['server'] for d, _e in sent}, {SERVER})
        self.assertEqual(panel.encodings, ['gzip'] * 2)
        self.assertEqual(['public' in e for _d, e in sent], [True, False])   # the key only until it is accepted
        self.assertEqual(backend.settled, [('2027-01-12', 1, 'kept'), ('2027-01-14', 1, 'kept')])
        asked = len(backend.asked)
        for _ in range(3):   # nothing more this night, also after a restart
            self.assertEqual(sender.tick(), ln.IDLE_MAX_S)
            self.assertEqual(self.sender(backend, panel).tick(), ln.IDLE_MAX_S)
        self.assertEqual(len(backend.asked), asked)
        self.clock.t += 86400
        sender.tick()
        self.assertEqual(backend.asked[asked], 'start')

    def test_not_before_twenty_past_midnight(self):
        self.clock.t = datetime(2027, 1, 15, 0, 19, tzinfo=ln.TZ).timestamp()
        backend = FakeBackend('2027-01-14')
        self.assertEqual(self.sender(backend, FakePanel()).tick(), ln.IDLE_MAX_S)
        self.assertEqual(backend.asked, [])

    def test_the_night_is_the_cairo_date(self):
        self.clock.t = datetime(2027, 1, 15, 0, 20, tzinfo=ln.TZ).timestamp()
        self.sender(FakeBackend(), FakePanel()).tick()
        self.assertEqual(ln.LearningState(self.dir).done, '2027-01-15')

    def test_conflict_goes_again_at_once_above_the_highest(self):
        backend, panel = FakeBackend('2027-01-14'), FakePanel((409, {'code': 'conflict', 'highest_revision': 7}))
        self.sender(backend, panel).tick()
        self.assertEqual([self.opened(b)[0]['revision'] for b in panel.bodies], [1, 8])
        self.assertEqual(backend.settled, [('2027-01-14', 1, 'conflict', 7), ('2027-01-14', 8, 'kept')])

    def test_state_twice_goes_again_at_once(self):
        backend, panel = FakeBackend('2027-01-14'), FakePanel((422, {'code': 'state_twice'}))
        self.sender(backend, panel).tick()
        self.assertEqual([s[2] for s in backend.settled], ['state_twice', 'kept'])

    def test_a_day_that_never_settles_is_left(self):
        backend = FakeBackend('2027-01-14')
        panel = FakePanel(*[(409, {'code': 'conflict', 'highest_revision': n}) for n in range(1, 50)])
        with self.assertLogs('reporting_agent.learning', 'ERROR'):
            self.run_night(self.sender(backend, panel))
        self.assertEqual(len(panel.bodies), ln.SENDS_PER_DAY)

    def test_off_on_the_panel_stops_the_night(self):
        for answer in ((410, {'code': 'learning_disabled'}), (410, {'code': 'client_off'}), (404, {})):
            with self.subTest(answer=answer):
                self.clock.t += 86400
                backend, panel = FakeBackend('2027-01-13', '2027-01-14'), FakePanel(answer)
                self.run_night(self.sender(backend, panel))
                self.assertEqual((len(panel.bodies), backend.settled), (1, []))

    def test_refused_content_is_not_repeated(self):
        for answer, code in (((422, {'code': 'day_too_old'}), 'day_too_old'), ((422, {'code': 'small_count'}), 'small_count'),
                             ((422, {'code': 'too_many_revisions'}), 'too_many_revisions'), ((413, {}), 'too_large')):
            with self.subTest(code=code), self.assertLogs('reporting_agent.learning', 'ERROR'):
                self.clock.t += 86400
                backend, panel = FakeBackend('2027-01-13', '2027-01-14'), FakePanel(answer)
                self.run_night(self.sender(backend, panel))
                self.assertEqual(backend.settled, [('2027-01-13', 1, 'refused', code), ('2027-01-14', 1, 'kept')])
                self.assertEqual(len(panel.bodies), 2)

    def test_the_clock_codes_leave_the_day_for_the_next_night(self):
        for code in ('future_time', 'day_not_closed'):
            with self.subTest(code=code):
                self.clock.t += 86400
                backend, panel = FakeBackend('2027-01-13', '2027-01-14'), FakePanel((422, {'code': code}))
                self.run_night(self.sender(backend, panel))
                self.assertEqual(backend.settled, [('2027-01-14', 1, 'kept')])

    def test_a_fault_in_the_set_up_stops_the_night(self):
        answers = [(422, {'code': c}) for c in sorted(ln.SET_UP)] + [
            (422, {}), (400, {}), (411, {'code': 'length_required'}), (415, {'code': 'content_type'}), (302, {}), (409, {}), (200, {})]
        for answer in answers:
            with self.subTest(answer=answer), self.assertLogs('reporting_agent.learning', 'ERROR'):
                self.clock.t += 86400
                backend, panel = FakeBackend('2027-01-13', '2027-01-14'), FakePanel(answer)
                self.run_night(self.sender(backend, panel))
                self.assertEqual((len(panel.bodies), backend.settled), (1, []))

    def test_back_off_then_delivered(self):
        for answer in ((429, {'code': 'too_many'}), (429, {'code': 'busy'}), (503, {}), (None, {})):
            with self.subTest(answer=answer):
                self.clock.t += 86400
                backend, panel = FakeBackend('2027-01-14'), FakePanel(answer, answer)
                took = self.run_night(self.sender(backend, panel))
                self.assertEqual((len(panel.bodies), backend.settled), (3, [('2027-01-14', 1, 'kept')]))
                self.assertGreaterEqual(took, sum(ln.WAITS_S[:2]))

    def test_the_tries_of_a_night_are_bounded(self):
        for answer in ((503, {}), (429, {'code': 'blocked'}), (401, {}), (403, {'code': 'wrong_source'})):
            with self.subTest(answer=answer):
                self.clock.t = datetime(2027, 1, 15, 0, 30, tzinfo=ln.TZ).timestamp() + 86400 * (self.clock.t % 7 + 1)
                backend, panel = FakeBackend('2027-01-13', '2027-01-14'), FakePanel(*[answer] * 100)
                sender = self.sender(backend, panel)
                sender.state.done = None
                self.run_night(sender)
                self.assertEqual((len(panel.bodies), backend.settled), (ln.TRIES + 1, []))

    def test_key_codes(self):
        for code in sorted(ln.KEY_UNKNOWN | ln.KEY_REFUSED):
            with self.subTest(code=code):
                self.clock.t += 86400
                backend, panel = FakeBackend('2027-01-14'), FakePanel((422, {'code': code}))
                sender = self.sender(backend, panel)
                sender.key_state.accepted_key = self.signer.fingerprint
                self.assertEqual(sender.tick(), ln.IDLE_MAX_S)
                self.assertEqual(sender.not_before, self.clock.t + 3600)
                self.run_night(sender)
                self.assertEqual(['public' in self.opened(b)[1] for b in panel.bodies], [False, code in ln.KEY_UNKNOWN])

    def test_a_document_that_breaks_the_rules_is_never_signed(self):
        small = document()
        small['measured_by'] = {'tracker': 'on', 'watch': 'none'}
        small['counts'] = {**small['counts'], 'hours': [3] + [0] * 23, 'devices': dict.fromkeys(('phone', 'tablet', 'computer', 'unknown'), 0)}
        named = document(client='A Name')
        for bad in (small, named, {**document(), 'phone': '010'}):
            self.clock.t += 86400
            backend, panel = FakeBackend('2027-01-14'), FakePanel()
            backend.documents['2027-01-14'] = bad
            with mock.patch.object(self.signer, 'envelope') as sign, self.assertLogs('reporting_agent.learning', 'ERROR'):
                self.run_night(self.sender(backend, panel))
            sign.assert_not_called()
            self.assertEqual(panel.bodies, [])
            self.assertEqual(backend.settled[0][:3], ('2027-01-14', 1, 'refused'))

    def test_a_body_over_the_limit_is_not_sent(self):
        backend, panel = FakeBackend('2027-01-14'), FakePanel()
        with mock.patch.object(ln, 'MAX_SENT', 50), self.assertLogs('reporting_agent.learning', 'ERROR'):
            self.run_night(self.sender(backend, panel))
        self.assertEqual((panel.bodies, backend.settled), ([], [('2027-01-14', 1, 'refused', 'too_large')]))

    def test_a_day_that_cannot_be_counted_does_not_hold_the_others(self):
        backend, panel = FakeBackend('2027-01-13', '2027-01-14'), FakePanel()
        backend.documents['2027-01-13'] = 'down'
        self.run_night(self.sender(backend, panel))
        self.assertEqual(backend.settled, [('2027-01-14', 1, 'kept')])
        self.assertLessEqual(backend.asked.count('2027-01-13'), ln.TRIES + 1)

    def test_a_backend_that_is_away(self):
        backend, panel = FakeBackend('2027-01-14'), FakePanel()
        backend.fail = 2
        self.run_night(self.sender(backend, panel))
        self.assertEqual(len(panel.bodies), 1)

    def test_nothing_secret_in_the_log(self):
        backend, panel = FakeBackend('2027-01-12', '2027-01-13', '2027-01-14'), FakePanel(
            (503, {}), (422, {'code': '<b>A text</b>'}))
        with self.assertLogs('reporting_agent.learning', 'DEBUG') as logs:
            self.run_night(self.sender(backend, panel))
        text = '\n'.join(logs.output)
        envelope = json.loads(gzip.decompress(panel.bodies[0]))
        for word in (envelope['payload'][:30], envelope['sig'], CFG['token'], CFG['stats_secret'], 'A text', 'hours'):
            self.assertNotIn(word, text)

    def test_a_tick_that_breaks_does_not_stop_the_thread(self):
        class Stop(Exception):
            pass
        sender = self.sender(FakeBackend(), FakePanel())
        with mock.patch.object(sender, 'tick', side_effect=RuntimeError('a value')), \
                self.assertLogs('reporting_agent.learning', 'ERROR') as logs, self.assertRaises(Stop):
            sender.run(sleep=mock.Mock(side_effect=[None, Stop]))
        self.assertEqual(len(logs.output), 2)
        self.assertNotIn('a value', str(logs.output))


class SwitchTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.env = {**ENV, 'EDTECH_REPORT_KEY': make_key(tmp.name)}
        self.cfg = {**CFG, 'state_dir': tmp.name, 'report_url': HOME + '/hooks/report/', 'stats_url': 'http://django:8000/internal/stats/'}

    def test_off_unless_the_server_is_told(self):
        for value in (None, ''):
            env = {k: v for k, v in {**self.env, 'EDTECH_LEARNING_SCHEMA': value}.items() if v is not None}
            self.assertIsNone(ln.learning_from_env(self.cfg, None, env))

    def test_another_version_is_off_and_said_once(self):
        with self.assertLogs('reporting_agent.learning', 'WARNING') as logs:
            self.assertIsNone(ln.learning_from_env(self.cfg, None, {**self.env, 'EDTECH_LEARNING_SCHEMA': 'edtech-learning/2'}))
        self.assertIn('EDTECH_LEARNING_SCHEMA', logs.output[0])

    def test_on(self):
        sender = ln.learning_from_env(self.cfg, None, self.env)
        self.assertEqual(sender.panel.url, HOME + '/hooks/learning/')
        self.assertEqual(sender.backend._outbox.url, 'http://django:8000/internal/learning/')
        self.assertEqual(sender.backend._outbox.timeout, ln.COUNT_TIMEOUT_S)

    def test_the_key_and_its_state_are_shared_with_the_sales_sender(self):
        sales = mock.Mock()
        sender = ln.learning_from_env(self.cfg, sales, self.env)
        self.assertIs(sender.signer, sales.signer)
        self.assertIs(sender.key_state, sales.state)

    def test_not_configured(self):
        for cfg, env in (({**self.cfg, 'report_url': 'https://panel.example/other/'}, self.env),
                         ({**self.cfg, 'report_url': 'http://panel.example/hooks/report/'}, self.env),
                         (self.cfg, {**self.env, 'EDTECH_REPORT_KEY': '/nowhere'})):
            with self.assertLogs('reporting_agent.learning', 'WARNING'):
                self.assertIsNone(ln.learning_from_env(cfg, None, env))

    def main_threads(self, env):
        with mock.patch.object(ag, 'config_from_env', return_value=(self.cfg, [])), mock.patch.object(ag, 'Agent'), \
                mock.patch.dict('os.environ', env, clear=True), mock.patch.object(ag.threading, 'Thread') as thread:
            ag.main()
        return [call.kwargs['name'] for call in thread.call_args_list]

    def test_the_agent_starts_it_only_when_told(self):
        self.assertEqual(self.main_threads({}), [])
        self.assertEqual(self.main_threads(self.env), ['learning'])


class BackendTests(unittest.TestCase):
    def test_what_it_asks_and_what_it_takes(self):
        backend = ln.Backend('http://django:8000/internal/learning/', 's', 'localhost')
        with mock.patch.object(backend._outbox, '_request') as request:
            request.return_value = {'days': ['2027-01-14']}
            self.assertEqual(backend.days(), ['2027-01-14'])
            request.assert_called_with('http://django:8000/internal/learning/', b'{"step": "start"}')
            request.return_value = {'document': None}
            self.assertEqual(backend.document('2027-01-14'), {'document': None})
            request.return_value = {}
            self.assertTrue(backend.settle('2027-01-14', 1, 'kept'))
            self.assertIsNone(backend.document('2027-01-14'))
            self.assertIsNone(backend.days())
            request.return_value = None
            self.assertIsNone(backend.days())
            self.assertFalse(backend.settle('2027-01-14', 1, 'kept'))

