"""Speaking business rules: recordings, the reviewer's result, minutes, and the hooks the exam code calls.

The exam code (courses/grading.py, dashboard_api) only calls the functions marked HOOK, and only while the signed
feature `ai_speaking` is on (`is_on()`); with it off none of this runs.
"""
import io
import logging
import math
import wave
from datetime import date, timedelta
from decimal import Decimal

from django.core import signing
from django.core.cache import cache
from django.core.files.base import ContentFile
from django.core.files.storage import default_storage
from django.db import DatabaseError, transaction
from django.db.models import Q
from django.utils import timezone

from accounts.erasure import AccountErased, hold_account
from core.feature_entitlements import is_feature_enabled
from courses.results_detail import details_hidden

from . import client as reviewer
from . import locales
from . import pauses
from .guide import before_recording, judged_pauses, with_result
from .models import (
    MinutesRefusal,
    CRITERIA, POLICY_REMOVE, POLICY_TEACHER, POLICY_ZERO, STATUS_FAILED, STATUS_PENDING, STATUS_READY,
    SpeakingAttempt, SpeakingConfig, SpeakingSettings,
)

logger = logging.getLogger(__name__)

SPEAKING = 'SPEAKING'
MS_PER_MIN = 60_000
MAX_UPLOAD_BYTES = 2 * 1024 * 1024   # the service takes WAV only, 16 kHz mono, <= 2 MiB
WAV_TYPES = ('audio/wav', 'audio/x-wav', 'audio/wave', 'audio/vnd.wave')
MAX_AUDIO_RESPONSE = 4 * 1024 * 1024
AUDIO_DIR = 'speaking/audio'   # private storage (never in media_access.PUBLIC_PREFIXES)
AUDIO_KEEP_FAILED_DAYS = 7
AUDIO_TOKEN_SALT = 'speaking.audio'
AUDIO_TOKEN_TTL = 15 * 60
TWO = Decimal('0.01')


class SpeakingError(Exception):
    """A refusal the view turns into a response: `code` is machine-readable, `message` is Arabic."""

    def __init__(self, code, message, status=403, **extra):
        super().__init__(code)
        self.extra = extra   # more keys of the answer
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
    """The service's result (scores 0-100 {accuracy, fluency, completeness, overall}, transcript, evaluation,
    word_errors [{word, type, index}], billed_seconds; extra keys ignored) -> scores as 0..1, points per criterion."""
    raw = raw if isinstance(raw, dict) else {}
    scores_in = raw.get('scores') if isinstance(raw.get('scores'), dict) else {}
    scores, points = {}, {}
    for name in CRITERIA:
        try:
            value = float(scores_in.get(name, 0) or 0) / 100
        except (TypeError, ValueError):
            value = 0.0
        value = max(0.0, min(1.0, value))
        scores[name] = round(value, 4)
        points[name] = str(_q(Decimal(str(value)) * Decimal(str(config.criteria_points.get(name, 0) or 0))))
    return {'scores': scores, 'points': points, 'transcript': str(raw.get('transcript') or '')[:2000],
            'evaluation': str(raw.get('evaluation') or '')[:5000],
            'word_errors': raw.get('word_errors') if isinstance(raw.get('word_errors'), list) else [],
            'billed_seconds': raw.get('billed_seconds'),
            **pauses.stored(raw.get('pauses'), config.reference_text)}


def total_points(points):
    return sum((Decimal(str(v)) for v in points.values()), Decimal('0'))


RESULT_FIELDS = ('scores', 'word_errors', 'evaluation', 'transcript', 'billed_seconds')


def _storable(value):
    """The service's answer as PostgreSQL can keep it: a NaN or infinite number (never a score) becomes None, and NUL
    characters and lone surrogates leave the text. Either one would make the save fail."""
    if isinstance(value, float) and not math.isfinite(value):
        return None
    if isinstance(value, str):
        return value.replace('\x00', '').encode('utf-8', 'ignore').decode('utf-8')
    if isinstance(value, dict):
        return {_storable(k): _storable(v) for k, v in value.items()}
    return [_storable(v) for v in value] if isinstance(value, list) else value


def _service_result(data):
    """The result fields of a service answer, or None without a number for every criterion. The service sends them at the
    TOP LEVEL of the answer (AssessmentOut in its openapi.json); under `result`, as its API.md says, they are read too."""
    raw = _storable(data['result'] if isinstance(data.get('result'), dict) else data)
    scores = raw.get('scores')
    if not isinstance(scores, dict) or not all(
            isinstance(scores.get(name), (int, float)) and not isinstance(scores[name], bool) and abs(scores[name]) < 1e6
            for name in CRITERIA):
        return None
    found = pauses.read(raw)
    return {**{name: raw.get(name) for name in RESULT_FIELDS}, **({'pauses': found} if found else {})}


NO_SCORES = 'no_scores:'        # `error` of a pending recording: how often the service said done without usable scores
NO_SCORES_WAIT_MINUTES = 60    # the longest wait between two questions about such a recording


def _no_scores_count(sa):
    tail = sa.error[len(NO_SCORES):] if sa.error.startswith(NO_SCORES) else ''
    return int(tail) if tail.isdigit() else 0


