"""THE grading implementation (the frontend no longer grades).

Rules:
  * MCQ / TRUE_FALSE: correct iff exactly the single correct choice is selected.
  * MULTI_SELECT:     correct iff the selected set equals the correct set (no partial credit —
                      partial scoring is not part of the current business rules).
  * SHORT_ANSWER:     not auto-graded; recorded for teacher review, excluded from gradable marks
                      until a teacher marks it (AnswerReview) — see `effective_records`.
Marks come from AssessmentQuestion.marks (assessment-specific), never from Question.default_marks.
Submitted attempts store a full snapshot and are never re-graded when content changes.

Time limit (SEC-3): the exam page records a server start (`start_attempt`) when the student starts. On submit,
for an assessment with a time limit, the stored duration is measured by the server from that start, and a
submission after start + time_limit + EXAM_SUBMIT_GRACE_SECONDS is still accepted and graded (no student work is
lost) but marked late on its start record (`AssessmentStart.submitted_late`). A submit of a timed exam with no start on
record is graded too, but always marked late, with the reason (`AssessmentStart.made_at_submit`), and logged: the time it
took is unknown. (Next release: refused. It is accepted for pages opened before a deploy.)

A timed exam's questions are sent only inside a running sitting (`questions_open`): with the start answer, and with the
exam while that sitting runs. Before it the student sees the number of questions, the marks and the rules.
"""
import unicodedata
import re
import logging
from datetime import timedelta
from decimal import Decimal

from django.conf import settings
from django.db import transaction
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from rest_framework.exceptions import ValidationError

logger = logging.getLogger(__name__)

TWO = Decimal('0.01')


def fmt(value):
    return str(Decimal(value or 0).quantize(TWO))

from core.permissions import is_content_staff

from .models import AnswerReview, AssessmentAttempt, AssessmentStart
from .question_types import TYPE_RULES, normalize_question_type
from .results_detail import details_hidden, family_fields
from .question_types import speaking_enabled as is_speaking_on

MAX_TEXT_ANSWER = 5000
MAX_DURATION_SECONDS = 24 * 3600


def _to_int(value, field):
    try:
        return int(value)
    except (TypeError, ValueError):
        raise ValidationError({field: 'قيمة غير صالحة.'})


def parse_submission(data):
    answers = data.get('answers', {}) or {}
    if not isinstance(answers, dict):
        raise ValidationError({'answers': 'يجب أن تكون الإجابات كائناً.'})
    duration = _to_int(data.get('duration_seconds', 0) or 0, 'duration_seconds')
    duration = max(0, min(duration, MAX_DURATION_SECONDS))
    parsed = {}
    for qid, answer in answers.items():
        if not isinstance(answer, dict):
            raise ValidationError({'answers': f'إجابة غير صالحة للسؤال {qid}.'})
        selected = answer.get('selected_choice_ids', []) or []
        if not isinstance(selected, list):
            raise ValidationError({'answers': f'إجابة غير صالحة للسؤال {qid}.'})
        text = answer.get('text_answer', '') or ''
        if not isinstance(text, str):
            raise ValidationError({'answers': f'إجابة غير صالحة للسؤال {qid}.'})
        parsed[str(qid)] = {
            'selected': [_to_int(v, 'selected_choice_ids') for v in selected],
            'text': text[:MAX_TEXT_ANSWER],
            'recording_id': answer.get('recording_id'),   # a SPEAKING answer (speaking/services.py)
        }
    return parsed, duration


def grade_one(question, selected_ids):
    """Grade one question (the rules in the module docstring). Shared by exams and in-video checkpoints.

    Returns type, rules, choices (prefetched list), the selected ids that count (deduplicated, owned by the
    question, invalid multi-selection on a single-answer question = none), the sorted correct ids, and
    is_correct (None when the type is not auto-graded)."""
    qtype = normalize_question_type(question.question_type)
    rules = TYPE_RULES.get(qtype, TYPE_RULES['SHORT_ANSWER'])
    choices = list(question.choices.all())
    valid_ids = {c.id for c in choices}
    correct_ids = sorted(c.id for c in choices if c.is_correct)
    selected = [i for i in dict.fromkeys(selected_ids) if i in valid_ids]  # dedupe + ownership
    if rules['max_selected'] == 1:
        selected = selected[:1] if len(selected) <= 1 else []  # >1 for single-answer ⇒ invalid ⇒ wrong
    if qtype == 'MULTI_SELECT' and question.max_selections and len(selected) > question.max_selections:
        selected = []
    is_correct = (bool(correct_ids) and sorted(selected) == correct_ids) if rules['auto_graded'] else None
    return {'type': qtype, 'rules': rules, 'choices': choices, 'selected': selected, 'correct_ids': correct_ids,
            'is_correct': is_correct}


