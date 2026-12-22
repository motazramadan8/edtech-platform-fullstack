"""Speaking business rules: recordings, the reviewer's result, minutes, and the hooks the exam code calls.

The exam code (courses/grading.py, dashboard_api) only calls the functions marked HOOK, and only while the signed
feature `ai_speaking` is on (`is_on()`); with it off none of this runs.
"""
import logging
from datetime import date, timedelta
from decimal import Decimal

from django.core import signing
from django.db import transaction
from django.utils import timezone

from core.feature_entitlements import is_feature_enabled

from . import client as reviewer
from .models import (
    CRITERIA, POLICY_REMOVE, POLICY_TEACHER, POLICY_ZERO, STATUS_FAILED, STATUS_PENDING, STATUS_READY,
    SpeakingAttempt, SpeakingConfig, SpeakingSettings,
)

logger = logging.getLogger(__name__)

SPEAKING = 'SPEAKING'
MS_PER_MIN = 60_000
MAX_UPLOAD_BYTES = 8 * 1024 * 1024   # the service's own limit (config.max_upload_bytes)
AUDIO_TYPES = ('audio/wav', 'audio/x-wav', 'audio/wave', 'audio/webm', 'audio/ogg')
AUDIO_TOKEN_SALT = 'speaking.audio'
AUDIO_TOKEN_TTL = 15 * 60
TWO = Decimal('0.01')


class SpeakingError(Exception):
    """A refusal the view turns into a response: `code` is machine-readable, `message` is Arabic."""

    def __init__(self, code, message, status=403):
        super().__init__(code)
        self.code, self.message, self.status = code, message, status


def is_on():
    return is_feature_enabled('ai_speaking')


def student_ref(user):
    """The opaque id the service sees: never a name, phone or email."""
    return f'u{user.pk}'


def attempt_key(user_id, assessment_id, question_id, no):
    return f'u{user_id}-a{assessment_id}-q{question_id}-n{no}'


def speaking_link(assessment, question_id):
    """The assessment's active SPEAKING question (an AssessmentQuestion with its config), or None."""
    link = (assessment.assessment_questions.select_related('question', 'question__speaking_config')
            .filter(question_id=question_id, question__question_type=SPEAKING, question__is_active=True).first())
    if link is None or not hasattr(link.question, 'speaking_config'):
        return None
    return link


# ── results ──────────────────────────────────────────────────────────────────
def _q(value):
    return Decimal(str(value)).quantize(TWO)


def normalize_result(raw, config):
    """The service's result -> {scores (0..1), points per criterion, transcript, evaluation, word_errors}.

    Scores may come as 0..1 or 0..100 (anything above 1 is read as a percentage), under `scores` or `criteria`."""
    raw = raw if isinstance(raw, dict) else {}
    scores_in = raw.get('scores') or raw.get('criteria') or {}
    scores, points = {}, {}
    for name in CRITERIA:
        try:
            value = float(scores_in.get(name, 0) or 0)
        except (TypeError, ValueError):
            value = 0.0
        value = value / 100 if value > 1 else value
        value = max(0.0, min(1.0, value))
        scores[name] = round(value, 4)
        points[name] = str(_q(Decimal(str(value)) * Decimal(str(config.criteria_points.get(name, 0) or 0))))
    return {'scores': scores, 'points': points, 'transcript': str(raw.get('transcript') or '')[:2000],
            'evaluation': str(raw.get('evaluation') or '')[:1000],
            'word_errors': raw.get('word_errors') if isinstance(raw.get('word_errors'), list) else []}


def total_points(points):
    return sum((Decimal(str(v)) for v in points.values()), Decimal('0'))


def _apply_remote(sa, data, config=None):
    """Copy a service answer ({id, status, result, error}) onto the attempt."""
    if data.get('id'):
        sa.remote_id = str(data['id'])
    state = data.get('status')
    if state == 'done':
        config = config or SpeakingConfig.objects.filter(question_id=sa.question_id).first()
        sa.status = STATUS_READY
        sa.result = normalize_result(data.get('result'), config) if config else (data.get('result') or {})
        sa.error = ''
    elif state == 'failed':
        sa.status, sa.error = STATUS_FAILED, str(data.get('error') or '')[:500]
    else:
        sa.status = STATUS_PENDING


# ── recordings ───────────────────────────────────────────────────────────────
def attempts_left(user, assessment, question_id, config):
    used = SpeakingAttempt.objects.filter(user=user, assessment=assessment, question_id=question_id).count()
    return max(0, config.max_attempts - used)


