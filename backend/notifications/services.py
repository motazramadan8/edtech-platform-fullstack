"""Create notifications. Producers call these after their own transaction commits, so a rolled-back change never
notifies, and a failure here never breaks the producer (it is logged)."""
import logging

from django.db import IntegrityError, transaction

from accounts.erasure import AccountErased, hold_account

from .models import Notification

logger = logging.getLogger(__name__)


def notify(user_id, kind, title, *, body='', link='', source=''):
    """Create one notification; `source` makes it idempotent per (user, kind, source)."""
    def create():
        try:
            with transaction.atomic():
                hold_account(user_id)
                Notification.objects.create(user_id=user_id, kind=kind, title=title[:200], body=body[:500],
                                            link=link[:300], source=source[:100])
        except AccountErased:
            pass  # nobody is left to read it
        except IntegrityError:
            pass  # already notified for this source
        except Exception:  # noqa: BLE001 — a notification must never break the action that produced it
            logger.exception('notification not created: user=%s kind=%s source=%s', user_id, kind, source)
    transaction.on_commit(create)


def exam_graded(attempt):
    """The teacher finalised the grade of a student's attempt (courses.grading.apply_review)."""
    notify(attempt.user_id, Notification.KIND_EXAM_GRADED, f'تم تصحيح: {attempt.assessment.title}',
           body=f'النتيجة النهائية {round(attempt.final_pct or 0)}%', link=f'/results/{attempt.pk}',
           source=f'attempt:{attempt.pk}')


def note_shared(note):
    """A staff note became visible to the student. The note's text is never copied: the bell only says a note
    exists, and withdraw_note() removes it again when the note is hidden or deleted."""
    notify(note.student_id, Notification.KIND_NOTE_SHARED, 'ملاحظة جديدة من المعلم',
           link='/account', source=f'note:{note.pk}')


def withdraw_note(note_id):
    """The note was hidden from the family or deleted: its notification goes too."""
    Notification.objects.filter(kind=Notification.KIND_NOTE_SHARED, source=f'note:{note_id}').delete()