def backing_off(sa):
    """The service keeps saying done without scores: ask again after 2, 4, 8 ... minutes, at most every hour."""
    n = _no_scores_count(sa)
    return n > 0 and timezone.now() < sa.updated_at + timedelta(minutes=min(2 ** min(n, 10), NO_SCORES_WAIT_MINUTES))


def _apply_remote(sa, data, config=None):
    """Copy a service answer ({id, status, error, and the result fields when done}) onto the attempt."""
    data = _storable(data)
    if data.get('id'):
        sa.remote_id = str(data['id'])
    state = data.get('status')   # queued | under_review | done | failed
    result = _service_result(data) if state == 'done' else None
    if state == 'done' and result is None:
        # an answer we cannot read is never a zero: the recording stays under review and is asked about again, ever
        # more rarely (backing_off); one error in the log per recording, not one per cron run
        n = _no_scores_count(sa) + 1
        if n == 1:
            logger.error('speaking recording %s: the service says done but gives no usable scores', sa.pk)
        sa.status, sa.error = STATUS_PENDING, f'{NO_SCORES}{n}'
    elif state == 'done':
        config = config or SpeakingConfig.objects.filter(question_id=sa.question_id).first()
        sa.status = STATUS_READY
        sa.result = normalize_result(result, config) if config else result
        sa.error = ''
        billed = result['billed_seconds']
        if isinstance(billed, (int, float)) and 0 < billed < 1000:
            sa.recording_seconds = int(round(billed))
        drop_audio(sa)
    elif state == 'failed':
        sa.status, sa.error = STATUS_FAILED, str(data.get('error') or '')[:500]
    else:
        sa.status = STATUS_PENDING


# ── recordings ───────────────────────────────────────────────────────────────
def current_rows(user, assessment_id, question_id, start=None):
    """The recordings of the exam run in progress: not yet tied to a submitted attempt and made since the open start
    (a retake never sees or re-links the recordings of an earlier attempt). `start`: the sitting a submit names, when a
    newer one may be open too."""
    from courses.models import AssessmentStart
    rows = SpeakingAttempt.objects.filter(user=user, assessment_id=assessment_id, question_id=question_id,
                                          exam_attempt__isnull=True)
    start = start or (AssessmentStart.objects.filter(user=user, assessment_id=assessment_id, attempt__isnull=True)
                      .order_by('-started_at', '-id').first())
    return rows.filter(created_at__gte=start.started_at) if start is not None else rows


def before_next_start(rows, start):
    """Those of `rows` made before the student's next start of the exam: the sitting's own recordings."""
    from courses.models import AssessmentStart
    after = (AssessmentStart.objects.filter(user=start.user_id, assessment_id=start.assessment_id,
                                            started_at__gt=start.started_at)
             .order_by('started_at').values_list('started_at', flat=True).first())
    return rows.filter(created_at__lt=after) if after is not None else rows


def sitting_over(user, assessment, course):
    """The student submitted this exam and has not started it again: a recording now would belong to no sitting, use
    minutes and count for nothing. A student with neither a start nor a submit (the start call failed) may record."""
    from courses.models import AssessmentAttempt, AssessmentStart
    mine = {'user': user, 'assessment': assessment, 'course': course}
    return (AssessmentAttempt.objects.filter(**mine).exists()
            and not AssessmentStart.objects.filter(attempt__isnull=True, **mine).exists())


def sitting_number(sa, rows):
    """The number of a recording inside its exam sitting (1, 2, ...), which is what people and the student app count by.
    `rows`: that sitting's recordings of the question. The stored `attempt_no` runs across sittings (it makes the key
    sent to the service unique), so it is only the answer for a recording that is not in `rows`."""
    ids = [r.pk for r in sorted(rows, key=lambda r: r.attempt_no)]
    return ids.index(sa.pk) + 1 if sa.pk in ids else sa.attempt_no


def next_start_is_new(user, assessment_id):
    """Opening the exam now begins a new sitting: the last one was submitted, or its time is over (the same rule as
    courses.grading.start_attempt). The page loads the question before it calls start, so the recordings of the old
    sitting must already be gone from the payload. With neither a start nor a submit nothing is hidden."""
    from courses.grading import deadline
    from courses.models import AssessmentAttempt, AssessmentStart
    start = (AssessmentStart.objects.filter(user=user, assessment_id=assessment_id, attempt__isnull=True)
             .select_related('assessment').order_by('-started_at', '-id').first())
    if start is None:
        return AssessmentAttempt.objects.filter(user=user, assessment_id=assessment_id).exists()
    end = deadline(start, start.assessment)
    return end is not None and timezone.now() > end


def attempts_left(user, assessment, question_id, config):
    return max(0, config.max_attempts - current_rows(user, assessment.pk, question_id).count())


def minutes_used_up(user, client=None):
    """True when the service says this student has no minutes left. Unknown (no service, an error) is False."""
    client = client or reviewer.get_client()
    if client is None:
        return False
    try:
        return no_minutes(client.student_quota(student_ref(user)))
    except reviewer.ReviewerError:
        return False


def no_minutes(standing):
    """The student's own minutes or the academy's pool are used up: the service refuses in both cases."""
    return standing.get('student_remaining_ms', 1) <= 0 or standing.get('tenant_remaining_ms', 1) <= 0