def minutes_used_up(user, client=None):
    """True when the service says this student has no minutes left. Unknown (no service, an error) is False."""
    client = client or reviewer.get_client()
    if client is None:
        return False
    try:
        return client.student_quota(student_ref(user)).get('student_remaining_ms', 1) <= 0
    except reviewer.ReviewerError:
        return False


def submit_recording(*, user, course, assessment, link, upload, client, attempt_no=None, duration_seconds=None):
    """One recording of a student for one SPEAKING question. Returns (attempt, created).

    Idempotent per attempt number: sending the same `attempt_no` again returns that attempt (and only re-sends the
    audio when the service never accepted it); the service dedups on attempt_key, so nothing is charged twice."""
    config = link.question.speaking_config
    qid = link.question_id
    ctype = (getattr(upload, 'content_type', '') or '').split(';')[0].strip().lower()
    if ctype not in AUDIO_TYPES:
        raise SpeakingError('unsupported_audio', 'نوع الملف الصوتي غير مدعوم.', 415)
    data = upload.read(MAX_UPLOAD_BYTES + 1)
    if not data:
        raise SpeakingError('empty_audio', 'التسجيل فارغ.', 400)
    if len(data) > MAX_UPLOAD_BYTES:
        raise SpeakingError('audio_too_large', 'حجم التسجيل كبير جدًا.', 413)
    if duration_seconds is not None and duration_seconds > config.max_recording_seconds + 1:
        raise SpeakingError('recording_too_long', f'أقصى مدة للتسجيل {config.max_recording_seconds} ثانية.', 400)

    with transaction.atomic():
        type(user).objects.select_for_update().filter(pk=user.pk).first()   # one submit at a time per student
        rows = list(SpeakingAttempt.objects.filter(user=user, assessment=assessment, question_id=qid))
        sa, created = None, False
        if attempt_no is not None:
            sa = next((r for r in rows if r.attempt_no == attempt_no), None)
        if sa is None:
            if len(rows) >= config.max_attempts:
                raise SpeakingError('max_attempts', 'استنفدت عدد محاولات التسجيل المسموح بها لهذا السؤال.')
            no = max((r.attempt_no for r in rows), default=0) + 1
            sa = SpeakingAttempt.objects.create(
                user=user, course=course, assessment=assessment, question_id=qid, attempt_no=no,
                attempt_key=attempt_key(user.pk, assessment.pk, qid, no),
                recording_seconds=min(duration_seconds or 0, config.max_recording_seconds))
            created = True
    if sa.remote_id:
        return sa, False   # already accepted by the service: nothing is sent again
    try:
        out = client.submit(audio=data, content_type=ctype, student_ref=student_ref(user), attempt_id=sa.attempt_key,
                            reference_text=config.reference_text, language=config.language,
                            criteria=config.criteria_points)
    except reviewer.QuotaExhausted:
        if created:
            sa.delete()   # refused: it neither counts as an attempt nor costs minutes
        raise SpeakingError('minutes_used_up', 'انتهت دقائقك المتاحة لأسئلة النطق.') from None
    except reviewer.ReviewerError:
        if created:
            sa.delete()
        raise SpeakingError('service_unavailable', 'خدمة مراجعة النطق غير متاحة الآن، حاول بعد قليل.', 503) from None
    _apply_remote(sa, out, config)
    sa.save()
    return sa, created


def refresh(sa, client=None):
    """Ask the service about a pending attempt (idempotent). Returns True when it changed."""
    if sa.status != STATUS_PENDING or not sa.remote_id:
        return False
    client = client or reviewer.get_client()
    if client is None:
        return False
    try:
        data = client.get_assessment(sa.remote_id)
    except reviewer.ReviewerError:
        return False
    before = sa.status
    _apply_remote(sa, data)
    if sa.status == before:
        return False
    sa.save()
    if sa.status == STATUS_READY:
        settle(sa)
    return True


def refresh_pending(limit=200, client=None):
    """manage.py sync_speaking: refresh pending attempts; drop attempts the service never accepted (a crash between
    creating the row and sending). Returns (checked, changed, dropped)."""
    client = client or reviewer.get_client()
    cutoff = timezone.now() - timedelta(minutes=15)
    dropped = SpeakingAttempt.objects.filter(remote_id='', status=STATUS_PENDING, created_at__lt=cutoff,
                                             exam_attempt__isnull=True).delete()[0]
    checked = changed = 0
    for sa in SpeakingAttempt.objects.filter(status=STATUS_PENDING).exclude(remote_id='').order_by('id')[:limit]:
        checked += 1
        changed += bool(refresh(sa, client))
    return checked, changed, dropped


