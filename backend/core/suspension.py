"""Service paused ("suspended") mode: the one answer to "is this server paused?" (design: P2 "service paused" §1).

    from core.suspension import is_suspended

    if is_suspended(): ...

Read it through is_suspended(), never as a feature: never is_feature_enabled('suspended_mode') or
useFeature('suspended_mode'). Once a suspended file is past its grace, or invalid, the verdict is empty and only the
host marker still says "suspended".

    suspended = the host marker <features folder>/suspended exists (any entry: fail closed)
             OR the accepted flags file (valid, or in its 7-day grace) enables suspended_mode
             (the backend latch, phase-3 §4.3 item 1, joins this OR when it is built)

Cached per process for feature_entitlements.CACHE_SECONDS, like the verdict: the marker is lexists()ed at most once
per CACHE_SECONDS. Never raises: on an unexpected error it logs and returns the last known answer, or False (with an
ERROR line) when there is none, so a broken check never locks staff out. With FEATURES_FILE_PATH unset (local
development, tests) the answer is False.

The support WhatsApp link (support_link()) is a join credential: it is shown only to staff with dashboard access
(GET /api/dashboard/features-state/), never in a public endpoint, a log line or the student app.
"""
import logging
import os
import threading

from django.conf import settings

from core import feature_entitlements as fe
from core import feature_file, feature_trust

logger = logging.getLogger('features')

# The allow-list, the same rule as the control plane's fleet/validators.py SUPPORT_WHATSAPP. It lives in the
# Django-free core/feature_file.py (the verifier reads the payload field); re-exported here.
SUPPORT_WHATSAPP = feature_file.SUPPORT_WHATSAPP
SUPPORT_WHATSAPP_MAX = feature_file.SUPPORT_WHATSAPP_MAX
valid_support_link = feature_file.support_link

_lock = threading.Lock()
_value: bool | None = None       # the last answer
_checked_at: float | None = None  # fe._mono() when it was computed


def _compute() -> bool:
    if fe.suspended_marker_present():
        return True
    v = fe.accepted_verdict()
    return v is not None and 'suspended_mode' in v.enabled


def is_suspended() -> bool:
    """True while this server is paused (module docstring). Cached for fe.CACHE_SECONDS; never raises."""
    global _value, _checked_at
    with _lock:
        now = fe._mono()
        if _value is not None and _checked_at is not None and 0 <= now - _checked_at < fe.CACHE_SECONDS:
            return _value
        try:
            value = _compute()
        except Exception as exc:   # noqa: BLE001 — never break a request because of this check
            if _value is None:
                logger.error('suspension: cannot tell whether the service is paused (%s); answering not paused',
                             exc.__class__.__name__)
                return False
            logger.error('suspension: cannot tell whether the service is paused (%s); keeping the last answer (%s)',
                         exc.__class__.__name__, _value)
            return _value
        _value, _checked_at = value, now
        return value


def support_link() -> str | None:
    """The client's support WhatsApp group link from the signed flags file, allow-listed, or None. Never raises.

    From the accepted file (valid, or in its grace). When no file is accepted (past its grace, invalid, or expired and
    never accepted, while the marker keeps the server paused), the installed file is re-read and only its signature
    and client are checked, ignoring expiry and version, as the installer's floor logic does: only root can write it.
    """
    try:
        v = fe.accepted_verdict()
        if v is not None:
            return v.support_whatsapp_url
        return _installed_file_link()
    except Exception as exc:   # noqa: BLE001 — the link is optional
        logger.error('suspension: cannot read the support link (%s)', exc.__class__.__name__)
        return None


def _installed_file_link() -> str | None:
    path = getattr(settings, 'FEATURES_FILE_PATH', '') or ''
    if not path or not os.path.isfile(path):
        return None
    trust = fe._read_trust()
    if isinstance(trust, feature_trust.TrustError) or trust.key is None:
        return None
    try:
        with open(path, 'rb') as fh:
            raw = fh.read(feature_file.MAX_FILE_BYTES + 1)
        data = feature_file.read_signed_payload(raw, trust.key)
    except (OSError, feature_file.FeatureFileError):
        return None
    if data.get('client') != settings.CLIENT['SLUG']:
        return None
    return valid_support_link(data.get('support_whatsapp_url'))


def reset_cache() -> None:
    """Forget the cached answer (tests, settings changes; called by feature_entitlements.reset_cache)."""
    global _value, _checked_at
    with _lock:
        _value = _checked_at = None