def sitting_refusals(user, assessment_id, question_id, start=None):
    """The minutes refusals of the exam run in progress (since its open start, else since the last submit). `start`: see
    `current_rows`."""
    from courses.models import AssessmentAttempt, AssessmentStart
    mine = {'user': user, 'assessment_id': assessment_id}
    rows = MinutesRefusal.objects.filter(question_id=question_id, **mine)
    since = ((start and start.started_at)
             or AssessmentStart.objects.filter(attempt__isnull=True, **mine).order_by('-started_at', '-id')
             .values_list('started_at', flat=True).first()
             or AssessmentAttempt.objects.filter(**mine).order_by('-submitted_at').values_list('submitted_at', flat=True).first())
    return rows.filter(created_at__gte=since) if since is not None else rows


def remember_refusal(user, assessment, question_id, code):
    if not sitting_refusals(user, assessment.pk, question_id).exists():   # one per run is enough
        MinutesRefusal.objects.create(user=user, assessment=assessment, question_id=question_id, code=str(code)[:64])


def remember_standing(ref, standing):
    cache.set(f'speaking:standing:{ref}', standing, 24 * 3600)


def recall_standing(ref):
    return cache.get(f'speaking:standing:{ref}')


def check_wav(upload):
    """Validate an uploaded WAV before anything is stored or sent. Returns (bytes, duration_seconds)."""
    ctype = (getattr(upload, 'content_type', '') or '').split(';')[0].strip().lower()
    if ctype not in WAV_TYPES:
        raise SpeakingError('unsupported_audio', 'الملف لازم يكون تسجيل بصيغة WAV.', 415)
    if upload.size is not None and upload.size > MAX_UPLOAD_BYTES:   # size is known before the body is read
        raise SpeakingError('audio_too_large', 'حجم التسجيل أكبر من 2 ميجابايت.', 413)
    data = upload.read(MAX_UPLOAD_BYTES + 1)
    if not data:
        raise SpeakingError('empty_audio', 'التسجيل فاضي.', 400)
    if len(data) > MAX_UPLOAD_BYTES:
        raise SpeakingError('audio_too_large', 'حجم التسجيل أكبر من 2 ميجابايت.', 413)
    try:
        with wave.open(io.BytesIO(data)) as w:
            rate, channels, frames = w.getframerate(), w.getnchannels(), w.getnframes()
    except (wave.Error, EOFError):
        raise SpeakingError('unsupported_audio', 'الملف مش تسجيل WAV (PCM) صالح.', 415) from None
    if rate != 16000 or channels != 1:
        raise SpeakingError('bad_audio_format', 'التسجيل لازم يكون 16 كيلو هرتز، قناة واحدة (mono).', 400)
    return data, frames / rate


def save_audio(sa, data):
    path = f'{AUDIO_DIR}/{sa.attempt_key}.wav'
    if default_storage.exists(path):
        default_storage.delete(path)
    sa.audio_path = default_storage.save(path, ContentFile(data))
    sa.save(update_fields=['audio_path', 'updated_at'])


def drop_audio(sa):
    """The service has the audio and the result is in: the LMS copy is no longer needed."""
    if sa.audio_path:
        try:
            default_storage.delete(sa.audio_path)
        except Exception:   # a missing file is fine
            logger.warning('speaking audio cleanup failed for %s', sa.pk)
        sa.audio_path = ''


def send(sa, client, data=None):
    """Forward a stored recording to the service with its own attempt key (the service dedups on it). Returns True
    when the service accepted it; False on a transient problem (the row stays pending and sync_speaking re-sends)."""
    config = SpeakingConfig.objects.get(question_id=sa.question_id)
    if data is None:
        try:
            with default_storage.open(sa.audio_path) as f:
                data = f.read()
        except Exception:
            return False
    out = client.submit(audio=data, content_type='audio/wav', student_ref=student_ref(sa.user), attempt_id=sa.attempt_key,
                        reference_text=config.reference_text, locale=config.language,
                        criteria=config.criteria_points)
    _apply_remote(sa, out, config)
    _store(sa)
    return True


