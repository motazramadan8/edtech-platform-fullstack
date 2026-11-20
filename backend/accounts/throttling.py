from rest_framework.throttling import SimpleRateThrottle

from core.phone import normalize_phone


class LoginIPThrottle(SimpleRateThrottle):
    scope = 'login_ip'

    def get_cache_key(self, request, view):
        return self.cache_format % {'scope': self.scope, 'ident': self.get_ident(request)}


class LoginPhoneThrottle(SimpleRateThrottle):
    """Limits attempts per target account regardless of source IP (credential guessing)."""
    scope = 'login_phone'

    def get_cache_key(self, request, view):
        phone = normalize_phone(request.data.get('phone_number', '')) if hasattr(request, 'data') else ''
        if not phone:
            return None
        return self.cache_format % {'scope': self.scope, 'ident': phone}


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
