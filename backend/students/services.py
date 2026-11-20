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
    if not profile.user.is_active:
        profile.user.is_active = True
        profile.user.save(update_fields=['is_active'])


@transaction.atomic
def reject_student(profile):
    profile.is_approved = False
    profile.save(update_fields=['is_approved'])
    profile.user.is_active = False
    profile.user.save(update_fields=['is_active'])
