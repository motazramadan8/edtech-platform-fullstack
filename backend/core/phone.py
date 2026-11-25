"""Single source of truth for phone-number handling.

Phone numbers are the login identifier for every user and — by explicit business
requirement — the password of auto-created parent accounts. All code paths that
store, compare or authenticate with a phone number must go through
`normalize_phone` so that "٠١٠١٢٣٤٥٦٧٨", "+20 101 234 5678" and "01012345678"
resolve to the same account.
"""
import re

from django.conf import settings

# Arabic-Indic, Persian and full-width digits -> ASCII; full-width plus -> "+".
_DIGIT_MAP = str.maketrans('٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹０１２３４５６７８９＋',
                           '012345678901234567890123456789+')
# Everything that is not a digit or "+" is noise: spaces (incl. NBSP), dashes, dots, brackets, and
# the invisible bidi marks (U+200E/F, U+202A-202E, U+2066-2069) that phones insert when a number is
# copied from WhatsApp / contacts on an Arabic-locale device. Those marks used to defeat the "+20"
# prefix check, so "+2010…" pasted from a contact did not match the stored "010…".
_NOISE = re.compile(r'[^0-9+]')
EGYPT_MOBILE_RE = re.compile(r'^01[0125][0-9]{8}$')
EGYPT_MOBILE_LOOSE_RE = re.compile(r'^01[0-9]{9}$')


def normalize_phone(value) -> str:
    """Return the canonical form of a phone number (best effort, never raises).

    Egypt: every common way of writing a mobile number maps to the local 11-digit form, e.g.
    01012345678, +201012345678, 00201012345678, 201012345678, +20 (0)10 1234 5678,
    1012345678 (leading zero dropped by spreadsheets) and Arabic-Indic digits.
    Values that are not Egyptian mobiles are returned as digits only (unchanged otherwise).
    """
    if value is None:
        return ''
    phone = _NOISE.sub('', str(value).translate(_DIGIT_MAP))
    plus = phone.startswith('+')
    digits = phone.replace('+', '')
    country = settings.CLIENT.get('PHONE_COUNTRY', 'EG')
    if country != 'EG':
        return ('+' if plus else '') + digits
    local = digits
    if local.startswith('0020'):
        local = local[4:]
    elif local.startswith('20') and (plus or len(local) in (12, 13)):
        local = local[2:]
    elif plus:  # another country code — keep it as typed
        return '+' + digits
    national = local.lstrip('0')
    if len(national) == 10 and national.startswith('1'):  # 1X + 8 digits = Egyptian mobile
        return '0' + national
    return local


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
