"""Runtime client config: one JSON file per server, validated against the flag registry at startup.

The file (path in env CLIENT_CONFIG_PATH; on servers /opt/edtech/client-config.json mounted read-only into the
backend containers) holds feature flags and non-secret settings. The control plane will write it; never put
secrets in it. Shape (every key optional; see deploy/client-config.example.json):

    {
      "flags":    {"<flag name>": true | false, ...},
      "settings": {"brand_name": "...", "legal_name": "...", "currency": "EGP", "phone_country": "EG",
                   "support_email": "...", "default_from_email": "...",
                   "payment": {"instapay": "...", "wallet": "...", "instructions": "..."},
                   "contact": {"phone": "...", "email": "...", "address": "...", "address_en": "...", "whatsapp": "..."}}
    }

Validation is strict: an unknown top-level key, flag or setting, or a value of the wrong type, is an error, so a
typo can never silently fall back to a default. Pure Python: imported by settings.py before Django is set up.
"""
import json
import re
from pathlib import Path

from core.flags import REGISTRY, defaults

# Old per-switch env variables, replaced by the config file. Setting one is a startup error (see legacy_env_keys).
LEGACY_FLAG_ENV = {
    'FEATURE_PARENT_DASHBOARD': 'parent_dashboard',
    'FEATURE_BEHAVIOR_TRACKING': 'behavior_tracking',
    'FEATURE_CONTENT_PROTECTION': 'content_protection',
    'FEATURE_STUDENT_TRACKS': 'registration_track_school / registration_track_ig / registration_track_adult',
}

_STR_SETTINGS = ('brand_name', 'legal_name', 'currency', 'phone_country', 'support_email', 'default_from_email')
_PAYMENT_KEYS = ('instapay', 'wallet', 'instructions')
# What the student site shows as the client's contact details; public (GET /api/client-config/). A key that is given wins
# over the value built into the site; an empty one hides that line.
_PHONE = re.compile(r'\+?[0-9][0-9 ]{6,22}[0-9]')
# wa.me opens the international number only (+20 ..., never 010 ... or 0020 ...)
_CONTACT = {'phone': _PHONE, 'whatsapp': re.compile(r'\+[1-9][0-9 ]{6,21}[0-9]'), 'email': re.compile(r'[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+'),
            'address': re.compile(r'[^\n\r<>]{1,200}'), 'address_en': re.compile(r'[^\n\r<>]{1,200}')}
_TOP_LEVEL = ('flags', 'settings')


class ClientConfigError(ValueError):
    """The runtime config file is missing, unreadable or invalid."""


def _check_str(where, value):
    if not isinstance(value, str):
        raise ClientConfigError(f'{where} must be a string, got {type(value).__name__}')
    if len(value) > 1000:
        raise ClientConfigError(f'{where} is longer than 1000 characters')
    return value


def validate(data) -> tuple[dict[str, bool], dict]:
    """Return (flags, settings): flags complete (registry defaults filled in), settings as given."""
    if not isinstance(data, dict):
        raise ClientConfigError('the config file must contain a JSON object')
    unknown = sorted(set(data) - set(_TOP_LEVEL))
    if unknown:
        raise ClientConfigError(f'unknown top-level key(s): {", ".join(unknown)} (allowed: {", ".join(_TOP_LEVEL)})')

    raw_flags = data.get('flags', {})
    if not isinstance(raw_flags, dict):
        raise ClientConfigError('"flags" must be an object of flag name → true/false')
    unknown = sorted(set(raw_flags) - set(REGISTRY))
    if unknown:
        raise ClientConfigError(f'unknown flag(s): {", ".join(unknown)} (not in backend/core/flags.py)')
    flags = defaults()
    for name, value in raw_flags.items():
        if not isinstance(value, bool):
            raise ClientConfigError(f'flag "{name}" must be true or false, got {value!r}')
        flags[name] = value

    raw_settings = data.get('settings', {})
    if not isinstance(raw_settings, dict):
        raise ClientConfigError('"settings" must be an object')
    unknown = sorted(set(raw_settings) - set(_STR_SETTINGS) - {'payment', 'contact'})
    if unknown:
        raise ClientConfigError(f'unknown setting(s): {", ".join(unknown)}')
    settings = {k: _check_str(f'settings.{k}', v) for k, v in raw_settings.items()
                if k not in ('payment', 'contact')}
    if 'payment' in raw_settings:
        payment = raw_settings['payment']
        if not isinstance(payment, dict):
            raise ClientConfigError('settings.payment must be an object')
        unknown = sorted(set(payment) - set(_PAYMENT_KEYS))
        if unknown:
            raise ClientConfigError(f'unknown settings.payment key(s): {", ".join(unknown)}')
        settings['payment'] = {k: _check_str(f'settings.payment.{k}', v) for k, v in payment.items()}
    if 'contact' in raw_settings:
        contact = raw_settings['contact']
        if not isinstance(contact, dict):
            raise ClientConfigError('settings.contact must be an object')
        unknown = sorted(set(contact) - set(_CONTACT))
        if unknown:
            raise ClientConfigError(f'unknown settings.contact key(s): {", ".join(unknown)}')
        settings['contact'] = {k: _check_str(f'settings.contact.{k}', v).strip() for k, v in contact.items()}
        for k, v in settings['contact'].items():
            if v and not _CONTACT[k].fullmatch(v):
                raise ClientConfigError(f'settings.contact.{k} is not a valid {k.replace("_", " ")}')
    return flags, settings


def load(path: str) -> tuple[dict[str, bool], dict]:
    """Load and validate the file at `path`. Empty `path` = no file: registry defaults, no settings."""
    if not path:
        return defaults(), {}
    p = Path(path)
    if not p.is_file():
        raise ClientConfigError(f'CLIENT_CONFIG_PATH={path} is not a file (a missing bind-mount source becomes a directory)')
    try:
        data = json.loads(p.read_text(encoding='utf-8'))
    except (OSError, UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise ClientConfigError(f'cannot read {path}: {exc}') from exc
    try:
        return validate(data)
    except ClientConfigError as exc:
        raise ClientConfigError(f'{path}: {exc}') from exc


def legacy_env_keys(get) -> list[str]:
    """Old FEATURE_* switches that are still set (`get(name)` returns the value or None)."""
    return [k for k in LEGACY_FLAG_ENV if get(k) is not None]
