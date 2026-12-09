from rest_framework.permissions import BasePermission

from core.permissions import is_content_staff
from courses.models import Course
from .models import Enrollment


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
        return Enrollment.objects.filter(user=user, course=course_obj).exists()
    if course_obj.is_free:
        return True
    return Enrollment.objects.filter(user=user, course=course_obj).exists()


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
    licensed = set(Enrollment.objects.filter(user=user, course_id__in=needs_licence)
                   .values_list('course_id', flat=True)) if needs_licence else set()
    return {c.pk for c in objs if (c.is_active and c.is_free) or c.pk in licensed}


class HasCourseAccess(BasePermission):
    """Guards nested course-content endpoints that carry `course_pk` in the URL."""
    message = 'يجب شراء هذا الكورس للوصول إلى محتواه.'

    def has_permission(self, request, view):
        course_id = view.kwargs.get('course_pk')
        if course_id is None:
            return True
        return has_course_access(request.user, course_id)
