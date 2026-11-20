"""Structured security event logging. Never logs passwords, tokens or full phone numbers."""
import logging

from core.phone import mask_phone

logger = logging.getLogger('security')


def client_ip(request):
    # NUM_PROXIES-aware IP resolution is done by DRF throttles; for logs use the
    # proxy-supplied header only as informational data.
    fwd = request.META.get('HTTP_X_FORWARDED_FOR', '')
    return fwd.split(',')[0].strip() if fwd else request.META.get('REMOTE_ADDR', '')


def log_event(event, request=None, phone=None, user=None, **extra):
    parts = [f'event={event}']
    if user is not None:
        parts.append(f'user_id={user.pk} user_type={getattr(user, "user_type", "")}')
    if phone:
        parts.append(f'phone={mask_phone(phone)}')
    if request is not None:
        parts.append(f'ip={client_ip(request)}')
    parts.extend(f'{k}={v}' for k, v in extra.items())
    logger.info(' '.join(parts))
