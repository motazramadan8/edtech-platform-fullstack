"""Deleting an account: the person is erased, the figures stay (docs/ACCOUNT_ERASURE.md).

`delete_account` is the only way product code deletes an account. The account row stays as an anonymous row, so every kept
usage, sales, behaviour and AI row keeps its foreign key: distinct-student counts and the unique rules (one progress row per
student and lecture, one enrollment per student and course) hold without a change. What happens to each related table is
data: accounts/erasure_map.py.

Only the demo purge (core seed_demo / purge_uat_demo) still deletes account rows, and only registered demo ones.
"""
import json
import logging
import re
import secrets

from django.apps import apps
from django.contrib.auth import get_user_model
from django.core.files.storage import default_storage
from django.db import models, transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework.exceptions import APIException

from core.phone import normalize_phone
from core.stored_files import NAME_FIELDS, names_in_use

from .erasure_map import DECISIONS, DETACHED, ERASED, KEPT
from .models import AccountErasure
from .security_log import log_event

logger = logging.getLogger(__name__)

ERASED_NAME = 'حساب محذوف'   # shown where a kept row still names its account (an order)
BATCH = 500


def not_erased(path=''):
    """Q: the account at `path` ('' on User, 'user__' on a row with a user) is still a person. For every list of people."""
    return Q(**{f'{path}erased_at__isnull': True})


class AccountErased(APIException):
    """The account was erased while the request ran: nothing of it was written."""
    status_code = 409
    default_detail = {'detail': 'الحساب ده اتمسح، فمفيش حاجة اتحفظت.', 'code': 'account_erased'}

    def __init__(self):
        super().__init__(self.default_detail)


def hold_account(user_id):
    """Lock the account's row until the end of the transaction and return the account; AccountErased when it is erased (or
    gone). Every write of something personal calls this FIRST in its transaction, so an erasure that runs at the same moment
    either waits and then erases what was written, or is done and nothing is written after it.

    The one lock order, here and in `delete_account`: the account row, then its other rows (orders, exam attempts,
    recordings, progress, sessions). The other way round two transactions can wait for each other for ever."""
    user = get_user_model()._base_manager.select_for_update(no_key=True).filter(pk=user_id).first()
    if user is None or user.erased_at is not None:
        raise AccountErased
    return user


def _entries(what):
    """(model, relation field name, lookup to the account, decision) of every line of the table decided `what`."""
    for key, decision in DECISIONS.items():
        if decision.what == what:
            label, name = key.rsplit('.', 1)
            yield apps.get_model(label), name, decision.path or name, decision


def holds_rows(user):
    return any(model._base_manager.filter(**{path: user}).exists()
               for what in (KEPT, ERASED) for model, _name, path, _d in _entries(what))


@transaction.atomic
def delete_account(user, *, by=None, request=None, source=''):
    """Delete an account the way the owner decided. Returns its AccountErasure, or None when the row could simply go.

    A student or a parent is always erased in place. A staff account is removed as before, unless rows of its own hang on it
    (a student who became staff, lectures they watched): then it is erased in place too, because a plain delete would take
    those rows with it. All or nothing; stored files go after the commit. A repeat returns the first erasure."""
    user = get_user_model()._base_manager.select_for_update().get(pk=user.pk)
    if user.erased_at is not None:
        return AccountErasure.objects.get(user_ref=user.pk)
    if user.is_staff and not holds_rows(user):
        user.delete()
        return None
    return _erase(user, by=by, request=request, source=source)


def _erase(user, *, by, request, source):
    now, number = timezone.now(), _new_number()
    parents = _parent_ids(user)
    scrub_admin_log(user, number)   # first: it finds the rows by what is about to go
    files = _files(user)

    for model, _name, path, decision in _entries(KEPT):
        rows = model._base_manager.filter(**{path: user})
        if decision.rewrite:
            _rewrite(rows, REWRITES[decision.rewrite], decision.rewrites)
        if decision.clear:
            rows.update(**decision.clear)
    for model, _name, path, _decision in _entries(ERASED):
        model._base_manager.filter(**{path: user}).delete()
    from students.services import revoke_user_tokens
    revoke_user_tokens(user)
    for model, name, path, _decision in _entries(DETACHED):
        model._base_manager.filter(**{path: user}).update(**{name: None})
    _scrub_user(user, number, now)

    record = AccountErasure.objects.create(number=number, user_ref=user.pk, by_ref=getattr(by, 'pk', None),
                                           source=source, erased_at=now, pending_files=files)
    log_event('account_erased', request, number=number, by=getattr(by, 'pk', None), source=source)
    _erase_parents(parents, by=by, request=request)
    transaction.on_commit(finish_files, robust=True)
    return record


def _new_number():
    """Random, so it says nothing about the person or the order of sign-ups."""
    while True:
        number = 10 ** 9 + secrets.randbelow(9 * 10 ** 9)
        if not AccountErasure.objects.filter(number=number).exists():
            return number


