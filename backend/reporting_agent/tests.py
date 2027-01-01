"""The reporting agent (A3). Plain unittest (no database): a fake /proc tree, a fake checker snapshot, a fixture
shaped like GET /internal/stats/, a fake sender and a fake clock."""
import hashlib
import json
import tempfile
import time
import unittest
from pathlib import Path

from reporting_agent import agent as ag
from reporting_agent import report_schema as rs
from reporting_agent.hostinfo import HostSampler

HERE = Path(__file__).resolve().parent
VENDORED_SHA256 = {  # VENDORED.md: control-plane a04eb33
    'report_schema.py': 'a109e5f4389552ed57d033be055a8ec88b7c743b9cd611cee0ed8eb2f5f54121',
    'schema/report-v1.json': '6a3da8c69ed28e01512b25ae9e4bd79e184f1e8489e87ca5fec22a8f7c46e1c3',
    'schema/report-v2.json': 'cabc4500d5eab0059af26ead85a1ccdd600a13004fa7ec405e0569028b003031',
    'schema/report-v3.json': 'ca95ffe61ad0cf61fa6714962d223e02cfa3c10d3d1186ec32b0a7b4558de5fb',
    'schema/report-v4.json': 'bf7539b2478e61c3d10730cc57d7990f0e9be3317e200ccce0143bad5ca782c0',
    # control-plane a39927dc, with other import lines
    'learning_base.py': 'bdb8a942cfbf8544f496a3be68ce4d33252e11feb812e20906c96bbe7a0fc77f',
    'learning_schema.py': '2d325fc5a61586d351ff2d4a1547548ae5a6f9a25ade67c969375af4d752a5db',
}
SERVER = '00000000-0000-4000-8000-000000000001'
TOKEN = 'abcdefghijkl.' + 'A' * 43
SECRET = 's' * 40
T0 = 1_800_000_000.0  # 2027-01-15


def stamp(ts):
    return ag.utc_stamp(ts)


def snapshot(taken=T0, ports=(22, 80, 443)):
    return {
        'schema': 'edtech-checker/1', 'taken_at': stamp(taken),
        'containers': [
            {'name': 'django', 'image': 'registry.example/edtech-backend:v1.4.0', 'image_id': 'sha256:' + '1' * 64,
             'digest': 'sha256:' + '9' * 64, 'state': 'running', 'health': 'healthy',
             'started_at': '2027-01-10T08:00:00Z', 'restarts': 2, 'restarts_24h': 0, 'cpu_pct': 12.5,
             'mem_used': 512 * 2**20, 'mem_limit': 2**31},
            {'name': 'pgdb', 'image': None, 'image_id': None, 'digest': None, 'state': 'exited', 'health': None,
             'started_at': None, 'restarts': 0, 'restarts_24h': None, 'cpu_pct': None, 'mem_used': None,
             'mem_limit': None},
            {'name': 'broken', 'image': 'x', 'image_id': None, 'digest': None, 'state': None, 'health': None,
             'started_at': None, 'restarts': 0, 'restarts_24h': 0, 'cpu_pct': None, 'mem_used': None,
             'mem_limit': None},
        ],
        'docker': {'images': 4_295_000_000, 'volumes': 10_740_000_000, 'build_cache': 0},
        'security': {'ssh_auth_failures_1h': 14, 'fail2ban_banned': 3, 'ufw_active': True,
                     'public_ports': list(ports) if ports is not None else None, 'updates': 5,
                     'security_updates': 1, 'reboot_required': False},
        'backups': [{'kind': 'nightly', 'stamp': '2027-01-15T02:00:00Z', 'ok': True, 'size': 734003200,
                     'dump_entries': 212}],
        'unavailable': [],
    }


