"""The deploy features gate (docs/design/all-modules-behind-flags.md §5.2): would deploying THIS image take a
module away from this server?

    docker compose run --rm --no-deps -T django python manage.py features_gate --current "$CURRENT"

Run by deploy.sh from the TARGET image, after the migration gate and before migrate and the switch (also by
--dry-run). The image's catalog (core/features.py) knows which keys it gates and since which release
(`gated_since`); the container sees the live flags file and public key exactly as the running app will.

Read-only: it never writes the database (the accepted file version is only read, as features_status does) and
never changes the file. It refuses (exit 3; deploy.sh then exits 15, "features gate failed, nothing changed")
only for a key this image NEWLY gates (`gated_since` later than --current) whose module already has data on this
server (a row in one of the module's own tables, core/modules.py), when the file does not cover it: no file, an
invalid file (signature, client, version, format, expired or in its grace period), a file that does not enable
the key, or one that expires in fewer than MIN_DAYS days. A first install (empty --current) has nothing to lose
and passes; so does a release that gates nothing new, and a newly gated key with no data here.

Exit codes:
    0  pass (prints the file's state: valid, warning, grace, invalid or missing)
    2  bad arguments
    3  refused: this deploy would take a module away from this server (the reasons are printed)
    1  the gate itself failed (for example the database cannot be read)
"""
import re

from django.core.management.base import BaseCommand
from django.db import DatabaseError

from core import feature_deploy as fd
from core.features import CATALOG

PASS, ERROR, REFUSED = 0, 1, 3
MIN_DAYS = fd.MIN_DAYS
_VERSION = re.compile(r'v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)')


def version_tuple(text: str) -> tuple[int, int, int]:
    m = _VERSION.fullmatch(text or '')
    if not m:
        raise ValueError(f'not a version: {text!r}')
    return tuple(int(x) for x in m.groups())


def features_floor() -> str:
    """The first release whose code gates any key in this image's catalog ('' when nothing is gated). deploy.sh
    records it after a healthy deploy and refuses a later requested target below it."""
    gated = [f.gated_since for f in CATALOG.values() if f.gated_since]
    return min(gated, key=version_tuple) if gated else ''


def newly_gated(current: str) -> list[str]:
    """Catalog keys whose gating starts after `current` (every gated key when there is no current version)."""
    if not current:
        return []   # a first install has nothing to lose: callers pass before asking
    cur = version_tuple(current)
    return [k for k, f in CATALOG.items() if f.gated_since and version_tuple(f.gated_since) > cur]


class Command(BaseCommand):
    help = 'Deploy features gate: refuse a deploy that would take a module with data away from this server.'

    def add_arguments(self, parser):
        parser.add_argument('--current', required=True,
                            help='the version running on this server now (vX.Y.Z), or empty on a first install')

    def handle(self, *args, **opts):
        code = self._gate(opts['current'].strip())
        if code:
            raise SystemExit(code)

    def say(self, text: str) -> None:
        self.stdout.write(text)

    def _gate(self, current: str) -> int:
        if current and not _VERSION.fullmatch(current):
            self.stderr.write(f'features_gate: --current must be vX.Y.Z or empty, got {current!r}')
            return 2
        floor = features_floor()
        if floor:
            self.say(f'features_floor={floor}')
        report = fd.file_report()
        self.say(f'flags file: {report.describe()}')
        if not current:
            self.say('features_gate ok: first install (no current version), nothing to lose')
            return PASS
        keys = newly_gated(current)
        if not keys:
            self.say(f'features_gate ok: this release gates no key newly since {current}')
            return PASS
        try:
            with_data = [k for k in keys if fd.module_has_data(k)]
        except DatabaseError as exc:
            self.say(f'features_gate error: cannot read the module tables ({exc.__class__.__name__})')
            return ERROR
        quiet = [k for k in keys if k not in with_data]
        if quiet:
            self.say(f'newly gated without data here (start OFF unless the file enables them): {", ".join(quiet)}')
        problems = fd.coverage_problems(report, with_data, min_days=MIN_DAYS, catalog=CATALOG)
        for line in problems:
            self.say(f'REFUSED: {line}')
        if problems:
            self.say('features_gate refused: this deploy would take a module away from this server; nothing changed')
            return REFUSED
        self.say(f'features_gate ok: the file covers every newly gated key with data ({", ".join(with_data) or "none"})')
        return PASS