def _scrub_user(user, number, now):
    user.phone_number = f'erased-{number}'   # core.phone.normalize_phone leaves digits only: nobody can sign in with this
    user.full_name = ERASED_NAME
    user.set_unusable_password()
    user.is_active = user.is_superuser = user.is_suspended = user.must_change_password = False
    user.suspended_at = user.suspended_by = None
    user.suspension_reason = ''
    user.erased_at = now
    user.save()
    user.groups.clear()
    user.user_permissions.clear()


# ── parents ──────────────────────────────────────────────────────────────────
def _parent_ids(user):
    """Accounts linked to this student now, and those a staff edit of the parents' phones unlinked (FormerParentLink)."""
    from students.models import FormerParentLink, ParentStudentLink
    return {pk for model in (ParentStudentLink, FormerParentLink)
            for pk in model.objects.filter(student__user=user).values_list('parent_id', flat=True)}


def _erase_parents(ids, *, by, request):
    """A parent's account was made from the phone on the child's profile, so it is the child's contact data: it goes with
    the last child. A parent with another child stays. The rows are locked before the check, so two children deleted at the
    same moment cannot each leave the parent to the other."""
    User = get_user_model()
    for parent in User._base_manager.select_for_update().filter(
            pk__in=ids, user_type='PARENT', is_staff=False, erased_at__isnull=True).order_by('pk'):
        if not parent.child_links.exists():
            _erase(parent, by=by, request=request, source='parent_of_student')


# ── fields that are only partly personal ─────────────────────────────────────
def _rewrite(rows, change, fields):
    """Run `change(row)` over the rows in batches by id and save those it changed."""
    last, model = 0, rows.model
    while batch := list(rows.filter(pk__gt=last).order_by('pk').only('pk', *fields)[:BATCH]):
        last = batch[-1].pk
        changed = [row for row in batch if change(row)]
        if changed:
            model._base_manager.bulk_update(changed, fields, batch_size=BATCH)


ANSWER_KEYS = ('id', 'text', 'type', 'marks', 'marks_awarded', 'selected_ids', 'text_answer', 'correct_ids', 'is_correct',
               'choices', 'speaking', 'text_erased')


def _exam_answers(attempt):
    """The question, the choices, the marks and the verdict stay; what the student typed goes. `text_erased` says that an
    answer was written."""
    out = []
    for rec in attempt.answers if isinstance(attempt.answers, list) else []:
        if not isinstance(rec, dict):
            continue
        kept = {k: rec[k] for k in ANSWER_KEYS if k in rec}
        if kept.get('text_answer'):
            kept.update(text_answer='', text_erased=True)
        out.append(kept)
    changed, attempt.answers = out != attempt.answers, out
    return changed


# What the events may keep: ids and numbers by name, and two words from a fixed list. Everything else (typed, selected, shown,
# or a key nobody knows) goes, also when it is made of digits: that is what a phone or an identity number looks like.
EVENT_NUMBERS = frozenset((
    'course_id', 'lecture_id', 'assessment_id', 'duration', 'totalDuration', 'video_duration', 'position', 'currentTime',
    'from', 'to', 'idle_duration', 'threshold', 'y', 'height'))
EVENT_WORDS = {'device': ('phone', 'tablet', 'laptop'), 'reason': ('leave',)}
# An id, a second or a pixel: at most 7 digits. The shortest phone number has 8 (a landline without its area code).
SMALL = 10 ** 7
SMALL_TEXT = re.compile(r'0|[1-9][0-9]{0,6}')
# The student app's pages (frontend/src/router/index.tsx). Any other path may hold anything, so it is emptied.
PAGES = re.compile(
    r'/|/(?:login|register|pending-approval|terms|return-policy|privacy|dashboard|results|cart|checkout|orders|my-usage'
    r'|account|parent-dashboard|courses)'
    r'|/courses/[1-9][0-9]{0,6}(?:/(?:modules|lectures|documents|assessments)/[1-9][0-9]{0,6})?')


def _page(path):
    path = re.split(r'[?#]', path)[0]
    path = path.rstrip('/') or path[:1]
    return path if PAGES.fullmatch(path) else ''


def _small_number(value):
    if isinstance(value, str):
        return bool(SMALL_TEXT.fullmatch(value))
    return isinstance(value, (int, float)) and not isinstance(value, bool) and abs(value) < SMALL


def _behaviour_event(event):
    """Ids, seconds and positions stay (the reports sum them), and the page when it is one of the app's."""
    def keep(key, value):
        if key in EVENT_WORDS:
            return value in EVENT_WORDS[key]
        return key in EVENT_NUMBERS and _small_number(value)

    data = event.metadata if isinstance(event.metadata, dict) else {}
    page, metadata = _page(event.page), {k: v for k, v in data.items() if keep(k, v)}
    if isinstance(data.get('path'), str) and _page(data['path']):
        metadata['path'] = _page(data['path'])
    changed = (page, metadata) != (event.page, event.metadata)
    event.page, event.metadata = page, metadata
    return changed


