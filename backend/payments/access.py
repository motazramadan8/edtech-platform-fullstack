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


class HasCourseAccess(BasePermission):
    """Guards nested course-content endpoints that carry `course_pk` in the URL."""
    message = 'يجب شراء هذا الكورس للوصول إلى محتواه.'

    def has_permission(self, request, view):
        course_id = view.kwargs.get('course_pk')
        if course_id is None:
            return True
        return has_course_access(request.user, course_id)