def submit_recording(*, user, course, assessment, link, upload, client, attempt_no=None, take_id=''):
    """One recording of a student for one SPEAKING question. Returns (attempt, created).

    Idempotent per recording: sending the same `take_id` again returns that attempt (and only re-sends the audio when
    the service never accepted it). A caller without a take_id (an app loaded before it existed) is matched by
    `attempt_no`, counted inside the sitting (see `sitting_number`), which cannot tell a new take from a resend. A service outage never loses the recording: it is kept privately, the
    attempt stays pending and `sync_speaking` re-sends it with the same key (nothing is charged twice)."""
    config = link.question.speaking_config
    qid = link.question_id
    data, seconds = check_wav(upload)
    if seconds > config.max_recording_seconds + 1:
        raise SpeakingError('recording_too_long', f'أقصى مدة للتسجيل {config.max_recording_seconds} ثانية.', 400)

    with transaction.atomic():
        hold_account(user.pk)   # one submit at a time per student, and none of an account erased meanwhile
        rows = list(current_rows(user, assessment.pk, qid).order_by('attempt_no'))
        sa, created = None, False
        if take_id:
            sa = next((r for r in rows if r.take_id == take_id), None)
        elif attempt_no is not None and 1 <= attempt_no <= len(rows):
            sa = rows[attempt_no - 1]
        if sa is None:
            if len(rows) >= config.max_attempts:
                raise SpeakingError('max_attempts', 'استنفدت عدد محاولات التسجيل المسموح بها لهذا السؤال.',
                                    latest_recording_id=rows[-1].pk if rows else None)
            last = SpeakingAttempt.objects.filter(user=user, assessment=assessment, question_id=qid) \
                .order_by('-attempt_no').values_list('attempt_no', flat=True).first() or 0
            no = last + 1
            sa = SpeakingAttempt.objects.create(
                user=user, course=course, assessment=assessment, question_id=qid, attempt_no=no, take_id=take_id,
                attempt_key=attempt_key(user.pk, assessment.pk, qid, no),
                recording_seconds=min(int(round(seconds)), config.max_recording_seconds))
            created = True
    if sa.remote_id:
        return sa, False   # already accepted by the service: nothing is sent again
    try:
        with transaction.atomic():
            hold_account(user.pk)   # an erasure since the row was made has passed: the voice is not stored after it
            save_audio(sa, data)
    except AccountErased:
        raise
    except Exception:
        if created:
            sa.delete()
        raise SpeakingError('service_unavailable', 'تعذّر حفظ التسجيل، حاول مرة أخرى.', 503) from None
    try:
        send(sa, client, data)
    except reviewer.QuotaExhausted as exc:
        remember_refusal(user, assessment, qid, exc.code)
        drop_audio(sa)
        if created:
            sa.delete()   # refused: it neither counts as an attempt nor costs minutes
        else:   # a re-send of an earlier attempt: keep the row, but it is final
            sa.status, sa.error = STATUS_FAILED, 'minutes_used_up'
            sa.save()
        raise SpeakingError('minutes_used_up', 'انتهت دقائقك المتاحة لأسئلة النطق.') from None
    except reviewer.TextRejected:
        logger.error('speaking question %s has a text without a word: the service refuses every recording of it', qid)
        drop_audio(sa)
        if created:
            sa.delete()
        else:
            sa.status, sa.error = STATUS_FAILED, 'question_without_words'
            sa.save()
        raise SpeakingError('question_without_words', 'فيه مشكلة في نص السؤال ده، مش في تسجيلك. كلّم مدرسك.', 409) from None
    except reviewer.AudioRejected as exc:
        drop_audio(sa)
        if created:
            sa.delete()
        else:
            sa.status, sa.error = STATUS_FAILED, f'audio_rejected_{exc.status}'
            sa.save()
        code, msg, st = {413: ('audio_too_large', 'حجم التسجيل أكبر من المسموح.', 413),
                         415: ('unsupported_audio', 'صيغة التسجيل غير مدعومة.', 415)}.get(
            exc.status, ('bad_audio_format', 'التسجيل لازم يكون WAV بتردد 16 كيلو هرتز، mono.', 400))
        raise SpeakingError(code, msg, st) from None
    except reviewer.ReviewerError:
        logger.warning('speaking recording %s kept for re-send (service unavailable)', sa.pk)   # stays pending
    return sa, created


def _exam_attempt_id(sa):
    return SpeakingAttempt.objects.filter(pk=sa.pk).values_list('exam_attempt_id', flat=True).first()


def _store(sa):
    """Save the service's answer and, when the recording is an exam's answer, its marks. The exam attempt is locked before the
    recording, like staff grading and speaking.heal do. The student may submit the exam while the service is being asked:
    the link is read again on both sides of the save and never written here, so no result is left without its marks."""
    from courses.models import AssessmentAttempt
    with transaction.atomic():
        try:
            hold_account(sa.user_id)
        except AccountErased:
            return   # erased while the service was being asked: its words must not come back (accounts/erasure.py)
        sa.exam_attempt_id = _exam_attempt_id(sa)
        if sa.exam_attempt_id is not None:
            AssessmentAttempt.objects.select_for_update().filter(pk=sa.exam_attempt_id).first()
        sa.save(update_fields=['remote_id', 'status', 'result', 'error', 'recording_seconds', 'audio_path', 'updated_at'])
        settle(sa)
        linked = _exam_attempt_id(sa)   # the save waited for a submit that was linking this recording
    if linked != sa.exam_attempt_id:
        sa.exam_attempt_id = linked
        settle(sa)


def refresh(sa, client=None):
    """Ask the service about a pending attempt (idempotent). Returns True when it changed."""
    if sa.status != STATUS_PENDING or not sa.remote_id or backing_off(sa):
        return False
    client = client or reviewer.get_client()
    if client is None:
        return False
    try:
        data = client.get_assessment(sa.remote_id)
    except reviewer.ReviewerError:
        return False
    before, error = sa.status, sa.error
    _apply_remote(sa, data)
    if sa.status == before:
        if sa.error != error:
            sa.save(update_fields=['error', 'updated_at'])   # updated_at: when the wait begins
        return False
    _store(sa)
    return True


