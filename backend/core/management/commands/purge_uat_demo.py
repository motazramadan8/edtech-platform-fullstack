"""Remove the demo data of one stack before its client goes Live. Generic: names no client. Dry run by default.

    python manage.py purge_uat_demo [--json]                              # plan: what would go; changes nothing
    python manage.py purge_uat_demo --apply [--expect-sha256 <hex>] [--json]

Removes ONLY the rows registered in core.DemoRecord (what a demo seed registered), through the same removal code as
`seed_demo --remove`: a demo user's profile, orders, enrollments, attempts, sessions and notes go with the user, and a
demo course that a real (non-registered) user is enrolled in, has progress on, started an exam of or holds in a cart is
KEPT with its content and counted in `kept`. The plan is what the removal itself deletes: it runs inside one database
transaction that a dry run always rolls back, so the plan cannot differ from the apply.

Refuses the whole run, nothing deleted (status `refused`, exit 2), when
  * the registry holds a row of a model this command does not know (`unknown_rows`);
  * a registered user is staff or a superuser (`staff_in_registry`);
  * the removal would delete or change the set of non-registered users (`users_would_change`);
  * --expect-sha256 is given and the plan is another one now (`plan_changed`).
A failure rolls the transaction back (status `failed`, exit 1). Stored files are deleted only after the commit.

--json prints exactly one line, the result of docs/EDTECH_OPS.md "Demo purge": counts per model label, never a name,
phone, e-mail or title. `plan_sha256` is the sha256 of the sorted `<app_label.model>:<pk>` list of the deleted rows,
joined by "\\n". With no registered row (or only rows that are already gone) the status is `nothing`, which makes
a repeated apply safe.
"""
import hashlib
import io
import json as jsonlib
import re
from collections import Counter

from django.contrib.auth import get_user_model
from django.contrib.contenttypes.models import ContentType
from django.core.files.storage import default_storage
from django.core.management.base import BaseCommand, CommandError
from django.db import models, transaction
from django.db.models.signals import pre_delete

from core.management.commands.seed_demo import Command as SeedDemoCommand
from core.models import DemoRecord

User = get_user_model()
# Every model a demo seed registers (labels are app_label.model_name, lower case). A registry row of any other model is
# unknown and refuses the run.
KNOWN_MODELS = frozenset({
    'accounts.user', 'students.generalsecondarystudent', 'students.igstudent', 'students.adultlearner',
    'students.parentstudentlink', 'students.studentnote',
    'courses.course', 'courses.coursemodule', 'courses.lecture', 'courses.document', 'courses.contentplacement',
    'courses.questiontopic', 'courses.question', 'courses.questionchoice', 'courses.assessment',
    'courses.assessmentquestion', 'courses.assessmentattempt', 'courses.assessmentstart', 'courses.lectureprogress',
    'courses.studygoal', 'courses.studyday', 'interactive.lecturechapter', 'interactive.lecturecheckpoint',
    'payments.order', 'payments.orderitem', 'payments.enrollment', 'speaking.speakingsettings',
    'tracking.behaviorsession', 'tracking.behaviorevent',
})
LABEL_RE = re.compile(r'^[a-z_]+\.[a-z_]+$')
MAX_LABELS = 64
OVERFLOW_LABEL = 'other.rows'   # labels that do not fit the contract's shape, or beyond the 64th, are summed here


class Refused(Exception):
    def __init__(self, reason):
        super().__init__(reason)
        self.reason = reason


class Seed(SeedDemoCommand):
    """The seed's own removal, also noting how many demo courses it keeps for real users."""
    kept_courses = 0

    def _content_in_real_use(self, ids):
        from courses.models import Course
        kept = SeedDemoCommand._content_in_real_use(ids)
        self.kept_courses = len(kept[Course])
        return kept


class Recorder:
    """Notes every row the removal deletes (pre_delete) and the stored files those rows hold."""

    def __init__(self):
        self.rows = set()
        self.files = []

    def __call__(self, sender, instance, **kwargs):
        self.rows.add((sender._meta.label_lower, instance.pk))
        for field in sender._meta.concrete_fields:
            if isinstance(field, models.FileField):
                value = getattr(instance, field.attname)
                if value:
                    self.files.append((value.storage, value.name))
        if sender._meta.label_lower == 'speaking.speakingattempt' and instance.audio_path:
            self.files.append((default_storage, instance.audio_path))


def result_counts(rows):
    counts = Counter(label for label, _pk in rows)
    valid = [(k, v) for k, v in sorted(counts.items()) if LABEL_RE.match(k)]
    if len(valid) == len(counts) and len(valid) <= MAX_LABELS:
        return dict(valid)
    kept = dict(valid[:MAX_LABELS - 1])
    kept[OVERFLOW_LABEL] = sum(counts.values()) - sum(kept.values())
    return kept


