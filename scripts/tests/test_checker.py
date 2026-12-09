"""scripts/server/edtech-checker.sh against fakes (CI job "release guards": python3 -m unittest discover -s scripts/tests).

Every outside command (docker, journalctl, fail2ban-client, ufw, ss, apt-check) is a fake on a PATH that holds
nothing else but plain utilities, so the real ones are never called, nothing runs as root and nothing is installed.
"""
import json
import shutil
import stat
import subprocess
import tempfile
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
CHECKER = ROOT / 'scripts' / 'server' / 'edtech-checker.sh'
UNITS = ROOT / 'scripts' / 'server' / 'systemd'
BASH = shutil.which('bash')
UTILS = ('awk', 'sed', 'grep', 'mktemp', 'date', 'sort', 'paste', 'tr', 'cut', 'head', 'basename', 'dirname', 'chmod',
         'mv', 'rm', 'mkdir', 'touch', 'cat', 'env', 'bash', 'timeout', 'wc')

ID = {s: (c * 64) for s, c in (('django', 'a'), ('worker', 'b'), ('pgdb', 'c'), ('rogue', 'd'), ('quote', 'e'))}
IMG = {'backend': 'sha256:' + '1' * 64, 'pg': 'sha256:' + '2' * 64}
FAKES = {
    'docker': r'''#!/bin/bash
echo "$*" >> "$FAKE/docker.log"
case "$1 $2" in
  "ps -aq") f=ps ;;
  "image inspect") f=images ;;
  "system df") f=df ;;
  *) case $1 in inspect) f=inspect ;; stats) f=stats ;; *) exit 99 ;; esac ;;
esac
[ -e "$FAKE/docker-$f.fail" ] && exit 1
cat "$FAKE/docker-$f.txt" 2> /dev/null
exit 0
''',
    'journalctl': '#!/bin/bash\n[ -e "$FAKE/journal.fail" ] && exit 1\ncat "$FAKE/journal.txt"\n',
    'fail2ban-client': '#!/bin/bash\nif [ $# -eq 1 ]; then cat "$FAKE/f2b.txt"; else cat "$FAKE/f2b-$2.txt"; fi\n',
    'ufw': '#!/bin/bash\ncat "$FAKE/ufw.txt"\n',
    'ss': '#!/bin/bash\n[ "$*" = "-H -ltn" ] || exit 9\ncat "$FAKE/ss.txt"\n',
}
SECRET_BITS = ('mallory', '203.0.113.66', '198.51.100.23', 'Failed password', 'secret-user')


def inspect_line(service, image, image_id, state='running', health='healthy', started='2027-02-20T08:00:00.123456789Z',
                 restarts=0):
    return f'{ID.get(service, "f" * 64)}|{service}|{image}|{image_id}|{state}|{health}|{started}|{restarts}'


class CheckerTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix='edtech-checker-test-'))
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        self.fake = self.tmp / 'fake'
        self.bin = self.tmp / 'bin'
        self.fake.mkdir()
        self.bin.mkdir()
        for util in UTILS:  # a PATH with plain utilities only: no real docker, ufw, journalctl, ss ...
            found = shutil.which(util)
            if found:
                (self.bin / util).symlink_to(found)
        self.out = self.tmp / 'var' / 'checker' / 'snapshot.json'
        self.state = self.tmp / 'var' / 'checker' / 'state'
        self.backups = self.tmp / 'backup-status'
        self.backups.mkdir()
        self.reboot = self.tmp / 'reboot-required'
        self.apt = self.tmp / 'apt-check'
        self.default_fixtures()

    # ── fixtures ────────────────────────────────────────────────────────────
    def write(self, name, text):
        (self.fake / name).write_text(text)

    def fake_cmd(self, name, body=None):
        path = self.bin / name
        path.write_text(body or FAKES[name])
        path.chmod(0o755)

    def default_fixtures(self):
        for name in FAKES:
            self.fake_cmd(name)
        self.apt.write_text('#!/bin/bash\necho "12;3" >&2\n')
        self.apt.chmod(0o755)
        self.reboot.write_text('*** System restart required ***\n')
        self.containers(restarts=2)
        self.write('docker-images.txt', f'{IMG["backend"]}|registry.example/lms-backend@sha256:{"9" * 64} \n'
                                        f'{IMG["pg"]}|\n')
        self.write('docker-df.txt', 'Images|4.295GB\nContainers|12.5MB\nLocal Volumes|10.74GB\nBuild Cache|0B\n')
        self.write('journal.txt', 'Failed password for mallory from 203.0.113.66 port 4242 ssh2\n'
                                  'Invalid user secret-user from 198.51.100.23 port 5050\n'
                                  'Accepted publickey for deploy from 192.0.2.10 port 22 ssh2\n'
                                  'Failed publickey for root from 203.0.113.66 port 4243 ssh2\n')
        self.write('f2b.txt', 'Status\n|- Number of jail:\t2\n`- Jail list:\tsshd, recidive\n')
        self.write('f2b-sshd.txt', 'Status for the jail: sshd\n|- Actions\n|  |- Currently banned:\t3\n'
                                   '|  `- Banned IP list:\t203.0.113.66 198.51.100.23 192.0.2.99\n')
        self.write('f2b-recidive.txt', '`- Actions\n   |- Currently banned:\t1\n')
        self.write('ufw.txt', 'Status: active\n\nTo Action From\n22/tcp LIMIT Anywhere\n')
        self.write('ss.txt', 'LISTEN 0 4096 0.0.0.0:22 0.0.0.0:*\nLISTEN 0 511 0.0.0.0:80 0.0.0.0:*\n'
                             'LISTEN 0 511 [::]:443 [::]:*\nLISTEN 0 4096 127.0.0.1:8000 0.0.0.0:*\n'
                             'LISTEN 0 4096 127.0.0.53%lo:53 0.0.0.0:*\nLISTEN 0 4096 [::1]:631 [::]:*\n'
                             'LISTEN 0 511 *:80 *:*\n')
        (self.backups / 'nightly.status').write_text('stamp=2027-03-01T02:00:00Z\nok=1\nsize=734003200\n'
                                                    'dump_entries=212\n')
        (self.backups / 'offsite.status').write_text('stamp=2027-03-01T02:30:00Z\nok=0\nsize=\ndump_entries=\n')

    def containers(self, restarts=0, extra=()):
        lines = [
            inspect_line('django', 'registry.example/lms-backend:v1.4.0', IMG['backend'], restarts=restarts),
            inspect_line('worker', 'registry.example/lms-backend:v1.4.0', IMG['backend'], health='none'),
            inspect_line('pgdb', 'postgres:17.2', IMG['pg'], state='exited', health='none',
                         started='0001-01-01T00:00:00Z'),
            *extra,
        ]
        self.write('docker-ps.txt', '\n'.join(line.split('|')[0] for line in lines) + '\n')
        self.write('docker-inspect.txt', '\n'.join(lines) + '\n')
        self.write('docker-stats.txt', f'{ID["django"]}|12.50%|512MiB / 1.944GiB\n'
                                       f'{ID["worker"]}|0.00%|200.5MiB / 1GiB\n{ID["pgdb"]}|--|-- / --\n')

    def run_checker(self, env=None, expect=0):
        full_env = {
            'PATH': str(self.bin), 'FAKE': str(self.fake), 'APP_DIR': '/opt/LMS',
            'EDTECH_CHECKER_OUT': str(self.out), 'EDTECH_CHECKER_STATE': str(self.state),
            'EDTECH_BACKUP_STATUS_DIR': str(self.backups), 'EDTECH_REBOOT_FILE': str(self.reboot),
            'EDTECH_APT_CHECK': str(self.apt),
        }
        full_env.update(env or {})
        proc = subprocess.run([BASH, str(CHECKER)], env=full_env, capture_output=True, text=True, timeout=60)
        self.assertEqual(proc.returncode, expect, proc.stderr)
        return proc

    def snapshot(self):
        text = self.out.read_text()
        return text, json.loads(text)

    # ── tests ───────────────────────────────────────────────────────────────
    def test_full_snapshot(self):
        self.run_checker()
        text, snap = self.snapshot()
        self.assertEqual(snap['schema'], 'edtech-checker/1')
        self.assertRegex(snap['taken_at'], r'^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$')
        self.assertEqual(snap['unavailable'], [])
        by_name = {c['name']: c for c in snap['containers']}
        self.assertEqual(set(by_name), {'django', 'worker', 'pgdb'})
        django = by_name['django']
        self.assertEqual(django['image'], 'registry.example/lms-backend:v1.4.0')
        self.assertEqual(django['image_id'], IMG['backend'])
        self.assertEqual(django['digest'], 'sha256:' + '9' * 64)
        self.assertEqual((django['state'], django['health']), ('running', 'healthy'))
        self.assertEqual(django['started_at'], '2027-02-20T08:00:00Z')
        self.assertEqual((django['restarts'], django['restarts_24h']), (2, 0))
        self.assertEqual(django['cpu_pct'], 12.5)
        self.assertEqual((django['mem_used'], django['mem_limit']), (512 * 2**20, round(1.944 * 2**30)))
        pgdb = by_name['pgdb']
        self.assertEqual((pgdb['state'], pgdb['started_at'], pgdb['digest']), ('exited', None, None))
        self.assertEqual((pgdb['cpu_pct'], pgdb['mem_used']), (None, None))
        self.assertEqual(snap['docker'], {'images': 4_295_000_000, 'volumes': 10_740_000_000, 'build_cache': 0})
        self.assertEqual(snap['security'], {
            'ssh_auth_failures_1h': 3, 'fail2ban_banned': 4, 'ufw_active': True, 'public_ports': [22, 80, 443],
            'updates': 12, 'security_updates': 3, 'reboot_required': True})
        self.assertEqual(snap['backups'], [
            {'kind': 'nightly', 'stamp': '2027-03-01T02:00:00Z', 'ok': True, 'size': 734003200, 'dump_entries': 212},
            {'kind': 'offsite', 'stamp': '2027-03-01T02:30:00Z', 'ok': False, 'size': None, 'dump_entries': None},
        ])
        for bit in SECRET_BITS + ('192.0.2', 'deploy'):
            self.assertNotIn(bit, text)

    def test_docker_is_only_read_and_only_for_our_project(self):
        self.run_checker()
        calls = (self.fake / 'docker.log').read_text().splitlines()
        self.assertTrue(calls)
        for call in calls:
            self.assertRegex(call, r'^(ps -aq|inspect|stats --no-stream|image inspect|system df)( |$)')
        self.assertIn('--filter label=com.docker.compose.project=lms', calls[0])
        self.assertIn('--filter label=com.docker.compose.oneoff=False', calls[0])  # not `compose run` one-offs

    def test_written_atomically_and_readable_by_the_agent(self):
        self.out.parent.mkdir(parents=True)
        self.out.write_text('{"old": true}\n')
        self.run_checker()
        self.assertEqual(stat.S_IMODE(self.out.stat().st_mode), 0o644)
        self.assertEqual(stat.S_IMODE(self.state.stat().st_mode), 0o700)
        self.assertEqual(sorted(p.name for p in self.out.parent.iterdir()), ['snapshot.json', 'state'])
        self.assertEqual(sorted(p.name for p in self.state.iterdir()), ['restarts.tsv'])
        self.assertIn('containers', self.snapshot()[1])

    def test_a_failed_write_keeps_the_old_snapshot(self):
        self.out.parent.mkdir(parents=True)
        self.out.write_text('{"old": true}\n')
        (self.bin / 'mv').unlink()
        self.fake_cmd('mv', '#!/bin/bash\nexit 1\n')  # the final rename fails
        self.run_checker(expect=1)
        self.assertEqual(self.out.read_text(), '{"old": true}\n')
        self.assertEqual([p.name for p in self.out.parent.iterdir() if p.name.startswith('.snapshot')], [])

    def test_restarts_in_the_last_24_hours(self):
        now = int(time.time())
        self.state.mkdir(parents=True)
        (self.state / 'restarts.tsv').write_text(f'{now - 90000} django 0\n{now - 3600} django 1\n'
                                                f'{now - 1800} django 0\n')
        self.containers(restarts=4)  # 1, then recreated (0), now 4: 4 restarts in 24 h
        self.run_checker()
        django = {c['name']: c for c in self.snapshot()[1]['containers']}['django']
        self.assertEqual((django['restarts'], django['restarts_24h']), (4, 4))
        kept = (self.state / 'restarts.tsv').read_text().splitlines()
        self.assertFalse(any(line.startswith(f'{now - 90000} ') for line in kept))  # older than 24 h: dropped
        self.assertTrue(any(line.endswith(' django 4') for line in kept))
        self.containers(restarts=6)
        self.run_checker()
        django = {c['name']: c for c in self.snapshot()[1]['containers']}['django']
        self.assertEqual(django['restarts_24h'], 6)

    def test_missing_tools_are_listed_never_fatal(self):
        for name in FAKES:
            (self.bin / name).unlink()
        self.apt.unlink()
        self.run_checker()
        _, snap = self.snapshot()
        self.assertIsNone(snap['containers'])
        self.assertIsNone(snap['docker'])
        self.assertEqual(set(snap['unavailable']),
                         {'containers', 'docker_disk', 'ssh', 'fail2ban', 'ufw', 'ports', 'updates'})
        self.assertEqual(snap['security']['public_ports'], None)
        self.assertEqual(len(snap['backups']), 2)  # files only: still read

    def test_failing_docker_and_no_project(self):
        (self.fake / 'docker-ps.fail').touch()
        self.run_checker()
        _, snap = self.snapshot()
        self.assertIsNone(snap['containers'])
        self.assertIn('containers', snap['unavailable'])
        self.run_checker(env={'APP_DIR': ''})
        self.assertIn('containers', self.snapshot()[1]['unavailable'])

    def test_values_that_do_not_match_their_pattern_are_dropped(self):
        self.containers(extra=(
            inspect_line('Rogue Name', 'x', IMG['pg']),
            inspect_line('quote"svc', 'x', IMG['pg']),
            inspect_line('rogue', 'evil"image\\:v1', 'sha256:short', state='weird", "x": "y', health='ok'),
        ))
        (self.backups / 'predeploy.status').write_text('stamp=2027-03-01T02:00:00Z", "evil": "1\nok=1\n')
        self.write('f2b.txt', '`- Jail list:\tsshd, ../../etc\n')
        self.run_checker()
        text, snap = self.snapshot()
        names = [c['name'] for c in snap['containers']]
        self.assertEqual(sorted(names), ['django', 'pgdb', 'rogue', 'worker'])
        rogue = [c for c in snap['containers'] if c['name'] == 'rogue'][0]
        self.assertEqual((rogue['image'], rogue['image_id'], rogue['state'], rogue['health']), (None, None, None, None))
        self.assertIn('backup_predeploy', snap['unavailable'])
        self.assertNotIn('evil', text)
        self.assertEqual(snap['security']['fail2ban_banned'], 3)

    def test_inactive_firewall_and_no_reboot(self):
        self.write('ufw.txt', 'Status: inactive\n')
        self.reboot.unlink()
        self.run_checker()
        security = self.snapshot()[1]['security']
        self.assertEqual((security['ufw_active'], security['reboot_required']), (False, False))

    def test_bad_settings_are_refused(self):
        for env in ({'EDTECH_CHECKER_OUT': 'relative/snapshot.json'}, {'EDTECH_CHECKER_OUT': '/tmp/../etc/x'},
                    {'EDTECH_CMD_TIMEOUT': '0'}, {'EDTECH_COMPOSE_PROJECT': 'Bad Project'}):
            with self.subTest(env=env):
                self.run_checker(env=env, expect=2)
        self.assertFalse(self.out.exists())

    def test_units(self):
        service = (UNITS / 'edtech-checker.service').read_text()
        timer = (UNITS / 'edtech-checker.timer').read_text()
        self.assertIn('ExecStart=/usr/local/lib/edtech/edtech-checker.sh', service)
        self.assertIn('Type=oneshot', service)
        self.assertIn('User=root', service)
        self.assertIn('OnUnitActiveSec=5min', timer)
        # Installed only by observability-setup.sh (A5, the per-server switch a human runs); no other server
        # script (deploy.sh, the ops dispatcher and setup) names the checker.
        for script in (ROOT / 'scripts' / 'server').glob('*'):
            if script.is_file() and script.name not in ('edtech-checker.sh', 'observability-setup.sh'):
                self.assertNotIn('edtech-checker', script.read_text(errors='replace'), script.name)
        setup = (ROOT / 'scripts' / 'server' / 'observability-setup.sh').read_text()
        self.assertIn('edtech-checker.timer', setup)


if __name__ == '__main__':
    unittest.main()
