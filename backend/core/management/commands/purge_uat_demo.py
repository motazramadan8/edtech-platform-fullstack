"""Remove the demo data of one stack before its client goes Live. Generic: names no client. Dry run by default.

    python manage.py purge_uat_demo [--json]                              # plan: what would go; changes nothing
    python manage.py purge_uat_demo --apply [--expect-sha256 <hex>] [--json]

Removes ONLY the rows registered in core.DemoRecord (what a demo seed registered), through the same removal code as
`seed_demo --remove`: a demo user's profile, orders, enrollments, attempts, sessions and notes go with the user, and a
demo course that a real (non-registered) user is enrolled in, has progress on, started an exam of or holds in a cart is
KEPT with its content and counted in `kept`; a demo lecture, exam or question a real person used in any course is kept too. The plan is what the removal itself deletes: it runs inside one database
transaction that a dry run always rolls back, so the plan cannot differ from the apply.

Refuses the whole run, nothing deleted (status `refused`, exit 2), when
  * the stack is not marked UAT: the environment variable EDTECH_STAGE must be exactly `uat` (purge-demo.sh passes the
    server-owned EDTECH_STAGE of /etc/edtech/deploy.conf; a Live or unset stage refuses: `not_uat`);
  * --apply has no --backup-id (the fresh backup taken by purge-demo.sh; `backup_failed`);
  * a real (non-registered) course holds a lock rule whose controlling exam is a demo exam, or one of whose targets is a
    demo unit, lecture, document or exam, that would be deleted, which would silently drop or change that rule
    (`real_lock_rule`);
  * a real (non-registered) unit, lecture, document or exam is placed in a demo course or unit that would be deleted, so
    it would lose its place there (`real_content_in_demo`). Without --json the containers and the real items are listed
    by id; the --json line carries the code only (its fields are fixed by the contract);
  * a row of a real (non-registered) user, such as progress, an exam start or an answer, would be deleted with a demo
    item (`real_usage`): usage is never deleted. The removal keeps every demo item a real person used, so this is the
    second lock, for a table it does not know yet;
  * the registry holds a row of a model this command does not know (`unknown_rows`);
  * a registered user is staff or a superuser (`staff_in_registry`);
  * the removal would delete or change the set of non-registered users (`users_would_change`);
  * --expect-sha256 is given and the plan is another one now (`plan_changed`).
Rows that are only changed, not deleted (a link set to empty, SET_NULL) are part of the plan and its digest as
`set_null.<app>_<model>_<field>:<pk>` and are counted under that label.
A failure rolls the transaction back (status `failed`, exit 1). Stored files are deleted only after the commit.

--json prints exactly one line, the result of docs/EDTECH_OPS.md "Demo purge": counts per model label, never a name,
phone, e-mail or title. `plan_sha256` is the sha256 of the sorted `<app_label.model>:<pk>` list of the deleted rows,
joined by "\\n". With no registered row (or only rows that are already gone) the status is `nothing`, which makes
a repeated apply safe.
"""
import hashlib
import io
import json as jsonlib
import os
import re
from collections import Counter

from django.contrib.auth import get_user_model
from django.contrib.contenttypes.models import ContentType
from django.core.files.storage import default_storage
from django.core.management.base import BaseCommand, CommandError
from django.db import models, transaction
from django.db.models.deletion import Collector
from django.db.models.signals import pre_delete

from core.management.commands.seed_demo import Command as SeedDemoCommand
from core.models import DemoRecord
from core.stored_files import delete_unused
from courses.models import Course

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
    def __init__(self, reason, details=()):
        super().__init__(reason)
        self.reason = reason
        self.details = details   # "<label>:<pk>" lines for the plain output: ids only, never a title


