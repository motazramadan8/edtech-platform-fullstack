"""Rules shared by the student and staff endpoints (docs/design/interactive-lectures.md §1–§2).

Security rule: nothing built for a student before they submit may contain a correct answer or feedback.
`student_checkpoint_payload` is an explicit allow-list for that reason (never a ModelSerializer over Question).
"""
from django.db import IntegrityError, transaction
from rest_framework.exceptions import APIException, NotFound, ValidationError

from accounts.erasure import hold_account
from courses.grading import grade_one
from courses.models import Question
from courses.question_types import SPEAKING, TYPE_RULES, normalize_question_type
from media_access.signing import signed_url

from .models import ON_WRONG_CONTINUE, ON_WRONG_RETRY, CheckpointAttempt, LectureChapter, LectureCheckpoint

MAX_TEXT_ANSWER = 5000
MAX_SELECTED = 50
MAX_CHAPTERS = 100
MIN_CHAPTER_SECONDS = 5
MAX_TITLE = 120


class AlreadyCompleted(APIException):
    status_code = 409
    default_detail = 'هذا السؤال تمت الإجابة عليه بالفعل.'
    default_code = 'already_completed'


# ── Completion ───────────────────────────────────────────────────────────────
def completes(on_wrong, is_correct) -> bool:
    """Whether one attempt completes its checkpoint. `continue`: any attempt. `retry`: a correct one, or one
    waiting for teacher review (a question edited into a short answer after it was placed under `retry` must not
    ask the student again on every viewing; design §3: "pending_review acts like continue")."""
    return on_wrong == ON_WRONG_CONTINUE or is_correct is not False


def completed_ids(user, checkpoints) -> set[int]:
    """`continue`: any attempt completes it. `retry`: a correct (or pending-review) attempt does."""
    cps = {c.id: c for c in checkpoints}
    if not cps or not user.is_authenticated:
        return set()
    done = set()
    for cp_id, is_correct in CheckpointAttempt.objects.filter(user=user, checkpoint_id__in=cps) \
            .values_list('checkpoint_id', 'is_correct'):
        cp = cps[cp_id]
        if completes(cp.on_wrong, is_correct):
            done.add(cp_id)
    return done


def attempt_counts(user, checkpoint_ids) -> dict[int, int]:
    counts: dict[int, int] = {}
    if not user.is_authenticated:
        return counts
    for cp_id in CheckpointAttempt.objects.filter(user=user, checkpoint_id__in=checkpoint_ids) \
            .values_list('checkpoint_id', flat=True):
        counts[cp_id] = counts.get(cp_id, 0) + 1
    return counts


# ── Student payloads (allow-lists) ───────────────────────────────────────────
def student_question_payload(question, request) -> dict:
    """The question as a student may see it BEFORE answering: no correctness, no feedback, no snapshot."""
    qtype = normalize_question_type(question.question_type)
    rules = TYPE_RULES.get(qtype, {})
    return {
        'id': question.id,
        'question_type': qtype,
        'text': question.text,
        'image': signed_url(question.image, request) if question.image else None,
        'max_selections': (question.max_selections if qtype == 'MULTI_SELECT'
                           else (1 if rules.get('max_selected') == 1 else None)),
        'choices': ([{'id': c.id, 'text': c.text, 'order': c.order} for c in question.choices.all()]
                    if rules.get('uses_choices') else []),
    }


def active_checkpoints(lecture):
    """What the student is asked. A SPEAKING question in a video from before it was refused (validate_checkpoint) is
    left out: the player has no recorder, so asking it would hold the lesson there for good."""
    return list(LectureCheckpoint.objects.filter(lecture=lecture, is_active=True)
                .exclude(question__question_type=SPEAKING)
                .select_related('question').prefetch_related('question__choices').order_by('at_seconds', 'id'))


def effective_at(at_seconds, duration):
    """Where the player asks a question. A question placed past the end of the video (the video was replaced by a
    shorter one) is asked one second before the end instead of never: never silently skipped. The studio flags it
    (`past_end`) so staff can move it."""
    if duration and at_seconds >= duration:
        return max(duration - 1, 0)
    return at_seconds


def student_checkpoint_payload(lecture, user, request) -> list[dict]:
    cps = active_checkpoints(lecture)
    done = completed_ids(user, cps)
    counts = attempt_counts(user, [c.id for c in cps])
    duration = lecture_duration(lecture)
    return [{
        'id': c.id,
        'at_seconds': effective_at(c.at_seconds, duration),
        'on_wrong': c.on_wrong,
        'completed': c.id in done,
        'attempts': counts.get(c.id, 0),
        'question': student_question_payload(c.question, request),
    } for c in cps]