def grade(assessment, links, parsed):
    """Pure grading function. `links` = ordered AssessmentQuestion list with question+choices prefetched."""
    records = []
    score = total_scoreable = 0
    marks_awarded = gradable = total = Decimal('0')
    for link in links:
        q = link.question
        answer = parsed.get(str(q.id), {'selected': [], 'text': ''})
        g = grade_one(q, answer['selected'])
        qtype, rules, choices, selected, correct_ids = g['type'], g['rules'], g['choices'], g['selected'], g['correct_ids']
        marks = Decimal(link.marks)
        total += marks
        awarded = Decimal('0')
        if rules['auto_graded']:
            total_scoreable += 1
            gradable += marks
            is_correct = g['is_correct']
            if is_correct:
                score += 1
                awarded = marks
                marks_awarded += marks
        else:
            is_correct = None
        records.append({
            'id': q.id,
            'text': q.text,
            'type': qtype,
            'marks': fmt(marks),
            'marks_awarded': fmt(awarded),
            'selected_ids': selected,
            'text_answer': answer['text'] if not rules['uses_choices'] else '',
            'correct_ids': correct_ids,
            'is_correct': is_correct,
            'choices': [{'id': c.id, 'text': c.text} for c in choices],
        })
    score_pct = round(float(marks_awarded / gradable * 100), 1) if gradable > 0 else 0.0
    return {
        'records': records, 'score': score, 'total_scoreable': total_scoreable, 'score_pct': score_pct,
        'marks_awarded': marks_awarded, 'gradable_marks': gradable, 'total_marks': total,
    }


# ─── Time limit (server start record) ─────────────────────────────────────────
def grace_seconds():
    return max(0, int(getattr(settings, 'EXAM_SUBMIT_GRACE_SECONDS', 60)))


def deadline(start, assessment):
    """Last moment a submission counts as on time, or None when the assessment has no time limit."""
    if not assessment.time_limit:
        return None
    return start.started_at + timedelta(seconds=assessment.time_limit * 60 + grace_seconds())


def _open_starts(user, assessment, course):
    return AssessmentStart.objects.filter(user=user, assessment=assessment, course=course,
                                          attempt__isnull=True).order_by('-started_at', '-id')


# How long a sitting with no deadline of its own counts as "running": an UNTIMED exam may still be resumed this long after
# `closes_at`, and a late submit is accepted this long after the deadline when access ended mid-exam (courses/views.py
# uses the same constant for the running-sitting rule).
EXAM_RUNNING_GRACE = timedelta(hours=3)


def resumable_start(user, assessment, course, now=None):
    """The student's open start that a new start call would return unchanged, or None. Not submitted, and:
    a timed exam: still within its own time limit plus grace;
    an untimed exam: before `closes_at` it never runs out, but once the exam has closed only a start younger than
    EXAM_RUNNING_GRACE resumes (a start from days ago is abandoned, not a sitting in progress).
    The one rule shared by `start_attempt` and the exam payload's `availability.can_resume`, so the page and the
    server cannot disagree."""
    now = now or timezone.now()
    current = _open_starts(user, assessment, course).first()
    if current is None:
        return None
    end = deadline(current, assessment)
    if end is None:
        closed = bool(assessment.closes_at and now > assessment.closes_at)
        return None if closed and now - current.started_at > EXAM_RUNNING_GRACE else current
    return current if now <= end else None