def digest(rows):
    return hashlib.sha256('\n'.join(sorted(f'{label}:{pk}' for label, pk in rows)).encode()).hexdigest()


class Command(BaseCommand):
    help = 'Remove the registered demo rows (core.DemoRecord). Dry run by default; --apply deletes; --json for the panel.'

    def add_arguments(self, parser):
        parser.add_argument('--apply', action='store_true', help='Delete. Without it nothing changes.')
        parser.add_argument('--expect-sha256', default='', help='Apply only if the plan digest is this one.')
        parser.add_argument('--json', action='store_true', help='Print the one result line.')

    def handle(self, *args, apply=False, expect_sha256='', json=False, **options):
        if expect_sha256 and not re.fullmatch(r'[0-9a-f]{64}', expect_sha256):
            raise CommandError('--expect-sha256 must be 64 lower-case hex digits.')
        result = dict(step='purge_demo', mode='apply' if apply else 'dry-run', status='failed', request_id=None,
                      plan_sha256=None, counts={}, kept=0, backup=None, reason=None, exit_code=1)
        files = []
        try:
            files = self.run(result, apply, expect_sha256)
        except Refused as exc:
            result.update(status='refused', reason=exc.reason, exit_code=2)
        except Exception as exc:  # noqa: BLE001 - never echo the message: it could carry a name
            self.stderr.write(f'purge_uat_demo failed: {type(exc).__name__}')
            result.update(status='failed', reason='apply_failed' if apply else 'plan_failed', exit_code=1)
        else:
            for storage, name in files:   # after the commit only
                try:
                    storage.delete(name)
                except Exception:  # noqa: BLE001 - best effort, as seed_demo --remove
                    pass
        self.emit(result, json)
        if result['exit_code']:
            raise CommandError(f"{result['status']}: {result['reason']}", returncode=result['exit_code'])

    def emit(self, result, as_json):
        if as_json:
            self.stdout.write(jsonlib.dumps(result, separators=(',', ':')))
            return
        self.stdout.write(f"{result['mode']}: {result['status']}" + (f" ({result['reason']})" if result['reason'] else ''))
        for label, n in result['counts'].items():
            self.stdout.write(f'  {label}: {n}')
        self.stdout.write(f"kept demo courses: {result['kept']}; plan sha256: {result['plan_sha256']}")

    def run(self, result, apply, expect):
        """Fill `result` and return the files to delete after the commit. One transaction; a dry run rolls it back."""
        ids, unknown = {}, False
        for ct_id, oid in DemoRecord.objects.values_list('content_type_id', 'object_id'):
            model = ContentType.objects.get_for_id(ct_id).model_class()
            if model is None or model._meta.label_lower not in KNOWN_MODELS:
                unknown = True
                continue
            ids.setdefault(model, set()).add(oid)
        if unknown:
            raise Refused('unknown_rows')
        registered = ids.get(User, set())
        if User.objects.filter(pk__in=registered).filter(models.Q(is_staff=True) | models.Q(is_superuser=True)).exists():
            raise Refused('staff_in_registry')
        if not ids:
            result.update(status='nothing', plan_sha256=digest(set()), exit_code=0)
            return []
        real_before = set(User.objects.exclude(pk__in=registered).values_list('pk', flat=True))
        recorder, refusal, files = Recorder(), None, []
        sink = io.StringIO()
        pre_delete.connect(recorder, dispatch_uid='purge_uat_demo')
        try:
            with transaction.atomic():
                seed = Seed(stdout=sink, stderr=sink)
                files = seed.remove(defer_files=True)
                result['kept'] = seed.kept_courses
                result.update(plan_sha256=digest(recorder.rows), counts=result_counts(recorder.rows))
                nothing = all(label == 'core.demorecord' for label, _pk in recorder.rows)
                if (set(User.objects.exclude(pk__in=registered).values_list('pk', flat=True)) != real_before
                        or any(label == 'accounts.user' and pk not in registered for label, pk in recorder.rows)):
                    refusal = 'users_would_change'
                elif apply and not nothing and expect and expect != result['plan_sha256']:
                    refusal = 'plan_changed'
                if refusal or not apply:
                    transaction.set_rollback(True)
        finally:
            pre_delete.disconnect(dispatch_uid='purge_uat_demo')
        if refusal:
            if refusal != 'plan_changed':
                result.update(plan_sha256=None, counts={}, kept=0)
            raise Refused(refusal)
        if nothing:
            result.update(status='nothing', exit_code=0)
            return []
        result.update(status='applied' if apply else 'planned', exit_code=0)
        stored = [(f.storage, f.name) for f in files or []] + recorder.files
        return stored if apply else []
