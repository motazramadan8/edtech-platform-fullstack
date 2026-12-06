"""Which catalog features (core/features.py) are ON on this server, from the control plane's signed flags file.

    from core.feature_entitlements import is_feature_enabled, requires_feature, feature_required

    class ChaptersView(APIView):
        permission_classes = [requires_feature('lecture_chapters'), IsAuthenticated]   # first: 404 even anonymous

    @feature_required('ai_speaking')          # plain Django view: Http404
    def review(request): ...

    if is_feature_enabled('payment_gateway'): ...

Fail closed: no path, no or bad public key, a missing / unreadable / malformed / unsigned / wrongly signed file,
another client's file, an expired or not-yet-valid file, an older version than the highest one accepted, or a
database error while checking that version: every feature is OFF. Each change of state is logged once (logger
"features"); nothing raises to the caller.

Reload without a redeploy: the verdict is cached per process for CACHE_SECONDS; after that the file is stat()ed
and reread only when its inode, size, mtime or ctime changed. Expiry is checked on every call. The highest
accepted version lives in the database (FeatureFileState), so every gunicorn worker and every restart shares it.

Effective features: a key whose requirement (core/features.py `requires`) is not ON is OFF too, logged once
(core.features.effective_keys). `--all` always names every requirement, so for it nothing changes.

Grace (docs/design/all-modules-behind-flags.md §5.3): a file this server accepted while it was valid, and that is
now only past its `expires_at`, keeps its whole verdict for GRACE_DAYS more days, with a CRITICAL log line once an
hour per process. After that every feature is OFF. An expired file this server never accepted gets no grace, and
the grace never applies to a file that is invalid for any other reason.
"""
import logging
import os
import threading
import time
from dataclasses import dataclass
from functools import wraps

from django.conf import settings
from django.core.signals import setting_changed
from django.db import DatabaseError, IntegrityError, connections, transaction
from django.utils import timezone
from django.http import Http404
from rest_framework.exceptions import NotFound
from rest_framework.permissions import BasePermission

from core import feature_file
from core.features import CATALOG, effective_keys

logger = logging.getLogger('features')

CACHE_SECONDS = 2.0
DAY = 86400
GRACE_DAYS = 7
GRACE_SECONDS = GRACE_DAYS * DAY
GRACE_ALERT_SECONDS = 3600   # the grace CRITICAL line: at most once an hour per process
WARN_DAYS, CRITICAL_DAYS = 10, 3   # alert thresholds before expiry (file_state() and features_status)
_NOTHING: frozenset[str] = frozenset()


def _now() -> float:     # wall clock: expiry (patched in tests)
    return time.time()


def _mono() -> float:    # monotonic clock: the in-process cache (patched in tests)
    return time.monotonic()


@dataclass
class _Verdict:
    identity: tuple            # (path, public key, client slug, stat key): any change → re-evaluate
    enabled: frozenset[str]    # effective keys (requirements applied)
    expires_at: float | None   # Unix seconds; None when nothing is enabled
    version: int | None
    checked_at: float          # time.monotonic() of the last stat()
    retry: bool                # a transient failure (database): evaluate again after CACHE_SECONDS
    state: str = 'invalid'     # 'valid' (accepted), 'none' (no file configured or present) or 'invalid'


_lock = threading.Lock()
_verdict: _Verdict | None = None
_last_logged: str | None = None
_unknown_logged: set[str] = set()
_unmet_logged: set[str] = set()
_grace_alerted_at: float | None = None


def _log(level: int, message: str) -> None:
    """Log a state message once: repeated evaluations in the same state stay silent."""
    global _last_logged
    if message != _last_logged:
        _last_logged = message
        logger.log(level, message)


def _known(key: str) -> str:
    if key not in CATALOG:
        raise KeyError(f'unknown feature {key!r}: add it to backend/core/features.py first')
    return key


def _stat_key(path: str):
    try:
        st = os.stat(path)
    except OSError:
        return None
    return (st.st_ino, st.st_size, st.st_mtime_ns, st.st_ctime_ns)


