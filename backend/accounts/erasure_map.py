"""What happens to every row that belongs to a deleted account: the decision table (data, not logic).

`accounts/erasure.py` carries it out, docs/ACCOUNT_ERASURE.md shows it to people, and accounts/tests_erasure_map.py fails
when a model with a relation to an account (or to one of its rows) has no decision here, when a kept model has a text or
file field nobody decided on, or when the document does not say the same.

Adding a model: one line in DECISIONS, keyed '<app>.<Model>.<the relation's field>', and the same line in the document.
  KEPT      the row stays, pointing at the anonymous account row. `clear` empties fields, `rewrite` names a function in
            accounts/erasure.py for fields that are only partly personal, `plain` lists text fields that hold no person.
  ERASED    the row is deleted (it is about the person and is no usage, sales, behaviour or AI figure).
  DETACHED  the row is not the account's own (they made, marked or approved it): it stays, the link is emptied.
"""
from dataclasses import dataclass, field

KEPT, ERASED, DETACHED = 'kept', 'erased', 'detached'


@dataclass(frozen=True)
class Decision:
    what: str
    path: str = ''                  # lookup from the row to the account; default: the relation's own field
    clear: dict = field(default_factory=dict)
    rewrite: str = ''
    rewrites: tuple[str, ...] = ()   # the fields `rewrite` may change
    plain: tuple[str, ...] = ()


DECISIONS: dict[str, Decision] = {
    # ── the person ───────────────────────────────────────────────────────────
    'students.GeneralSecondaryStudent.user': Decision(ERASED),
    'students.IGStudent.user': Decision(ERASED),
    'students.AdultLearner.user': Decision(ERASED),
    'students.ParentStudentLink.parent': Decision(ERASED),
    'students.ParentStudentLink.student': Decision(ERASED, path='student__user'),
    'students.FormerParentLink.parent': Decision(ERASED),
    'students.FormerParentLink.student': Decision(ERASED, path='student__user'),
    'students.StudentNote.student': Decision(ERASED),
    'notifications.Notification.user': Decision(ERASED),

    # ── learning ─────────────────────────────────────────────────────────────
    'courses.AssessmentAttempt.user': Decision(
        KEPT, clear={'teacher_feedback': ''}, rewrite='exam_answers', rewrites=('answers',), plain=('sitting_key',)),
    'courses.AnswerReview.attempt': Decision(KEPT, path='attempt__user', clear={'feedback': ''}),
    'courses.AssessmentStart.user': Decision(KEPT),
    'courses.AssessmentStart.attempt': Decision(KEPT, path='attempt__user'),
    'courses.ContentLockOverride.user': Decision(KEPT, clear={'reason': ''}),
    'courses.LectureOpening.user': Decision(KEPT),
    'courses.LectureProgress.user': Decision(KEPT, plain=('covered', 'completed_by')),
    'courses.StudyDay.user': Decision(KEPT),
    'courses.StudyGoal.user': Decision(KEPT),
    'courses.WatchBeat.user': Decision(KEPT, plain=('segments',)),
    'interactive.CheckpointAttempt.user': Decision(
        KEPT, clear={'text_answer': ''}, plain=('selected_choice_ids', 'question_snapshot')),
    'vstream.VStreamPlaybackGrant.user': Decision(KEPT, plain=('video_uuid',)),

    # ── devices (the signed feature `device_limit`) ──────────────────────────
    'devices.StudentDevice.user': Decision(   # the browser's id goes: the same browser may sign in to another account
        KEPT, rewrite='device', rewrites=('device_id', 'removed_at', 'removed_reason')),
    'devices.StudentDevice.removed_by': Decision(DETACHED),
    'devices.StudentDeviceLimit.user': Decision(ERASED),
    'devices.ExamDevice.start': Decision(KEPT, path='start__user'),
    'devices.ExamDevice.device': Decision(KEPT, path='device__user'),

    # ── sales ────────────────────────────────────────────────────────────────
    'payments.Order.user': Decision(
        KEPT, clear={'payment_proof': '', 'payment_reference': '', 'proof_note': '', 'proof_rejection_reason': ''},
        plain=('reference',)),
    'payments.OrderItem.order': Decision(KEPT, path='order__user', plain=('title',)),
    'payments.SaleEvent.order': Decision(KEPT, path='order__user',
                                         plain=('event_id', 'order_ref', 'currency', 'order_status')),
    'payments.Enrollment.user': Decision(KEPT),
    'payments.Enrollment.order': Decision(KEPT, path='order__user'),
    'payments.Cart.user': Decision(KEPT),
    'payments.CartItem.cart': Decision(KEPT, path='cart__user'),

    # ── behaviour ────────────────────────────────────────────────────────────
    'tracking.BehaviorSession.user': Decision(KEPT, clear={'user_agent': '', 'ip_address': None}, plain=('session_id',)),
    'tracking.BehaviorEvent.user': Decision(
        KEPT, rewrite='behaviour_event', rewrites=('page', 'metadata'), plain=('session_key', 'event_id')),
    'tracking.BehaviorEvent.session': Decision(KEPT, path='session__user'),

    # ── AI ledger ────────────────────────────────────────────────────────────
    'speaking.SpeakingAttempt.user': Decision(
        KEPT, clear={'audio_path': ''}, rewrite='speaking_result', rewrites=('result', 'status', 'error'),
        plain=('take_id', 'remote_id', 'attempt_key', 'override_points')),
    'speaking.SpeakingAttempt.exam_attempt': Decision(KEPT, path='exam_attempt__user'),
    'speaking.MinutesRefusal.user': Decision(KEPT, plain=('code',)),

    # ── audit ────────────────────────────────────────────────────────────────
    # What the account did in Django admin. Its text names other objects; rows ABOUT the account: erasure.scrub_admin_log.
    'admin.LogEntry.user': Decision(KEPT, plain=('object_id', 'object_repr', 'change_message')),

    # ── sign-in ──────────────────────────────────────────────────────────────
    'token_blacklist.OutstandingToken.user': Decision(DETACHED),   # blacklisted first

    # ── made, marked or approved by the account ──────────────────────────────
    'accounts.User.suspended_by': Decision(DETACHED),
    'courses.AnswerReview.reviewed_by': Decision(DETACHED),
    'courses.Assessment.created_by': Decision(DETACHED),
    'courses.AssessmentAttempt.reviewed_by': Decision(DETACHED),
    'courses.ContentLockOverride.created_by': Decision(DETACHED),
    'courses.ContentLockOverride.revoked_by': Decision(DETACHED),
    'courses.ContentLockRule.created_by': Decision(DETACHED),
    'courses.ContentPlacement.created_by': Decision(DETACHED),
    'courses.Course.created_by': Decision(DETACHED),
    'courses.CourseModule.created_by': Decision(DETACHED),
    'courses.Document.created_by': Decision(DETACHED),
    'courses.Lecture.created_by': Decision(DETACHED),
    'courses.Question.created_by': Decision(DETACHED),
    'courses.ResultsDetailChange.actor': Decision(DETACHED),
    'interactive.LectureChapter.created_by': Decision(DETACHED),
    'interactive.LectureCheckpoint.created_by': Decision(DETACHED),
    'payments.Order.reviewed_by': Decision(DETACHED),
    'speaking.PronunciationGuide.updated_by': Decision(DETACHED),
    'students.AdultLearner.approved_by': Decision(DETACHED),
    'students.GeneralSecondaryStudent.approved_by': Decision(DETACHED),
    'students.IGStudent.approved_by': Decision(DETACHED),
    'students.StudentNote.author': Decision(DETACHED),
    'vstream.VStreamVideo.created_by': Decision(DETACHED),
}