def refresh_pending(limit=200, client=None):
    """manage.py sync_speaking: re-send recordings the service never accepted (same key), refresh pending ones, and
    clean up kept audio. A recording is never dropped or scored zero here. Returns (checked, changed, resent)."""
    client = client or reviewer.get_client()
    checked = changed = resent = 0
    if client is not None:
        for sa in SpeakingAttempt.objects.filter(status=STATUS_PENDING, remote_id='').exclude(audio_path='') \
                .order_by('id')[:limit]:
            try:
                resent += bool(send(sa, client))
            except reviewer.QuotaExhausted:
                sa.status, sa.error = STATUS_FAILED, 'minutes_used_up'
                drop_audio(sa)
                sa.save(update_fields=['status', 'error', 'audio_path', 'updated_at'])
            except reviewer.TextRejected:
                sa.status, sa.error = STATUS_FAILED, 'question_without_words'
                drop_audio(sa)
                sa.save(update_fields=['status', 'error', 'audio_path', 'updated_at'])
            except reviewer.AudioRejected as exc:
                sa.status, sa.error = STATUS_FAILED, f'audio_rejected_{exc.status}'
                drop_audio(sa)
                sa.save(update_fields=['status', 'error', 'audio_path', 'updated_at'])
            except reviewer.ReviewerError as exc:
                if exc.transient or str(exc) in ('status 401', 'status 403'):
                    break   # the service is down or the key is wrong: every row would fail alike, try next run
                logger.warning('speaking recording %s skipped by sync: %s', sa.pk, exc)   # one bad row never blocks the rest
            except DatabaseError:
                logger.exception('speaking recording %s could not be saved', sa.pk)
    for sa in SpeakingAttempt.objects.filter(status=STATUS_PENDING).exclude(remote_id='').order_by('id').iterator():
        if backing_off(sa):
            continue   # not counted: many of these never keep newer recordings waiting
        if checked >= limit:
            break
        checked += 1
        try:
            changed += bool(refresh(sa, client))
        except DatabaseError:   # one recording that cannot be saved never keeps the others waiting
            logger.exception('speaking recording %s could not be saved', sa.pk)
    # audio of finished recordings goes (ready ones are dropped on arrival; failed ones after a week)
    old = timezone.now() - timedelta(days=AUDIO_KEEP_FAILED_DAYS)
    for sa in SpeakingAttempt.objects.exclude(audio_path='').exclude(status=STATUS_PENDING).filter(updated_at__lt=old):
        drop_audio(sa)
        sa.save(update_fields=['audio_path'])
    return checked, changed, resent


def student_context(request, user):
    """{minutes_used_up, resets_on, out_of_minutes_policy} for a student, computed once per request (cached on it).
    The service is asked only when the student has any recording or was ever refused one for minutes (the academy's pool
    can be empty before their first recording); unreachable or unconfigured = not used up (the POST still refuses when the service says so)."""
    cached = getattr(request, '_speaking_ctx', None)
    if cached is not None:
        return cached
    ctx = {'minutes_used_up': False, 'resets_on': None,
           'out_of_minutes_policy': SpeakingSettings.load().out_of_minutes_policy}
    asked = SpeakingAttempt.objects.filter(user=user).exists() or MinutesRefusal.objects.filter(user=user).exists()
    client = reviewer.get_client() if asked else None
    if client is not None:
        try:
            st = client.student_quota(student_ref(user))
            remember_standing(student_ref(user), st)
            ctx.update(minutes_used_up=no_minutes(st), resets_on=_resets_on(st))
        except reviewer.ReviewerError:
            pass
    if request is not None:
        request._speaking_ctx = ctx
    return ctx


def question_student_payload(question, assessment_id, user, request):
    """The `speaking` object of a student's question: the config plus this student's own progress."""
    cfg = question.speaking_config
    out = {'reference_text': cfg.reference_text, 'language': cfg.language, 'language_name': locales.name_of(cfg.language),
           'max_recording_seconds': cfg.max_recording_seconds, 'max_attempts': cfg.max_attempts,
           'criteria_points': {k: str(v) for k, v in cfg.criteria_points.items()},
           'attempts_made': 0, 'latest_recording_id': None}
    guide = before_recording(question, request)
    if guide is not None:   # absent otherwise: the answer is as it was without the feature
        out['guide'] = guide
    if user is not None and getattr(user, 'is_authenticated', False):
        rows = current_rows(user, assessment_id, question.pk)
        if next_start_is_new(user, assessment_id):
            rows = rows.none()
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


def word_errors(sa):
    """The recording's wrong words: the word, its type, its place in the reference text and its explanation (the service
    may call that `evaluation`). Nothing else the service sends goes to a student or parent."""
    out = []
    for w in sa.result.get('word_errors') or []:
        if not isinstance(w, dict) or not isinstance(w.get('word'), str):
            continue
        item = {k: w[k] for k in ('word', 'type', 'index') if w.get(k) is not None}
        text = w['explanation'] if 'explanation' in w else w.get('evaluation')
        if text and isinstance(text, str):
            item['explanation'] = text
        out.append(item)
    return out


