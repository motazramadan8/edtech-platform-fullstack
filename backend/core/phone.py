"""Single source of truth for phone-number handling.

Phone numbers are the login identifier for every user and — by explicit business
requirement — the password of auto-created parent accounts. All code paths that
store, compare or authenticate with a phone number must go through
`normalize_phone` so that "٠١٠١٢٣٤٥٦٧٨", "+20 101 234 5678" and "01012345678"
resolve to the same account.
"""
import re

from django.conf import settings

_DIGIT_MAP = str.maketrans('٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789')
_SEPARATORS = re.compile(r'[\s\-().‏‎]')
EGYPT_MOBILE_RE = re.compile(r'^01[0125][0-9]{8}$')
EGYPT_MOBILE_LOOSE_RE = re.compile(r'^01[0-9]{9}$')


def normalize_phone(value) -> str:
    """Return the canonical form of a phone number (best effort, never raises)."""
    if value is None:
        return ''
    phone = _SEPARATORS.sub('', str(value).translate(_DIGIT_MAP)).strip()
    country = settings.CLIENT.get('PHONE_COUNTRY', 'EG')
    if country == 'EG':
        if phone.startswith('+20'):
            phone = '0' + phone[3:]
        elif phone.startswith('0020'):
            phone = '0' + phone[4:]
        elif phone.startswith('20') and len(phone) == 12:
            phone = '0' + phone[2:]
    return phone


def is_valid_phone(value: str) -> bool:
    country = settings.CLIENT.get('PHONE_COUNTRY', 'EG')
    if country == 'EG':
        # Loose rule kept for backward compatibility with existing stored numbers.
        return bool(EGYPT_MOBILE_LOOSE_RE.match(value))
    return bool(re.match(r'^\+?[0-9]{7,15}$', value))


def mask_phone(value) -> str:
    """For logs: never log a full phone number (it can be a parent's password)."""
    phone = normalize_phone(value)
    if len(phone) <= 3:
        return '***'
    return '*' * (len(phone) - 3) + phone[-3:]