STATS = {
    'schema': 'edtech-internal-stats/1', 'generated_at': '2027-01-15T08:00:00Z',
    'app': {'minute_start': '2027-01-15T07:59:00Z', 'rpm': 240, 'p50_ms': 35.0, 'p95_ms': 180.0, 'p99_ms': 420.0,
            'mean_ms': 52.0, 'http_4xx': 6, 'http_5xx': 0, 'exceptions': 0, 'active_sessions': 87,
            'routes': [{'route': 'GET /api/courses/<int:pk>/', 'requests': 900, 'p95_ms': 210.0, 'mean_ms': 60.0,
                        'max_ms': 900.0, 'http_4xx': 2, 'http_5xx': 0},
                       {'route': 'GET /api/students/Name With Spaces/', 'requests': 1, 'p95_ms': 1.0,
                        'mean_ms': 1.0, 'max_ms': 1.0, 'http_4xx': 0, 'http_5xx': 0}],
            'errors': [{'route': 'POST /api/x/', 'status': 500, 'exception': 'IntegrityError', 'count': 1}]},
    'database': {'connected': True, 'select1_ms': 1.2, 'connections_max': 100, 'connections_used': 12, 'active': 2,
                 'idle': 10, 'idle_in_tx': 0, 'long_queries': 0, 'cache_hit_pct': 99.6, 'deadlocks_24h': None,
                 'size': 5368709120, 'oldest_tx_s': 3, 'locks_waiting': 0, 'unapplied_migrations': 0,
                 'backup_role_dedicated': True, 'backup_session_s': 40, 'backup_overdue': False},
    'jobs': {'queues': [{'name': 'celery', 'length': 0}], 'tasks_failed_1h': 0, 'redis_connected': True,
             'redis_mem': 52428800},
    'business': {'day': '2027-01-15', 'students_total': 1200, 'active_7d': 640, 'active_30d': 980,
                 'registrations_day': 7, 'orders': [{'currency': 'EGP', 'count': 3, 'amount': 147.0}],
                 'watch_hours_day': 310.5, 'exam_attempts_day': 85, 'interactive_answers_day': 1900,
                 'daily_actions': 12000},
    'ui': {'student_v2': True, 'staff_v2': False},
    'unavailable': [],
}


def fake_proc(root, *, cpu=(100, 0, 100, 700, 100, 0, 0, 0), disk=(1000, 2000, 500), net=(10_000, 20_000, 1, 2)):
    proc, sys_ = root / 'proc', root / 'sys'
    (proc / '1' / 'net').mkdir(parents=True, exist_ok=True)
    (proc / 'sys' / 'kernel').mkdir(parents=True, exist_ok=True)
    (sys_ / 'block' / 'sda').mkdir(parents=True, exist_ok=True)
    (proc / 'stat').write_text('cpu  ' + ' '.join(map(str, cpu)) + ' 0 0\ncpu0 1 2 3 4\ncpu1 1 2 3 4\nintr 1\n')
    (proc / 'loadavg').write_text('0.40 0.30 0.20 1/123 4567\n')
    (proc / 'meminfo').write_text('MemTotal:  8000 kB\nMemFree: 1000 kB\nMemAvailable:  6000 kB\n'
                                  'SwapTotal: 1000 kB\nSwapFree: 1000 kB\n')
    (proc / 'uptime').write_text('864000.55 100.0\n')
    (proc / 'sys' / 'kernel' / 'osrelease').write_text('6.8.0-45-generic\n')
    r, w, io = disk
    (proc / 'diskstats').write_text(
        f'   8       0 sda 10 0 {r} 0 10 0 {w} 0 0 {io} 0\n'
        f'   8       1 sda1 10 0 99999 0 10 0 99999 0 0 99999 0\n'
        f'   7       0 loop0 10 0 99999 0 10 0 99999 0 0 99999 0\n')
    rx, tx, err, drop = net
    (proc / '1' / 'net' / 'dev').write_text(
        'Inter-|   Receive\n face |bytes\n'
        f'    lo: 999999 0 0 0 0 0 0 0 999999 0 0 0 0 0 0 0\n'
        f'  eth0: {rx} 10 {err} {drop} 0 0 0 0 {tx} 10 0 0 0 0 0 0\n'
        f'docker0: 555555 0 0 0 0 0 0 0 555555 0 0 0 0 0 0 0\n')
    (root / 'os-release').write_text('NAME="Ubuntu"\nPRETTY_NAME="Ubuntu 24.04.1 LTS"\n')
    return proc, sys_


class Clock:
    def __init__(self, t=T0):
        self.t = t

    def __call__(self):
        return self.t


class FakeSender:
    def __init__(self):
        self.answers = []  # statuses to return, in order; then 204
        self.bodies = []

    def post(self, body):
        self.bodies.append(json.loads(body))
        status = self.answers.pop(0) if self.answers else 204
        return status, ('bad_number' if status == 422 else None)