@transaction.atomic
def start_attempt(*, user, assessment, course, resume_only=False):
    """Record (or return) the student's current start. Idempotent: starting again while the current start is
    still running returns it unchanged (the clock is not reset). Only a start whose time (plus grace) is over
    is left as abandoned history and replaced by a new one. Returns (start, created).

    `resume_only`: the student may only continue a running sitting (their access ended or a lock appeared while they
    were inside), so a sitting that ran out since the caller checked is refused, never replaced by a fresh one."""
    # One start at a time per student (the lock of `submit_attempt`): two tabs or a double click open one sitting, one clock.
    type(user).objects.select_for_update(no_key=True).filter(pk=user.pk).first()
    now = timezone.now()
    current = resumable_start(user, assessment, course, now)
    if current is not None:
        return current, False
    if resume_only:
        raise StartRefused(SITTING_OVER)
    from .assessment_rules import start_refusal
    refusal = start_refusal(user, assessment, course, now)
    if refusal is not None:
        raise StartRefused(refusal)
    return AssessmentStart.objects.create(user=user, assessment=assessment, course=course, started_at=now), True


def questions_open(user, assessment, course):
    """May this user see the questions now? Always without a time limit, and for content staff; else only while the
    student's sitting runs: reading a timed exam before the start would be time that nobody counts."""
    if not assessment.time_limit or is_content_staff(user):
        return True
    return course is not None and user.is_authenticated and resumable_start(user, assessment, course) is not None


def sitting_to_record_in(user, assessment, course):
    """False when a recording for this timed exam belongs to no sitting: never started, or its time ended long ago
    (EXAM_RUNNING_GRACE after the deadline: a recording that was on its way when the time ended still arrives)."""
    if not assessment.time_limit:
        return True
    start = _open_starts(user, assessment, course).first()
    return start is not None and timezone.now() <= deadline(start, assessment) + EXAM_RUNNING_GRACE


SITTING_OVER = 'sitting_over'   # resume_only: there is no running sitting left to resume


class StartRefused(Exception):
    """A new start is not allowed by the assessment's rules (courses.assessment_rules); `code` says why."""

    def __init__(self, code):
        super().__init__(code)
        self.code = code


def _claimed_start(data):
    """The `started_at` the client says this submit belongs to (the value the server's start answer gave it), or None
    when it sent none or something unreadable (then the submit is handled exactly as before)."""
    raw = data.get('started_at') if hasattr(data, 'get') else None
    if not isinstance(raw, str) or not raw:
        return None
    parsed = parse_datetime(raw)
    if parsed is None:
        return None
    return parsed if timezone.is_aware(parsed) else timezone.make_aware(parsed)


SITTING_KEY = re.compile(r'[A-Za-z0-9-]{16,64}')


def _sitting_key(data):
    """The page's own name for the sitting, or '' when it sent none or something else (handled as before keys)."""
    raw = data.get('sitting_key') if hasattr(data, 'get') else None
    return raw if isinstance(raw, str) and SITTING_KEY.fullmatch(raw) else ''


def _named_open_start(user, assessment, course, claimed):
    """The start this submit names, when nothing was submitted for it yet, or None."""
    return _open_starts(user, assessment, course).filter(started_at=claimed).first() if claimed is not None else None


def _recorded_key(user, assessment, course, key, claimed):
    """(attempt, result) already recorded under this sitting's key, or None. A sitting whose confirmed start is newer than
    that attempt is another sitting, whatever its key says: its answers are never dropped for an older score. So is one that
    names a start which is still open: nothing was recorded for it, and two sittings can share a key (a tab left open, the
    exam started again in another one)."""
    if not key or _named_open_start(user, assessment, course, claimed) is not None:
        return None
    attempts = AssessmentAttempt.objects.filter(user=user, assessment=assessment, course=course, sitting_key=key)
    if claimed is not None:
        attempts = attempts.filter(submitted_at__gte=claimed)
    attempt = attempts.select_related('start').order_by('submitted_at', 'id').first()
    if attempt is None:
        return None
    start = getattr(attempt, 'start', None)
    return attempt, _recorded_result(attempt, late=bool(start and start.submitted_late))


def _recorded_sitting(user, assessment, course, claimed):
    """I4: the start of an ALREADY SUBMITTED sitting that this submit explicitly names, or None. Only an explicit
    match (the client echoes the start answer's `started_at` unchanged, microseconds included) counts: a submit that names no sitting, or a sitting that has no attempt yet, is never a duplicate, so a
    retake whose start call failed can never have its answers dropped in favour of an older score. A recorded
    attempt never changes, so this needs no lock."""
    if claimed is None:
        return None
    return (AssessmentStart.objects.filter(user=user, assessment=assessment, course=course, attempt__isnull=False,
                                           started_at=claimed)
            .select_related('attempt').order_by('-started_at', '-id').first())