def _accept_version(client: str, version: int) -> bool:
    """Record `version` as the highest accepted for `client` unless a higher one is recorded. True if accepted.

    Durable: the write is committed on its own, never inside the caller's transaction, so a request that rolls back
    later cannot undo it (the worker would otherwise keep a verdict the database forgot, and an older file could be
    accepted by another worker). Outside any transaction: atomic(durable=True). Inside one (durable raises
    RuntimeError): a separate connection that commits and closes at once.
    """
    try:
        with transaction.atomic(durable=True):
            return _accept_version_orm(client, version)
    except RuntimeError as exc:
        if 'durable' not in str(exc):
            raise
    return _accept_version_separate_connection(client, version)


def _accept_version_orm(client: str, version: int) -> bool:
    from core.models import FeatureFileState
    try:
        with transaction.atomic():
            FeatureFileState.objects.get_or_create(client=client, defaults={'version': version})
    except IntegrityError:
        pass   # another worker created the row at the same moment
    # Monotonic: only ever raised, in one conditional UPDATE, so concurrent workers cannot lower it.
    FeatureFileState.objects.filter(client=client, version__lt=version).update(version=version)
    highest = FeatureFileState.objects.filter(client=client).values_list('version', flat=True).get()
    return version >= highest


def _accept_version_separate_connection(client: str, version: int) -> bool:
    """The same three statements on a fresh connection (autocommit), so they commit outside the caller's transaction."""
    from core.models import FeatureFileState
    alias = transaction.get_connection().alias
    conn = connections.create_connection(alias)
    try:
        q = conn.ops.quote_name
        table = q(FeatureFileState._meta.db_table)
        now = timezone.now()
        with conn.cursor() as cur:
            cur.execute(f'INSERT INTO {table} ({q("client")}, {q("version")}, {q("updated_at")}) VALUES (%s, %s, %s) '
                        f'ON CONFLICT ({q("client")}) DO NOTHING', [client, version, now])
            cur.execute(f'UPDATE {table} SET {q("version")} = %s, {q("updated_at")} = %s '
                        f'WHERE {q("client")} = %s AND {q("version")} < %s', [version, now, client, version])
            cur.execute(f'SELECT {q("version")} FROM {table} WHERE {q("client")} = %s', [client])
            highest = cur.fetchone()[0]
    finally:
        conn.close()
    return version >= highest


def _highest_version(client: str) -> int | None:
    """The highest accepted version, read-only (None: none recorded yet)."""
    from core.models import FeatureFileState
    return FeatureFileState.objects.filter(client=client).values_list('version', flat=True).first()


def _when(ts: float) -> str:
    return time.strftime('%Y-%m-%d %H:%M UTC', time.gmtime(ts))


def _evaluate(identity: tuple, path: str, key_text: str, client: str, now_mono: float) -> _Verdict:
    """The verdict for this file identity. Any unexpected error is a stored all-OFF verdict too, so a file that
    breaks the parser is not re-read (and not re-logged) on every call; a new file is evaluated afresh."""
    try:
        return _evaluate_checked(identity, path, key_text, client, now_mono)
    except Exception as exc:   # noqa: BLE001 — fail closed
        _log(logging.ERROR, f'features: all OFF (unexpected error while checking the flags file: '
                            f'{exc.__class__.__name__})')
        return _Verdict(identity, _NOTHING, None, None, now_mono, False)


