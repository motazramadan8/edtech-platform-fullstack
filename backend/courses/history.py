"""Whether students left a trace on a course, a lecture or an assessment.

Usage data is kept (owner's rule): their rows point to the content with CASCADE, or lose the link to it, so content with
a trace is hidden or switched off, never deleted. Every staff delete asks here first. Rows with PROTECT (enrollments,
attempts on an assessment, in-video answers) refuse the delete by themselves."""
from django.apps import apps

# model label -> its field that names the content
TRACES = {
    'course': {'courses.LectureProgress': 'course', 'courses.AssessmentStart': 'course', 'courses.AssessmentAttempt': 'course',
               'interactive.CheckpointAttempt': 'course', 'speaking.SpeakingAttempt': 'course', 'payments.OrderItem': 'course'},
    'lecture': {'courses.LectureProgress': 'lecture'},
    'assessment': {'courses.AssessmentStart': 'assessment', 'speaking.MinutesRefusal': 'assessment'},
}


def has_student_history(obj):
    traces = TRACES.get(obj._meta.model_name, {})
    return any(apps.get_model(label).objects.filter(**{field: obj}).exists() for label, field in traces.items())