def _submitted_meanwhile(user, assessment, course, claimed, opened, arrived, key):
    """(attempt, result) of this sitting when another submit of it finished after this one arrived, or None. A submit that
    names no sitting belongs to the start that was open when it arrived (`opened`); with no start at all, to the attempt
    recorded since (`arrived`), which nobody could have made in another sitting in that moment."""
    done = _recorded_sitting(user, assessment, course, claimed)   # the named start first: a key can be shared
    if done is not None:
        return done.attempt, _recorded_result(done.attempt, late=done.submitted_late)
    named = _recorded_key(user, assessment, course, key, claimed)
    if named is not None:
        return named
    if claimed is not None:
        return None
    if opened is not None:
        done = AssessmentStart.objects.filter(pk=opened, attempt__isnull=False).select_related('attempt').first()
    else:
        attempt = (AssessmentAttempt.objects.filter(user=user, assessment=assessment, course=course,
                                                    submitted_at__gte=arrived).order_by('submitted_at', 'id').first())
        return attempt and (attempt, _recorded_result(attempt, late=bool(assessment.time_limit)))
    return done and (done.attempt, _recorded_result(done.attempt, late=done.submitted_late))


# Blank although Unicode calls them letters or symbols: the Hangul fillers and the empty Braille pattern.
_BLANK = '\u115f\u1160\u3164\uffa0\u2800'


def _visible(char):
    """Not a space, a control or format character, a bare mark (accent, variation selector) or a blank."""
    return unicodedata.category(char)[0] not in 'CZM' and char not in _BLANK


def _answered(record):
    """Does this graded record hold an answer: a choice of the question, some text, or a recording?"""
    if record['type'] == 'SPEAKING':
        return bool((record.get('speaking') or {}).get('recording_id'))
    return bool(record['selected_ids'] or any(_visible(c) for c in record['text_answer']))


def _speaking_refusal(exc):
    """With the code and the question, so the page can send the other answers without that recording."""
    return ValidationError({'answers': exc.message, 'code': exc.code, **exc.extra})


def submit_attempt(*, user, assessment, course, data):
    since = None
    while True:   # again only when another sitting took a recording that the server had chosen: each round has one less
        try:
            return _submit_attempt(user, assessment, course, data, since)
        except _ChooseAgain as exc:
            since = exc.since


class _ChooseAgain(Exception):
    def __init__(self, since):
        self.since = since


