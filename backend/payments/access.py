from django.db.models import Q
from django.utils import timezone
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import BasePermission

from core.permissions import is_content_staff
from courses.models import Course
from .models import Enrollment


def valid_enrollments(**filters):
    """Enrollments whose access has not ended (no end date = lifetime). Flag course_access_duration OFF: all of them."""
    from core.feature_flags import is_enabled
    if not is_enabled('course_access_duration'):
        return Enrollment.objects.filter(**filters)
    return Enrollment.objects.filter(Q(expires_at__isnull=True) | Q(expires_at__gt=timezone.now()), **filters)


def access_denied(user, course_id, default=None):
    """The 403 for a student without access: with `code: access_expired` when their access ended (their data stays,
    only content is closed), otherwise `default` (the caller's existing message) or the permission's own text."""
    expired = Enrollment.objects.filter(user=user, course_id=course_id, expires_at__lte=timezone.now()).first()
    from core.feature_flags import is_enabled
    if not is_enabled('course_access_duration'):
        expired = None
    if expired is not None:
        return PermissionDenied(detail={'detail': 'انتهت مدة وصولك لهذا الكورس. جدّد اشتراكك لتكمل.',
                                        'code': 'access_expired', 'expired_at': expired.expires_at.isoformat()})
    return PermissionDenied(default) if default else None


def has_course_access(user, course):
    """Return True if `user` holds a license for the paid content of `course`.

    `course` may be a Course instance or a course id/pk. Access is granted to
    staff, for free courses (price <= 0), or when the user holds an Enrollment.
    Approval of the student account is enforced separately
    (accounts.access.IsApprovedStudentOrStaff) and course visibility by audience.
    """
    if not (user and user.is_authenticated):
        return False
    if user.is_staff:
        return is_content_staff(user)
    if isinstance(course, Course):
        course_obj = course
    else:
        course_obj = Course.objects.filter(pk=course).only('id', 'price', 'is_active').first()
        if course_obj is None:
            return False
    if not course_obj.is_active:
        return valid_enrollments(user=user, course=course_obj).exists()
    if course_obj.is_free:
        return True
    return valid_enrollments(user=user, course=course_obj).exists()


def accessible_course_ids(user, courses):
    """The ids of `courses` (Course instances or ids) that has_course_access allows, in at most two queries
    instead of up to two per course (readiness item 7: the student home asked once per course). Same rules."""
    if not (user and user.is_authenticated):
        return set()
    objs = [c for c in courses if isinstance(c, Course)]
    ids = {int(c) for c in courses if not isinstance(c, Course)} - {c.pk for c in objs}
    if user.is_staff:   # as has_course_access: staff never needs the course row (not even its existence)
        return ({c.pk for c in objs} | ids) if is_content_staff(user) else set()
    if ids:
        objs += list(Course.objects.filter(pk__in=ids).only('id', 'price', 'is_active'))
    needs_licence = [c.pk for c in objs if not c.is_active or not c.is_free]
    licensed = set(valid_enrollments(user=user, course_id__in=needs_licence)
                   .values_list('course_id', flat=True)) if needs_licence else set()
    return {c.pk for c in objs if (c.is_active and c.is_free) or c.pk in licensed}


class HasCourseAccess(BasePermission):
    """Guards nested course-content endpoints that carry `course_pk` in the URL."""
    message = 'يجب شراء هذا الكورس للوصول إلى محتواه.'

    def has_permission(self, request, view):
        course_id = view.kwargs.get('course_pk')
        if course_id is None:
            return True
        if has_course_access(request.user, course_id):
            return True
        denied = access_denied(request.user, course_id)
        if denied is not None:
            raise denied   # access ended: say so (code access_expired) instead of "buy this course"
        return False