def student_context(request, user):
    """{minutes_used_up, resets_on, out_of_minutes_policy} for a student, computed once per request (cached on it).
    The service is asked only when the student has any recording at all (a student with none cannot have used minutes
    here); unreachable or unconfigured = not used up (the POST still refuses when the service says so)."""
    cached = getattr(request, '_speaking_ctx', None)
    if cached is not None:
        return cached
    ctx = {'minutes_used_up': False, 'resets_on': None,
           'out_of_minutes_policy': SpeakingSettings.load().out_of_minutes_policy}
    client = reviewer.get_client() if SpeakingAttempt.objects.filter(user=user).exists() else None
    if client is not None:
        try:
            st = client.student_quota(student_ref(user))
            ctx.update(minutes_used_up=st.get('student_remaining_ms', 1) <= 0, resets_on=_resets_on(st))
        except reviewer.ReviewerError:
            pass
    if request is not None:
        request._speaking_ctx = ctx
    return ctx


def question_student_payload(question, user, request):
    """The `speaking` object of a student's question: the config plus this student's own progress."""
    cfg = question.speaking_config
    out = {'reference_text': cfg.reference_text, 'language': cfg.language,
           'max_recording_seconds': cfg.max_recording_seconds, 'max_attempts': cfg.max_attempts,
           'criteria_points': {k: str(v) for k, v in cfg.criteria_points.items()},
           'attempts_made': 0, 'latest_recording_id': None}
    if user is not None and getattr(user, 'is_authenticated', False):
        rows = SpeakingAttempt.objects.filter(user=user, question_id=question.pk)
        out['attempts_made'] = rows.count()
        out['latest_recording_id'] = rows.order_by('-attempt_no').values_list('pk', flat=True).first()
        out.update(student_context(request, user))
    else:
        out.update(minutes_used_up=False, resets_on=None, out_of_minutes_policy=SpeakingSettings.load().out_of_minutes_policy)
    return out


def recent_recordings(user, limit=10):
    rows = SpeakingAttempt.objects.filter(user=user).select_related('assessment').order_by('-created_at', '-id')[:limit]
    return [{'id': r.pk, 'question_id': r.question_id, 'exam_title': r.assessment.title, 'created_at': r.created_at,
             'status': r.status, 'recording_seconds': r.recording_seconds} for r in rows]


def recording_payload(sa, config, *, attempts_left_=None):
    out = {'id': sa.pk, 'status': sa.status, 'attempt_no': sa.attempt_no, 'recording_seconds': sa.recording_seconds,
           'created_at': sa.created_at}
    if attempts_left_ is not None:
        out['attempts_left'] = attempts_left_
    if sa.status == STATUS_READY:
        out.update(points=sa.result.get('points', {}), total_points=str(_q(total_points(sa.result.get('points', {})))),
                   max_points=str(_q(total_points(config.criteria_points))),
                   evaluation=sa.result.get('evaluation', ''), transcript=sa.result.get('transcript', ''),
                   word_errors=sa.result.get('word_errors', []))
    elif sa.status == STATUS_FAILED:
        out['error'] = sa.error
    return out


# ── minutes ──────────────────────────────────────────────────────────────────
def _minutes(ms):
    return None if ms is None else round(ms / MS_PER_MIN, 1)


def add_month(day):
    month = day.month % 12 + 1
    year = day.year + (day.month == 12)
    for d in (day.day, 30, 29, 28):
        try:
            return date(year, month, d)
        except ValueError:
            continue


def usage_payload(user, client):
    st = client.student_quota(student_ref(user))
    return {'used_minutes': _minutes(st.get('student_used_ms')), 'remaining_minutes': _minutes(st.get('student_remaining_ms')),
            'allowance_minutes': _minutes(st.get('student_limit_ms')), 'resets_on': _resets_on(st)}


def _resets_on(standing):
    try:
        return add_month(date.fromisoformat(str(standing['cycle_start']))).isoformat()
    except (KeyError, ValueError, TypeError):
        return None


def pool_payload(client):
    st = client.quota()
    return {'limit_minutes': _minutes(st.get('tenant_limit_ms')), 'used_minutes': _minutes(st.get('tenant_used_ms')),
            'remaining_minutes': _minutes(st.get('tenant_remaining_ms')), 'resets_on': _resets_on(st)}