def _submit_attempt(user, assessment, course, data, since=None):
    # I4: the same sitting submitted again (second tab, double click, retry after a network drop) returns the recorded
    # attempt and its grade: nothing is created, no attempt is used up. Decided before anything else, so a duplicate
    # can never fail on the answers it carries (e.g. a speaking recording that has since been used).
    arrived = since[0] if since else timezone.now()
    claimed = _claimed_start(data)
    done = _recorded_sitting(user, assessment, course, claimed)
    if done is not None:
        return done.attempt, _recorded_result(done.attempt, late=done.submitted_late)
    key = _sitting_key(data)
    named = _recorded_key(user, assessment, course, key, claimed)
    if named is not None:   # before looking for an open start: an old abandoned one would be taken for this sitting
        return named
    opened = since[1] if since else _open_starts(user, assessment, course).values_list('pk', flat=True).first()
    parsed, duration = parse_submission(data)
    links = assessment.assessment_questions.select_related('question').prefetch_related('question__choices') \
        .filter(question__is_active=True)
    speaking_on = is_speaking_on()
    if not speaking_on:   # a SPEAKING question is invisible (and ungraded) while its feature is off
        links = links.exclude(question__question_type='SPEAKING')
    links = list(links)
    result = grade(assessment, links, parsed)
    speaking_plan = []
    if speaking_on:
        from speaking import services as speaking
        try:
            speaking_plan = speaking.prepare_records(user, assessment, result, parsed,
                                                     _named_open_start(user, assessment, course, claimed))
        except speaking.SpeakingError as exc:
            done = _submitted_meanwhile(user, assessment, course, claimed, opened, arrived, key)   # its recording was used just now
            if done is not None:
                return done
            raise _speaking_refusal(exc)
    with transaction.atomic():
        # One submit at a time per student. The same sitting submitted twice at the same moment (two tabs whose time ends
        # together, a retry while the first request still runs): the second one waited here, and gets the first one's
        # attempt. PostgreSQL would otherwise skip the start the first one took, and this would become a second attempt.
        type(user).objects.select_for_update(no_key=True).filter(pk=user.pk).first()
        done = _submitted_meanwhile(user, assessment, course, claimed, opened, arrived, key)
        if done is not None:
            return done
        if speaking_plan:
            try:
                speaking.refuse_taken(speaking_plan)
            except speaking.TakenMeanwhile:
                raise _ChooseAgain((arrived, opened))   # out of the lock: choosing may ask the service for the minutes
            except speaking.SpeakingError as exc:
                raise _speaking_refusal(exc)
        now = timezone.now()
        # Lock the current start so two simultaneous submits cannot both claim it.
        # The one this submit names, if it is still open: answers sent long after their time must not take a newer sitting.
        opens = _open_starts(user, assessment, course).select_for_update()
        start = (opens.filter(started_at=claimed).first() if claimed is not None else None) or opens.first()
        from .assessment_rules import ATTEMPTS_USED_UP, NEWER_SITTING, attempts_used, start_refusal
        if assessment.max_attempts:
            # The student's row is locked: two tabs (or an old expired start reused after a newer one) cannot both pass.
            used = attempts_used(user, assessment, course)
            if used >= assessment.max_attempts:
                newest = (AssessmentAttempt.objects.filter(user=user, assessment=assessment, course=course)
                          .order_by('-submitted_at').values_list('submitted_at', flat=True).first())
                # Refuse only a start that predates the latest submission (an old expired start reused after a
                # newer one). A start made after it was allowed when it began, e.g. the limit was lowered while
                # the student was answering: its answers are kept.
                if start is None or (newest is not None and start.started_at <= newest):
                    raise StartRefused(ATTEMPTS_USED_UP)
            elif used + 1 == assessment.max_attempts and start is not None and assessment.time_limit:
                # A forgotten tab whose time is long over must not take the last attempt from the sitting the student is
                # in now. The page keeps these answers and sends them again later: they count if that one is never handed in.
                newer = opens.filter(started_at__gt=start.started_at).first()
                if now > deadline(start, assessment) and newer is not None and now <= deadline(newer, assessment):
                    raise StartRefused(NEWER_SITTING)
        if start is None and assessment.time_limit:
            if not any(_answered(record) for record in result['records']):
                # Nothing was started and nothing answered: there is no work to keep, and no attempt is used up.
                raise ValidationError({'answers': 'لم تصل أي إجابة. أعد تحميل الصفحة لتبدأ الاختبار.'})
            if AssessmentStart.objects.filter(user=user, assessment=assessment, made_at_submit=True).exists():
                # Once is a page from before a deploy; again and again, the marks would tell the right answers.
                raise ValidationError({'answers': 'سبق أن سلّمت هذا الاختبار بدون بدء. أعد تحميل الصفحة وابدأه من جديد.'})
        if start is None:
            # No server start (old client or a direct call): the rules a start would have checked apply here.
            # A submit that belongs to an allowed start is never refused for the close date.
            refusal = start_refusal(user, assessment, course, now)
            if refusal is not None:
                raise StartRefused(refusal)
        late = False
        if start is not None and assessment.time_limit:
            duration = max(0, min(int((now - start.started_at).total_seconds()), MAX_DURATION_SECONDS))
            late = now > deadline(start, assessment)
            if not parsed and now < start.started_at + timedelta(minutes=assessment.time_limit) and any(
                    link.question.question_type != 'SPEAKING' for link in links):
                # A page from before the questions moved to the start answer shows an empty exam. The current page never
                # sends one empty before the time ends, so nothing is recorded: after a reload the sitting goes on.
                raise ValidationError({'answers': 'لم تصل أي إجابة. أعد تحميل الصفحة لتكمل الاختبار.'})
        elif start is None and assessment.time_limit:
            start, late = AssessmentStart(user=user, assessment=assessment, course=course, started_at=now,
                                          made_at_submit=True), True
            logger.warning('exam submit without a server start record, marked late: user=%s assessment=%s course=%s; '
                           'client duration kept', user.pk, assessment.pk, getattr(course, 'pk', None))
        attempt = AssessmentAttempt.objects.create(
            user=user, assessment=assessment, course=course,
            score=result['score'], total_scoreable=result['total_scoreable'], score_pct=result['score_pct'],
            marks_awarded=result['marks_awarded'], gradable_marks=result['gradable_marks'],
            total_marks=result['total_marks'], grading_version=2,
            duration_seconds=duration, answers=result['records'], sitting_key=key,
            review_status=(AssessmentAttempt.REVIEW_PENDING
                           if any(r['is_correct'] is None for r in result['records'])
                           else AssessmentAttempt.REVIEW_AUTO),
        )
        if start is not None:
            start.attempt = attempt
            start.submitted_late = late
            start.save(**({} if start._state.adding else {'update_fields': ['attempt', 'submitted_late']}))
            if late:
                logger.info('late exam submission accepted and marked late: attempt=%s start=%s',
                            attempt.pk, start.pk)
        if speaking_plan:   # before the lock is released: no other sitting can take these recordings from here on
            speaking.link_recordings(attempt, speaking_plan)
    if speaking_plan:
        speaking.settle_after_submit(attempt, speaking_plan)
    result['late'] = late
    return attempt, result


