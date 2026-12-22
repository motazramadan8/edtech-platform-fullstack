"""Remove the El-Saeed UAT demo records (R21) before the client goes Live. Dry run by default.

    python manage.py purge_elsaeed_uat_demo                              # dry run: lists what would go, changes nothing
    python manage.py purge_elsaeed_uat_demo --apply --confirm mahmoud-elsaeed --backup-taken

The demo data was created by the UAT seed script (wt/ELSAEED_UAT_SEED.py, 18 Dec). That script registers every row it
creates in core.DemoRecord, and this command deletes ONLY those rows, through the same removal code as
`seed_demo --remove` (which keeps any demo course that a real user is enrolled in or uses). On top of the registry it
requires the seed's own markers, and it refuses to do anything if the registry holds a row it does not recognise:

  * users: phone number `UAT-EL-nnn` (display-only students), `UAT-PARENT-nnn` (their parents), or the one approved
    login named exactly "Demo Learner" (its number is the owner's, so the name is the marker);
  * courses `Demo ...`, units `Demo unit: ...`, lectures `Demo lesson: ...`, quizzes/exams `Demo quiz|exam: ...`,
    question topics `Demo · ...`; the rest (questions, choices, chapters, checkpoints, placements, orders, enrollments,
    attempts, sessions, events, progress, notes) are registry-only rows that go with them.

Runs only on the El-Saeed stack (settings CLIENT slug and DEPLOY_CLIENT_SLUG both `mahmoud-elsaeed`). Real users, staff
and their orders are never selected. Apply needs --confirm <slug> and --backup-taken (take a database backup first).
Run it by the owner, before the stage moves to Live; it also removes the Demo Learner meeting login.
"""
import os
from collections import Counter

from django.conf import settings
from django.contrib.auth import get_user_model
from django.contrib.contenttypes.models import ContentType
from django.core.management.base import BaseCommand, CommandError
from django.db import DEFAULT_DB_ALIAS, transaction
from django.db.models.deletion import Collector

from core.management.commands.seed_demo import Command as SeedDemoCommand
from core.models import DemoRecord

CLIENT = 'mahmoud-elsaeed'
User = get_user_model()
# Every model the UAT seed registers (labels are app_label.ModelName). A registry row of any other model is unknown.
SEED_MODELS = frozenset({
    'accounts.user', 'students.generalsecondarystudent', 'students.igstudent', 'students.adultlearner',
    'students.parentstudentlink', 'students.studentnote',
    'courses.course', 'courses.coursemodule', 'courses.lecture', 'courses.contentplacement', 'courses.questiontopic',
    'courses.question', 'courses.questionchoice', 'courses.assessment', 'courses.assessmentquestion',
    'courses.assessmentattempt', 'courses.assessmentstart', 'courses.lectureprogress', 'courses.studygoal',
    'courses.studyday', 'interactive.lecturechapter', 'interactive.lecturecheckpoint',
    'payments.order', 'payments.orderitem', 'payments.enrollment',
    'tracking.behaviorsession', 'tracking.behaviorevent',
})
TITLE_MARKERS = {   # model label -> (field, prefix)
    'courses.course': ('title', 'Demo '), 'courses.coursemodule': ('title', 'Demo unit: '),
    'courses.lecture': ('title', 'Demo lesson: '), 'courses.questiontopic': ('name', 'Demo · '),
}


def label(model):
    return model._meta.label_lower


def is_demo_user(user):
    phone = user.phone_number or ''
    return phone.startswith(('UAT-EL-', 'UAT-PARENT-')) or (user.user_type == 'STUDENT' and user.full_name == 'Demo Learner')


