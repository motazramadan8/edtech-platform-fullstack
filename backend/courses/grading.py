"""THE grading implementation (the frontend no longer grades).

Rules:
  * MCQ / TRUE_FALSE: correct iff exactly the single correct choice is selected.
  * MULTI_SELECT:     correct iff the selected set equals the correct set (no partial credit —
                      partial scoring is not part of the current business rules).
  * SHORT_ANSWER:     not auto-graded; recorded for teacher review, excluded from gradable marks.
Marks come from AssessmentQuestion.marks (assessment-specific), never from Question.default_marks.
Submitted attempts store a full snapshot and are never re-graded when content changes.
"""
from decimal import Decimal

from rest_framework.exceptions import ValidationError

TWO = Decimal('0.01')


def fmt(value):
    return str(Decimal(value or 0).quantize(TWO))

from .models import AssessmentAttempt
from .question_types import TYPE_RULES, normalize_question_type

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
        }
    return parsed, duration


def grade(assessment, links, parsed):
    """Pure grading function. `links` = ordered AssessmentQuestion list with question+choices prefetched."""
    records = []
    score = total_scoreable = 0
    marks_awarded = gradable = total = Decimal('0')
    for link in links:
        q = link.question
        qtype = normalize_question_type(q.question_type)
        rules = TYPE_RULES.get(qtype, TYPE_RULES['SHORT_ANSWER'])
        choices = list(q.choices.all())
        valid_ids = {c.id for c in choices}
        correct_ids = sorted(c.id for c in choices if c.is_correct)
        answer = parsed.get(str(q.id), {'selected': [], 'text': ''})
        selected = [i for i in dict.fromkeys(answer['selected']) if i in valid_ids]  # dedupe + ownership
        if rules['max_selected'] == 1:
            selected = selected[:1] if len(selected) <= 1 else []  # >1 for single-answer ⇒ invalid ⇒ wrong
        if qtype == 'MULTI_SELECT' and q.max_selections and len(selected) > q.max_selections:
            selected = []
        marks = Decimal(link.marks)
        total += marks
        awarded = Decimal('0')
        if rules['auto_graded']:
            total_scoreable += 1
            gradable += marks
            is_correct = bool(correct_ids) and sorted(selected) == correct_ids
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


def submit_attempt(*, user, assessment, course, data):
    parsed, duration = parse_submission(data)
    links = list(assessment.assessment_questions.select_related('question')
                 .prefetch_related('question__choices').filter(question__is_active=True))
    result = grade(assessment, links, parsed)
    attempt = AssessmentAttempt.objects.create(
        user=user, assessment=assessment, course=course,
        score=result['score'], total_scoreable=result['total_scoreable'], score_pct=result['score_pct'],
        marks_awarded=result['marks_awarded'], gradable_marks=result['gradable_marks'],
        total_marks=result['total_marks'], grading_version=2,
        duration_seconds=duration, answers=result['records'],
    )
    return attempt, result


def review_payload(assessment, records):
    """Per-question review returned after submission. Correct answers only if the assessment allows it."""
    reveal = assessment.reveal_answers == 'AFTER_SUBMIT'
    return [{
        'question_id': r['id'],
        'is_correct': r['is_correct'],
        'marks': r['marks'],
        'marks_awarded': r['marks_awarded'],
        'selected_ids': r['selected_ids'],
        'correct_choice_ids': r['correct_ids'] if reveal else None,
    } for r in records]