def _recorded_result(attempt, late=False):
    """The result dict of an already-recorded attempt, shaped like grade()'s (for an idempotent re-submit)."""
    return {
        'records': attempt.answers or [], 'score': attempt.score, 'total_scoreable': attempt.total_scoreable,
        'score_pct': attempt.score_pct, 'marks_awarded': attempt.marks_awarded,
        'gradable_marks': attempt.gradable_marks, 'total_marks': attempt.total_marks,
        'late': late, 'duplicate': True,
    }


def submit_totals(attempt, result):
    """The totals and records of the submit answer. An attempt that is already final when the answer is built (a
    Speaking answer the AI has marked, settled right after the submit) answers with its final grade, the one the
    results list and the staff page show; any other attempt answers with the automatic grade, as before."""
    if attempt.review_status != AssessmentAttempt.REVIEW_REVIEWED or attempt.final_pct is None:
        return result
    return {**result, 'score_pct': attempt.final_pct, 'marks_awarded': attempt.final_marks,
            'gradable_marks': attempt.total_marks, 'total_marks': attempt.total_marks,
            'records': effective_records(attempt)}


def questions_withheld(attempt):
    """A timed exam handed in with no start on record is graded, but its questions and answers are not shown to the
    student or parent: a junk submit would otherwise be a way to read them before a clean start. Staff see everything."""
    start = getattr(attempt, 'start', None)
    return start is not None and start.made_at_submit


def review_payload(assessment, records, attempt=None):
    """Per-question review returned after submission. Correct answers only if the assessment allows it."""
    if details_hidden(assessment) or (attempt is not None and questions_withheld(attempt)):
        return []
    reveal = assessment.reveal_answers == 'AFTER_SUBMIT'
    return [{
        'question_id': r['id'],
        'is_correct': r['is_correct'],
        'marks': r['marks'],
        'marks_awarded': r['marks_awarded'],
        'selected_ids': r['selected_ids'],
        'correct_choice_ids': r['correct_ids'] if reveal else None,
    } for r in records]


# ─── Teacher review ───────────────────────────────────────────────────────────
MAX_FEEDBACK = 5000


def _dec(value, default='0'):
    try:
        return Decimal(str(value if value not in (None, '') else default))
    except Exception:  # malformed legacy snapshot
        return Decimal(default)