def chapter_payload(lecture) -> list[dict]:
    return [{'id': c.id, 'title': c.title, 'start_seconds': c.start_seconds}
            for c in LectureChapter.objects.filter(lecture=lecture).order_by('start_seconds')]


# ── Answering ────────────────────────────────────────────────────────────────
def parse_answer(data) -> tuple[list[int], str]:
    if not isinstance(data, dict):
        raise ValidationError({'detail': 'إجابة غير صالحة.'})
    selected = data.get('selected_choice_ids', []) or []
    text = data.get('text_answer', '') or ''
    if not isinstance(selected, list) or len(selected) > MAX_SELECTED or not isinstance(text, str):
        raise ValidationError({'detail': 'إجابة غير صالحة.'})
    ids = []
    for v in selected:
        if type(v) is not int:   # no bools, floats or strings
            raise ValidationError({'selected_choice_ids': 'قيمة غير صالحة.'})
        ids.append(v)
    return ids, text[:MAX_TEXT_ANSWER]


def _snapshot(g, question) -> dict:
    return {'text': question.text, 'type': g['type'], 'correct_ids': g['correct_ids'],
            'choices': [{'id': c.id, 'text': c.text, 'is_correct': c.is_correct} for c in g['choices']]}


def submit_answer(*, user, course, checkpoint, data) -> dict:
    """Grade, store the attempt, and return ONLY the verdict and the feedback that verdict allows."""
    selected, text = parse_answer(data)
    for _ in range(5):   # attempt numbers are unique per (user, checkpoint): retry on a concurrent insert
        try:
            with transaction.atomic():
                hold_account(user.pk)   # first, as everywhere; a typed answer is not stored for an erased account
                # Lock the checkpoint and grade under the rule stored NOW (a staff edit in flight waits for us,
                # and we never use a copy loaded before it): `on_wrong` decides whether the answer is revealed.
                checkpoint = LectureCheckpoint.objects.select_for_update().get(pk=checkpoint.pk)
                if not checkpoint.is_active:
                    raise NotFound()
                # Grade only AFTER the lock, from the question as stored now: two simultaneous submits cannot
                # both be graded against a stale copy, and a staff edit in flight is never graded around.
                question = Question.objects.prefetch_related('choices').get(pk=checkpoint.question_id)
                rules = TYPE_RULES.get(normalize_question_type(question.question_type))
                if rules is None or rules.get('ai_reviewed'):   # unknown to this build, or SPEAKING (no recorder here)
                    raise ValidationError({'detail': 'نوع السؤال غير مدعوم.', 'code': 'unsupported_question_type'})
                if not rules['uses_choices'] and not text.strip():
                    # A blank / whitespace-only short answer is not an answer: rejected (400) BEFORE any grading, no
                    # attempt row, nothing sent to teacher review. The student can still answer afterwards.
                    raise ValidationError({'text_answer': 'اكتب إجابتك قبل الإرسال.', 'code': 'blank_answer'})
                g = grade_one(question, selected)
                if g['rules']['uses_choices']:
                    a_selected, a_text = g['selected'], ''
                else:
                    a_selected, a_text = [], text
                existing = list(CheckpointAttempt.objects.select_for_update()
                                .filter(user=user, checkpoint=checkpoint).values_list('is_correct', flat=True))
                if any(completes(checkpoint.on_wrong, c) for c in existing):
                    raise AlreadyCompleted()
                attempt = CheckpointAttempt.objects.create(
                    user=user, checkpoint=checkpoint, course=course, attempt_number=len(existing) + 1,
                    selected_choice_ids=a_selected, text_answer=a_text, is_correct=g['is_correct'],
                    question_snapshot=_snapshot(g, question))
            break
        except IntegrityError:
            continue
    else:   # pragma: no cover - five concurrent submissions from one student
        raise ValidationError({'detail': 'حاول مرة أخرى.'})

    if g['is_correct'] is None:
        return {'verdict': 'pending_review', 'attempt_number': attempt.attempt_number, 'completed': True,
                'feedback': ''}
    if g['is_correct']:
        return {'verdict': 'correct', 'attempt_number': attempt.attempt_number, 'completed': True,
                'feedback': checkpoint.feedback_correct}
    body = {'verdict': 'wrong', 'attempt_number': attempt.attempt_number,
            'completed': checkpoint.on_wrong == ON_WRONG_CONTINUE, 'feedback': checkpoint.feedback_wrong}
    if checkpoint.on_wrong == ON_WRONG_CONTINUE:
        body['correct_choice_ids'] = g['correct_ids']   # after submission only (design Q2); never under `retry`
    return body


