"""SQL helpers to show WHO a tracking row belongs to (name + phone) without N+1 queries."""
from django.db.models import CharField, F, Q, Value
from django.db.models.functions import Coalesce, Concat, NullIf, Trim

# Event groups used by the staff Activity Monitoring page and the reports.
GROUPS = {
    'video': ('video_play', 'video_pause', 'video_seek', 'video_complete'),
    'violations': ('download_tool_detected', 'adblock_detected', 'screenshot_attempt', 'devtools_open',
                   'right_click', 'copy_text'),
    'learning': ('page_view', 'quiz_start', 'quiz_submit', 'exam_start', 'exam_submit'),
    'focus': ('tab_blur', 'tab_focus', 'idle_start', 'idle_end', 'window_blur'),
}
NOISE = ('scroll', 'click')


def _full(prefix, rel):
    return NullIf(Trim(Concat(F(f'{prefix}{rel}__first_name'), Value(' '), F(f'{prefix}{rel}__last_name'),
                              output_field=CharField())), Value(''))


def annotate_user_name(qs, prefix='user__'):
    """Adds `user_name`: the student's profile name (any track), else the account's full_name."""
    return qs.annotate(user_name=Coalesce(
        _full(prefix, 'student_profile'), _full(prefix, 'ig_student_profile'),
        _full(prefix, 'adult_learner_profile'), NullIf(F(f'{prefix}full_name'), Value('')),
        output_field=CharField()))


def search_users(qs, term, prefix='user__'):
    from core.phone import normalize_phone
    term = (term or '').strip()
    if not term:
        return qs
    q = Q(**{f'{prefix}phone_number__icontains': normalize_phone(term) or term}) | Q(**{f'{prefix}full_name__icontains': term})
    for rel in ('student_profile', 'ig_student_profile', 'adult_learner_profile'):
        q |= Q(**{f'{prefix}{rel}__first_name__icontains': term}) | Q(**{f'{prefix}{rel}__last_name__icontains': term})
    return qs.filter(q)
