"""Staff authorization built on Django's own groups/permissions (no parallel system).

Roles are Django Groups maintained by `accounts.roles` (see docs/SECURITY_REMEDIATION_REPORT.md).
Superusers bypass model checks. Frontend visibility is never trusted.
"""
from rest_framework.permissions import SAFE_METHODS, BasePermission

METHOD_ACTIONS = {
    'GET': 'view', 'HEAD': 'view', 'OPTIONS': 'view',
    'POST': 'add', 'PUT': 'change', 'PATCH': 'change', 'DELETE': 'delete',
}

MANAGE_ALL_CONTENT = 'courses.manage_all_content'

NO_ROLE_MESSAGE = 'لا يوجد دور (Role) مُسند لحسابك، لذا لا يمكنك الدخول إلى لوحة التحكم. تواصل مع مدير النظام.'
# Body sent with 403 so clients can tell "no role" apart from "missing one permission".
NO_ROLE_DENIAL = {'detail': NO_ROLE_MESSAGE, 'code': 'no_role'}


def has_dashboard_access(user):
    """Who may use the staff dashboard at all: active staff that is a superuser or holds at least one role.

    A staff account without a role has no business in the dashboard (it used to get in and see
    every page). Cached on the user object for the duration of the request.
    """
    if not (user and user.is_authenticated and user.is_active and user.is_staff):
        return False
    if user.is_superuser:
        return True
    cached = getattr(user, '_has_dashboard_access', None)
    if cached is None:
        cached = user.groups.exists()
        user._has_dashboard_access = cached
    return cached


def is_content_staff(user):
    """Staff allowed to bypass student rules (approval, purchase, audience) on the learning API:
    a dashboard user who may view courses. Other staff are treated like any non-student."""
    return has_dashboard_access(user) and (user.is_superuser or user.has_perm('courses.view_course'))


class DashboardAccess(BasePermission):
    """Any staff user with dashboard access (a role, or superuser). Used for self-service endpoints."""
    message = NO_ROLE_DENIAL

    def has_permission(self, request, view):
        return has_dashboard_access(request.user)


def _model_perm(model, action):
    return f'{model._meta.app_label}.{action}_{model._meta.model_name}'


class StaffPermission(BasePermission):
    """Active staff + the Django model permission matching the HTTP method.

    Views may customise via:
      * `perm_model`            — model used when the view has no queryset
      * `action_permissions`    — {action_name: 'app.codename' | [..]} for custom actions
    """
    message = 'ليس لديك صلاحية لتنفيذ هذا الإجراء.'

    def has_permission(self, request, view):
        user = request.user
        if not (user and user.is_authenticated and user.is_active and user.is_staff):
            return False
        if not has_dashboard_access(user):
            self.message = NO_ROLE_DENIAL
            return False
        if user.is_superuser:
            return True
        required = self.required_permissions(request, view)
        return user.has_perms(required)

    def required_permissions(self, request, view):
        action = getattr(view, 'action', None)
        custom = getattr(view, 'action_permissions', {}) or {}
        if action in custom:
            perms = custom[action]
            return [perms] if isinstance(perms, str) else list(perms)
        model = getattr(view, 'perm_model', None)
        if model is None:
            queryset = getattr(view, 'queryset', None)
            if queryset is None and hasattr(view, 'get_queryset'):
                try:
                    queryset = view.get_queryset()
                except Exception:  # pragma: no cover - defensive
                    queryset = None
            model = getattr(queryset, 'model', None)
        if model is None:
            return ['__no_model_permission__']  # deny unless superuser
        verb = METHOD_ACTIONS.get(request.method, 'change')
        if request.method not in SAFE_METHODS and action not in (None, 'create', 'update', 'partial_update', 'destroy'):
            verb = 'change'  # custom write actions default to "change"
        return [_model_perm(model, verb)]


class IsSuperuser(BasePermission):
    message = 'هذا الإجراء متاح لمدير النظام فقط.'

    def has_permission(self, request, view):
        return bool(request.user and request.user.is_authenticated and request.user.is_superuser)


def can_manage_object(user, obj):
    """Object-level ownership rule for shared library content.

    Teachers may edit content they created; Content Managers / Administrators
    (perm `courses.manage_all_content`) and superusers may edit everything.
    """
    if user.is_superuser or user.has_perm(MANAGE_ALL_CONTENT):
        return True
    owner_id = getattr(obj, 'created_by_id', None)
    return owner_id is not None and owner_id == user.pk


class ContentOwnershipPermission(StaffPermission):
    """StaffPermission + ownership on unsafe methods for library entities."""

    def has_object_permission(self, request, view, obj):
        if request.method in SAFE_METHODS:
            return True
        return can_manage_object(request.user, obj)
