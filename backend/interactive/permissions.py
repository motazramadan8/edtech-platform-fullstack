"""Staff permissions: reuse what decides "may create / edit a lecture" today (no new role, no new permission).

Reads: dashboard access + courses.view_lecture. Writes: courses.change_lecture (creating a draft lecture:
courses.add_lecture) and, per lecture, core.permissions.can_manage_object (owner, manage_all_content, superuser).
Teacher results: courses.view_assessmentattempt (whoever may see exam results today).
"""
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import SAFE_METHODS, BasePermission

from core.permissions import NO_ROLE_DENIAL, can_manage_object, has_dashboard_access


class LectureStudioPermission(BasePermission):
    message = 'ليس لديك صلاحية لتنفيذ هذا الإجراء.'

    def has_permission(self, request, view):
        user = request.user
        if not has_dashboard_access(user):
            self.message = NO_ROLE_DENIAL
            return False
        if user.is_superuser:
            return True
        if request.method in SAFE_METHODS:
            return user.has_perm('courses.view_lecture')
        return user.has_perm(getattr(view, 'write_permission', 'courses.change_lecture'))


def require_edit(user, lecture):
    if not can_manage_object(user, lecture):
        raise PermissionDenied('لا تملك صلاحية تعديل هذه المحاضرة.')


class CanViewResults(BasePermission):
    message = 'ليس لديك صلاحية لعرض النتائج.'

    def has_permission(self, request, view):
        user = request.user
        return has_dashboard_access(user) and (user.is_superuser or user.has_perm('courses.view_assessmentattempt'))