# ── Staff-side validation ────────────────────────────────────────────────────
def lecture_duration(lecture):
    return lecture.duration_seconds or None


def validate_chapters(items, duration) -> list[dict]:
    """Whole set: first at 0, strictly increasing, each ≥ MIN_CHAPTER_SECONDS, all inside the video."""
    if duration is None:
        raise ValidationError({'detail': 'مدة الفيديو غير معروفة بعد.', 'code': 'duration_unknown'})
    if not isinstance(items, list) or len(items) > MAX_CHAPTERS:
        raise ValidationError({'chapters': f'من 0 إلى {MAX_CHAPTERS} فصل.'})
    clean, errors = [], {}
    for i, item in enumerate(items):
        title = (item.get('title') or '').strip() if isinstance(item, dict) else ''
        start = item.get('start_seconds') if isinstance(item, dict) else None
        if not title or len(title) > MAX_TITLE:
            errors[i] = f'العنوان مطلوب (حتى {MAX_TITLE} حرف).'
        elif type(start) is not int or start < 0:
            errors[i] = 'وقت البداية غير صالح.'
        elif start >= duration:
            errors[i] = 'وقت البداية بعد نهاية الفيديو.'
        clean.append({'title': title, 'start_seconds': start})
    if not errors and clean:
        clean.sort(key=lambda c: c['start_seconds'])
        if clean[0]['start_seconds'] != 0:
            errors[0] = 'الفصل الأول يجب أن يبدأ عند 0:00.'
        ends = [c['start_seconds'] for c in clean[1:]] + [duration]
        for i, (c, end) in enumerate(zip(clean, ends)):
            if end - c['start_seconds'] < MIN_CHAPTER_SECONDS:
                errors[i] = f'كل فصل لا يقل عن {MIN_CHAPTER_SECONDS} ثوانٍ (ولا يتكرر وقت البداية).'
    if errors:
        raise ValidationError({'chapters': {str(k): v for k, v in errors.items()}})
    return clean


def question_in_assessment(question) -> bool:
    """A question that belongs to an exam or quiz (a link, or the legacy direct FK)."""
    return bool(question.assessment_id) or question.assessment_links.exists()


def validate_checkpoint(*, lecture, at_seconds, question, on_wrong, exclude_id=None):
    duration = lecture_duration(lecture)
    if duration is None:
        raise ValidationError({'detail': 'مدة الفيديو غير معروفة بعد.', 'code': 'duration_unknown'})
    if type(at_seconds) is not int or not 0 <= at_seconds < duration:
        raise ValidationError({'at_seconds': 'الوقت خارج مدة الفيديو.'})
    if on_wrong not in (ON_WRONG_CONTINUE, ON_WRONG_RETRY):
        raise ValidationError({'on_wrong': 'قيمة غير صالحة.'})
    if not question.is_active:
        raise ValidationError({'question': 'السؤال غير نشط.'})
    if question_in_assessment(question):
        # Under `continue` a wrong answer reveals the correct choices, and the student sees the question before
        # the exam: an exam question can never be an in-video question.
        raise ValidationError({'question': 'هذا السؤال مستخدم في امتحان أو اختبار، ولا يمكن وضعه داخل الفيديو. '
                                           'اختر سؤالاً آخر أو انسخه سؤالاً جديداً.', 'code': 'question_in_assessment'})
    qtype = normalize_question_type(question.question_type)
    if qtype == SPEAKING:   # the player has no recorder
        raise ValidationError({'question': 'سؤال النطق مكانه الامتحان، ولا يمكن وضعه داخل الفيديو. اختر سؤالاً من نوع آخر.',
                               'code': 'speaking_in_video'})
    if not TYPE_RULES.get(qtype, {}).get('auto_graded') and on_wrong == ON_WRONG_RETRY:
        raise ValidationError({'on_wrong': 'سؤال الإجابة القصيرة يحتاج "متابعة" (يصححه المعلم).'})
    clash = LectureCheckpoint.objects.filter(lecture=lecture, is_active=True, at_seconds=at_seconds)
    if exclude_id:
        clash = clash.exclude(pk=exclude_id)
    if clash.exists():
        raise ValidationError({'at_seconds': 'يوجد سؤال آخر في نفس الثانية.'})