# ── HOOK: exam submit ────────────────────────────────────────────────────────
def prepare_records(user, assessment, result, answers_raw):
    """HOOK (courses.grading.submit_attempt, before the attempt row is made). For each SPEAKING record: chosen
    recording (`{recording_id}`, default the latest), or the policy when the student has none. Returns a list of
    (record, SpeakingAttempt or None, outcome) for `settle_after_submit`."""
    plan = []
    policy = None
    for rec in result['records']:
        if rec.get('type') != SPEAKING:
            continue
        raw = (answers_raw or {}).get(str(rec['id'])) or {}
        rows = SpeakingAttempt.objects.filter(user=user, assessment=assessment, question_id=rec['id'])
        wanted = raw.get('recording_id')
        if wanted not in (None, ''):
            try:
                sa = rows.filter(pk=int(wanted)).first()
            except (TypeError, ValueError):
                sa = None
            if sa is None:
                raise SpeakingError('bad_recording', 'التسجيل المختار غير صالح.', 400)
        else:
            sa = rows.order_by('-attempt_no').first()
        if sa is not None:
            rec['speaking'] = {'recording_id': sa.pk, 'attempt_no': sa.attempt_no}
            plan.append((rec, sa, 'recorded'))
            continue
        if policy is None:
            policy = SpeakingSettings.load().out_of_minutes_policy
        if minutes_used_up(user):
            rec['speaking'] = {'recording_id': None, 'minutes_used_up': True, 'policy': policy}
            if policy == POLICY_REMOVE:
                result['total_marks'] = result['total_marks'] - Decimal(rec['marks'])
                rec['speaking']['original_marks'] = rec['marks']
                rec['marks'] = '0.00'
            plan.append((rec, None, policy))
        else:
            rec['speaking'] = {'recording_id': None, 'skipped': True}
            plan.append((rec, None, 'skipped'))
    return plan


def settle_after_submit(attempt, plan):
    """HOOK (after the AssessmentAttempt exists): link each recording to it, write the marks that are already known
    (AnswerReview with reviewed_by=None) and finalize the attempt when nothing is left to review."""
    for rec, sa, outcome in plan:
        if sa is not None:
            SpeakingAttempt.objects.filter(pk=sa.pk).update(exam_attempt=attempt)
            sa.exam_attempt = attempt
            if sa.status == STATUS_READY:
                settle(sa, finalize=False)
        elif outcome in (POLICY_REMOVE, POLICY_ZERO, 'skipped'):
            _write_auto_review(attempt, rec['id'], Decimal('0'), '')
        # POLICY_TEACHER: left pending, the teacher decides
    maybe_finalize(attempt)


def _write_auto_review(attempt, question_id, marks, feedback):
    """AnswerReview with reviewed_by=None, unless a person already reviewed this question (a person wins)."""
    from courses.models import AnswerReview
    with transaction.atomic():
        review = AnswerReview.objects.select_for_update().filter(attempt=attempt, question_id=question_id).first()
        if review is not None and review.reviewed_by_id is not None:
            return False
        AnswerReview.objects.update_or_create(
            attempt=attempt, question_id=question_id,
            defaults={'marks_awarded': marks, 'feedback': feedback, 'reviewed_by': None})
    return True


def awarded_marks(sa, marks):
    """The AI points of a ready recording, scaled to the question's marks in this assessment."""
    config = SpeakingConfig.objects.filter(question_id=sa.question_id).first()
    pts = total_points(sa.result.get('points', {}))
    max_pts = total_points(config.criteria_points) if config else Decimal('0')
    marks = Decimal(str(marks))
    if max_pts <= 0:
        return Decimal('0')
    return min(marks, _q(pts * marks / max_pts))


def settle(sa, *, finalize=True):
    """A recording's result is ready and it belongs to a submitted exam attempt: write its marks as an AnswerReview
    by nobody (a person's review of the same question is left alone), then finalize the attempt if possible."""
    attempt = sa.exam_attempt
    if attempt is None or sa.status != STATUS_READY:
        return
    rec = next((r for r in attempt.answers or [] if isinstance(r, dict) and r.get('id') == sa.question_id), None)
    if rec is None or (rec.get('speaking') or {}).get('recording_id') != sa.pk:
        return   # the student chose another attempt for the exam
    from courses.models import AssessmentAttempt
    with transaction.atomic():
        locked = AssessmentAttempt.objects.select_for_update().get(pk=attempt.pk)
        wrote = _write_auto_review(locked, sa.question_id, awarded_marks(sa, rec.get('marks') or '0'),
                                   sa.result.get('evaluation', ''))
        if finalize and wrote:   # a person's review of this question is theirs to finalize
            maybe_finalize(locked)