def effective_records(attempt, reviews=None):
    """The attempt snapshot with teacher reviews applied (read-only; the snapshot is not modified).

    Each record gains: `auto_marks_awarded`, `teacher_marks` (None if not reviewed), `feedback`,
    `needs_review` (manual question without a teacher mark) and `outcome`
    (correct / partial / wrong / pending). `marks_awarded` becomes the effective mark.
    """
    if reviews is None:
        reviews = attempt.answer_reviews.all()
    by_q = {r.question_id: r for r in reviews}
    out = []
    for rec in attempt.answers or []:
        if not isinstance(rec, dict):
            continue
        r = dict(rec)
        qid = r.get('id')
        marks = _dec(r.get('marks'), '1')
        auto = _dec(r.get('marks_awarded'))
        review = by_q.get(qid)
        manual = r.get('is_correct') is None
        if review is not None:
            awarded = min(review.marks_awarded, marks)
        else:
            awarded = Decimal('0') if manual else auto
        if review is None and manual:
            outcome = 'pending'
        elif awarded >= marks and marks > 0:
            outcome = 'correct'
        elif awarded > 0:
            outcome = 'partial'
        else:
            outcome = 'wrong'
        r.update({
            'marks': fmt(marks),
            'auto_marks_awarded': None if manual else fmt(auto),
            'teacher_marks': fmt(review.marks_awarded) if review is not None else None,
            'marks_awarded': fmt(awarded),
            'feedback': review.feedback if review is not None else '',
            'needs_review': manual and review is None,
            'outcome': outcome,
        })
        out.append(r)
    return out


def summarize(records):
    """Totals over effective records: marks earned / total, percentage and pending count."""
    total = sum((_dec(r['marks']) for r in records), Decimal('0'))
    earned = sum((_dec(r['marks_awarded']) for r in records), Decimal('0'))
    pending = sum(1 for r in records if r['needs_review'])
    return {
        'marks_awarded': fmt(earned), 'total_marks': fmt(total), 'pending_count': pending,
        'pct': round(float(earned / total * 100), 1) if total > 0 else 0.0,
    }


def apply_review(attempt, reviewer, data):
    """Save a teacher's per-question marks/comments (+ overall feedback) for one attempt.

    `data` = {"answers": [{"question_id", "marks_awarded", "feedback"}], "feedback": str, "finalize": bool}.
    Marks may be given for any question (teachers may override an auto-graded mark) and must lie in
    [0, question marks]. `finalize` requires every manual question to be marked and records the final
    grade; saving without it is a draft. Re-grading a finalised attempt keeps it finalised.
    """
    from django.db import transaction
    from django.utils import timezone

    if not isinstance(data, dict):
        raise ValidationError({'detail': 'بيانات غير صالحة.'})
    items = data.get('answers', []) or []
    if not isinstance(items, list):
        raise ValidationError({'answers': 'يجب أن تكون قائمة.'})
    feedback = data.get('feedback', attempt.teacher_feedback)
    if not isinstance(feedback, str) or len(feedback) > MAX_FEEDBACK:
        raise ValidationError({'feedback': 'ملاحظات غير صالحة.'})
    finalize = bool(data.get('finalize', False))

    snapshot = {r.get('id'): r for r in (attempt.answers or []) if isinstance(r, dict)}
    cleaned = {}
    for item in items:
        if not isinstance(item, dict):
            raise ValidationError({'answers': 'عنصر غير صالح.'})
        qid = item.get('question_id')
        if qid not in snapshot:
            raise ValidationError({'answers': f'السؤال {qid} ليس ضمن هذه المحاولة.'})
        try:
            marks = Decimal(str(item.get('marks_awarded'))).quantize(TWO)
        except Exception:
            raise ValidationError({'answers': f'درجة غير صالحة للسؤال {qid}.'})
        max_marks = _dec(snapshot[qid].get('marks'), '1')
        if marks < 0 or marks > max_marks:
            raise ValidationError({'answers': f'درجة السؤال {qid} يجب أن تكون بين 0 و {fmt(max_marks)}.'})
        note = item.get('feedback', '') or ''
        if not isinstance(note, str) or len(note) > MAX_FEEDBACK:
            raise ValidationError({'answers': f'تعليق غير صالح للسؤال {qid}.'})
        cleaned[qid] = (marks, note)

    with transaction.atomic():
        attempt = AssessmentAttempt.objects.select_for_update().get(pk=attempt.pk)
        for qid, (marks, note) in cleaned.items():
            AnswerReview.objects.update_or_create(
                attempt=attempt, question_id=qid,
                defaults={'marks_awarded': marks, 'feedback': note, 'reviewed_by': reviewer})
        records = effective_records(attempt, list(attempt.answer_reviews.all()))
        summary = summarize(records)
        if finalize and summary['pending_count']:
            raise ValidationError({'detail': f'لا يمكن اعتماد الدرجة: {summary["pending_count"]} '
                                             'سؤال/أسئلة بدون درجة.'})
        attempt.teacher_feedback = feedback
        first_final = finalize and attempt.review_status != AssessmentAttempt.REVIEW_REVIEWED
        if finalize or attempt.review_status == AssessmentAttempt.REVIEW_REVIEWED:
            attempt.review_status = AssessmentAttempt.REVIEW_REVIEWED
            attempt.final_marks = Decimal(summary['marks_awarded'])
            attempt.final_pct = summary['pct']
            attempt.reviewed_by = reviewer
            attempt.reviewed_at = timezone.now()
        attempt.save(update_fields=['teacher_feedback', 'review_status', 'final_marks', 'final_pct',
                                    'reviewed_by', 'reviewed_at'])
        if first_final:
            from notifications.services import exam_graded
            exam_graded(attempt)  # sent after commit; once per attempt
    return attempt, records, summary


