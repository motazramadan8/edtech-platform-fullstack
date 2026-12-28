"""Strengths / weaknesses / mistakes from a student's graded answers.

Shared by the staff student profile, the student's "My results" page and the parent dashboard.
Uses the effective (teacher-reviewed) answers; correct answers are only included when allowed.
"""
from collections import defaultdict

from .grading import effective_records
from .models import AssessmentStart, Question
from .results_detail import details_hidden


def _choice_text(record, ids):
    by_id = {c.get('id'): c.get('text') for c in record.get('choices') or [] if isinstance(c, dict)}
    return [by_id.get(i, '?') for i in ids or []]


def exam_insights(attempts, *, family=False):
    """Per-topic / per-question-type accuracy, strengths, weaknesses and recent mistakes.

    Uses the effective (teacher-reviewed) records. Topics are looked up from the current question
    bank by snapshot question id; questions deleted since are grouped under "no topic".
    family=True (students / parents): correct answers of "never reveal" exams are withheld, and
    so are the mistakes of an attempt with no start on record. An exam whose answer details are still hidden
    (courses.results_detail) is left out.
    """
    # Handed in with no start on record: the questions stay hidden from the family (grading.questions_withheld).
    withheld = set(AssessmentStart.objects.filter(attempt__in=[a.pk for a in attempts], made_at_submit=True)
                   .values_list('attempt_id', flat=True)) if family else set()
    all_records = []
    for a in attempts:
        if family and details_hidden(a.assessment):   # nothing about its questions, not even an accuracy per topic
            continue
        for r in effective_records(a):
            all_records.append((a, r))
    qids = {r.get('id') for _, r in all_records if isinstance(r.get('id'), int)}
    topics = dict(Question.objects.filter(pk__in=qids, topic__isnull=False).values_list('pk', 'topic__name'))

    def bucket():
        return {'questions': 0, 'correct': 0, 'earned': 0.0, 'total': 0.0}

    by_topic, by_type, by_assessment_type = defaultdict(bucket), defaultdict(bucket), defaultdict(bucket)
    mistakes = []
    for a, r in all_records:
        if r['outcome'] == 'pending':
            continue
        earned, total = float(r['marks_awarded']), float(r['marks'])
        for key, store in ((topics.get(r.get('id')) or '', by_topic), (r.get('type') or '', by_type),
                           (a.assessment.assessment_type, by_assessment_type)):
            b = store[key]
            b['questions'] += 1
            b['correct'] += 1 if r['outcome'] == 'correct' else 0
            b['earned'] += earned
            b['total'] += total
        if r['outcome'] in ('wrong', 'partial') and len(mistakes) < 50 and a.pk not in withheld:
            mistakes.append({
                'attempt_id': a.id, 'assessment_title': a.assessment.title, 'submitted_at': a.submitted_at,
                'question_id': r.get('id'), 'question': r.get('text', ''), 'type': r.get('type'),
                'topic': topics.get(r.get('id')),
                'student_answer': r.get('text_answer') or ', '.join(_choice_text(r, r.get('selected_ids'))),
                'correct_answer': (None if family and a.assessment.reveal_answers == 'NEVER'
                                   else ', '.join(_choice_text(r, r.get('correct_ids'))) or None),
                'marks': r['marks'], 'marks_awarded': r['marks_awarded'], 'outcome': r['outcome'],
                'feedback': r.get('feedback', ''),
            })

    def rows(store, label_key):
        out = []
        for key, b in store.items():
            pct = round(b['earned'] / b['total'] * 100, 1) if b['total'] else 0.0
            out.append({label_key: key or None, 'questions': b['questions'], 'correct': b['correct'], 'pct': pct})
        return sorted(out, key=lambda x: x['pct'])

    topic_rows = rows(by_topic, 'topic')
    named = [t for t in topic_rows if t['topic'] and t['questions'] >= 2]
    return {
        'by_topic': topic_rows,
        'by_question_type': rows(by_type, 'type'),
        'by_assessment_type': rows(by_assessment_type, 'assessment_type'),
        'weaknesses': [t for t in named if t['pct'] < 60][:6],
        'strengths': [t for t in reversed(named) if t['pct'] >= 80][:6],
        'mistakes': mistakes,
    }