def _scores_only(result):
    """The AI result without the words: scores, points, seconds and the kind and place of each mistake."""
    if not isinstance(result, dict):
        return {}
    out = {}
    for key, value in result.items():
        if key == 'word_errors':
            out[key] = [{k: w[k] for k in ('type', 'index') if k in w}
                        for w in value if isinstance(w, dict)] if isinstance(value, list) else []
        elif key == 'superseded':
            out[key] = _scores_only(value)
        elif key in ('scores', 'points', 'pauses') or value is None or isinstance(value, (bool, int, float)):
            out[key] = value   # `pauses`: silences between the words of the question's own text
    return out


def _speaking_result(sa):
    from speaking.models import STATUS_FAILED, STATUS_PENDING
    before = (sa.result, sa.status, sa.error)
    sa.result = _scores_only(sa.result)
    if sa.status == STATUS_PENDING:   # nothing is sent for review, or asked about, for a person who is gone
        sa.status, sa.error = STATUS_FAILED, 'account_erased'
    return before != (sa.result, sa.status, sa.error)


def _device(device):
    """Signed out first: only one signed-in row of an account may have a given id, the empty one too."""
    before = (device.device_id, device.removed_at)
    if device.removed_at is None:
        device.removed_at, device.removed_reason = timezone.now(), device.STAFF
    device.device_id = ''
    return before != (device.device_id, device.removed_at)


REWRITES = {'device': _device, 'exam_answers': _exam_answers, 'behaviour_event': _behaviour_event, 'speaking_result': _speaking_result}


# ── Django admin's own log ───────────────────────────────────────────────────
def scrub_admin_log(user, number):
    """The rows stay (who did what, when, to which id); their text about this account goes. Found by the object they are
    about (the account, or any row of it in the table) and by its phone number, for objects deleted since."""
    from django.contrib.admin.models import LogEntry
    from django.contrib.contenttypes.models import ContentType
    from students.models import StudentNote
    User = get_user_model()
    phones = _phones(user)
    about = Q(content_type=ContentType.objects.get_for_model(User), object_id=str(user.pk))
    about |= Q(content_type=ContentType.objects.get_for_model(StudentNote), object_repr__startswith=f'{user.pk}: ')
    for phone in phones:
        about |= Q(object_repr__contains=phone) | Q(change_message__contains=phone)
    for what in (KEPT, ERASED):
        for model, _name, path, _decision in _entries(what):
            if model is LogEntry:
                continue
            content_type = ContentType.objects.get_for_model(model)
            logged = {i for i in LogEntry.objects.filter(content_type=content_type).order_by()
                      .values_list('object_id', flat=True).distinct() if i and i.isdecimal()}
            if logged:
                mine = model._base_manager.filter(**{path: user}, pk__in=logged).values_list('pk', flat=True)
                about |= Q(content_type=content_type, object_id__in=[str(pk) for pk in mine])
    for entry in LogEntry.objects.filter(about):
        entry.object_repr = f'erased-{number}'
        entry.change_message = _field_names_only(entry.change_message)
        entry.save(update_fields=['object_repr', 'change_message'])


def _field_names_only(message):
    """Django's JSON message names the changed fields; it holds an object's text only under 'object'. Free text goes."""
    try:
        parts = json.loads(message)
        for part in parts:
            for change in part.values():
                change.pop('object', None)
        return json.dumps(parts)
    except (ValueError, AttributeError, TypeError):
        return ''


def _phones(user):
    """The account's own numbers, as stored and normalised. Never the parents': a sibling may share them."""
    raw = {user.phone_number}
    for attr, fields in (('student_profile', ('personal_phone',)), ('ig_student_profile', ('whatsapp_number',)),
                         ('adult_learner_profile', ('phone_number', 'whatsapp_number'))):
        profile = getattr(user, attr, None)
        raw |= {getattr(profile, f) for f in fields} if profile is not None else set()
    return {p for value in raw if value for p in (value, normalize_phone(value)) if len(p) >= 7}


# ── stored files ─────────────────────────────────────────────────────────────
def _files(user):
    """Stored names of every file the account's rows hold: identity documents, payment proofs, recordings."""
    names = set()
    for what in (KEPT, ERASED):
        for model, _name, path, _decision in _entries(what):
            for f in model._meta.concrete_fields:
                if isinstance(f, models.FileField) or f.name in NAME_FIELDS:
                    names |= {str(n) for n in model._base_manager.filter(**{path: user})
                              .values_list(f.name, flat=True) if n}
    return sorted(names)


def finish_files():
    """Delete the files every committed erasure still waits for. A file another row points at stays; one the storage fails
    to delete is tried again at the next erasure or by `manage.py finish_erasures`. Returns how many still wait."""
    waiting = 0
    for record in AccountErasure.objects.exclude(pending_files=[]):
        used, left = names_in_use(record.pending_files), []
        for name in record.pending_files:
            if name in used:
                continue
            try:
                default_storage.delete(name)
            except Exception as exc:  # noqa: BLE001 - one bad file never stops the others; its name may hold the person's
                logger.error('erased account %s: a file could not be deleted (%s)', record.number, type(exc).__name__)
                left.append(name)
        record.pending_files = left
        record.save(update_fields=['pending_files'])
        waiting += len(left)
    return waiting