class NullLinks:
    """While active, notes every row whose field the removal sets to empty (Collector.field_updates) in `rows`."""

    def __init__(self, rows):
        self.rows = rows
        self.owners = {}   # (set_null label, pk) -> the owner row's (model label, pk)

    def __enter__(self):
        self.original = Collector.delete
        rows, owners, original = self.rows, self.owners, self.original

        def delete(collector):
            for (field, _value), groups in collector.field_updates.items():
                meta = field.model._meta
                label = f'set_null.{meta.app_label}_{meta.model_name}_{field.name}'
                for group in groups:
                    pks = group.values_list('pk', flat=True) if isinstance(group, models.QuerySet) else [o.pk for o in group]
                    for pk in list(pks):
                        rows.add((label, pk))
                        owners[(label, pk)] = (meta.label_lower, pk)
            return original(collector)
        Collector.delete = delete
        return self

    def __exit__(self, *exc):
        Collector.delete = self.original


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

    def __init__(self, registered_users=(), registry=()):
        self.rows = set()
        self.files = []
        self.registered_users, self.registry = registered_users, registry
        self.real_usage = set()   # rows of real people that would go: there must never be one

    def __call__(self, sender, instance, **kwargs):
        row = (sender._meta.label_lower, instance.pk)
        self.rows.add(row)
        user = getattr(instance, 'user_id', None)
        if user is not None and user not in self.registered_users and row not in self.registry:
            self.real_usage.add(row)
        for field in sender._meta.concrete_fields:
            if isinstance(field, models.FileField):
                value = getattr(instance, field.attname)
                if value:
                    self.files.append((value.storage, value.name))
        if sender._meta.label_lower == 'speaking.speakingattempt' and instance.audio_path:
            self.files.append((default_storage, instance.audio_path))


def result_counts(rows):
    """label -> total, within the contract's limits (at most 64 labels of the shape [a-z_]+.[a-z_]+): every
    `set_null.*` label is grouped into `set_null.rows`; if there are still too many, the largest are kept and the rest
    summed in `other.rows`. The digest always covers every row."""
    counts = Counter()
    for (label, _pk) in rows:
        counts['set_null.rows' if label.startswith('set_null.') else label] += 1
    valid = {k: v for k, v in counts.items() if LABEL_RE.match(k)}
    if len(valid) == len(counts) and len(valid) <= MAX_LABELS:
        return dict(sorted(valid.items()))
    largest = sorted(valid.items(), key=lambda kv: (-kv[1], kv[0]))[:MAX_LABELS - 1]
    out = dict(sorted(largest))
    out[OVERFLOW_LABEL] = sum(counts.values()) - sum(out.values())
    return out


def digest(rows):
    return hashlib.sha256('\n'.join(sorted(f'{label}:{pk}' for label, pk in rows)).encode()).hexdigest()