def recording_payload(sa, config, *, attempts_left_=None, request=None):
    number = sitting_number(sa, current_rows(sa.user, sa.assessment_id, sa.question_id))
    out = {'id': sa.pk, 'status': sa.status, 'attempt_no': number, 'recording_seconds': sa.recording_seconds,
           'created_at': sa.created_at}
    if attempts_left_ is not None:
        out['attempts_left'] = attempts_left_
    if sa.status == STATUS_READY and details_hidden(sa.assessment):
        out['details_hidden'] = True   # the student knows it is marked; the result waits (courses.results_detail)
    elif sa.status == STATUS_READY:
        out.update(points=sa.result.get('points', {}), total_points=str(_q(total_points(sa.result.get('points', {})))),
                   max_points=str(_q(total_points(config.criteria_points))),
                   evaluation=sa.result.get('evaluation', ''), transcript=sa.result.get('transcript', ''),
                   word_errors=word_errors(sa))
        guide = with_result(sa, config, request)
        if guide is not None:
            out['guide'] = guide
        judged = judged_pauses(sa, config)
        if judged is not None:
            out['pauses'] = judged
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
    remember_standing(student_ref(user), st)
    return {'used_minutes': _minutes(st.get('student_used_ms')), 'remaining_minutes': _minutes(st.get('student_remaining_ms')),
            'allowance_minutes': _minutes(st.get('student_limit_ms')), 'resets_on': _resets_on(st),
            'minutes_used_up': no_minutes(st)}   # the pool too, as the exam's own answer (student_context)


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
def bad_recording(question_id):
    return SpeakingError('bad_recording', 'التسجيل المختار غير صالح.', 400, question_id=question_id)


class TakenMeanwhile(Exception):
    """The latest recording, which this submit did not name, went to another sitting's submit: choose again."""


def refuse_taken(plan):
    """Under the lock on the student's row: a recording of this plan went to another sitting's submit since it was read. One the
    page named is refused; for one the server chose itself, `TakenMeanwhile`."""
    chosen = {sa.pk: (rec['id'], outcome) for rec, sa, outcome in plan if sa is not None}
    if not chosen:
        return
    taken = set(SpeakingAttempt.objects.filter(pk__in=chosen, exam_attempt__isnull=False).values_list('pk', flat=True))
    for pk, (question_id, outcome) in chosen.items():
        if pk in taken and outcome == 'named':
            raise bad_recording(question_id)
    if taken:
        raise TakenMeanwhile


def prepare_records(user, assessment, result, answers_raw, start=None):
    """HOOK (courses.grading.submit_attempt, before the attempt row is made). For each SPEAKING record: chosen
    recording (`{recording_id}`, default the latest), or the policy when the student has none. Returns a list of
    (record, SpeakingAttempt or None, outcome) for `settle_after_submit`. `start`: the open start this submit names; the
    student may have begun a newer sitting since, whose recordings are not this one's."""
    plan = []
    policy = None
    used_up = None   # asked of the service at most once per submit
    for rec in result['records']:
        if rec.get('type') != SPEAKING:
            continue
        raw = (answers_raw or {}).get(str(rec['id'])) or {}
        rows = current_rows(user, assessment.pk, rec['id'], start)   # this exam run's recordings only
        wanted = raw.get('recording_id')
        if wanted not in (None, ''):
            try:
                sa = rows.filter(pk=int(wanted)).first()
            except (TypeError, ValueError):
                sa = None
            if sa is None:
                raise bad_recording(rec['id'])
        else:
            own = before_next_start(rows, start) if start is not None else rows
            sa = own.order_by('-attempt_no').first()
        if sa is not None:
            rec['speaking'] = {'recording_id': sa.pk, 'attempt_no': sitting_number(sa, rows)}
            plan.append((rec, sa, 'latest' if wanted in (None, '') else 'named'))
            continue
        if policy is None:
            policy = SpeakingSettings.load().out_of_minutes_policy
        if used_up is None:
            used_up = minutes_used_up(user)
        if used_up or sitting_refusals(user, assessment.pk, rec['id'], start).exists():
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


def link_recordings(attempt, plan):
    """HOOK (as soon as the AssessmentAttempt exists, under the lock on the student's row): these recordings are its own."""
    SpeakingAttempt.objects.filter(pk__in=[sa.pk for _, sa, _ in plan if sa is not None]).update(exam_attempt=attempt)


def settle_after_submit(attempt, plan):
    """HOOK (after `link_recordings`, outside the lock): write the marks that are already known
    (AnswerReview with reviewed_by=None) and finalize the attempt when nothing is left to review."""
    for rec, sa, outcome in plan:
        if sa is not None:
            sa.refresh_from_db()   # its result may have arrived since the submit began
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
        # the AI's evaluation is shown from the recording (enrich_records), never as the teacher's comment
        wrote = _write_auto_review(locked, sa.question_id, awarded_marks(sa, rec.get('marks') or '0'), '')
        if finalize and wrote:   # a person's review of this question is theirs to finalize
            maybe_finalize(locked)


def maybe_finalize(attempt):
    """Nothing left for a person to mark: record the grade (reviewed_by stays empty: it was graded by the AI). Decided on the
    locked row: the submit and an arriving result may both get here, and the student is told once."""
    from courses.grading import effective_records, summarize
    from courses.models import AssessmentAttempt
    with transaction.atomic():
        AssessmentAttempt.objects.select_for_update().filter(pk=attempt.pk).first()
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
def audio_token(sa, staff_id):
    return signing.dumps({'a': sa.pk, 'u': staff_id}, salt=AUDIO_TOKEN_SALT)


def read_audio_token(token):
    """(recording id, staff user id it was issued to) or (None, None)."""
    try:
        data = signing.loads(token, salt=AUDIO_TOKEN_SALT, max_age=AUDIO_TOKEN_TTL)
        return data['a'], data['u']
    except (signing.BadSignature, KeyError):
        return None, None


