"""Answer-key lock: once anyone has answered a question, which choice(s) are correct can no longer change.

"Answered" = an exam attempt whose answer snapshot contains the question, or an in-video checkpoint attempt on
it. After that the server refuses marking a choice correct or wrong, and adding or removing a correct choice;
wording (question text, choice text), order and wrong-choice edits stay allowed. Every write path calls in
here: the question bank (dashboard_api.library_serializers.BankQuestionSerializer, also used by the studio's
inline editor), the legacy choices endpoint (dashboard_api.views.DashboardChoiceViewSet) and the Django admin
inline (courses.admin.QuestionChoiceFormSet).
"""
from django.apps import apps
from django.db import connection
from django.utils.translation import gettext_lazy as _
from rest_framework.exceptions import APIException

LOCKED_MESSAGE = _('لا يمكن تغيير الإجابة الصحيحة لهذا السؤال لأن طلاباً أجابوا عليه بالفعل. '
                   'يمكنك تعديل نص السؤال ونصوص الخيارات فقط.')


class AnswerKeyLocked(APIException):
    """400 `{"detail": <message>}` (the same shape both dashboards already show)."""
    status_code = 400
    default_detail = LOCKED_MESSAGE
    default_code = 'answer_key_locked'


def question_has_attempts(question_id):
    if not question_id:
        return False
    CheckpointAttempt = apps.get_model('interactive', 'CheckpointAttempt')
    if CheckpointAttempt.objects.filter(checkpoint__question_id=question_id).exists():
        return True
    AssessmentAttempt = apps.get_model('courses', 'AssessmentAttempt')
    if connection.features.supports_json_field_contains:   # PostgreSQL: one indexed-friendly query
        return AssessmentAttempt.objects.filter(answers__contains=[{'id': question_id}]).exists()
    for answers in AssessmentAttempt.objects.values_list('answers', flat=True).iterator():   # SQLite (dev)
        if any(isinstance(r, dict) and r.get('id') == question_id for r in answers or []):
            return True
    return False


def key_changes(question, incoming):
    """Would replacing the question's choices with `incoming` change which choices are correct?

    `incoming` = the full new choice list as dicts with an optional `id` (an existing choice of this question,
    otherwise a new one) and an optional `is_correct` (missing = unchanged for an existing choice, False for a
    new one). Existing choices left out are deleted.
    """
    if not question or not question.pk:
        return False
    rows = dict(question.choices.values_list('pk', 'is_correct'))
    before = {pk for pk, correct in rows.items() if correct}
    final = {}   # existing id -> its correctness after the write; a repeated id ends as its LAST copy, as written
    for item in incoming:
        cid = item.get('id')
        if cid in rows:
            final[cid] = bool(item.get('is_correct', final.get(cid, rows[cid])))
        elif item.get('is_correct'):
            return True   # a new correct choice
    return {cid for cid, correct in final.items() if correct} != before


def ensure_key_unchanged(question, incoming):
    if key_changes(question, incoming) and question_has_attempts(question.pk):
        raise AnswerKeyLocked()


def ensure_choice_write_allowed(before, after):
    """One choice written on its own. `before`/`after` = (question_id, is_correct), None for create/delete."""
    affected = set()
    if before and before[1] and after != before:
        affected.add(before[0])
    if after and after[1] and after != before:
        affected.add(after[0])
    if any(question_has_attempts(qid) for qid in affected):
        raise AnswerKeyLocked()