class Command(BaseCommand):
    help = 'Remove the registered demo rows (core.DemoRecord). Dry run by default; --apply deletes; --json for the panel.'

    def add_arguments(self, parser):
        parser.add_argument('--apply', action='store_true', help='Delete. Without it nothing changes.')
        parser.add_argument('--expect-sha256', default='', help='Apply only if the plan digest is this one.')
        parser.add_argument('--backup-id', default='', help='The backup taken just before (apply only).')
        parser.add_argument('--json', action='store_true', help='Print the one result line.')

    def handle(self, *args, apply=False, expect_sha256='', backup_id='', json=False, **options):
        if expect_sha256 and not re.fullmatch(r'[0-9a-f]{64}', expect_sha256):
            raise CommandError('--expect-sha256 must be 64 lower-case hex digits.')
        result = dict(step='purge_demo', mode='apply' if apply else 'dry-run', status='failed', request_id=None,
                      plan_sha256=None, counts={}, kept=0, backup=None, reason=None, exit_code=1)
        files, details = [], ()
        try:
            files = self.run(result, apply, expect_sha256, backup_id)
        except Refused as exc:
            result.update(status='refused', reason=exc.reason, exit_code=2)
            details = exc.details
        except Exception as exc:  # noqa: BLE001 - never echo the message: it could carry a name
            self.stderr.write(f'purge_uat_demo failed: {type(exc).__name__}')
            result.update(status='failed', reason='apply_failed' if apply else 'plan_failed', exit_code=1)
        else:
            delete_unused(files)   # after the commit only; a file a real copy still points at stays
        self.emit(result, json, details)
        if result['exit_code']:
            raise CommandError(f"{result['status']}: {result['reason']}", returncode=result['exit_code'])

    def emit(self, result, as_json, details=()):
        if as_json:
            self.stdout.write(jsonlib.dumps(result, separators=(',', ':')))
            return
        self.stdout.write(f"{result['mode']}: {result['status']}" + (f" ({result['reason']})" if result['reason'] else ''))
        for line in details:
            self.stdout.write(f'  {line}')
        for label, n in result['counts'].items():
            self.stdout.write(f'  {label}: {n}')
        self.stdout.write(f"kept demo courses: {result['kept']}; plan sha256: {result['plan_sha256']}")

    def run(self, result, apply, expect, backup_id=''):
        """Fill `result` and return the files to delete after the commit. One transaction; a dry run rolls it back."""
        if os.environ.get('EDTECH_STAGE') != 'uat':
            raise Refused('not_uat')
        if apply and not re.fullmatch(r'[A-Za-z0-9._-]{1,120}', backup_id):
            raise Refused('backup_failed')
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
        from courses.models import (
            Assessment, ContentLockRule, ContentLockTarget, ContentPlacement, CourseModule, Document, Lecture,
        )
        rules = dict(ContentLockRule.objects.filter(assessment_id__in=ids.get(Assessment, set()))
                     .values_list('pk', 'course_id'))
        # a target of a rule that points at a demo item: (target pk, its rule pk, the rule's course)
        target_q = models.Q()
        for field, model in (('module', CourseModule), ('lecture', Lecture), ('document', Document),
                             ('assessment', Assessment)):
            target_q |= models.Q(**{f'{field}_id__in': ids.get(model, set())})
        targets = list(ContentLockTarget.objects.filter(target_q).values_list('pk', 'rule_id', 'rule__course_id'))
        # where real content sits in a demo course or unit: placement pk -> (its container, the real item)
        real_placed = {}
        for field, model in (('module', CourseModule), ('lecture', Lecture), ('document', Document),
                             ('assessment', Assessment)):
            for pk, item, course, unit in (
                    ContentPlacement.objects.filter(**{f'{field}__isnull': False})
                    .exclude(**{f'{field}_id__in': ids.get(model, set())})
                    .filter(models.Q(course_id__in=ids.get(Course, set()))
                            | models.Q(parent_module_id__in=ids.get(CourseModule, set())))
                    .values_list('pk', f'{field}_id', 'course_id', 'parent_module_id')):
                container = f'courses.course:{course}' if course else f'courses.coursemodule:{unit}'
                real_placed[pk] = (container, f'{model._meta.label_lower}:{item}')
        real_before = set(User.objects.exclude(pk__in=registered).values_list('pk', flat=True))
        registry = {(model._meta.label_lower, pk) for model, pks in ids.items() for pk in pks}
        recorder, refusal, files, details = Recorder(registered, registry), None, [], ()
        sink = io.StringIO()
        pre_delete.connect(recorder, dispatch_uid='purge_uat_demo')
        try:
            with transaction.atomic(), NullLinks(recorder.rows) as links:
                seed = Seed(stdout=sink, stderr=sink)
                files = seed.remove(defer_files=True)
                result['kept'] = seed.kept_courses
                # a link set to empty on a row that is itself deleted is no change of its own
                recorder.rows = {row for row in recorder.rows if row not in links.owners
                                 or links.owners[row] not in recorder.rows}
                result.update(plan_sha256=digest(recorder.rows), counts=result_counts(recorder.rows))
                nothing = all(label == 'core.demorecord' for label, _pk in recorder.rows)
                gone_courses = {pk for label, pk in recorder.rows if label == 'courses.course'}
                if (any(('courses.contentlockrule', pk) in recorder.rows and course not in gone_courses
                        for pk, course in rules.items())
                        or any(('courses.contentlocktarget', pk) in recorder.rows
                               and ('courses.contentlockrule', rule) not in recorder.rows and course not in gone_courses
                               for pk, rule, course in targets)):
                    refusal = 'real_lock_rule'
                elif lost := sorted(where for pk, where in real_placed.items()
                                    if ('courses.contentplacement', pk) in recorder.rows):
                    refusal = 'real_content_in_demo'
                    details = [f'{container} holds real {item}' for container, item in lost]
                elif (set(User.objects.exclude(pk__in=registered).values_list('pk', flat=True)) != real_before
                        or any(label == 'accounts.user' and pk not in registered for label, pk in recorder.rows)):
                    refusal = 'users_would_change'
                elif recorder.real_usage:
                    refusal = 'real_usage'
                    details = [f'{label}:{pk}' for label, pk in sorted(recorder.real_usage)]
                elif apply and not nothing and expect and expect != result['plan_sha256']:
                    refusal = 'plan_changed'
                if refusal or not apply:
                    transaction.set_rollback(True)
        finally:
            pre_delete.disconnect(dispatch_uid='purge_uat_demo')
        if refusal:
            if refusal != 'plan_changed':
                result.update(plan_sha256=None, counts={}, kept=0)
            raise Refused(refusal, details)
        if nothing:
            result.update(status='nothing', exit_code=0)
            return []
        result.update(status='applied' if apply else 'planned', exit_code=0)
        stored = [(f.storage, f.name) for f in files or []] + recorder.files
        return stored if apply else []