def _run_rows(attempt, question_id=None):
    """The recordings of THIS student made during the exam run that produced `attempt` (every recording of the run,
    chosen or not: only the chosen one is linked to the attempt). The run starts at the attempt's AssessmentStart (or
    the student's previous submit of the exam) and ends at its submit."""
    from courses.models import AssessmentAttempt
    rows = SpeakingAttempt.objects.filter(user_id=attempt.user_id, assessment_id=attempt.assessment_id)
    if question_id is not None:
        rows = rows.filter(question_id=question_id)
    rows = rows.filter(Q(exam_attempt__isnull=True) | Q(exam_attempt=attempt))   # not another submit's recording
    start = getattr(attempt, 'start', None)   # reverse one-to-one: None when the attempt has no start
    lower = start.started_at if start is not None and not start.made_at_submit else (
        AssessmentAttempt.objects.filter(user_id=attempt.user_id, assessment_id=attempt.assessment_id,
                                         submitted_at__lt=attempt.submitted_at)
        .order_by('-submitted_at').values_list('submitted_at', flat=True).first())
    if lower is not None:
        rows = rows.filter(created_at__gte=lower)
    return rows.filter(created_at__lte=attempt.submitted_at).order_by('attempt_no', 'id')


def _score_of(sa, config):
    """A recording's score for the attempts list: the teacher's override total, else the AI total, else None."""
    if config is None:
        return None
    points = sa.override_points if sa.override_points else (sa.result.get('points') if sa.status == STATUS_READY else None)
    return str(_q(total_points(points))) if points else None


def attempts_payload(rows, config):
    """[{attempt_no, recording_id, status, score, max_score, used}] for 1..max_attempts: a slot nobody used is
    `used: false` (status and score null). Numbers count inside the sitting; one beyond max_attempts (the limit was lowered) is kept."""
    by_no = {sitting_number(sa, rows): sa for sa in rows}
    max_score = str(_q(total_points(config.criteria_points))) if config else None
    out = []
    for no in range(1, max(config.max_attempts if config else 0, max(by_no, default=0)) + 1):
        sa = by_no.get(no)
        out.append({'attempt_no': no, 'recording_id': sa.pk if sa else None, 'status': sa.status if sa else None,
                    'score': _score_of(sa, config) if sa else None, 'max_score': max_score, 'used': sa is not None})
    return out


def enrich_records(attempt, records, *, staff, request=None, own=False):
    """HOOK (family_records / staff review detail): add what a SPEAKING answer shows. Students: status, points,
    evaluation, transcript, word errors (each with `explanation` when the service sent one) and the reference text (+ the
    teacher's `decision` of an out-of-minutes answer, which is in the stored snapshot). `own` (the student reading their
    own result, not a parent): also `pauses`, speaking/pauses.py. Staff: also the signed audio url,
    the override input and, for the review screen (docs/AI_SPEAKING_LMS.md):
      max_attempts                      from the question's SpeakingConfig (with reference_text, when there is no recording);
      duration_seconds                  length of the shown recording (`recording_seconds`: the service's billed_seconds
                                        once its result is in, the uploaded WAV's length before that);
      attempts                          see `attempts_payload` (this student's recordings of the question in this run);
      minutes_used_seconds              sum of `recording_seconds` over every recording this student made for the exam
                                        in this run, all its speaking questions, chosen or not (every one is billed);
      minutes_ran_out                   true when the answer has no recording because the student's minutes were used
                                        up at submit (the snapshot's `minutes_used_up`, any policy)."""
    if not is_on():
        return records
    ids = [r['speaking']['recording_id'] for r in records if (r.get('speaking') or {}).get('recording_id')]
    rows = {sa.pk: sa for sa in SpeakingAttempt.objects.filter(pk__in=ids)} if ids else {}
    configs = {c.question_id: c for c in SpeakingConfig.objects.filter(question_id__in=[r['id'] for r in records])}
    run = None   # the run's recordings, loaded once, for staff
    if staff and any(r.get('speaking') for r in records):
        run = list(_run_rows(attempt))
    minutes_used = sum(sa.recording_seconds for sa in run) if run is not None else 0
    for r in records:
        info = r.get('speaking')
        sa = rows.get(info.get('recording_id')) if info else None
        config = configs.get(r.get('id'))
        if not staff and info and any(k in info for k in STAFF_DECISION_KEYS):   # who/when is staff-only, any one of them
            info = r['speaking'] = {k: v for k, v in info.items() if k not in STAFF_DECISION_KEYS}
        if sa is None:
            if staff and info:   # an answer without a recording (skipped, or minutes used up): the review still needs these
                info = r['speaking'] = dict(info)
                info.update(minutes_ran_out=bool(info.get('minutes_used_up')), minutes_used_seconds=minutes_used,
                            attempts=attempts_payload([x for x in run if x.question_id == r.get('id')], config))
                if config is not None:
                    info.update(reference_text=config.reference_text, max_attempts=config.max_attempts)
            continue
        config = configs.get(sa.question_id)
        pts = sa.result.get('points', {})
        if r.get('feedback') and r['feedback'] == sa.result.get('evaluation'):
            r['feedback'] = ''   # older reviews kept a copy of the AI's text here: it is not the teacher's comment
        info = r['speaking'] = dict(info)   # never touch the stored snapshot
        if run is not None:   # older snapshots hold the number across sittings
            info['attempt_no'] = sitting_number(sa, [x for x in run if x.question_id == sa.question_id])
        info.update(status=sa.status, points=pts, evaluation=sa.result.get('evaluation', ''),
                    max_points=config.criteria_points if config else {},
                    transcript=sa.result.get('transcript', ''), word_errors=word_errors(sa))
        if config is not None:
            info['reference_text'] = config.reference_text
            judged = judged_pauses(sa, config) if own else None
            if judged is not None:
                info['pauses'] = judged
        if staff:
            path = f'/api/dashboard/speaking/audio/{audio_token(sa, request.user.pk if request is not None else 0)}/'
            info.update(audio_url=request.build_absolute_uri(path) if request is not None else path,
                        override_points=sa.override_points, duration_seconds=sa.recording_seconds,
                        minutes_used_seconds=minutes_used, minutes_ran_out=bool(info.get('minutes_used_up')),
                        attempts=attempts_payload([x for x in run if x.question_id == sa.question_id], config))
            if config is not None:
                info['max_attempts'] = config.max_attempts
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


