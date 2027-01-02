"""The reporting agent (control-plane design docs/design/observability.md §2.2, §5, §8.1 A3).

Every 60 s it reads the host (hostinfo.py), the checker's snapshot (scripts/server/edtech-checker.sh, A2) and the
backend's internal stats (GET /internal/stats/, A1), builds one report and POSTs it to the
panel with this server's token. The report is `edtech-report/2` unless the server's EDTECH_REPORT_SCHEMA names a newer version
(DEFAULT_SCHEMA below). Standard library only (the sales sender, sales.py, also imports `cryptography`
to sign, CP 13:40 (6)); no Django import; runs as a non-root user in its own container (docker-compose.agent.yml)
with no Docker socket. When EDTECH_SALES_URL is set, sales.py sends the backend's sales events in a thread of its own.
When EDTECH_LEARNING_SCHEMA is set, learning.py sends the daily learning document in another.

- Aggregates only: the report is assembled field by field from the vendored schema (report_schema.py, a copy of
  the panel's; see VENDORED.md), so a key the schema does not have is never sent, and every value that does not
  pass its own field check is sent as null (or the list item is left out) instead of being sent as found.
- Ordering (§5.4): `stream` is a random id made when the state is created; `seq` is one more per captured report
  and persisted; spooled reports go first, oldest first, then the live one.
- Spool (§5.5): when the panel cannot be reached, up to 60 reports are kept on the state volume and sent later
  with `late: true` and `age_s` = seconds since capture (on this clock); at most 10 late reports a minute; older
  than 1 hour = dropped (the panel would drop them).
- Its only destination is EDTECH_REPORT_URL (https only; no redirects, no proxies).
- The token and the stats secret are never logged.
"""
import json
import logging
import os
import re
import secrets
import sys
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from urllib.parse import urlsplit

from . import report_schema as rs
from .hostinfo import HostSampler

log = logging.getLogger('reporting_agent')

INTERVAL_S = 60
SPOOL_MAX = 60
LATE_PER_CYCLE = 10
LATE_MAX_AGE_S = 3600
SNAPSHOT_MAX_AGE_S = 15 * 60  # the checker writes every 5 minutes
HTTP_TIMEOUT_S = 10
TOKEN_RE = re.compile(r'^[A-Za-z0-9]{12}\.[A-Za-z0-9_-]{40,64}$')
SECRET_RE = re.compile(r'^\S{32,256}$')
# A panel refuses a version it does not know, so a newer one is sent only by a server that is told to
# (EDTECH_REPORT_SCHEMA in /etc/edtech/agent.env), once the panel that accepts it is deployed.
DEFAULT_SCHEMA = rs.SCHEMA_V2
# Lists the panel must see as "unknown" (null), never as empty: [] public ports would clear the port alert
# (control-plane PHASES.md O2b note 6). edtech-report/2 accepts the null (QUESTIONS §20, control-plane PR 43).
# The same for the day's courses and orders: [] would say "none" and erase what the panel has for that day.
NULL_WHEN_UNKNOWN = {('security', 'public_ports'), ('business', 'orders'), ('business', 'courses'),
                     ('business', 'orders_by')}
# Exact totals of the day that would give away a count the learning document withholds (the total less the other exams).
# Unknown in every report of a server that sends that document, whatever their size (docs/LEARNING_DOCUMENT.md).
TOTALS_OF_THE_DAY = ('registrations_day', 'exam_attempts_day', 'exam_submissions_day')
_dropped = set()   # keys whose value was refused and logged, once each
CODE_RE = re.compile(r'^[a-z_]{1,40}$')


