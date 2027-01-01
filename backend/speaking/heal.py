"""`manage.py speaking_heal_zero_results`: recordings stored as 0 because the LMS looked for the service's result in the
wrong place (fixed in `services._service_result`). The service still has the real result: it is asked again by id.

Nothing is deleted. The old result, mark and grade are kept in `result['superseded']`. What a person marked, or a grade a
person confirmed, is never changed: such an attempt is only listed.
"""
from datetime import timedelta
from decimal import Decimal

from django.db import transaction
from django.utils import timezone

from accounts.erasure import AccountErased, hold_account, not_erased

from . import client as reviewer
from . import services
from .models import CRITERIA, STATUS_READY, SpeakingAttempt, SpeakingConfig


def looks_unread(sa):
    """What the fault stored: ready, accepted by the service, every criterion 0 and not one word of text."""
    result = sa.result if isinstance(sa.result, dict) else {}
    scores = result.get('scores')
    return (sa.status == STATUS_READY and bool(sa.remote_id) and 'superseded' not in result
            and isinstance(scores, dict) and all(scores.get(name) == 0 for name in CRITERIA)
            and not any(result.get(k) for k in ('evaluation', 'transcript', 'word_errors')))


def _exam(sa):
    """(attempt, its record) when this recording is the exam's answer, else (None, None). Locks the attempt row."""
    from courses.models import AssessmentAttempt
    if sa.exam_attempt_id is None:
        return None, None
    attempt = AssessmentAttempt.objects.select_for_update().get(pk=sa.exam_attempt_id)
    rec = next((r for r in attempt.answers or [] if isinstance(r, dict) and r.get('id') == sa.question_id), None)
    if rec is None or (rec.get('speaking') or {}).get('recording_id') != sa.pk:
        return None, None   # the student chose another recording
    return attempt, rec


SAME_MOMENT = timedelta(minutes=1)


def _written_by_nobody(sa, attempt, review):
    """`reviewed_by` is also empty when the staff account was deleted since. A mark that no person gave has no points of a
    teacher and was written at one moment: when the result came in, or at the submit if that was later."""
    written = max(sa.updated_at, attempt.submitted_at) if sa is not None else attempt.submitted_at
    return (review.reviewed_by_id is None and not (sa is not None and sa.override_points)
            and abs(review.updated_at - written) <= SAME_MOMENT)


def _marked_by_a_person(sa, attempt, review):
    """The fault's mark is a bare 0; any other mark or a comment is a person's."""
    return review.marks_awarded != 0 or bool(review.feedback) or not _written_by_nobody(sa, attempt, review)


def _confirmed_by_a_person(attempt):
    """The same for the exam's grade: only a person comments, marks another kind of question, marks a speaking question at
    another moment than its recording's, or confirms the grade later than the last mark was written."""
    if attempt.reviewed_by_id is not None or attempt.teacher_feedback:
        return True
    reviews = list(attempt.answer_reviews.all())
    spoken = {r.get('id'): (r.get('speaking') or {}).get('recording_id') for r in attempt.answers or []
              if isinstance(r, dict) and r.get('type') == services.SPEAKING}
    recordings = SpeakingAttempt.objects.in_bulk([pk for pk in spoken.values() if pk])
    for r in reviews:
        if r.reviewed_by_id is None and (r.question_id not in spoken or not _written_by_nobody(
                recordings.get(spoken[r.question_id]), attempt, r)):
            return True
    return attempt.reviewed_at is None or attempt.reviewed_at - max(r.updated_at for r in reviews) > SAME_MOMENT


