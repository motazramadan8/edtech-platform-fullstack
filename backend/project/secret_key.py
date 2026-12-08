"""Production SECRET_KEY strength rule (SEC-1).

The same three criteria as Django's `security.W009` check, but enforced: with DEBUG=False the settings refuse
to load (ImproperlyConfigured) instead of `check --deploy` only warning. The error names the rule that failed,
never the key itself.
"""
# Django's own W009 thresholds (django/core/checks/security/base.py).
INSECURE_PREFIX = 'django-insecure-'
MIN_LENGTH = 50
MIN_UNIQUE_CHARACTERS = 5


def insecure_secret_key_reason(key):
    """Return why `key` is unfit for production, or None when it passes all three rules."""
    if key.startswith(INSECURE_PREFIX):
        return (f'SECRET_KEY must not start with "{INSECURE_PREFIX}" when DEBUG=False '
                '(that prefix marks a development key).')
    if len(key) < MIN_LENGTH:
        return f'SECRET_KEY must be at least {MIN_LENGTH} characters long when DEBUG=False.'
    if len(set(key)) < MIN_UNIQUE_CHARACTERS:
        return f'SECRET_KEY must contain at least {MIN_UNIQUE_CHARACTERS} distinct characters when DEBUG=False.'
    return None