def _evaluate_checked(identity: tuple, path: str, key_text: str, client: str, now_mono: float) -> _Verdict:
    def off(level: int, message: str, retry: bool = False, state: str = 'invalid') -> _Verdict:
        _log(level, f'features: all OFF ({message})')
        return _Verdict(identity, _NOTHING, None, None, now_mono, retry, state)

    if not path:
        return off(logging.INFO, 'no flags file configured: FEATURES_FILE_PATH is empty', state='none')
    # The file first: no file is the normal state of a server without signed features (the production compose
    # always sets the path), and is not an error even when no public key is configured either.
    try:
        with open(path, 'rb') as fh:
            raw = fh.read(feature_file.MAX_FILE_BYTES + 1)
    except FileNotFoundError:
        return off(logging.INFO, f'flags file {path} is missing: this server has no signed features', state='none')
    except OSError as exc:
        return off(logging.ERROR, f'flags file {path} is unreadable: {exc.strerror or exc.__class__.__name__}')
    if not key_text:
        return off(logging.ERROR, f'a flags file is present at {path} but FEATURES_PUBLIC_KEY is empty')
    try:
        public_key = feature_file.load_public_key(key_text)
    except feature_file.FeatureFileError as exc:
        return off(logging.ERROR, f'FEATURES_PUBLIC_KEY is invalid: {exc.reason}')
    now = _now()
    try:
        payload = feature_file.verify(raw, public_key, client=client, now=now, grace=GRACE_SECONDS)
    except feature_file.FeatureFileError as exc:
        return off(logging.ERROR, f'flags file {path} rejected: {exc}')
    rollback = (f'flags file {path} rejected: rollback: version {payload.version} is older than the highest '
                'version already accepted')
    if now >= payload.expires_at:
        # Past expiry, inside the grace window: kept only if this server already accepted exactly this version.
        # Read-only: an expired file is never newly accepted and never raises the recorded version.
        try:
            highest = _highest_version(client)
        except DatabaseError as exc:
            return off(logging.ERROR, f'cannot check the flags file version: {exc.__class__.__name__}', retry=True)
        if highest is not None and payload.version < highest:
            return off(logging.ERROR, rollback)
        if highest != payload.version:
            return off(logging.ERROR, f'flags file {path} rejected: expired: expired at {payload.expires_at}; the '
                                      'grace period applies only to a file this server accepted before it expired')
    else:
        try:
            accepted = _accept_version(client, payload.version)
        except DatabaseError as exc:
            return off(logging.ERROR, f'cannot check the flags file version: {exc.__class__.__name__}', retry=True)
        if not accepted:
            return off(logging.ERROR, rollback)

    for key in payload.enabled:
        if key not in CATALOG and key not in _unknown_logged:
            _unknown_logged.add(key)
            logger.warning('features: ignoring unknown key %r in the flags file (not in core/features.py)', key)
    named = frozenset(k for k in payload.enabled if k in CATALOG)
    enabled = effective_keys(named)
    for key in sorted(named - enabled):
        if key not in _unmet_logged:
            _unmet_logged.add(key)
            missing = ', '.join(r for r in CATALOG[key].requires if r not in enabled)
            logger.warning('features: %s is enabled by the flags file but OFF: it requires %s, which is not ON',
                           key, missing)
    _log(logging.INFO, f'features: flags file version {payload.version} accepted, enabled: '
                       f'{", ".join(sorted(enabled)) or "(none)"}; expires at {payload.expires_at}')
    return _Verdict(identity, enabled, float(payload.expires_at), payload.version, now_mono, False, 'valid')


def _grace_alert(v: _Verdict, now: float) -> None:
    """The CRITICAL line of the grace period, at most once per GRACE_ALERT_SECONDS per process."""
    global _grace_alerted_at
    if _grace_alerted_at is not None and 0 <= now - _grace_alerted_at < GRACE_ALERT_SECONDS:
        return
    _grace_alerted_at = now
    logger.critical('features: GRACE: flags file version %s expired at %s; every feature turns OFF at %s unless a '
                    'new signed file is installed', v.version, _when(v.expires_at), _when(v.expires_at + GRACE_SECONDS))


