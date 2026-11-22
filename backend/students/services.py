"""Student registration, parent linking and approval — the only place that creates student/parent users."""
from django.contrib.auth import get_user_model
from django.db import transaction
from django.utils import timezone

from accounts.security_log import log_event
from core.phone import normalize_phone

from .models import ParentStudentLink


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
        parent = User.objects.filter(phone_number=phone).first()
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
    Parent accounts themselves are never deleted (they may have other children)."""
    current = {'FATHER': normalize_phone(student.father_phone), 'MOTHER': normalize_phone(student.mother_phone)}
    for link in ParentStudentLink.objects.filter(student=student).select_related('parent'):
        if link.parent.phone_number != current.get(link.relation):
            link.delete()
    ensure_parent_links(student)


@transaction.atomic
def register_student(*, profile_model, phone_field, student_type, validated_data, password):
    User = get_user_model()
    phone = normalize_phone(validated_data[phone_field])
    validated_data[phone_field] = phone
    user = User(phone_number=phone, user_type='STUDENT', student_type=student_type, is_active=True)
    user.set_password(password)
    user.save()
    # For SCHOOL students the post_save signal calls ensure_parent_links().
    return profile_model.objects.create(user=user, **validated_data)


@transaction.atomic
def approve_student(profile, approved_by):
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
    profile.is_approved = False
    profile.save(update_fields=['is_approved'])
    profile.user.is_active = False
    profile.user.save(update_fields=['is_active'])


def revoke_user_tokens(user):
    """Blacklist every outstanding refresh token so no new access tokens can be minted.

    Already-issued access tokens are also rejected immediately, because simplejwt's
    JWTAuthentication refuses users with is_active=False.
    """
    from rest_framework_simplejwt.token_blacklist.models import BlacklistedToken, OutstandingToken
    for token in OutstandingToken.objects.filter(user=user).exclude(blacklistedtoken__isnull=False):
        BlacklistedToken.objects.get_or_create(token=token)


@transaction.atomic
def suspend_student(profile, suspended_by, reason=''):
    """Suspend a student (approved or not). Approval data on the profile is kept untouched."""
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
    user = profile.user
    user.is_suspended = False
    user.is_active = True
    user.suspended_at = None
    user.suspended_by = None
    user.suspension_reason = ''
    user.save(update_fields=['is_suspended', 'is_active', 'suspended_at', 'suspended_by', 'suspension_reason'])
    log_event('student_unsuspended', user=user, by=getattr(unsuspended_by, 'pk', None))
