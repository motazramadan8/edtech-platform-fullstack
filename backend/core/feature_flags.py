"""Runtime feature-flag checks. The backend is the source of truth: a feature that is off answers 404.

    from core.feature_flags import is_enabled, requires_flag

    class CartView(APIView):
        permission_classes = [requires_flag('cart'), IsApprovedStudentOrStaff]   # flag first: 404 even when anonymous

    if is_enabled('content_protection'): ...

Values come from settings.FLAGS (the validated runtime config file, see core/client_config.py). Names are checked
against the registry (core/flags.py): an unknown name raises immediately, at import time for requires_flag().
Tests: `with flags(cart=False): ...` (an override_settings wrapper).
"""
from django.conf import settings
from django.test.utils import override_settings
from rest_framework.exceptions import NotFound
from rest_framework.permissions import BasePermission

from core.flags import REGISTRY


def _known(name: str) -> str:
    if name not in REGISTRY:
        raise KeyError(f'unknown feature flag {name!r}: add it to backend/core/flags.py first')
    return name


def is_enabled(name: str) -> bool:
    return bool(settings.FLAGS[_known(name)])


def public_flags() -> dict[str, bool]:
    """Flags a frontend reads (apps contain "student" or "dashboard"), for GET /api/client-config/."""
    return {n: is_enabled(n) for n, f in REGISTRY.items() if {'student', 'dashboard'} & set(f.apps)}


class _FlagPermission(BasePermission):
    flag_name = ''

    def has_permission(self, request, view):
        if not is_enabled(self.flag_name):
            raise NotFound()   # the feature does not exist on this server
        return True


def requires_flag(name: str) -> type[BasePermission]:
    """DRF permission class: 404 while flag `name` is off. Put it FIRST in permission_classes."""
    _known(name)
    return type(f'RequiresFlag_{name}', (_FlagPermission,), {'flag_name': name})


def flags(**overrides: bool):
    """Test helper: `with flags(cart=False):` / `@flags(cart=False)` on a test or TestCase."""
    for name, value in overrides.items():
        _known(name)
        if not isinstance(value, bool):
            raise TypeError(f'flag {name!r} override must be a bool')
    return override_settings(FLAGS={**settings.FLAGS, **overrides})