class VendoredSchemaTests(unittest.TestCase):
    def test_copies_are_unchanged(self):
        for name, digest in VENDORED_SHA256.items():
            self.assertEqual(hashlib.sha256((HERE / name).read_bytes()).hexdigest(), digest, name)

    def test_shared_vectors_are_valid(self):
        for name in ('report-v1.json', 'report-v2.json', 'report-v3.json', 'report-v4.json'):
            with self.subTest(name=name):
                rs.parse((HERE / 'schema' / name).read_bytes())

    def test_the_agent_sends_v2_until_the_server_is_told_otherwise(self):
        self.assertEqual((rs.SCHEMA, ag.DEFAULT_SCHEMA), ('edtech-report/4', 'edtech-report/2'))


class HostSamplerTests(unittest.TestCase):
    def test_two_samples_give_rates(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            proc, sys_ = fake_proc(root)
            mono = Clock(100.0)
            s = HostSampler(str(proc), str(sys_), d, str(root / 'os-release'), clock=mono)
            first = s.sample()
            self.assertIsNone(first['cpu_pct'])
            self.assertEqual((first['cores'], first['load1'], first['uptime_s']), (2, 0.4, 864000))
            self.assertEqual((first['mem_total'], first['mem_used'], first['swap_used']), (8_192_000, 2_048_000, 0))
            self.assertEqual((first['os'], first['kernel']), ('Ubuntu 24.04.1 LTS', '6.8.0-45-generic'))
            self.assertEqual(first['mounts'][0]['path'], '/')
            fake_proc(root, cpu=(200, 0, 200, 1300, 300, 0, 0, 0), disk=(3000, 6000, 30_500),
                      net=(70_000, 140_000, 3, 2))
            mono.t = 160.0
            second = s.sample()
            # busy 200 of 1000 jiffies; idle+iowait 800 of 1000
            self.assertEqual(second['cpu_pct'], 20.0)
            self.assertEqual(second['disk_busy_pct'], 50.0)                       # 30 s of I/O in 60 s
            self.assertEqual((second['disk_read_bps'], second['disk_write_bps']), (17066, 34133))  # sda only
            self.assertEqual((second['net_rx_bps'], second['net_tx_bps']), (1000, 2000))          # eth0 only
            self.assertEqual((second['net_errors'], second['net_drops']), (2, 0))

    def test_unreadable_proc_is_null_never_an_error(self):
        s = HostSampler('/nonexistent/proc', '/nonexistent/sys', '/nonexistent', '/nonexistent/os')
        out = s.sample()
        self.assertEqual((out['cpu_pct'], out['mem_total'], out['mounts'], out['os']), (None, None, [], 'unknown'))


class BuildReportTests(unittest.TestCase):
    def build(self, **kw):
        args = dict(server=SERVER, stream='s' * 32, seq=1, captured=T0,
                    host=HostSampler('/nonexistent', '/nonexistent', '/nonexistent', '/nonexistent').sample(),
                    snapshot=snapshot(), stats=STATS, version='v1.4.0')
        args.update(kw)
        return ag.build_report(**args)

    def test_every_version_is_accepted_by_its_own_schema(self):
        for schema in rs.SPECS:
            for stats in (STATS, None, {}):
                with self.subTest(schema=schema, stats=bool(stats)):
                    report = self.build(schema=schema, stats=stats)
                    self.assertEqual(rs.parse(ag.to_wire(report, now=T0, captured=T0, late=False))['schema'], schema)

    def test_v2_by_default_with_nothing_newer_in_it(self):
        report = self.build()
        self.assertEqual(report['schema'], 'edtech-report/2')
        self.assertNotIn('ui', report['release'])
        self.assertNotIn('paying_students', report['business'])

    def test_orders_that_were_not_counted_are_unknown_in_v4_and_an_empty_list_before(self):
        stats = dict(STATS, business={k: v for k, v in STATS['business'].items() if k != 'orders'})
        self.assertIsNone(self.build(stats=stats, schema=rs.SCHEMA)['business']['orders'])
        self.assertEqual(self.build(stats=stats)['business']['orders'], [])

    def test_full_report_is_accepted_by_the_panel_schema(self):
        report = self.build()
        body = ag.to_wire(report, now=T0, captured=T0, late=False)
        rs.parse(body)
        # edtech-report/2 (QUESTIONS §20): the backup-session values are sent as the platform computes them
        self.assertEqual((report['database']['backup_role_dedicated'], report['database']['backup_session_s'],
                          report['database']['backup_overdue']), (True, 40, False))
        self.assertEqual([c['name'] for c in report['containers']], ['django', 'pgdb'])  # no state: left out
        pgdb = report['containers'][1]
        self.assertEqual((pgdb['image'], pgdb['digest'], pgdb['health']), ('unknown', '', 'none'))
        self.assertEqual([r['route'] for r in report['app']['routes']], ['GET /api/courses/<int:pk>/'])
        self.assertIsNone(report['app']['timeouts'])  # not measured yet: null, never 0
        self.assertEqual(report['release']['images'],
                         [{'name': 'registry.example/edtech-backend:v1.4.0', 'digest': 'sha256:' + '9' * 64}])
        self.assertNotIn('updates', report['security'])
        self.assertEqual(report['host']['reboot_required'], False)

    def test_without_any_source_the_report_is_valid(self):
        report = self.build(snapshot=None, stats=None, version=None)
        self.assertIsNone(report['security']['public_ports'])
        self.assertEqual(report['containers'], [])
        self.assertIsNone(report['database']['connected'])
        rs.parse(ag.to_wire(report, now=T0, captured=T0, late=False))  # /2 accepts the unknown (null) ports

    def test_business_detail(self):
        """edtech-report/4: the detailed figures go through; what was not measured stays null, never [] or 0."""
        b = self.build(schema=rs.SCHEMA)['business']   # a backend from before the figures
        self.assertEqual([b[k] for k in ('courses', 'orders_by', 'speaking', 'paying_students')], [None] * 4)
        detail = {
            'active_1d': 3, 'paying_students': 2, 'courses_published': 4, 'enrollments_total': 9, 'enrollments_day': 1,
            'lectures_watched_day': 5, 'lecture_completions_day': 2, 'exam_submissions_day': 1,
            'courses': [{'id': 12, 'title': None, 'enrolled': 9}],
            'orders_by': [{'gateway': 'instapay', 'status': 'paid', 'currency': 'EGP', 'count': 1, 'amount': 100.0}],
            'speaking': {'students_day': 1, 'students_30d': 2, 'students_month': 2, 'students_total': 3, 'attempts_day': 4,
                         'minutes_day': 1.5, 'refused_no_minutes_day': 0, 'refused_service_day': None, 'score_avg_day': 71.4}}
        full = dict(STATS['business'], **detail)
        self.assertEqual({k: v for k, v in ag.conform(rs.REPORT.fields['business'], full, ('business',)).items() if k in detail}, detail)
        self.assertEqual(ag.conform(rs.REPORT.fields['business'], dict(full, courses=[]), ('business',))['courses'], [])

    def test_the_days_totals_are_unknown_on_a_server_that_sends_the_learning_document(self):
        """25 attempts less the 21 of the other exams would say 4, which that document withholds: no size is safe."""
        totals = ('registrations_day', 'exam_attempts_day', 'exam_submissions_day')
        for schema in rs.SPECS:
            for number in (0, 4, 85):
                with self.subTest(schema=schema, number=number):
                    stats = dict(STATS, business=dict(STATS['business'], **dict.fromkeys(totals, number)))
                    off, on = self.build(schema=schema, stats=stats), self.build(schema=schema, stats=stats, learning=True)
                    shown = [k for k in totals if k in off['business']]
                    self.assertEqual({off['business'][k] for k in shown}, {number})
                    self.assertEqual({on['business'][k] for k in shown}, {None})
                    self.assertEqual({k: v for k, v in on['business'].items() if k not in totals},
                                     {k: v for k, v in off['business'].items() if k not in totals})
                    rs.parse(ag.to_wire(on, now=T0, captured=T0, late=False))

    def test_a_refused_value_is_logged_once_by_its_key_only(self):
        ag._dropped.clear()
        spec = rs.REPORT.fields['business']
        with self.assertLogs('reporting_agent', 'WARNING') as logs:
            for _ in range(2):
                self.assertIsNone(ag.conform(spec, {'paying_students': 'secret-7'}, ('business',))['paying_students'])
        self.assertEqual(len(logs.output), 1)
        self.assertIn('key=business.paying_students', logs.output[0])
        self.assertNotIn('secret-7', logs.output[0])

    def test_the_screens_are_sent_and_unknown_is_null(self):
        """Since edtech-report/3: which screens the server shows; null when the backend did not say (never a guess)."""
        self.assertEqual(self.build(schema=rs.SCHEMA_V3)['release']['ui'], {'student_v2': True, 'staff_v2': False})

    def test_the_screens_are_two_real_booleans_or_unknown(self):
        self.assertEqual(ag._ui(STATS), {'student_v2': True, 'staff_v2': False})
        self.assertEqual(ag._ui({'ui': {'student_v2': True, 'staff_v2': True, 'x': 1}}), {'student_v2': True, 'staff_v2': True})
        for bad in ({}, {'ui': None}, {'ui': {}}, {'ui': {'student_v2': True}}, {'ui': {'student_v2': 1, 'staff_v2': True}}):
            self.assertIsNone(ag._ui(bad), bad)

    def test_unknown_ports_are_null_not_empty(self):
        report = self.build(snapshot=snapshot(ports=None))
        self.assertIsNone(report['security']['public_ports'])
        # edtech-report/2 accepts the null (unknown): it never clears or raises the port alert (QUESTIONS §20)
        self.assertIsNone(ag.problem(ag.to_wire(report, now=T0, captured=T0, late=False)))
        self.assertIsNone(rs.parse(ag.to_wire(report, now=T0, captured=T0, late=False))['security']['public_ports'])

    def test_backup_values_unknown_are_null(self):
        stats = dict(STATS, database={k: v for k, v in STATS['database'].items() if not k.startswith('backup_')})
        report = self.build(stats=stats)
        db = report['database']
        self.assertEqual((db['backup_role_dedicated'], db['backup_session_s'], db['backup_overdue']), (None, None, None))
        rs.parse(ag.to_wire(report, now=T0, captured=T0, late=False))

    def test_stale_snapshot_is_ignored(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / 'snapshot.json'
            path.write_text(json.dumps(snapshot(taken=T0 - 16 * 60)))
            self.assertIsNone(ag.read_snapshot(str(path), T0))
            path.write_text(json.dumps(snapshot(taken=T0 - 60)))
            self.assertIsNotNone(ag.read_snapshot(str(path), T0))

    def test_oversized_body_is_trimmed_to_fit(self):
        stats = json.loads(json.dumps(STATS))
        route = stats['app']['routes'][0]
        stats['app']['routes'] = [dict(route, route=f'GET /api/{"x" * 100}/{i}/') for i in range(50)]
        stats['app']['errors'] = [{'route': f'GET /api/{"y" * 100}/{i}/', 'status': 500,
                                   'exception': 'E' * 80, 'count': 1} for i in range(50)]
        report = self.build(stats=stats)
        body = ag.to_wire(report, now=T0, captured=T0, late=False)
        self.assertLessEqual(len(body), rs.MAX_BYTES)
        rs.parse(body)


class AgentCycleTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        d = Path(self.tmp.name)
        (d / 'snapshot.json').write_text(json.dumps(snapshot()))
        self.cfg = {'report_url': 'https://hooks.example/hooks/report/', 'token': TOKEN, 'server': SERVER,
                    'stats_url': 'http://django:8000/internal/stats/', 'stats_secret': SECRET,
                    'stats_host': 'api.example.com', 'snapshot': str(d / 'snapshot.json'), 'rootfs': str(d),
                    'proc': '/nonexistent', 'sys': '/nonexistent', 'os_release': '/nonexistent',
                    'state_dir': str(d), 'version': 'v1.4.0', 'schema': ag.DEFAULT_SCHEMA}
        self.clock, self.sender = Clock(), FakeSender()

    def tearDown(self):
        self.tmp.cleanup()

    def agent(self):
        return ag.Agent(self.cfg, sender=self.sender, clock=self.clock, stats_reader=lambda *a: STATS)

    def tick(self, a, seconds=60):
        a.cycle()
        self.clock.t += seconds

    def test_live_reports_count_up_and_are_valid(self):
        a = self.agent()
        self.tick(a)
        self.tick(a)
        self.assertEqual([b['seq'] for b in self.sender.bodies], [1, 2])
        self.assertEqual({b['stream'] for b in self.sender.bodies}, {a.state.stream})
        self.assertTrue(all(not b['late'] and b['age_s'] == 0 for b in self.sender.bodies))
        for b in self.sender.bodies:
            rs.parse(json.dumps(b).encode())

    def test_outage_spools_then_sends_oldest_first_marked_late(self):
        a = self.agent()
        self.sender.answers = [None, None, 503]  # three cycles: unreachable, unreachable, panel error
        for _ in range(3):
            self.tick(a)
        self.assertEqual(len(a.state.spool), 3)
        self.sender.bodies.clear()
        self.tick(a)  # back
        self.assertEqual([(b['seq'], b['late'], b['age_s']) for b in self.sender.bodies],
                         [(1, True, 180), (2, True, 120), (3, True, 60), (4, False, 0)])
        self.assertEqual(a.state.spool, [])

    def test_late_reports_are_capped_and_the_live_one_waits_its_turn(self):
        a = self.agent()
        self.sender.answers = [None] * 12
        for _ in range(12):
            self.tick(a, 1)
        self.sender.bodies.clear()
        self.tick(a, 1)
        seqs = [b['seq'] for b in self.sender.bodies]
        self.assertEqual(seqs, list(range(1, 11)))  # 10 late, then the rest (live 13 too) waits
        self.tick(a, 1)
        self.assertEqual([b['seq'] for b in self.sender.bodies][10:], [11, 12, 13, 14])
        self.assertEqual(self.sender.bodies[-1]['late'], False)

    def test_spool_is_capped_and_too_old_is_dropped(self):
        a = self.agent()
        self.sender.answers = [None] * 70
        for _ in range(70):
            self.tick(a, 1)
        self.assertEqual(len(a.state.spool), ag.SPOOL_MAX)
        self.assertEqual(a.state.spool[0]['report']['seq'], 11)
        self.clock.t += 2 * 3600
        self.sender.bodies.clear()
        self.tick(a)
        self.assertEqual([b['seq'] for b in self.sender.bodies], [71])  # all spooled were over an hour old

    def test_refused_report_is_dropped_not_retried(self):
        a = self.agent()
        self.sender.answers = [422]
        self.tick(a)
        self.tick(a)
        self.assertEqual([b['seq'] for b in self.sender.bodies], [1, 2])
        self.assertEqual(a.state.spool, [])

    def test_state_survives_a_restart_and_a_broken_state_starts_a_new_stream(self):
        a = self.agent()
        self.tick(a)
        b = self.agent()
        self.assertEqual((b.state.stream, b.state.seq), (a.state.stream, 1))
        (Path(self.cfg['state_dir']) / 'state.json').write_text('{broken')
        c = self.agent()
        self.assertNotEqual(c.state.stream, a.state.stream)
        self.assertEqual(c.state.seq, 0)


class ConfigTests(unittest.TestCase):
    ENV = {'EDTECH_REPORT_URL': 'https://hooks.example/hooks/report/', 'EDTECH_REPORT_TOKEN': TOKEN,
           'EDTECH_SERVER_ID': SERVER, 'INTERNAL_STATS_SECRET': SECRET}

    def test_the_report_version_is_v2_unless_the_server_names_a_known_one(self):
        for value, sent in ((None, 'edtech-report/2'), ('', 'edtech-report/2'), ('edtech-report/4', 'edtech-report/4'),
                            ('edtech-report/9', 'edtech-report/2')):
            env = dict(self.ENV, **({} if value is None else {'EDTECH_REPORT_SCHEMA': value}))
            self.assertEqual(ag.config_from_env(env)[0]['schema'], sent, value)

    def test_valid(self):
        cfg, missing = ag.config_from_env(self.ENV)
        self.assertIsNone(missing)
        self.assertEqual(cfg['stats_url'], 'http://django:8000/internal/stats/')

    def test_refusals(self):
        for key, value in (('EDTECH_REPORT_URL', 'http://hooks.example/hooks/report/'),
                           ('EDTECH_REPORT_URL', 'https://user:pw@hooks.example/x/'),
                           ('EDTECH_REPORT_TOKEN', ''), ('EDTECH_REPORT_TOKEN', 'short.x'),
                           ('EDTECH_SERVER_ID', 'not-a-uuid'), ('INTERNAL_STATS_SECRET', 'short')):
            cfg, missing = ag.config_from_env(dict(self.ENV, **{key: value}))
            self.assertEqual((cfg, missing), (None, key), (key, value))

    def test_never_logs_secrets(self):
        with self.assertLogs('reporting_agent', level='INFO') as logs:
            with tempfile.TemporaryDirectory() as d:
                cfg = dict(ag.config_from_env(self.ENV)[0], state_dir=d, snapshot='/nonexistent',
                           proc='/nonexistent', sys='/nonexistent', rootfs='/nonexistent', os_release='/x')
                sender = FakeSender()
                sender.answers = [None, 401]
                a = ag.Agent(cfg, sender=sender, clock=Clock(), stats_reader=lambda *x: None)
                a.cycle()
                a.cycle()
        text = '\n'.join(logs.output)
        self.assertNotIn(TOKEN.split('.')[1], text)
        self.assertNotIn(SECRET, text)


if __name__ == '__main__':
    unittest.main()