def utc_stamp(ts):
    return datetime.fromtimestamp(ts, tz=timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')


# ── conforming values to the schema ─────────────────────────────────────────
def _ok(spec, value):
    try:
        rs._check(spec, value)
        return True
    except rs.ReportInvalid:
        return False


def _log_dropped(where):
    """Which key held a value the schema refuses; never the value."""
    if where not in _dropped:
        _dropped.add(where)
        log.warning('event=value_dropped key=%s', '.'.join(where))


def conform(spec, value, where=()):
    """`value` shaped to `spec`: unknown keys dropped, missing keys and values that fail their check -> null,
    list items that fail -> left out, lists capped. Non-nullable leaves must be filled by the caller."""
    if isinstance(spec, rs.Obj):
        if value is None and spec.nullable:
            return None
        src = value if isinstance(value, dict) else {}
        return {k: conform(child, src.get(k), where + (k,)) for k, child in spec.fields.items()}
    if isinstance(spec, rs.Seq):
        if not isinstance(value, list):
            return None if spec.nullable and where in NULL_WHEN_UNKNOWN else []
        out = []
        for item in value:
            item = conform(spec.item, item, where + ('[]',)) if isinstance(spec.item, rs.Obj) else item
            if _ok(spec.item, item):
                out.append(item)
            else:
                _log_dropped(where + ('[]',))
            if len(out) == spec.cap:
                break
        return out
    if isinstance(spec, rs.Num) and spec.integer and isinstance(value, float) and value.is_integer():
        value = int(value)
    if isinstance(spec, rs.Num) and not spec.integer and isinstance(value, int) and not isinstance(value, bool):
        value = float(value)
    if _ok(spec, value):
        return value
    if value is not None:
        _log_dropped(where)
    return None


def _container(c):
    """A checker container entry as the report's container item, or None if it cannot be one."""
    if not isinstance(c, dict) or c.get('state') is None:
        return None
    item = dict(c)
    item.pop('image_id', None)
    item['image'] = c.get('image') or 'unknown'
    item['digest'] = c.get('digest') or ''
    item['health'] = c.get('health') or 'none'
    return item


def _ui(stats):
    """{'student_v2', 'staff_v2'} from the backend, or None (unknown) unless both are real booleans: never a guess."""
    ui = stats.get('ui')
    if not isinstance(ui, dict):
        return None
    out = {k: ui.get(k) for k in ('student_v2', 'staff_v2')}
    return out if all(isinstance(v, bool) for v in out.values()) else None


def build_report(*, server, stream, seq, captured, host, snapshot, stats, version, schema=DEFAULT_SCHEMA,
                 learning=False):
    """One report (without send-time fields, which `to_wire` sets)."""
    snap = snapshot or {}
    stats = stats or {}
    containers = [x for x in (_container(c) for c in (snap.get('containers') or [])) if x]
    security = dict(snap.get('security') or {}) if snapshot else {}
    security.pop('updates', None)
    images, seen = [], set()
    for c in containers:
        if c['image'] != 'unknown' and (c['image'], c['digest']) not in seen:
            seen.add((c['image'], c['digest']))
            images.append({'name': c['image'], 'digest': c['digest']})
    database = stats.get('database')
    raw = {
        'schema': schema, 'server': server, 'stream': stream, 'seq': seq,
        'sent_at': utc_stamp(captured), 'age_s': 0, 'late': False,
        'host': dict(host, reboot_required=security.get('reboot_required')),
        'containers': containers if snapshot else [],
        'docker': snap.get('docker'),
        'database': database if isinstance(database, dict) else {'connected': None},
        'app': stats.get('app'),
        'jobs': stats.get('jobs'),
        'security': security if snapshot else None,
        'backups': snap.get('backups') or [],
        'release': {'version': version, 'images': images, 'features': None, 'ui': _ui(stats)},
        'business': stats.get('business'),
    }
    if learning and isinstance(raw['business'], dict):
        raw['business'] = dict(raw['business'], **dict.fromkeys(TOTALS_OF_THE_DAY))
    spec = rs.SPECS[schema]   # what this version does not have is dropped: its panel would refuse the whole report
    report = conform(spec, raw)
    for section in ('app', 'jobs', 'security'):  # the schema has no null for these objects: all-null values
        if report[section] is None:
            report[section] = conform(spec.fields[section], {}, (section,))
    report['host']['os'] = report['host']['os'] or 'unknown'
    report['host']['kernel'] = report['host']['kernel'] or 'unknown'
    return report


def to_wire(report, *, now, captured, late):
    out = dict(report, sent_at=utc_stamp(now), age_s=max(0, min(int(now - captured), 86_400)), late=late)
    body = json.dumps(out, separators=(',', ':'), allow_nan=False).encode()
    while len(body) > rs.MAX_BYTES and out['app']['routes']:  # trim the longest list first, never refuse
        out['app'] = dict(out['app'], routes=out['app']['routes'][:-5])
        body = json.dumps(out, separators=(',', ':'), allow_nan=False).encode()
    return body


def problem(body):
    """The schema's error code for this body, or None when the panel would accept it (logged, never blocks)."""
    try:
        rs.parse(body)
        return None
    except rs.ReportInvalid as e:
        return e.code


# ── reading the two local sources ───────────────────────────────────────────
def read_snapshot(path, now):
    try:
        with open(path, encoding='utf-8') as f:
            snap = json.load(f)
    except (OSError, ValueError):
        return None
    if not isinstance(snap, dict) or snap.get('schema') != 'edtech-checker/1':
        return None
    taken = rs.stamp(snap.get('taken_at'))
    if taken is None or now - taken.timestamp() > SNAPSHOT_MAX_AGE_S:
        return None  # stale: the checker stopped; its values are unknown now, not old values passed off as new
    return snap


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def _opener():
    return urllib.request.build_opener(urllib.request.ProxyHandler({}), _NoRedirect())


def read_stats(url, secret, host):
    req = urllib.request.Request(url, headers={'X-Internal-Stats-Secret': secret, 'Host': host,
                                               'X-Forwarded-Proto': 'https', 'Accept': 'application/json'})
    try:
        with _opener().open(req, timeout=HTTP_TIMEOUT_S) as r:
            data = json.loads(r.read(1_000_000))
    except (OSError, ValueError, urllib.error.URLError):
        return None
    return data if isinstance(data, dict) and data.get('schema') == 'edtech-internal-stats/1' else None


# ── sending ─────────────────────────────────────────────────────────────────
class Sender:
    def __init__(self, url, token):
        self.url, self.token = url, token

    def post(self, body):
        """(HTTP status or None when unreachable, the panel's error code or None)."""
        req = urllib.request.Request(self.url, data=body, method='POST', headers={
            'Authorization': f'Bearer {self.token}', 'Content-Type': 'application/json'})
        try:
            with _opener().open(req, timeout=HTTP_TIMEOUT_S) as r:
                return r.status, None
        except urllib.error.HTTPError as e:
            code = None
            try:
                code = (json.loads(e.read(2048)) or {}).get('code')
            except (OSError, ValueError, AttributeError):
                pass
            return e.code, code if isinstance(code, str) and CODE_RE.match(code) else None
        except (OSError, urllib.error.URLError):
            return None, None


# ── state: stream, seq, spool ───────────────────────────────────────────────
class State:
    def __init__(self, directory):
        self.path = os.path.join(directory, 'state.json')
        data = self._load()
        stream, seq, spool = data.get('stream'), data.get('seq'), data.get('spool')
        if not (isinstance(stream, str) and rs.STREAM.fullmatch(stream) and isinstance(seq, int) and seq >= 0
                and isinstance(spool, list)):
            stream, seq, spool = secrets.token_urlsafe(24), 0, []  # a new stream: the panel resets its sequence
            log.info('event=new_stream')
        self.stream, self.seq, self.spool = stream, seq, spool

    def _load(self):
        try:
            with open(self.path, encoding='utf-8') as f:
                data = json.load(f)
            return data if isinstance(data, dict) else {}
        except (OSError, ValueError):
            return {}

    def save(self):
        tmp = self.path + '.tmp'
        with open(tmp, 'w', encoding='utf-8') as f:
            json.dump({'stream': self.stream, 'seq': self.seq, 'spool': self.spool[-SPOOL_MAX:]}, f)
        os.replace(tmp, self.path)

    def next_seq(self):
        self.seq += 1
        self.save()  # persisted before the report leaves: a seq is never reused after a restart
        return self.seq


class Agent:
    def __init__(self, cfg, *, sender=None, sampler=None, clock=time.time, stats_reader=read_stats):
        self.cfg = cfg
        self.sender = sender or Sender(cfg['report_url'], cfg['token'])
        self.sampler = sampler or HostSampler(cfg['proc'], cfg['sys'], cfg['rootfs'], cfg['os_release'])
        self.clock = clock
        self.stats_reader = stats_reader
        self.state = State(cfg['state_dir'])

    def capture(self):
        now = self.clock()
        stats = self.stats_reader(self.cfg['stats_url'], self.cfg['stats_secret'], self.cfg['stats_host'])
        report = build_report(server=self.cfg['server'], stream=self.state.stream, seq=self.state.next_seq(),
                              captured=now, host=self.sampler.sample(),
                              snapshot=read_snapshot(self.cfg['snapshot'], now), stats=stats,
                              version=self.cfg['version'], schema=self.cfg['schema'],
                              learning=bool(os.environ.get('EDTECH_LEARNING_SCHEMA')))
        return {'captured': now, 'report': report}

    def cycle(self):
        """Capture one report, then send the spool (oldest first, at most 10) and the live report after it."""
        live = self.capture()
        queue = [dict(e, late=True) for e in self.state.spool] + [dict(live, late=False)]
        sent_late, keep, stop = 0, [], False
        for entry in queue:
            now = self.clock()
            if stop:
                keep.append(entry)
                continue
            late = entry['late']
            if now - entry['captured'] > LATE_MAX_AGE_S:
                log.info('event=late_dropped seq=%s', entry['report']['seq'])
                continue
            if late and sent_late >= LATE_PER_CYCLE:
                keep.append(entry)
                stop = True  # the rest (the live report too) waits, so seq still arrives in order
                continue
            body = to_wire(entry['report'], now=now, captured=entry['captured'], late=late)
            bad = problem(body)
            if bad:
                log.warning('event=report_not_conforming code=%s seq=%s', bad, entry['report']['seq'])
            status, code = self.sender.post(body)
            if status in (200, 202, 204):
                sent_late += late
                continue
            if status in (400, 413, 422):  # refused for its content: a retry cannot help
                log.warning('event=report_refused status=%s code=%s seq=%s', status, code, entry['report']['seq'])
                continue
            log.warning('event=report_not_delivered status=%s code=%s', status, code)
            keep.append(entry)
            stop = True  # unreachable, rate limited or not authorised: keep the rest in order for later
        self.state.spool = [{'captured': e['captured'], 'report': e['report']} for e in keep][-SPOOL_MAX:]
        self.state.save()

    def run(self, interval=INTERVAL_S, sleep=time.sleep):
        while True:
            started = time.monotonic()
            try:
                self.cycle()
            except Exception:  # noqa: BLE001 - one bad cycle never stops the agent
                log.exception('event=cycle_failed')
            sleep(max(1.0, interval - (time.monotonic() - started)))


# ── configuration (environment; the token comes from the env file A4 writes) ─
def config_from_env(env=os.environ):
    """(config, None) or (None, the name of the first missing or invalid setting)."""
    cfg = {
        'report_url': env.get('EDTECH_REPORT_URL', ''),
        'token': env.get('EDTECH_REPORT_TOKEN', ''),
        'server': env.get('EDTECH_SERVER_ID', ''),
        'stats_url': env.get('EDTECH_STATS_URL', 'http://django:8000/internal/stats/'),
        'stats_secret': env.get('INTERNAL_STATS_SECRET', ''),
        'stats_host': env.get('EDTECH_STATS_HOST', 'localhost'),
        'snapshot': env.get('EDTECH_CHECKER_SNAPSHOT', '/checker/snapshot.json'),
        'rootfs': env.get('EDTECH_ROOTFS_PATH', '/checker'),
        'proc': env.get('EDTECH_HOST_PROC', '/host/proc'),
        'sys': env.get('EDTECH_HOST_SYS', '/host/sys'),
        'os_release': env.get('EDTECH_OS_RELEASE', '/host/os-release'),
        'state_dir': env.get('EDTECH_AGENT_STATE', '/var/lib/edtech-agent'),
        'version': env.get('PLATFORM_VERSION') or None,
        'schema': env.get('EDTECH_REPORT_SCHEMA') or DEFAULT_SCHEMA,
    }
    url = urlsplit(cfg['report_url'])
    if url.scheme != 'https' or not url.hostname or url.username or url.password or url.query or url.fragment:
        return None, 'EDTECH_REPORT_URL'
    if not TOKEN_RE.match(cfg['token']):
        return None, 'EDTECH_REPORT_TOKEN'
    if not rs.UUID.fullmatch(cfg['server']):
        return None, 'EDTECH_SERVER_ID'
    if not SECRET_RE.match(cfg['stats_secret']):
        return None, 'INTERNAL_STATS_SECRET'
    if cfg['schema'] not in rs.SPECS:   # a typo never silences the server: the default version goes on
        log.warning('event=unknown_report_schema using=%s', DEFAULT_SCHEMA)
        cfg['schema'] = DEFAULT_SCHEMA
    if urlsplit(cfg['stats_url']).scheme != 'http':
        return None, 'EDTECH_STATS_URL'
    return cfg, None


def main():
    logging.basicConfig(level=logging.INFO, stream=sys.stdout, format='%(asctime)s %(levelname)s %(message)s')
    cfg, missing = config_from_env()
    if missing:
        # Not configured yet (no token before A4 delivers one): wait quietly instead of restarting in a loop.
        log.warning('event=not_configured setting=%s', missing)
        while True:
            time.sleep(3600)
    from .sales import sales_from_env

    try:
        sales = sales_from_env(cfg)
    except Exception as exc:  # noqa: BLE001 - the sales sender never takes the reports down with it
        log.warning('event=sales_not_configured why=%s', type(exc).__name__)
        sales = None
    if sales is not None:
        threading.Thread(target=sales.run, name='sales', daemon=True).start()
    try:  # signed monthly sales totals: on exactly when the sales sender is on, a thread of its own
        from .sales_totals import totals_from_env
        totals = totals_from_env(cfg, sales)
    except Exception as exc:  # noqa: BLE001 - never takes the reports or the sales events down
        log.warning('event=sales_totals_not_configured why=%s', type(exc).__name__)
        totals = None
    if totals is not None:
        threading.Thread(target=totals.run, name='sales-totals', daemon=True).start()
    if os.environ.get('EDTECH_LEARNING_SCHEMA'):  # the daily learning document: off unless the server is told to
        try:
            from .learning import learning_from_env
            learning = learning_from_env(cfg, sales)
        except Exception as exc:  # noqa: BLE001 - never takes the reports or the sales down
            log.warning('event=learning_not_configured why=%s', type(exc).__name__)
            learning = None
        if learning is not None:
            threading.Thread(target=learning.run, name='learning', daemon=True).start()
    Agent(cfg).run()