def _regrade(sa, attempt, rec):
    """Write the real mark in place of the fault's 0. Returns (what happened, the old values to keep)."""
    from courses.grading import effective_records, summarize
    from courses.models import AnswerReview, AssessmentAttempt
    review = AnswerReview.objects.select_for_update().filter(attempt=attempt, question_id=sa.question_id).first()
    if review is None or _marked_by_a_person(sa, attempt, review):
        return 'mark kept (a person marked it, or there is none)', {}
    final = attempt.review_status == AssessmentAttempt.REVIEW_REVIEWED
    if final and _confirmed_by_a_person(attempt):
        return 'mark and grade kept: a person confirmed this exam with the 0, check it by hand', {}
    old = {'marks_awarded': str(review.marks_awarded)}
    review.marks_awarded = services.awarded_marks(sa, rec.get('marks') or '0')
    review.feedback = ''   # the AI's text shows under the AI's name, never as the teacher's comment
    review.save(update_fields=['marks_awarded', 'feedback', 'updated_at'])
    note = f"mark {old['marks_awarded']} -> {review.marks_awarded}"
    if final:
        old.update(final_marks=None if attempt.final_marks is None else str(attempt.final_marks), final_pct=attempt.final_pct)
        summary = summarize(effective_records(attempt, list(attempt.answer_reviews.all())))
        attempt.final_marks, attempt.final_pct = Decimal(summary['marks_awarded']), summary['pct']
        attempt.save(update_fields=['final_marks', 'final_pct'])
        note += f", grade {old['final_pct']}% -> {attempt.final_pct}%"
    return note, old


class _DryRun(Exception):
    pass


def _heal(pk, raw, config, apply):
    """One recording, in one transaction; a dry run does the same work and rolls it back, so it shows the real outcome."""
    note = None
    try:
        with transaction.atomic():
            row = SpeakingAttempt.objects.get(pk=pk)
            hold_account(row.user_id)   # the account first, then the exam attempt (the order of speaking.services._store)
            attempt, rec = _exam(row)   # the attempt first, then the recording: the order staff grading locks them in
            sa = SpeakingAttempt.objects.select_for_update().get(pk=pk)
            if not looks_unread(sa):
                return None
            before = sa.result
            sa.result = services.normalize_result(raw, config)
            note, old = _regrade(sa, attempt, rec) if attempt is not None else ('not an exam answer', {})
            sa.result['superseded'] = {**before, **old, 'healed_at': timezone.now().isoformat()}
            billed = sa.result['billed_seconds']
            if isinstance(billed, (int, float)) and 0 < billed < 1000:
                sa.recording_seconds = int(round(billed))
            sa.save(update_fields=['result', 'recording_seconds', 'updated_at'])
            if not apply:
                raise _DryRun
    except _DryRun:
        pass
    except AccountErased:   # since the list was made: the service's words must not come back
        return None
    return f'points {services.total_points(sa.result["points"])}, {note}'


def heal_zero_results(*, apply=False, client=None, log=lambda line: None):
    """Returns {found, healed, zero, unread, unreachable}. `log` gets one line per recording (ids and marks only)."""
    client = client or reviewer.get_client()
    counts = dict.fromkeys(('found', 'healed', 'zero', 'unread', 'unreachable'), 0)
    rows = SpeakingAttempt.objects.filter(not_erased('user__'), status=STATUS_READY).exclude(remote_id='').order_by('id')
    ids = [sa.pk for sa in rows.only('id', 'status', 'remote_id', 'result').iterator() if looks_unread(sa)]
    counts['found'] = len(ids)
    for pk in ids:
        sa = SpeakingAttempt.objects.get(pk=pk)
        name = f'recording {pk} (exam attempt {sa.exam_attempt_id or "-"}, question {sa.question_id})'
        try:
            data = client.get_assessment(sa.remote_id)
        except reviewer.ReviewerError as exc:
            counts['unreachable'] += 1
            log(f'{name}: the service did not answer ({exc}); not changed')
            if getattr(exc, 'transient', False):
                log('stopped: the service is down. Run it again later.')
                break
            continue
        raw = services._service_result(data) if isinstance(data, dict) and data.get('status') == 'done' else None
        config = SpeakingConfig.objects.filter(question_id=sa.question_id).first()
        if raw is None or config is None:
            counts['unread'] += 1
            log(f'{name}: no usable scores or the question has no speaking settings; not changed')
            continue
        if not any(services.normalize_result(raw, config)['scores'].values()):
            counts['zero'] += 1
            log(f'{name}: the service says 0 too; not changed')
            continue
        line = _heal(pk, raw, config, apply)
        if line is not None:
            counts['healed'] += 1
            log(f'{name}: {line}')
    return counts
