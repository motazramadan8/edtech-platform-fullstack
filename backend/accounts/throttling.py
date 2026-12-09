import math
import time

from django.conf import settings
from django.core.cache import cache
from rest_framework.throttling import BaseThrottle, SimpleRateThrottle

from core.phone import normalize_phone


class LoginIPThrottle(SimpleRateThrottle):
    """Flood guard: caps all login requests from one IP (successes included)."""
    scope = 'login_ip'

    def get_cache_key(self, request, view):
        return self.cache_format % {'scope': self.scope, 'ident': self.get_ident(request)}


class LoginFailureGuard:
    """Credential-guessing protection that only counts FAILED logins.

    * ``login_fail_phone_ip``: failures per (normalized phone, client IP). Reset on success.
    * ``login_fail_phone``: looser ceiling on failures per phone from all IPs (distributed guessing).
      IPs that logged in to this phone successfully recently are exempt from the ceiling (they
      keep their own per-pair budget), so an attacker spraying from many IPs cannot lock the
      owner out of their usual device.

    The budget is checked BEFORE the password is verified, so a blocked request never reveals
    whether the guess was right. Successful logins never consume budget.
    """

    PAIR_SCOPE = 'login_fail_phone_ip'
    PHONE_SCOPE = 'login_fail_phone'
    KNOWN_IP_TTL = 30 * 24 * 3600

    def __init__(self, request, phone):
        self.phone = normalize_phone(phone)
        self.ip = BaseThrottle().get_ident(request)

    @property
    def enabled(self):
        return bool(self.phone)

    @staticmethod
    def _rate(scope):
        rate = settings.REST_FRAMEWORK['DEFAULT_THROTTLE_RATES'][scope]
        return SimpleRateThrottle.parse_rate(None, rate)

    def _keys(self):
        return {
            self.PAIR_SCOPE: f'loginfail:pair:{self.phone}:{self.ip}',
            self.PHONE_SCOPE: f'loginfail:phone:{self.phone}',
        }

    def _known_ip_key(self):
        return f'loginok:{self.phone}:{self.ip}'

    @staticmethod
    def _remaining(key, window):
        """Seconds left in the fixed window that `key` counts (exact, so the UI can count down)."""
        expires = cache.get(f'{key}:exp')
        if expires is None:  # window opened before expiry tracking existed
            return window
        return max(1, math.ceil(expires - time.time()))

    def blocked_for(self):
        """Seconds the caller must wait, or 0 if this attempt may proceed."""
        if not self.enabled:
            return 0
        keys = self._keys()
        limit, window = self._rate(self.PAIR_SCOPE)
        if (cache.get(keys[self.PAIR_SCOPE]) or 0) >= limit:
            return self._remaining(keys[self.PAIR_SCOPE], window)
        limit, window = self._rate(self.PHONE_SCOPE)
        if (cache.get(keys[self.PHONE_SCOPE]) or 0) >= limit and not cache.get(self._known_ip_key()):
            return self._remaining(keys[self.PHONE_SCOPE], window)
        return 0

    def record_failure(self):
        if not self.enabled:
            return
        for scope, key in self._keys().items():
            _, window = self._rate(scope)
            if cache.add(key, 0, timeout=window):  # fixed window starts at the first failure
                cache.set(f'{key}:exp', time.time() + window, timeout=window)
            try:
                cache.incr(key)
            except ValueError:  # expired between add() and incr()
                cache.set(key, 1, timeout=window)
                cache.set(f'{key}:exp', time.time() + window, timeout=window)

    def record_success(self):
        if not self.enabled:
            return
        cache.delete_many([self._keys()[self.PAIR_SCOPE], f'{self._keys()[self.PAIR_SCOPE]}:exp'])
        cache.set(self._known_ip_key(), 1, timeout=self.KNOWN_IP_TTL)


class RegisterThrottle(SimpleRateThrottle):
    scope = 'register'

    def get_cache_key(self, request, view):
        return self.cache_format % {'scope': self.scope, 'ident': self.get_ident(request)}


class TokenRefreshThrottle(LoginIPThrottle):
    scope = 'token_refresh'


class TrackingThrottle(SimpleRateThrottle):
    scope = 'tracking'

    def get_cache_key(self, request, view):
        ident = request.user.pk if request.user and request.user.is_authenticated else self.get_ident(request)
        return self.cache_format % {'scope': self.scope, 'ident': ident}


class PasswordChangeThrottle(SimpleRateThrottle):
    """Per-user: limits guessing the current password from a stolen session."""
    scope = 'password_change'

    def get_cache_key(self, request, view):
        if not request.user.is_authenticated:
            return None
        return self.cache_format % {'scope': self.scope, 'ident': request.user.pk}


class StudentPasswordResetStaffThrottle(SimpleRateThrottle):
    """Staff resetting students' passwords: per staff member, across all students."""
    scope = 'student_password_reset_staff'

    def get_cache_key(self, request, view):
        if not request.user.is_authenticated:
            return None
        return self.cache_format % {'scope': self.scope, 'ident': request.user.pk}


class StudentPasswordResetTargetThrottle(SimpleRateThrottle):
    """Staff resetting students' passwords: per student, whoever resets it."""
    scope = 'student_password_reset_student'

    def get_cache_key(self, request, view):
        return self.cache_format % {'scope': self.scope, 'ident': view.kwargs.get('user_id')}
