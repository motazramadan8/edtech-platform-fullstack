"""Which catalog features (core/features.py) are ON on this server, from the control plane's signed flags file.

    from core.feature_entitlements import is_feature_enabled, requires_feature, feature_required

    class ChaptersView(APIView):
        permission_classes = [requires_feature('lecture_chapters'), IsAuthenticated]   # first: 404 even anonymous

    @feature_required('ai_speaking')          # plain Django view: Http404
    def review(request): ...

    if is_feature_enabled('payment_gateway'): ...

Fail closed: no path, no or bad public key, inconsistent trust files after a key rotation (core/feature_trust.py:
the key is trusted_key.pub when it exists, FEATURES_PUBLIC_KEY only when no rotation ever happened), a missing /
unreadable / malformed / unsigned / wrongly signed file,
another client's file, an expired or not-yet-valid file, an older version than the highest one accepted, or a
database error while checking that version: every feature is OFF. Each change of state is logged once (logger
"features"); nothing raises to the caller.

Reload without a redeploy: the verdict is cached per process for CACHE_SECONDS; after that the file is stat()ed
and reread only when its inode, size, mtime or ctime changed, or a trust file (trusted_key.pub, rotated) changed.
Expiry is checked on every call. The highest accepted version lives in the database (FeatureFileState), so every gunicorn worker and every restart shares it.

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

from core import feature_file, feature_trust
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
    identity: tuple            # (path, env key, client slug, stat key, trust files' stat): any change → re-evaluate
    enabled: frozenset[str]    # effective keys (requirements applied)
    expires_at: float | None   # Unix seconds; None when nothing is enabled
    version: int | None
    checked_at: float          # time.monotonic() of the last stat()
    retry: bool                # a transient failure (database): evaluate again after CACHE_SECONDS
    state: str = 'invalid'     # 'valid' (accepted), 'none' (no file configured or present) or 'invalid'
    trust_source: str | None = None          # the trust read with this verdict (health_block): the same cached read
    trusted_fingerprint: str | None = None
    support_whatsapp_url: str | None = None  # the accepted file's allow-listed link (core/suspension.py), never logged
    powered_by_khatwa: bool = True           # the accepted file's footer switch; False only when the file says false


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


def _read_trust():
    """The runtime trust (core/feature_trust.py): a Trust, or the TrustError when the trust files are inconsistent."""
    try:
        return feature_trust.trusted_public_key()
    except feature_trust.TrustError as exc:
        return exc


def _evaluate(identity: tuple, path: str, key_text: str, client: str, now_mono: float) -> _Verdict:
    """The verdict for this file identity. Any unexpected error is a stored all-OFF verdict too, so a file that
    breaks the parser is not re-read (and not re-logged) on every call; a new file is evaluated afresh."""
    try:
        trust = _read_trust()
        v = _evaluate_checked(identity, path, key_text, client, now_mono, trust)
        if isinstance(trust, feature_trust.TrustError):
            v.trust_source = feature_trust.SOURCE_INCONSISTENT
        else:
            v.trust_source, v.trusted_fingerprint = trust.source, trust.fingerprint
        return v
    except Exception as exc:   # noqa: BLE001 — fail closed
        _log(logging.ERROR, f'features: all OFF (unexpected error while checking the flags file: '
                            f'{exc.__class__.__name__})')
        return _Verdict(identity, _NOTHING, None, None, now_mono, False)


def _evaluate_checked(identity: tuple, path: str, key_text: str, client: str, now_mono: float, trust) -> _Verdict:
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
    # trust: trusted_key.pub > FEATURES_PUBLIC_KEY (core/feature_trust.py), read once per identity by _evaluate
    if isinstance(trust, feature_trust.TrustError):
        return off(logging.CRITICAL, f'features trust is inconsistent: {trust.detail}; the env key is never used '
                                     'once a rotation happened')
    if trust.key is None:
        if trust.problem == 'empty':
            return off(logging.ERROR, f'a flags file is present at {path} but FEATURES_PUBLIC_KEY is empty')
        return off(logging.ERROR, f'FEATURES_PUBLIC_KEY is invalid: {trust.problem}')
    public_key = trust.key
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
    return _Verdict(identity, enabled, float(payload.expires_at), payload.version, now_mono, False, 'valid',
                    support_whatsapp_url=payload.support_whatsapp_url,
                    powered_by_khatwa=payload.powered_by_khatwa)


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
                identity = (path, key_text, client, _stat_key(path) if path else None, feature_trust.stat_identity())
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


def accepted_verdict() -> _Verdict | None:
    """The verdict of the file this server accepts now: valid, or past expiry but inside its grace period. None for
    no file, an invalid file, or a file past its grace. Refreshes the verdict first; never raises."""
    enabled_features()   # refresh the verdict first (never raises)
    with _lock:
        v = _verdict
    if v is None or v.state != 'valid' or v.expires_at is None or v.version is None:
        return None
    if _now() >= v.expires_at + GRACE_SECONDS:
        return None
    return v


def powered_by_khatwa() -> bool:
    """Whether the "Powered by Khatwa" signature is shown: the accepted file's value (valid, or in its grace), and
    True (shown) when no file is accepted (none, invalid, wrong client, rollback, past grace, not configured).
    Never raises."""
    try:
        v = accepted_verdict()
        return True if v is None else v.powered_by_khatwa
    except Exception:   # noqa: BLE001 — a failure shows the signature (default ON)
        return True


def installed_envelope() -> str | None:
    """The installed flags file exactly as it is on disk (UTF-8 text, at most feature_file.MAX_FILE_BYTES), for the
    control plane's hold release (phase-3 §3.5: it verifies the envelope with its own public key). Signed, not
    secret. None when there is no file, it is larger than the bound, unreadable, or not UTF-8. Never raises."""
    path = getattr(settings, 'FEATURES_FILE_PATH', '') or ''
    if not path:
        return None
    try:
        with open(path, 'rb') as fh:
            raw = fh.read(feature_file.MAX_FILE_BYTES + 1)
        if len(raw) > feature_file.MAX_FILE_BYTES:
            return None
        return raw.decode('utf-8')
    except (OSError, UnicodeDecodeError):
        return None


def suspended_marker_present() -> bool:
    """The host suspension marker (phase-3 §4.3 item 2), next to the flags file in the read-only mount. Any entry by
    that name counts (even a symlink or a folder): fail closed, the marker only ever means "suspended"."""
    path = getattr(settings, 'FEATURES_FILE_PATH', '') or ''
    if not path:
        return False
    return os.path.lexists(os.path.join(os.path.dirname(path), 'suspended'))


def health_block(include_envelope: bool = False) -> dict:
    """The `features` block of the detailed health answer (core/health.py; control-plane phase-3 §3.6 (2)): how
    the control plane confirms a delivered file and reads days left. Only verified values, never the file or a key:
        valid                the runtime accepts the file now and it is not past expires_at (False in the grace
                             period, for no file, and for any invalid file)
        version, expires_at  the accepted file's version and expiry (Unix seconds), also in the grace period;
                             None when no file is accepted
        suspended            core.suspension.is_suspended(), the one source every gate and page uses: the accepted
                             file enables suspended_mode, OR the host marker exists (phase-3 §4.3: the root
                             installer writes <features folder>/suspended; a marker present wins over "no valid
                             file", and an unreadable or symlinked marker counts as present). The backend latch of
                             §4.3 item 1 does not exist yet; when it does, it joins that OR
        trusted_fingerprint  core.feature_file.fingerprint of the key the runtime verifies with
                             (core.feature_trust: trusted_key.pub, else FEATURES_PUBLIC_KEY); None when there is no
                             valid key or the trust files are inconsistent
        trust_source         where that key comes from: 'env' (no rotation ever), 'rotated' (trusted_key.pub and
                             its marker), 'unmarked' (trusted_key.pub without the marker), 'inconsistent' (the trust
                             files disagree: every feature OFF)
        envelope             only with include_envelope (a request carrying a valid X-Health-Token): the installed
                             file's text as on disk (installed_envelope), whatever its validity; None when absent
    Never raises."""
    block = {'valid': False, 'version': None, 'expires_at': None, 'suspended': False, 'trusted_fingerprint': None,
             'trust_source': None}
    if include_envelope:
        block['envelope'] = installed_envelope()
    try:
        from core.suspension import is_suspended
        block['suspended'] = is_suspended()   # never raises
        enabled_features()   # refresh the verdict first (never raises)
        with _lock:
            v = _verdict
        if v is not None:   # the trust read with the verdict, so valid and the fingerprint never disagree
            block['trust_source'], block['trusted_fingerprint'] = v.trust_source, v.trusted_fingerprint
        v = accepted_verdict()
        if v is None:
            return block
        block.update(valid=_now() < v.expires_at, version=v.version, expires_at=int(v.expires_at))
    except Exception:   # noqa: BLE001 — the health answer must never fail because of this block
        logger.exception('features: the health block could not be computed')
    return block


def reset_cache() -> None:
    """Forget the cached verdict and the log de-duplication (tests, and settings changes)."""
    global _verdict, _last_logged, _grace_alerted_at
    with _lock:
        _verdict = None
        _last_logged = None
        _grace_alerted_at = None
        _unknown_logged.clear()
        _unmet_logged.clear()
    feature_trust.reset_logged()
    from core import suspension
    suspension.reset_cache()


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


# ── Gate plumbing (docs/design/all-modules-behind-flags.md §4.1). Nothing in the platform uses it yet (§7 PR 3):
# the module PRs wrap their routes, admin models and tasks with it, one module at a time.

def _gate_view(key: str, view, sub_switch: bool = False):
    """`view` behind feature `key`: Http404 BEFORE the view runs (so before DRF authentication and permissions:
    a bad or expired token also gets 404). With `sub_switch`, behind module_on(key) instead: the key AND the
    module's READS_SUB_SWITCH flag, same 404. Keeps the view's attributes (DRF's cls / initkwargs / actions,
    csrf_exempt) and marks the result with `gated_feature` (and `gated_sub_switch`) for the walkers."""
    is_on = module_on if sub_switch else is_feature_enabled

    @wraps(view)
    def gated_view(request, *args, **kwargs):
        if not is_on(key):
            raise Http404()
        return view(request, *args, **kwargs)
    gated_view.gated_feature = key
    gated_view.gated_sub_switch = sub_switch
    return gated_view


def _gate_patterns(key: str, patterns, sub_switch: bool = False) -> list:
    from django.urls import URLPattern, URLResolver
    out = []
    for p in patterns:
        if isinstance(p, URLResolver):
            out.append(URLResolver(p.pattern, _gate_patterns(key, p.url_patterns, sub_switch), p.default_kwargs,
                                   p.app_name, p.namespace))
        elif isinstance(p, URLPattern):
            out.append(URLPattern(p.pattern, _gate_view(key, p.callback, sub_switch), p.default_args, p.name))
        else:
            raise TypeError(f'gated(): cannot gate {p!r}')
    return out


def _check_sub_switch(key: str, sub_switch: bool) -> None:
    if sub_switch:
        from core.modules import READS_SUB_SWITCH
        if key not in READS_SUB_SWITCH:
            raise ValueError(f'sub_switch=True: module {key!r} has no READS_SUB_SWITCH flag (core/modules.py)')


def gated(key: str, target, *, sub_switch: bool = False):
    """Gate a route in the URL table: a view callback (`View.as_view()`, a function view) or a whole `include()`
    (every route under it). 404 for everyone while feature `key` is OFF (§3.1).

        path('cart/', gated('<key>', CartView.as_view()), name='cart'),
        path('x/', gated('<key>', include('x.urls'))),

    `sub_switch=True` — a staff READ route of a module with a READS_SUB_SWITCH flag (flag OFF = module OFF,
    2026-12-08): the same 404 while module_on(key) is False, i.e. the key OR the flag is OFF. Never on the
    module's write/ingest routes (those keep requires_flag) nor on core routes.

    An include() may be gated only when every route under it belongs to that module (core/modules.py)."""
    _known(key)
    _check_sub_switch(key, sub_switch)
    if isinstance(target, tuple) and len(target) == 3:   # include(): (urlconf module or list, app_name, namespace)
        urlconf, app_name, namespace = target
        return (_gate_patterns(key, getattr(urlconf, 'urlpatterns', urlconf), sub_switch), app_name, namespace)
    if callable(target):
        return _gate_view(key, target, sub_switch)
    raise TypeError('gated() takes a view callback or an include()')


def gated_viewset(key: str, viewset, *, sub_switch: bool = False):
    """A DRF viewset whose every router route (list, detail, actions) is gated by feature `key` (`sub_switch` as
    in gated()):

        router.register(r'orders', gated_viewset('<key>', DashboardOrderViewSet), basename='dash-order')
    """
    _known(key)
    _check_sub_switch(key, sub_switch)

    class Gated(viewset):
        gated_feature = key
        gated_sub_switch = sub_switch

        @classmethod
        def as_view(cls, actions=None, **initkwargs):
            return _gate_view(key, super().as_view(actions, **initkwargs), sub_switch)

    Gated.__name__, Gated.__qualname__, Gated.__module__ = viewset.__name__, viewset.__qualname__, viewset.__module__
    Gated.__doc__ = viewset.__doc__
    return Gated


def module_on(key: str) -> bool:
    """Whether module `key` counts as ON for the cross-module reads (§3.1: another module's or core's response that
    carries this module's data). §2.3: a module is ON only when its signed key is ON **and** its server sub-switch
    flag, if it has one for reads (core/modules.py READS_SUB_SWITCH), is ON. The one place that rule lives:
    module_fields(), module_items() and every direct check of a cross-module read call it. Gating a module's own
    routes: gated() (the key); a staff read route of a module listed in READS_SUB_SWITCH uses gated(..., sub_switch=True),
    which 404s exactly like key OFF while this returns False; write/ingest routes keep requires_flag()."""
    if not is_feature_enabled(_known(key)):
        return False
    from core.feature_flags import is_enabled
    from core.modules import READS_SUB_SWITCH
    flag = READS_SUB_SWITCH.get(key)
    return flag is None or is_enabled(flag)


def module_fields(key: str, **fields) -> dict:
    """The fields of module `key` for a response that also carries other data (§3.1, "any endpoint that reads
    another module's data"): all of them while `key` is ON (module_on), none while it is OFF. A callable value is
    called only when ON, so nothing of an OFF module is even read:

        data.update(module_fields('<key>', results=lambda: results_for(user), attempts=lambda: attempts_for(user)))
    """
    if not module_on(key):
        return {}
    return {name: value() if callable(value) else value for name, value in fields.items()}


def module_items(key: str, items):
    """`items` (a queryset or any iterable) while module `key` is ON (module_on); nothing while it is OFF (`.none()`
    for a queryset, so it can still be filtered and counted)."""
    if module_on(key):
        return items
    none = getattr(items, 'none', None)
    return none() if callable(none) else []


class GatedAdminMixin:
    """Per-model Django admin gate (§3.1): while `feature_key` is OFF the model is hidden from the admin index and
    every one of its admin URLs answers 404. Put it first: `class OrderAdmin(GatedAdminMixin, admin.ModelAdmin)`."""
    feature_key: str = ''

    def __init_subclass__(cls, **kwargs):
        super().__init_subclass__(**kwargs)
        if cls.feature_key:
            _known(cls.feature_key)

    def _feature_on(self) -> bool:
        return bool(self.feature_key) and is_feature_enabled(_known(self.feature_key))

    def has_module_permission(self, request):
        return self._feature_on() and super().has_module_permission(request)

    def has_view_permission(self, request, obj=None):
        return self._feature_on() and super().has_view_permission(request, obj)

    def has_add_permission(self, request, *args, **kwargs):
        return self._feature_on() and super().has_add_permission(request, *args, **kwargs)

    def has_change_permission(self, request, obj=None):
        return self._feature_on() and super().has_change_permission(request, obj)

    def has_delete_permission(self, request, obj=None):
        return self._feature_on() and super().has_delete_permission(request, obj)

    def get_urls(self):
        _known(self.feature_key)
        return _gate_patterns(self.feature_key, super().get_urls())


task_logger = logging.getLogger('features.tasks')


def feature_task(key: str):
    """Celery task gate, checked when the task RUNS (not only when queued). OFF: one log line, return None,
    no row changed (no "failed" status). Put it under the Celery decorator:

        @shared_task(bind=True)
        @feature_task('<key>')
        def build_report(self, ...): ...
    """
    _known(key)

    def decorator(fn):
        @wraps(fn)
        def run(*args, **kwargs):
            if not is_feature_enabled(key):
                task_logger.info('task %s skipped: feature %s is OFF (nothing changed)', fn.__qualname__, key)
                return None
            return fn(*args, **kwargs)
        run.gated_feature = key
        return run
    return decorator
