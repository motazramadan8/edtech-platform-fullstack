"""The separate "Interactive questions" category. Reads only CheckpointAttempt: it never touches an exam total."""
from collections import OrderedDict

from courses.question_types import SPEAKING

from .models import CheckpointAttempt, LectureCheckpoint
from .services import completes


def results_for_user(user, *, staff_view=False, limit=2000):
    """Per lecture, per checkpoint, every attempt. The student view never carries a correct answer."""
    attempts = list(CheckpointAttempt.objects.filter(user=user)
                    .select_related('checkpoint__lecture', 'course').order_by('created_at', 'id')[:limit])
    lectures: OrderedDict = OrderedDict()
    for a in attempts:
        cp, lecture = a.checkpoint, a.checkpoint.lecture
        group = lectures.setdefault(lecture.pk, {
            'lecture_id': lecture.pk, 'lecture_title': lecture.title,
            'course_id': a.course_id, 'course_title': a.course.title if a.course_id else None,
            'checkpoints': OrderedDict()})
        item = group['checkpoints'].setdefault(cp.pk, {
            'checkpoint_id': cp.pk, 'at_seconds': cp.at_seconds, 'on_wrong': cp.on_wrong,
            'question_text': a.question_snapshot.get('text', ''), 'question_type': a.question_snapshot.get('type', ''),
            'attempts': []})
        row = {'attempt_number': a.attempt_number, 'is_correct': a.is_correct, 'created_at': a.created_at}
        if staff_view:
            row.update(selected_choice_ids=a.selected_choice_ids, text_answer=a.text_answer,
                       choices=a.question_snapshot.get('choices', []))
        item['attempts'].append(row)

    out, totals = [], {'checkpoints': 0, 'completed': 0, 'first_try_correct': 0, 'attempts': len(attempts),
                       'pending_review': 0}
    for group in lectures.values():
        items = list(group.pop('checkpoints').values())
        for item in items:
            tries = item['attempts']
            item['completed'] = any(completes(item['on_wrong'], t['is_correct']) for t in tries)
            item['first_try_correct'] = tries[0]['is_correct'] is True
            item['pending_review'] = any(t['is_correct'] is None for t in tries)
            totals['checkpoints'] += 1
            totals['completed'] += item['completed']
            totals['first_try_correct'] += item['first_try_correct']
            totals['pending_review'] += item['pending_review']
        group['items'] = items
        out.append(group)
    out.reverse()   # most recent lecture first
    return {'summary': totals, 'lectures': out}


def results_for_lecture(lecture):
    rows = []
    for cp in LectureCheckpoint.objects.filter(lecture=lecture).select_related('question').order_by('at_seconds', 'id'):
        attempts = list(cp.attempts.values_list('user_id', 'attempt_number', 'is_correct'))
        if cp.question.question_type == SPEAKING and not attempts:
            continue   # from before Speaking was refused in videos: no student is asked it, so nobody is missing
        users = {u for u, _, _ in attempts}
        first = [ok for _, n, ok in attempts if n == 1]
        done = {u for u, _, ok in attempts if completes(cp.on_wrong, ok)}
        rows.append({'checkpoint_id': cp.pk, 'at_seconds': cp.at_seconds, 'is_active': cp.is_active,
                     'question_text': cp.question.text, 'on_wrong': cp.on_wrong,
                     'students': len(users), 'completed': len(done), 'attempts': len(attempts),
                     'first_try_correct': sum(1 for ok in first if ok is True)})
    return rows
