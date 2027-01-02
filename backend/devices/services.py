"""The device limit (signed feature `device_limit`, docs/DEVICE_LIMIT.md): the only code that writes devices.

Both tokens of a student carry the pk of their StudentDevice row. Every change happens under a lock on the student's
account row, so two sign-ins at the same moment cannot both take the last slot, and a refresh cannot slip past a removal.
Callers ask enabled() before they open a transaction.
"""
import re
from datetime import timedelta

from django.conf import settings
from django.contrib.auth import get_user_model
from django.utils import timezone
from rest_framework.exceptions import AuthenticationFailed, PermissionDenied
from rest_framework_simplejwt.exceptions import TokenBackendError, TokenError
from rest_framework_simplejwt.token_blacklist.models import BlacklistedToken, OutstandingToken
from rest_framework_simplejwt.tokens import RefreshToken

from accounts.erasure import AccountErased
from accounts.security_log import log_event
from core.feature_entitlements import is_feature_enabled

from .models import DeviceLimitSettings, ExamDevice, StudentDevice, StudentDeviceLimit

CLAIM = 'device'
ASKED = 'device_asked'   # a session from before the feature was told to send its device id at the next refresh
DEVICE_ID = re.compile(r'[A-Za-z0-9_-]{16,64}')
KINDS = {k for k, _ in StudentDevice.KINDS}

LIMIT_TEXT = 'الحساب ده مفتوح على أقصى عدد أجهزة. كلّم المدرس علشان يشيل جهاز قديم.'
LIMIT_EXAM_TEXT = 'الحساب ده مفتوح على أقصى عدد أجهزة، وفيه امتحان شغال دلوقتي. جرّب تاني بعد ما الامتحان يخلص.'
REPLACED_TEXT = 'اتعمل تسجيل خروج من الجهاز ده لأن الحساب اتفتح على جهاز جديد.'
REMOVED_TEXT = 'المدرس شال الجهاز ده من حسابك. سجّل دخول تاني علشان تكمّل.'


class DeviceSignedOut(AuthenticationFailed):
    """401 for a device that was removed or replaced. Says nothing about any other device."""

    def __init__(self, reason):
        replaced = reason == StudentDevice.REPLACED
        super().__init__({'detail': REPLACED_TEXT if replaced else REMOVED_TEXT, 'code': 'device_signed_out',
                          'reason': 'replaced' if replaced else 'removed'})


def enabled():
    return is_feature_enabled('device_limit')


def applies_to(user):
    return user.user_type == 'STUDENT' and not user.is_staff and not user.is_superuser


def lock_student(user_id):
    return get_user_model().objects.select_for_update(no_key=True).filter(pk=user_id).first()


def idle_limit():
    """A device not seen for this long frees its slot: its sign-in has expired by then anyway."""
    return max(timedelta(days=30), settings.SIMPLE_JWT['REFRESH_TOKEN_LIFETIME'])


def active_devices(user):
    return StudentDevice.objects.filter(user=user, removed_at__isnull=True, last_seen__gte=timezone.now() - idle_limit())


def effective_limit(user):
    own = StudentDeviceLimit.objects.filter(user=user).values_list('limit', flat=True).first()
    return own if own is not None else DeviceLimitSettings.current().limit


def _sent(data):
    """(device id, kind) of a request body. Anything malformed counts as not sent."""
    device_id, kind = data.get('device_id'), data.get('device_kind')
    return (device_id if isinstance(device_id, str) and DEVICE_ID.fullmatch(device_id) else '',
            kind if isinstance(kind, str) and kind in KINDS else '')


def _stamp(refresh, device_pk):
    """Put the device into an outstanding refresh token (access tokens made from it copy the claim)."""
    refresh[CLAIM] = device_pk
    OutstandingToken.objects.filter(jti=refresh['jti']).update(token=str(refresh))


def _free_idle(user, now):
    StudentDevice.objects.filter(user=user, removed_at__isnull=True, last_seen__lt=now - idle_limit()).update(
        removed_at=now, removed_reason=StudentDevice.IDLE)


def _seen(user, device_id, kind, now):
    """The student's active row of this browser, marked as seen now, or None. Without an id nobody can tell one browser
    from another, so it is always a new device: else any number of them would share one slot."""
    if device_id == '':
        return None
    device = StudentDevice.objects.filter(user=user, device_id=device_id, removed_at__isnull=True).first()
    if device is not None:
        device.last_seen, device.kind = now, kind or device.kind
        device.save(update_fields=['last_seen', 'kind'])
    return device


def devices_in_exam(user):
    """Pks of the devices on which an exam of this student is running now."""
    from courses.grading import EXAM_RUNNING_GRACE, deadline
    now, seen, busy = timezone.now(), set(), set()
    rows = (ExamDevice.objects.filter(start__user=user, start__attempt__isnull=True, device__removed_at__isnull=True)
            .select_related('start__assessment').order_by('-start__started_at', '-start_id'))
    for row in rows:
        start = row.start
        if (start.assessment_id, start.course_id) in seen:
            continue   # an older start of the same exam is abandoned
        seen.add((start.assessment_id, start.course_id))
        if now <= (deadline(start, start.assessment) or start.started_at + EXAM_RUNNING_GRACE):
            busy.add(row.device_id)
    return busy


