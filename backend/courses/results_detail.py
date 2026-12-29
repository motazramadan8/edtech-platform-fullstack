"""When a student (and the parent) sees the answer details of a submitted exam.

Assessment.results_detail:
* IMMEDIATE (default): at once, as before this setting existed.
* AFTER_DATE: from `results_detail_at` on.
* ON_RELEASE: when the teacher releases them.
`results_released_at` (the teacher's "show now") opens them early in either mode.

While hidden, the student and the parent get the grade, pass or fail and nothing about the questions: no question, no
own answer, no mark per question, no correct answer, no comment, no AI feedback. The server leaves them out of every
answer it gives (grading.review_payload, grading.family_records, grading.family_attempt_summary, insights,
speaking recordings); staff always see everything. `reveal_answers` (never show the correct ones) applies after that.
"""
from django.db import transaction
from django.utils import timezone

IMMEDIATE, AFTER_DATE, ON_RELEASE = 'IMMEDIATE', 'AFTER_DATE', 'ON_RELEASE'
FIELDS = ('results_detail', 'results_detail_at', 'results_released_at', 'reveal_answers')

# The staff see one setting with four choices. The fourth is the older column `reveal_answers` = NEVER: the student sees
# the questions, the own answers and the marks at once, never the correct answers. The column stays, so an exam that
# had it keeps it with no migration, and the previous release (a rollback) goes on hiding the same answers.
NO_ANSWERS = 'NO_ANSWERS'


def staff_choice(assessment):
    return NO_ANSWERS if assessment.reveal_answers == 'NEVER' else assessment.results_detail


def columns_for(choice, reveal, current=None):
    """The two columns for a staff write. A page from before the one setting sends `reveal_answers` with every save: it
    turns NO_ANSWERS on or off and leaves a date or a release alone."""
    if choice == NO_ANSWERS or (choice is None and reveal == 'NEVER'):
        return {'results_detail': IMMEDIATE, 'reveal_answers': 'NEVER'}
    if choice is not None:
        return {'results_detail': choice, 'reveal_answers': 'AFTER_SUBMIT'}
    return {} if reveal is None else {'reveal_answers': reveal}


def details_hidden(assessment, now=None):
    if assessment.results_detail == IMMEDIATE or assessment.results_released_at is not None:
        return False
    if assessment.results_detail == AFTER_DATE and assessment.results_detail_at is not None:
        return (now or timezone.now()) < assessment.results_detail_at
    return True   # waiting for the teacher; a date that is missing never opens them by itself


def family_fields(assessment):
    """What the student and parent pages need to say about it."""
    hidden = details_hidden(assessment)
    return {'details_hidden': hidden,
            'details_open_at': (assessment.results_detail_at
                                if hidden and assessment.results_detail == AFTER_DATE else None)}


def snapshot(assessment):
    values = {f: getattr(assessment, f) for f in FIELDS}
    return {k: v.isoformat() if hasattr(v, 'isoformat') else v for k, v in values.items()}


def record_change(assessment, before, actor):
    """One audit row when the setting really changed."""
    from .models import ResultsDetailChange
    after = snapshot(assessment)
    if after != before:
        ResultsDetailChange.objects.create(assessment=assessment, assessment_ref=assessment.pk, actor=actor,
                                           actor_ref=getattr(actor, 'pk', None), before=before, after=after)


def release(assessment, actor):
    """The teacher shows the details now. Pressing it twice changes nothing."""
    from .models import Assessment
    with transaction.atomic():
        row = Assessment.objects.select_for_update().get(pk=assessment.pk)
        if details_hidden(row):
            before = snapshot(row)
            row.results_released_at = timezone.now()
            row.save(update_fields=['results_released_at', 'updated_at'])
            record_change(row, before, actor)
    return row