DECISIONS = (POLICY_REMOVE, POLICY_ZERO)
STAFF_DECISION_KEYS = ('decided_by', 'decided_by_name', 'decided_at')


def decision_completes(attempt, items, summary):
    """A decision was the last thing this attempt waited for, so the grade can be final without another click. Not when
    a person gave marks to another question: those may be a draft, and the teacher finalizes it."""
    from courses.models import AssessmentAttempt
    decided = {it.get('question_id') for it in items if isinstance(it, dict) and 'speaking_decision' in it}
    return bool(decided and attempt.review_status == AssessmentAttempt.REVIEW_PENDING and not summary['pending_count']
                and not attempt.answer_reviews.filter(reviewed_by__isnull=False).exclude(question_id__in=decided).exists())


def apply_decisions(attempt, items, by=None):
    """HOOK (staff grade): an item may carry `speaking_decision` ('remove_from_total' | 'zero') for a SPEAKING answer
    that has no recording because the student ran out of minutes under the `teacher_decides` policy (the snapshot has
    `minutes_used_up`, `policy: teacher_decides`, no recording). Anything else is a 400: a decision is never ignored.

    zero              marks 0 (the item's marks_awarded becomes 0 and its criteria_points are dropped);
    remove_from_total the question leaves the exam total exactly like the automatic policy at submit
                      (courses/grading: attempt.total_marks -= marks, the snapshot's marks -> 0.00, `original_marks`
                      kept) and its review mark is 0.
    The choice is stored in the snapshot (`speaking.decision`, shown to staff and in the student's result) with who
    and when (`decided_by` user id, `decided_by_name`, `decided_at` ISO time: staff only, the student's result keeps just
    the decision). Re-sending the same decision changes nothing (the first who/when stay); the other one switches it (the removed marks come back first). Call it inside
    the transaction that saves the review. Returns the items for `apply_review`."""
    from rest_framework.exceptions import ValidationError
    from courses.models import AssessmentAttempt
    wanted = [it for it in items if isinstance(it, dict) and 'speaking_decision' in it]
    if not wanted:
        return items
    attempt_row = AssessmentAttempt.objects.select_for_update().get(pk=attempt.pk)
    answers = [dict(r) if isinstance(r, dict) else r for r in attempt_row.answers or []]
    out = []
    for item in items:
        if not (isinstance(item, dict) and 'speaking_decision' in item):
            out.append(item)
            continue
        qid, choice = item.get('question_id'), item['speaking_decision']
        if choice not in DECISIONS:
            raise ValidationError({'answers': f'قرار غير صالح للسؤال {qid}.'})
        rec = next((r for r in answers if isinstance(r, dict) and r.get('id') == qid), None)
        info = (rec or {}).get('speaking') or {}
        if (rec is None or rec.get('type') != SPEAKING or info.get('recording_id') or not info.get('minutes_used_up')
                or info.get('policy') != POLICY_TEACHER):
            raise ValidationError({'answers': f'لا يمكن تطبيق قرار على السؤال {qid}: لم تنتهِ دقائق الطالب فيه.'})
        info = rec['speaking'] = dict(info)
        previous = info.get('decision')
        if previous != choice:
            original = Decimal(str(info.get('original_marks') or rec.get('marks') or '0'))
            if previous == POLICY_REMOVE:   # switching away: the marks come back to the total
                attempt_row.total_marks = (attempt_row.total_marks or Decimal('0')) + original
                rec['marks'] = str(original.quantize(TWO))
                info.pop('original_marks', None)
            if choice == POLICY_REMOVE:
                attempt_row.total_marks = (attempt_row.total_marks or Decimal('0')) - original
                info['original_marks'] = str(original.quantize(TWO))
                rec['marks'] = '0.00'
            info['decision'] = choice
            if by is not None:
                info.update(decided_by=by.pk, decided_by_name=(by.full_name or '').strip() or by.phone_number)
            info['decided_at'] = timezone.now().isoformat()
        out.append({'question_id': qid, 'marks_awarded': '0', 'feedback': item.get('feedback', '')})
    attempt_row.answers = answers
    attempt_row.save(update_fields=['answers', 'total_marks'])
    attempt.answers, attempt.total_marks = attempt_row.answers, attempt_row.total_marks
    return out