def _make_room(user, limit, request):
    active = list(StudentDevice.objects.filter(user=user, removed_at__isnull=True).order_by('last_seen', 'pk'))
    need = len(active) - limit + 1   # more than one when the number was lowered since
    if need <= 0:
        return
    if DeviceLimitSettings.current().over_limit != DeviceLimitSettings.REPLACE:
        raise PermissionDenied({'detail': LIMIT_TEXT, 'code': 'device_limit'})
    busy = devices_in_exam(user)
    oldest = [d for d in active if d.pk not in busy][:need]
    if len(oldest) < need:
        raise PermissionDenied({'detail': LIMIT_EXAM_TEXT, 'code': 'device_limit_exam'})
    for device in oldest:
        sign_out(device, StudentDevice.REPLACED, request=request)


def sign_in(user, raw_refresh, data, request=None):
    """After the right password, inside the caller's transaction: the refresh token of a known device, or of a new one if
    there is room. Raises (and so rolls the whole sign-in back) when there is none."""
    locked = lock_student(user.pk)
    if locked is None or locked.erased_at is not None:
        raise AccountErased   # since the password was checked: no device, and no browser id
    now = timezone.now()
    device_id, kind = _sent(data)
    _free_idle(user, now)
    device = _seen(user, device_id, kind, now)
    if device is None:
        limit = effective_limit(user)
        if limit is not None:
            _make_room(user, limit, request)
        device = StudentDevice.objects.create(user=user, device_id=device_id, kind=kind, first_seen=now, last_seen=now)
    refresh = RefreshToken(raw_refresh)
    _stamp(refresh, device.pk)
    return refresh


def before_refresh(raw, data):
    """(token to rotate, extra answer fields), inside the caller's transaction. Refuses a signed-out device; a session from
    before the feature gets its device counted here, even above the limit (switching it on throws nobody out)."""
    try:
        payload = RefreshToken(raw, verify=False).get_token_backend().decode(raw, verify=True)
    except (TokenError, TokenBackendError):
        return raw, {}   # simplejwt refuses it next, with its own answer
    if payload.get('token_type') != RefreshToken.token_type or payload.get('user_type') != 'STUDENT':
        return raw, {}
    user = lock_student(payload.get('user_id'))
    if user is None or user.erased_at is not None or not applies_to(user):
        return raw, {}   # an erased account's tokens are blacklisted: simplejwt refuses it next
    now = timezone.now()
    if payload.get(CLAIM) is not None:
        check_active(user, payload[CLAIM])
        StudentDevice.objects.filter(pk=payload[CLAIM]).update(last_seen=now)
        return raw, {}
    token = RefreshToken(raw)   # also refuses a token that was used before
    device_id, kind = _sent(data)
    if not device_id and not token.get(ASKED):
        token[ASKED] = True
        return str(token), {'device_id_wanted': True}
    device = (_seen(user, device_id, kind, now)
              or StudentDevice.objects.create(user=user, device_id=device_id, kind=kind, first_seen=now, last_seen=now))
    token.payload.pop(ASKED, None)
    token[CLAIM] = device.pk
    return str(token), {}


def check_active(user, device_pk):
    """One indexed read: raises DeviceSignedOut unless this device of this student is signed in."""
    row = StudentDevice.objects.filter(pk=device_pk, user_id=user.pk).values_list('removed_at', 'removed_reason').first()
    if row is None or row[0] is not None:
        raise DeviceSignedOut(row[1] if row else '')


def keep_device(access_token, refresh):
    """A new token pair for the same browser (password change) stays on its device."""
    device_pk = access_token.get(CLAIM) if access_token is not None else None
    if device_pk is not None:
        _stamp(refresh, device_pk)


def sign_out(device, reason, by=None, request=None):
    """End a device's sessions and free its slot, under the student's lock. The row stays."""
    now = timezone.now()
    device.removed_at, device.removed_reason, device.removed_by = now, reason, by
    device.save(update_fields=['removed_at', 'removed_reason', 'removed_by'])
    for token in OutstandingToken.objects.filter(user_id=device.user_id, expires_at__gt=now, blacklistedtoken__isnull=True):
        if RefreshToken(token.token, verify=False).get(CLAIM) == device.pk:
            BlacklistedToken.objects.get_or_create(token=token)
    log_event('student_device_removed', request, user=device.user, device=device.pk, reason=reason,
              by=getattr(by, 'pk', None))


def note_exam(request, start):
    """Remember the device an exam was started or resumed on."""
    device_pk = request.auth.get(CLAIM) if request.auth is not None else None
    if device_pk is not None and enabled():
        ExamDevice.objects.update_or_create(start=start, defaults={'device_id': device_pk})


def automatic_sign_outs(user, days=30):
    return StudentDevice.objects.filter(user=user, removed_reason=StudentDevice.REPLACED,
                                        removed_at__gte=timezone.now() - timedelta(days=days)).count()