def enabled_features() -> frozenset[str]:
    """The catalog keys that are ON right now. Never raises: any failure means nothing is ON."""
    global _verdict
    try:
        path = getattr(settings, 'FEATURES_FILE_PATH', '') or ''
        key_text = getattr(settings, 'FEATURES_PUBLIC_KEY', '') or ''
        client = settings.CLIENT['SLUG']
        with _lock:
            now_mono = _mono()
            v = _verdict
            if v is None or v.retry or now_mono - v.checked_at >= CACHE_SECONDS or v.identity[:3] != (path, key_text, client):
                identity = (path, key_text, client, _stat_key(path) if path else None)
                if v is None or v.retry or v.identity != identity:
                    v = _evaluate(identity, path, key_text, client, now_mono)
                else:
                    v.checked_at = now_mono
                _verdict = v
            now = _now()
            if v.expires_at is not None and now >= v.expires_at:
                if now >= v.expires_at + GRACE_SECONDS:
                    _log(logging.ERROR, f'features: all OFF (flags file version {v.version} expired at '
                                        f'{int(v.expires_at)} and its {GRACE_DAYS}-day grace period is over)')
                    return _NOTHING
                _grace_alert(v, now)
            return v.enabled
    except Exception:   # noqa: BLE001 — fail closed, never break a request because of this check
        logger.exception('features: all OFF (unexpected error while checking the flags file)')
        return _NOTHING


def is_feature_enabled(key: str) -> bool:
    return _known(key) in enabled_features()


def file_state() -> dict:
    """The flags file's state for the staff banner (GET /api/dashboard/features-state/). Never the file, its
    version, its client or a key. `state` is one of:
        valid     accepted, expires in WARN_DAYS days or more          days_left: whole days until it expires
        warning   accepted, expires in fewer than WARN_DAYS days       days_left: whole days until it expires
        critical  accepted, expires in fewer than CRITICAL_DAYS days   days_left: whole days until it expires
        grace     expired, in its grace period (features still ON)     days_left: whole days until all is OFF
        expired   expired and its grace period is over (all OFF)       days_left: None
        invalid   the file or its configuration is rejected (all OFF)  days_left: None
        none      no flags file on this server (all OFF)               days_left: None
    """
    enabled_features()   # refresh the verdict first (never raises)
    with _lock:
        v = _verdict
    if v is None:
        return {'state': 'invalid', 'days_left': None}
    if v.state != 'valid' or v.expires_at is None:
        return {'state': v.state, 'days_left': None}
    left = v.expires_at - _now()
    if left <= 0:
        if left + GRACE_SECONDS <= 0:
            return {'state': 'expired', 'days_left': None}
        return {'state': 'grace', 'days_left': int((left + GRACE_SECONDS) // DAY)}
    state = 'critical' if left < CRITICAL_DAYS * DAY else 'warning' if left < WARN_DAYS * DAY else 'valid'
    return {'state': state, 'days_left': int(left // DAY)}


def reset_cache() -> None:
    """Forget the cached verdict and the log de-duplication (tests, and settings changes)."""
    global _verdict, _last_logged, _grace_alerted_at
    with _lock:
        _verdict = None
        _last_logged = None
        _grace_alerted_at = None
        _unknown_logged.clear()
        _unmet_logged.clear()


def _on_setting_changed(setting, **kwargs):
    if setting in ('FEATURES_FILE_PATH', 'FEATURES_PUBLIC_KEY', 'CLIENT'):
        reset_cache()


setting_changed.connect(_on_setting_changed)


class _FeaturePermission(BasePermission):
    feature_key = ''

    def has_permission(self, request, view):
        if not is_feature_enabled(self.feature_key):
            raise NotFound()   # 404, not 403: a disabled feature does not advertise that it exists
        return True


def requires_feature(key: str) -> type[BasePermission]:
    """DRF permission class: 404 while feature `key` is off. Put it FIRST in permission_classes."""
    _known(key)
    return type(f'RequiresFeature_{key}', (_FeaturePermission,), {'feature_key': key})


def feature_required(key: str):
    """Decorator for plain Django views: Http404 while feature `key` is off."""
    _known(key)

    def decorator(view):
        @wraps(view)
        def wrapped(request, *args, **kwargs):
            if not is_feature_enabled(key):
                raise Http404()
            return view(request, *args, **kwargs)
        return wrapped
    return decorator
