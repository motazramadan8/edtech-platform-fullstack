"""Shared identity helpers and permissions used by several apps."""
from rest_framework.permissions import BasePermission

from core.permissions import is_content_staff

PROFILE_ATTRS = {
    'SCHOOL': 'student_profile',
    'IG': 'ig_student_profile',
    'ADULT': 'adult_learner_profile',
}


def student_profile(user):
    """Return the user's student profile according to student_type (or None)."""
    if not user or not getattr(user, 'is_authenticated', False):
        return None
    attr = PROFILE_ATTRS.get(user.student_type or '')
    if attr:
        profile = getattr(user, attr, None)
        if profile is not None:
            return profile
    # Fallback for legacy rows whose student_type is inconsistent with the profile.
    for attr in PROFILE_ATTRS.values():
        profile = getattr(user, attr, None)
        if profile is not None:
            return profile
    return None


def display_name(user):
    """The person's name as shown to them and in the lecture watermark: a student's from the student profile
    (registration leaves the account's full_name empty), else the account name."""
    profile = student_profile(user) if user.user_type == 'STUDENT' else None
    if profile is not None:
        return f'{profile.first_name} {profile.last_name}'.strip()
    return (user.full_name or '').strip()


def is_approved_student(user):
    profile = student_profile(user)
    return bool(user and user.is_active and user.user_type == 'STUDENT' and profile and profile.is_approved)


class IsApprovedStudentOrStaff(BasePermission):
    """Server-side enforcement of the registration approval workflow.

    Staff pass only with dashboard access and course-view permission (core.permissions.is_content_staff);
    role-less staff are treated like any other non-student. Students must have an approved profile.
    Parents and unapproved students cannot access learning content or commerce.
    """
    message = 'حسابك قيد المراجعة. سيتم تفعيل الوصول بعد موافقة الإدارة.'

    def has_permission(self, request, view):
        user = request.user
        if not (user and user.is_authenticated):
            return False
        if user.is_staff:
            return is_content_staff(user)
        return is_approved_student(user)


class IsParent(BasePermission):
    message = 'مسموح لأولياء الأمور فقط.'

    def has_permission(self, request, view):
        return bool(request.user and request.user.is_authenticated and request.user.user_type == 'PARENT')