def attempt_grade(attempt):
    """The grade to show anywhere (profile, parent dashboard): the teacher's final grade once
    reviewed, otherwise the auto-graded percentage."""
    if attempt.review_status == AssessmentAttempt.REVIEW_REVIEWED and attempt.final_pct is not None:
        return attempt.final_pct
    return attempt.score_pct


# ─── What students and parents see ────────────────────────────────────────────
def family_records(attempt, *, own=False):
    """Effective answers (teacher marks + comments included) for the student / parent.

    Correct answers are withheld when the assessment is set to never reveal them
    (assessment.reveal_answers == 'NEVER'); the student's own answer and the teacher's comment
    are always shown. Empty for an attempt whose questions are withheld (`questions_withheld`), and while the
    exam's answer details are hidden (courses.results_detail). `own`: the student themselves, not a parent.
    """
    if details_hidden(attempt.assessment) or questions_withheld(attempt):
        return []
    hide = attempt.assessment.reveal_answers == 'NEVER'
    records = effective_records(attempt)
    if is_speaking_on():
        from speaking import services as speaking
        speaking.enrich_records(attempt, records, staff=False, own=own)
    if hide:
        for r in records:
            r['correct_ids'] = []
            r['answers_hidden'] = True
    return records


def graded_by_ai(attempt):
    """The grade is final and no person had a part in it: every manual answer was a Speaking one the AI marked. Needs a
    Speaking answer, so a review whose teacher's account was deleted (reviewed_by empty too) stays the teacher's."""
    return (attempt.review_status == AssessmentAttempt.REVIEW_REVIEWED and attempt.reviewed_by_id is None
            and any(isinstance(r, dict) and r.get('type') == 'SPEAKING' for r in attempt.answers or [])
            and not any(r.reviewed_by_id for r in attempt.answer_reviews.all()))


def family_attempt_summary(attempt):
    """One row of the "My results" list / parent exam list."""
    reviewed = attempt.review_status == AssessmentAttempt.REVIEW_REVIEWED
    pending = 0
    if attempt.review_status == AssessmentAttempt.REVIEW_PENDING:
        pending = summarize(effective_records(attempt))['pending_count']
    details = family_fields(attempt.assessment)
    return {
        'id': attempt.id,
        'assessment_id': attempt.assessment_id,
        'title': attempt.assessment.title,
        'type': attempt.assessment.assessment_type,
        'course_id': attempt.course_id,
        'course_title': attempt.course.title if attempt.course_id else None,
        'submitted_at': attempt.submitted_at,
        'duration_seconds': attempt.duration_seconds,
        'grade_pct': attempt_grade(attempt),
        'auto_pct': attempt.score_pct,
        'marks_awarded': fmt(attempt.final_marks if reviewed and attempt.final_marks is not None
                             else attempt.marks_awarded or 0),
        'total_marks': fmt(attempt.total_marks) if attempt.total_marks is not None else None,
        'review_status': attempt.review_status,
        'graded_by_ai': graded_by_ai(attempt),
        'pending_count': pending,
        'teacher_feedback': '' if details['details_hidden'] else attempt.teacher_feedback,
        'reviewed_at': attempt.reviewed_at,
        'reviewed_by': ((getattr(attempt.reviewed_by, 'full_name', '') or None) if attempt.reviewed_by_id else None),
        'answers_hidden': attempt.assessment.reveal_answers == 'NEVER',
        **details,
    }
