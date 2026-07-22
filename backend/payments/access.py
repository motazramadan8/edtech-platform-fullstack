from rest_framework.permissions import BasePermission

from courses.models import Course
from .models import Enrollment


def has_course_access(user, course):
    """Return True if `user` may view the paid content of `course`.

    `course` may be a Course instance or a course id/pk.
    Access is granted to staff, for free courses (price <= 0), or when the
    user holds an Enrollment (license) for the course.
    """
    if not (user and user.is_authenticated):
        return False
    if user.is_staff:
        return True

    if isinstance(course, Course):
        course_obj = course
    else:
        course_obj = Course.objects.filter(pk=course).only('id', 'price').first()
        if course_obj is None:
            return False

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