class Command(BaseCommand):
    help = 'Remove the El-Saeed UAT demo records (dry run by default; --apply --confirm mahmoud-elsaeed --backup-taken).'

    def add_arguments(self, parser):
        parser.add_argument('--apply', action='store_true', help='Delete. Without it nothing changes.')
        parser.add_argument('--confirm', default='', help='The client slug, typed out (apply only).')
        parser.add_argument('--backup-taken', action='store_true', help='Say that a database backup was taken first (apply only).')

    def handle(self, *args, apply=False, confirm='', backup_taken=False, **options):
        if settings.CLIENT.get('SLUG') != CLIENT or os.environ.get('DEPLOY_CLIENT_SLUG') != CLIENT:
            raise CommandError(f'This command only runs on the {CLIENT} stack (CLIENT slug and DEPLOY_CLIENT_SLUG).')
        if apply and (confirm != CLIENT or not backup_taken):
            raise CommandError(f'--apply needs --confirm {CLIENT} and --backup-taken (take a database backup first).')
        rows = self.registry()
        if not rows:
            self.stdout.write('No UAT demo records registered. Nothing to do.')
            return
        users = User.objects.filter(pk__in=rows.get('accounts.user', set()))
        collector = Collector(using=DEFAULT_DB_ALIAS)
        collector.collect(users)
        cascade = Counter()
        for model, instances in collector.data.items():
            cascade[model._meta.label] += len(instances)
        for qs in collector.fast_deletes:
            cascade[qs.model._meta.label] += qs.count()
        self.stdout.write('Registered UAT demo rows: ' + ', '.join(f'{k}={len(v)}' for k, v in sorted(rows.items())))
        self.stdout.write('Deleting the demo users cascades to: '
                          + ', '.join(f'{k}={v}' for k, v in sorted(cascade.items())))
        kept = self.real_use()
        if kept:
            self.stdout.write(self.style.WARNING('Real (non-demo) users use these demo courses, so they and their content '
                                                 'are KEPT: ' + ', '.join(kept)))
        if not apply:
            self.stdout.write(self.style.SUCCESS('DRY RUN: nothing was changed. Re-run with --apply --confirm '
                                                 f'{CLIENT} --backup-taken to delete.'))
            return
        real_before = sorted(User.objects.exclude(pk__in=rows.get('accounts.user', set())).values_list('pk', flat=True))
        with transaction.atomic():
            SeedDemoCommand(stdout=self.stdout, stderr=self.stderr).remove()
            if sorted(User.objects.values_list('pk', flat=True)) != real_before:
                raise CommandError('The set of remaining users changed unexpectedly: rolled back, nothing deleted.')
        self.stdout.write(self.style.SUCCESS('APPLIED. Check the panel numbers; the Demo Learner login no longer exists.'))

    def registry(self):
        """{model label: set of pks} from the registry, refusing anything this seed did not make."""
        rows, problems = {}, []
        for ct_id, oid in DemoRecord.objects.values_list('content_type_id', 'object_id'):
            model = ContentType.objects.get_for_id(ct_id).model_class()
            if model is None or label(model) not in SEED_MODELS:
                problems.append(f'{model and label(model) or "unknown model"} #{oid}')
                continue
            rows.setdefault(label(model), set()).add(oid)
        for lbl, pks in rows.items():
            model = ContentType.objects.get(app_label=lbl.split('.')[0], model=lbl.split('.')[1]).model_class()
            if lbl == 'accounts.user':
                problems += [f'user #{u.pk} ({u.phone_number}) has no UAT marker'
                             for u in model.objects.filter(pk__in=pks) if not is_demo_user(u) or u.is_staff]
            elif lbl in TITLE_MARKERS:
                field, prefix = TITLE_MARKERS[lbl]
                problems += [f'{lbl} #{o.pk} has no UAT marker' for o in model.objects.filter(pk__in=pks)
                             if not str(getattr(o, field)).startswith(prefix)]
            elif lbl == 'courses.assessment':
                problems += [f'{lbl} #{o.pk} has no UAT marker' for o in model.objects.filter(pk__in=pks)
                             if not o.title.startswith(('Demo quiz: ', 'Demo exam: '))]
            elif lbl == 'payments.order':
                problems += [f'{lbl} #{o.pk} has no UAT marker' for o in model.objects.filter(pk__in=pks)
                             if not o.proof_note.startswith('Synthetic UAT order')]
        if problems:
            raise CommandError('REFUSED: the demo registry holds rows this seed did not create (nothing changed): '
                               + '; '.join(problems[:20]))
        return rows

    @staticmethod
    def real_use():
        from courses.models import Course
        from payments.models import Enrollment
        demo_users = set(DemoRecord.objects.filter(content_type=ContentType.objects.get_for_model(User))
                         .values_list('object_id', flat=True))
        courses = set(DemoRecord.objects.filter(content_type=ContentType.objects.get_for_model(Course))
                      .values_list('object_id', flat=True))
        used = Enrollment.objects.filter(course_id__in=courses).exclude(user_id__in=demo_users).values_list('course_id', flat=True)
        return sorted(set(Course.objects.filter(pk__in=set(used)).values_list('title', flat=True)))