def maybe_finalize(attempt):
    """Nothing left for a person to mark: record the grade (reviewed_by stays empty: it was graded by the AI)."""
    from courses.grading import effective_records, summarize
    from courses.models import AssessmentAttempt
    attempt.refresh_from_db()
    if attempt.review_status != AssessmentAttempt.REVIEW_PENDING:
        return
    summary = summarize(effective_records(attempt))
    if summary['pending_count']:
        return
    attempt.review_status = AssessmentAttempt.REVIEW_REVIEWED
    attempt.final_marks = Decimal(summary['marks_awarded'])
    attempt.final_pct = summary['pct']
    attempt.reviewed_at = timezone.now()
    attempt.save(update_fields=['review_status', 'final_marks', 'final_pct', 'reviewed_at'])
    from notifications.services import exam_graded
    exam_graded(attempt)


# ── HOOK: review payloads ────────────────────────────────────────────────────
def audio_token(sa):
    return signing.dumps({'a': sa.pk}, salt=AUDIO_TOKEN_SALT)


def read_audio_token(token):
    try:
        return signing.loads(token, salt=AUDIO_TOKEN_SALT, max_age=AUDIO_TOKEN_TTL)['a']
    except (signing.BadSignature, KeyError):
        return None


def enrich_records(attempt, records, *, staff, request=None):
    """HOOK (family_records / staff review detail): add what a SPEAKING answer shows. Students: status, points,
    evaluation. Staff: also transcript, word errors, the signed audio url and the override input."""
    if not is_on():
        return records
    ids = [r['speaking']['recording_id'] for r in records if (r.get('speaking') or {}).get('recording_id')]
    rows = {sa.pk: sa for sa in SpeakingAttempt.objects.filter(pk__in=ids)} if ids else {}
    configs = {c.question_id: c for c in SpeakingConfig.objects.filter(question_id__in=[r['id'] for r in records])}
    for r in records:
        info = r.get('speaking')
        sa = rows.get(info.get('recording_id')) if info else None
        if sa is None:
            continue
        config = configs.get(sa.question_id)
        pts = sa.result.get('points', {})
        info = r['speaking'] = dict(info)   # never touch the stored snapshot
        info.update(status=sa.status, attempt_no=sa.attempt_no, points=pts, evaluation=sa.result.get('evaluation', ''),
                    max_points=config.criteria_points if config else {})
        if staff:
            path = f'/api/dashboard/speaking/audio/{audio_token(sa)}/'
            info.update(audio_url=request.build_absolute_uri(path) if request is not None else path,
                        transcript=sa.result.get('transcript', ''), word_errors=sa.result.get('word_errors', []),
                        override_points=sa.override_points)
    return records


def refresh_for_attempt(attempt, client=None):
    """Staff opened an attempt: pending recordings of it are asked about first (a no-op without any)."""
    for sa in SpeakingAttempt.objects.filter(exam_attempt=attempt, status=STATUS_PENDING).exclude(remote_id=''):
        refresh(sa, client)


def apply_override(attempt, items):
    """HOOK (staff grade): an item may carry `criteria_points` {criterion: points} for a SPEAKING question; the
    question's marks become their sum (scaled to the question's marks) and the points are kept for the review screen.
    Returns the items with `marks_awarded` filled in. Raises ValidationError-like SpeakingError on bad input."""
    from rest_framework.exceptions import ValidationError
    snapshot = {r.get('id'): r for r in attempt.answers or [] if isinstance(r, dict)}
    out = []
    for item in items:
        pts = item.get('criteria_points') if isinstance(item, dict) else None
        if pts is None:
            out.append(item)
            continue
        qid = item.get('question_id')
        rec = snapshot.get(qid)
        sa = SpeakingAttempt.objects.filter(pk=((rec or {}).get('speaking') or {}).get('recording_id')).first()
        config = SpeakingConfig.objects.filter(question_id=qid).first()
        if rec is None or rec.get('type') != SPEAKING or sa is None or config is None or not isinstance(pts, dict):
            raise ValidationError({'answers': f'لا يمكن تحديد درجات المعايير للسؤال {qid}.'})
        clean = {}
        for name in CRITERIA:
            try:
                value = _q(pts.get(name, 0))
            except Exception:
                raise ValidationError({'answers': f'درجة غير صالحة للمعيار {name}.'})
            if value < 0 or value > _q(config.criteria_points.get(name, 0)):
                raise ValidationError({'answers': f'درجة المعيار {name} يجب أن تكون بين 0 و {config.criteria_points.get(name, 0)}.'})
            clean[name] = str(value)
        max_pts = total_points(config.criteria_points)
        marks = Decimal(str(rec.get('marks') or '0'))
        sa.override_points = clean
        sa.save(update_fields=['override_points', 'updated_at'])
        out.append({**item, 'marks_awarded': str(_q(total_points(clean) * marks / max_pts) if max_pts > 0 else 0)})
    return out
