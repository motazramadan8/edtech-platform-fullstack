"""Whether students left a trace on a course, a lecture or an assessment.

Usage data is kept (owner's rule): their rows point to the content with CASCADE, or lose the link to it, so content with
a trace is hidden or switched off, never deleted. Enrollments and attempts on an assessment are guarded where they are
defined (PROTECT)."""
from .models import Assessment, AssessmentAttempt, AssessmentStart, Course, Lecture, LectureProgress


def has_student_history(obj):
    if isinstance(obj, Course):
        return any(m.objects.filter(course=obj).exists() for m in (LectureProgress, AssessmentStart, AssessmentAttempt))
    if isinstance(obj, Lecture):
        return LectureProgress.objects.filter(lecture=obj).exists()
    if isinstance(obj, Assessment):
        return AssessmentStart.objects.filter(assessment=obj).exists()
    return False