# Every column of the account row itself: 'kept', or set by erasure._scrub_user.
USER_FIELDS = {
    'id': 'kept', 'user_type': 'kept', 'student_type': 'kept', 'is_staff': 'kept', 'date_joined': 'kept',
    'last_login': 'kept', 'accepted_terms_at': 'kept',
    'phone_number': 'scrubbed', 'full_name': 'scrubbed', 'password': 'scrubbed', 'is_active': 'scrubbed',
    'is_superuser': 'scrubbed', 'is_suspended': 'scrubbed', 'suspended_at': 'scrubbed', 'suspended_by': 'scrubbed',
    'suspension_reason': 'scrubbed', 'must_change_password': 'scrubbed', 'erased_at': 'scrubbed',
    'groups': 'scrubbed', 'user_permissions': 'scrubbed',
}

# Account ids stored without a foreign key. They keep pointing at the anonymous row, which is what they are for.
PLAIN_IDS = {
    'accounts.AccountErasure.user_ref', 'accounts.AccountErasure.by_ref',
    'courses.ResultsDetailChange.actor_ref', 'vstream.VStreamPlaybackGrant.user_ref',
}

# Models that can point at any row by content type + id.
GENERIC = {
    'admin.LogEntry': 'text about the account is removed (erasure.scrub_admin_log)',
    'auth.Permission': 'names a model, never a row',
    'core.DemoRecord': 'the demo registry: ids only, stays so that a demo purge still finds its own rows',
}
