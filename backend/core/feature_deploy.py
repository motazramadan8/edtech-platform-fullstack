"""Read-only checks shared by the two deploy guards (docs/design/all-modules-behind-flags.md §5.2): the
`features_gate` command that deploy.sh runs from the target image, and the deploy-tagged system check that
`check --deploy` runs from the image itself.

Both refuse only when a deploy would take a module away from this server: a key the image newly gates, whose
module already has data here (a row in one of its own tables, core/modules.py), that the flags file does not
cover (missing, invalid, expired or in its grace period, not enabling the key, or under MIN_DAYS days left).

Nothing here writes: the file is read and verified exactly as the server does (core/feature_entitlements.py), the
accepted version is only read, and module tables are only checked for existence of a row.
"""
import time
from dataclasses import dataclass

from django.apps import apps
from django.conf import settings
from django.db import DatabaseError, connection

from core import feature_file, feature_trust, modules
from core.feature_entitlements import GRACE_SECONDS, _highest_version, _when
from core.features import CATALOG, effective_keys

DAY = 86400
MIN_DAYS = 10   # a release that newly gates keys needs a file valid for at least this many more days


@dataclass(frozen=True)
class FileReport:
    state: str                     # 'missing' | 'invalid' | 'valid' | 'grace'
    reason: str = ''               # why it is invalid (the same reason features_status prints)
    enabled: frozenset = frozenset()   # effective keys (valid or grace)
    expires_at: int | None = None

    def days_left(self, now: float) -> int | None:
        return None if self.expires_at is None else int((self.expires_at - now) // DAY)

    def describe(self, now: float | None = None) -> str:
        now = time.time() if now is None else now
        if self.state == 'missing':
            return 'missing (every module key OFF)'
        if self.state == 'invalid':
            return f'invalid ({self.reason}): every module key OFF'
        if self.state == 'grace':
            return (f'GRACE: expired {_when(self.expires_at)}, every feature OFF on '
                    f'{_when(self.expires_at + GRACE_SECONDS)}')
        days = self.days_left(now)
        kind = 'valid' if days >= MIN_DAYS else 'warning'
        return f'{kind}: {len(self.enabled)} feature(s) ON, expires {_when(self.expires_at)} (in {days} days)'


def file_report(now: float | None = None) -> FileReport:
    """The flags file as this server would judge it right now, read-only (no version is recorded)."""
    now = time.time() if now is None else now
    path = getattr(settings, 'FEATURES_FILE_PATH', '') or ''
    client = settings.CLIENT['SLUG']
    if not path:
        return FileReport('missing')
    try:
        with open(path, 'rb') as fh:
            raw = fh.read(feature_file.MAX_FILE_BYTES + 1)
    except FileNotFoundError:
        return FileReport('missing')
    except OSError as exc:
        return FileReport('invalid', f'unreadable: {exc.strerror or exc.__class__.__name__}')
    try:   # the key the runtime trusts: trusted_key.pub, else FEATURES_PUBLIC_KEY (core/feature_trust.py)
        trust = feature_trust.trusted_public_key()
    except feature_trust.TrustError as exc:
        return FileReport('invalid', str(exc))
    if trust.key is None:
        if trust.problem == 'empty':
            return FileReport('invalid', 'FEATURES_PUBLIC_KEY is not set')
        return FileReport('invalid', trust.problem)
    try:
        payload = feature_file.verify(raw, trust.key, client=client, now=now, grace=GRACE_SECONDS)
    except feature_file.FeatureFileError as exc:
        return FileReport('invalid', exc.reason)
    try:
        highest = _highest_version(client)
    except DatabaseError as exc:
        return FileReport('invalid', f'cannot read the accepted version ({exc.__class__.__name__})')
    if highest is not None and payload.version < highest:
        return FileReport('invalid', f'rollback: version {payload.version} is older than {highest}')
    enabled = effective_keys(payload.enabled)
    if now >= payload.expires_at:
        if highest != payload.version:
            return FileReport('invalid', 'expired')
        return FileReport('grace', enabled=enabled, expires_at=payload.expires_at)
    return FileReport('valid', enabled=enabled, expires_at=payload.expires_at)


def module_has_data(key: str) -> bool:
    """True when at least one of module `key`'s own tables (core/modules.py) holds a row. A table that does not
    exist yet (a first migrate still to come) holds none. Rows that are core data (modules.CORE_ROWS: content
    protection's download_tool_detected events) do not count. Raises DatabaseError when the database cannot be
    read."""
    labels = modules.MODULES[key].models if key in modules.MODULES else ()
    if not labels:
        return False
    existing = set(connection.introspection.table_names())
    for label in labels:
        model = apps.get_model(label)
        if model._meta.db_table not in existing:
            continue
        rows = model._base_manager.using(connection.alias).all()
        if label in modules.CORE_ROWS:
            field, values, _reason = modules.CORE_ROWS[label]
            rows = rows.exclude(**{f'{field}__in': values})
        if rows.exists():
            return True
    return False


def coverage_problems(report: FileReport, keys, *, min_days: int = MIN_DAYS, now: float | None = None,
                      catalog=None) -> list[str]:
    """Why the file does not cover `keys` (newly gated keys whose module has data here); [] when it does."""
    catalog = CATALOG if catalog is None else catalog
    keys = list(keys)
    if not keys:
        return []
    now = time.time() if now is None else now
    names = ', '.join(keys)
    if report.state == 'missing':
        return [f'no flags file: this release newly gates {names}, and this server has data for them']
    if report.state == 'invalid':
        return [f'the flags file is invalid ({report.reason}): this release newly gates {names}, and this server '
                'has data for them']
    if report.state == 'grace':
        return [f'the flags file expired on {_when(report.expires_at)} and is in its grace period: this release '
                f'newly gates {names}, and this server has data for them; sign a new file first']
    problems = [f'the file does not enable {k}, gated from {catalog[k].gated_since}: this server would lose it on '
                'deploy' for k in keys if k not in report.enabled]
    days = report.days_left(now)
    if days is not None and report.expires_at - now < min_days * DAY:
        problems.append(f'the file expires in {days} days (minimum {min_days} for a release that newly gates keys): '
                        'sign a new version first')
    return problems
