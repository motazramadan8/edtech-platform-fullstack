"""Backfill `is_approved` for students who were already using the platform before approval was enforced.

DRY-RUN BY DEFAULT: prints what would change and writes nothing. Pass --apply to commit.

Before the remediation, the backend did not enforce approval, so an unapproved student could buy or be
enrolled. After deploy those students get 403 everywhere. This command approves them through
`students.services.approve_student` (same path as the dashboard and Django admin: sets is_approved,
approved_by, approved_at and activates the user).

Scopes:
  --scope=with-activity (default)  unapproved students who have an enrollment or an order.
  --scope=all-active               every unapproved student whose user is active. CAUTION: registration
                                   creates active users, so this also approves genuinely pending sign-ups.

Usage:
  python manage.py backfill_approval                      # dry run
  python manage.py backfill_approval --apply --approved-by 01000000000
"""
from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.db.models import Exists, OuterRef

from core.phone import mask_phone, normalize_phone
from payments.models import Enrollment, Order
from students.models import AdultLearner, GeneralSecondaryStudent, IGStudent
from students.services import approve_student

TRACKS = (('SCHOOL', GeneralSecondaryStudent), ('IG', IGStudent), ('ADULT', AdultLearner))


class Command(BaseCommand):
    help = 'Approve students who already have enrollments/orders (dry run unless --apply).'

    def add_arguments(self, parser):
        parser.add_argument('--apply', action='store_true', help='Write changes (default: dry run).')
        parser.add_argument('--scope', choices=['with-activity', 'all-active'], default='with-activity')
        parser.add_argument('--approved-by', metavar='PHONE',
                            help='Phone of the staff user recorded as approver (required with --apply).')

    def candidates(self, model, scope):
        qs = model.objects.filter(is_approved=False).select_related('user')
        if scope == 'all-active':
            return qs.filter(user__is_active=True)
        return qs.filter(Exists(Enrollment.objects.filter(user=OuterRef('user')))
                         | Exists(Order.objects.filter(user=OuterRef('user'))))

    def handle(self, *args, apply=False, scope='with-activity', approved_by=None, **opts):
        approver = None
        if apply:
            if not approved_by:
                raise CommandError('--approved-by is required with --apply.')
            approver = get_user_model().objects.filter(phone_number=normalize_phone(approved_by),
                                                       is_staff=True).first()
            if approver is None:
                raise CommandError('No staff user with that phone number.')

        mode = 'APPLY' if apply else 'DRY RUN (nothing written; pass --apply to commit)'
        self.stdout.write(f'backfill_approval: scope={scope} mode={mode}')
        total = 0
        with transaction.atomic():
            for track, model in TRACKS:
                rows = list(self.candidates(model, scope).order_by('pk'))
                for profile in rows:
                    user = profile.user
                    self.stdout.write(
                        f'  {track:6} profile={profile.pk} user={user.pk} phone={mask_phone(user.phone_number)} '
                        f'active={user.is_active} enrollments={Enrollment.objects.filter(user=user).count()} '
                        f'orders={Order.objects.filter(user=user).count()}')
                    if apply:
                        approve_student(profile, approver)
                total += len(rows)
        verb = 'approved' if apply else 'would approve'
        self.stdout.write(self.style.SUCCESS(f'{verb} {total} student(s).'))
