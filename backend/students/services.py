"""Student registration, parent linking and approval — the only place that creates student/parent users."""
from django.contrib.auth import get_user_model
from django.db import transaction
from django.utils import timezone

from accounts.erasure import hold_account
from accounts.security_log import log_event
from core.phone import normalize_phone

from .models import FormerParentLink, ParentStudentLink


@transaction.atomic
def ensure_parent_links(student):
    """Create (if missing) PARENT users for the father/mother phones and link them.

    BUSINESS REQUIREMENT (explicit, see docs/SECURITY_REMEDIATION_REPORT.md):
    auto-created parent accounts use their own (normalized) phone number as
    password. This is preserved intentionally; mitigations are throttling,
    lockout logging and token revocation. Existing users are never modified.
    """
    User = get_user_model()
    for relation, raw in (('FATHER', student.father_phone), ('MOTHER', student.mother_phone)):
        phone = normalize_phone(raw)
        if not phone or phone == normalize_phone(student.personal_phone):
            continue
        # Locked: an account that is being erased right now is waited for, and then no longer has this number.
        parent = User.objects.select_for_update(no_key=True).filter(phone_number=phone).first()
        if parent is None:
            parent = User(phone_number=phone, user_type='PARENT', is_active=True)
            parent.set_password(phone)  # business requirement — see docstring
            parent.save()
            log_event('parent_account_created', user=parent)
        if parent.user_type != 'PARENT':
            continue  # never attach a student/staff account as a parent
        ParentStudentLink.objects.get_or_create(parent=parent, student=student, relation=relation)


@transaction.atomic
def sync_parent_links(student):
    """After a staff edit of father/mother phones: drop links that no longer match, add the new ones.
    Parent accounts themselves are never deleted (they may have other children); FormerParentLink remembers them."""
    current = {'FATHER': normalize_phone(student.father_phone), 'MOTHER': normalize_phone(student.mother_phone)}
    for link in ParentStudentLink.objects.filter(student=student).select_related('parent'):
        if link.parent.phone_number != current.get(link.relation):
            FormerParentLink.objects.get_or_create(parent=link.parent, student=student)
            link.delete()
    ensure_parent_links(student)


@transaction.atomic
def register_student(*, profile_model, phone_field, student_type, validated_data, password):
    """Callers have validated that the student accepted the terms and privacy policy (accept_terms): recorded now."""
    User = get_user_model()
    phone = normalize_phone(validated_data[phone_field])
    validated_data[phone_field] = phone
    user = User(phone_number=phone, user_type='STUDENT', student_type=student_type, is_active=True,
                accepted_terms_at=timezone.now())
    user.set_password(password)
    user.save()
    # For SCHOOL students the post_save signal calls ensure_parent_links().
    return profile_model.objects.create(user=user, **validated_data)


@transaction.atomic
def approve_student(profile, approved_by):
    hold_account(profile.user_id)
    profile.is_approved = True
    profile.approved_by = approved_by
    profile.approved_at = timezone.now()
    profile.save(update_fields=['is_approved', 'approved_by', 'approved_at'])
    # Approval never lifts a suspension — that requires an explicit unsuspend_student().
    if not profile.user.is_active and not profile.user.is_suspended:
        profile.user.is_active = True
        profile.user.save(update_fields=['is_active'])


@transaction.atomic
def reject_student(profile):
    hold_account(profile.user_id)
    profile.is_approved = False
    profile.save(update_fields=['is_approved'])
    profile.user.is_active = False
    profile.user.save(update_fields=['is_active'])


def revoke_user_tokens(user):
    """Blacklist every outstanding refresh token so no new access tokens can be minted.

    Already-issued access tokens die at once only when the account is also deactivated (simplejwt's
    JWTAuthentication refuses is_active=False). After a password reset the account stays active, so an access
    token already issued keeps working until it expires (SIMPLE_JWT ACCESS_TOKEN_LIFETIME, 30 minutes).
    """
    from rest_framework_simplejwt.token_blacklist.models import BlacklistedToken, OutstandingToken
    for token in OutstandingToken.objects.filter(user=user).exclude(blacklistedtoken__isnull=False):
        BlacklistedToken.objects.get_or_create(token=token)


# Readable: no 0/O, 1/l/I. Two groups of five, e.g. "k7mqz-4hp2w" (11 characters; 10 random from a 31-symbol
# lowercase+digit alphabet with at least one letter and one digit: about 49.5 bits, ample for a must-change password
# behind the login failure guard).
_TEMP_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'
_TEMP_DIGITS = '23456789'


def generate_temporary_password():
    """A readable random password from `secrets`, with at least one letter and one digit."""
    import secrets
    while True:
        chars = [secrets.choice(_TEMP_ALPHABET) for _ in range(10)]
        if any(c in _TEMP_DIGITS for c in chars) and any(c not in _TEMP_DIGITS for c in chars):
            return f"{''.join(chars[:5])}-{''.join(chars[5:])}"


@transaction.atomic
def reset_student_password(student, reset_by, password, request=None, mode='generated'):
    """Staff reset a student's password (dashboard_api StudentPasswordResetView, the only caller).

    Sets the new password (hashed), flags the account so the student must choose their own at the next login,
    ends every other session (all outstanding refresh tokens blacklisted) and writes an audit entry with ids only.
    The plain password is the caller's to show once; it is never logged or stored here.
    """
    hold_account(student.pk)
    student.set_password(password)
    student.must_change_password = True
    student.save(update_fields=['password', 'must_change_password'])
    revoke_user_tokens(student)
    log_event('student_password_reset', request, user=student, by=getattr(reset_by, 'pk', None), mode=mode)


@transaction.atomic
def suspend_student(profile, suspended_by, reason=''):
    """Suspend a student (approved or not). Approval data on the profile is kept untouched."""
    hold_account(profile.user_id)
    user = profile.user
    user.is_suspended = True
    user.is_active = False
    user.suspended_at = timezone.now()
    user.suspended_by = suspended_by
    user.suspension_reason = (reason or '').strip()[:1000]
    user.save(update_fields=['is_suspended', 'is_active', 'suspended_at', 'suspended_by', 'suspension_reason'])
    revoke_user_tokens(user)
    log_event('student_suspended', user=user, by=getattr(suspended_by, 'pk', None))


@transaction.atomic
def unsuspend_student(profile, unsuspended_by):
    """Lift a suspension. Login is restored; content access still requires profile.is_approved."""
    hold_account(profile.user_id)
    user = profile.user
    user.is_suspended = False
    user.is_active = True
    user.suspended_at = None
    user.suspended_by = None
    user.suspension_reason = ''
    user.save(update_fields=['is_suspended', 'is_active', 'suspended_at', 'suspended_by', 'suspension_reason'])
    log_event('student_unsuspended', user=user, by=getattr(unsuspended_by, 'pk', None))
