"""purge_uat_demo: generic, registry-only, one transaction, a dry run changes nothing, every refusal leaves the data
as it was, the result line never carries personal data (docs/EDTECH_OPS.md "Demo purge")."""
import json
import os
import re
import tempfile
from collections import defaultdict
from decimal import Decimal
from io import StringIO
from unittest import mock

from django.core.files.base import ContentFile
from django.core.management import call_command
from django.core.management.base import CommandError
from django.contrib.contenttypes.models import ContentType
from django.db import transaction
from django.forms.models import model_to_dict
from django.test import TestCase, override_settings
from django.utils import timezone

from accounts.models import User
from core.management.commands import purge_uat_demo as purge
from core.management.commands.seed_demo import Command as SeedDemoCommand
from core.models import DemoRecord
from core.testing import Factory
from courses.models import Course
from payments.models import Enrollment, Order, OrderItem
from settings_app.models import Governorate

NAME = 'ليلى المتدربة'
PHONE = '01077700001'
EMAIL = 'leila.private@example.com'
TITLE = 'Private Demo Course Title'


def track(row):
    DemoRecord.objects.get_or_create(content_type=ContentType.objects.get_for_model(row), object_id=row.pk)
    return row


def run(*args, stage=None, backup=True):
    """(result dict, exit code) of `purge_uat_demo --json ...`; the one printed line is the result."""
    out = StringIO()
    code = 0
    env = {'EDTECH_STAGE': 'uat'} if stage is None else ({'EDTECH_STAGE': stage} if stage else {})
    if '--apply' in args and '--backup-id' not in args and backup:
        args = (*args, '--backup-id', 'purge-20261224-101500')
    try:
        with mock.patch.dict(os.environ, env):
            if stage == '':
                os.environ.pop('EDTECH_STAGE', None)
            call_command('purge_uat_demo', '--json', *args, stdout=out, stderr=StringIO())
    except CommandError as exc:
        code = exc.returncode
    lines = out.getvalue().splitlines()
    assert len(lines) == 1, out.getvalue()
    return json.loads(lines[0]), code, lines[0]


class PurgeTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.owner = Factory.staff(superuser=True)
        cls.real = Factory.school_student()
        cls.real_course = Factory.course(title='Real course')
        Enrollment.objects.create(user=cls.real, course=cls.real_course, source='FREE')
        cls.demo = track(User.objects.create(phone_number=PHONE, user_type='STUDENT', student_type='ADULT',
                                             full_name=NAME))
        cls.course = track(Course.objects.create(title=TITLE, price=Decimal(250)))
        track(Enrollment.objects.create(user=cls.demo, course=cls.course, source='FREE'))
        order = Order.objects.create(user=cls.demo, payment_method='DUMMY_CARD', total_amount=250, status='PENDING')
        track(order)
        track(OrderItem.objects.create(order=order, course=cls.course, title=TITLE, price=250))
        cls.order = order

    def snapshot(self):
        return (User.objects.count(), Course.objects.count(), Order.objects.count(), Enrollment.objects.count(),
                DemoRecord.objects.count())

    def assertUntouched(self, before):
        self.assertEqual(before, self.snapshot())

    # ── dry run ──
    def test_dry_run_plans_and_changes_nothing(self):
        before = self.snapshot()
        result, code, _ = run()
        self.assertEqual((code, result['status'], result['mode'], result['reason']), (0, 'planned', 'dry-run', None))
        self.assertEqual((result['step'], result['exit_code'], result['kept'], result['backup']), ('purge_demo', 0, 0, None))
        self.assertEqual(result['counts']['accounts.user'], 1)
        self.assertEqual(result['counts']['courses.course'], 1)
        self.assertRegex(result['plan_sha256'], r'^[0-9a-f]{64}$')
        self.assertUntouched(before)

    def test_plain_output_without_json_says_the_same_and_changes_nothing(self):
        before, out = self.snapshot(), StringIO()
        with mock.patch.dict(os.environ, {'EDTECH_STAGE': 'uat'}):
            call_command('purge_uat_demo', stdout=out)
        self.assertIn('dry-run: planned', out.getvalue())
        self.assertNotIn(NAME, out.getvalue())
        self.assertUntouched(before)

    def test_digest_is_stable_and_changes_with_the_plan(self):
        first = run()[0]['plan_sha256']
        self.assertEqual(first, run()[0]['plan_sha256'])
        extra = track(User.objects.create(phone_number='01077700002', user_type='STUDENT', student_type='ADULT'))
        second = run()[0]
        self.assertNotEqual(first, second['plan_sha256'])
        self.assertEqual(second['counts']['accounts.user'], 2)
        pk = extra.pk
        extra.delete()
        DemoRecord.objects.filter(object_id=pk, content_type=ContentType.objects.get_for_model(User)).delete()
        self.assertEqual(first, run()[0]['plan_sha256'])

    def test_digest_is_the_sha256_of_the_sorted_label_pk_list(self):
        rows = {('accounts.user', 1), ('courses.course', 2), ('accounts.user', 10)}
        import hashlib
        self.assertEqual(purge.digest(rows), hashlib.sha256(b'accounts.user:1\naccounts.user:10\ncourses.course:2').hexdigest())

    def test_the_result_never_carries_personal_data(self):
        for args in ((), ('--apply',)):
            _, _, line = run(*args)
            for secret in (NAME, PHONE, EMAIL, TITLE, 'Real course'):
                self.assertNotIn(secret, line)
            result = json.loads(line)
            self.assertLessEqual(len(result['counts']), 64)
            for label, n in result['counts'].items():
                self.assertRegex(label, r'^[a-z_]+\.[a-z_]+$')
                self.assertIsInstance(n, int)
            self.assertTrue(re.fullmatch(r'[a-z0-9_]{1,40}', result['reason'] or 'x'))

    def test_counts_are_folded_when_a_label_does_not_fit_the_contract(self):
        rows = {(f'app.m{i}', 1) for i in range(70)} | {('a.b', 1), ('c.d', 2)}
        counts = purge.result_counts(rows)
        self.assertEqual(sum(counts.values()), 72)
        self.assertEqual(counts['other.rows'], 70)
        self.assertEqual(set(counts) - {'other.rows'}, {'a.b', 'c.d'})
        valid = {(f'a_{chr(97 + i // 26)}.{chr(97 + i % 26)}', 1) for i in range(100)}
        folded = purge.result_counts(valid)
        self.assertEqual((len(folded), sum(folded.values())), (64, 100))

    # ── apply ──
    def test_apply_removes_only_the_registered_rows(self):
        plan = run()[0]
        result, code, _ = run('--apply', '--expect-sha256', plan['plan_sha256'])
        self.assertEqual((code, result['status'], result['mode'], result['counts']), (0, 'applied', 'apply', plan['counts']))
        self.assertEqual(result['plan_sha256'], plan['plan_sha256'])
        self.assertFalse(User.objects.filter(pk=self.demo.pk).exists())
        self.assertFalse(Course.objects.filter(pk=self.course.pk).exists())
        self.assertEqual(Order.objects.count(), 0)
        self.assertFalse(DemoRecord.objects.exists())
        for survivor in (self.owner, self.real):
            self.assertTrue(User.objects.filter(pk=survivor.pk).exists())
        self.assertTrue(Course.objects.filter(pk=self.real_course.pk).exists())
        self.assertTrue(Enrollment.objects.filter(user=self.real, course=self.real_course).exists())

    def test_apply_without_a_digest_still_applies_and_a_second_apply_is_nothing(self):
        self.assertEqual(run('--apply')[0]['status'], 'applied')
        before = self.snapshot()
        result, code, _ = run('--apply')
        self.assertEqual((code, result['status'], result['counts'], result['reason']), (0, 'nothing', {}, None))
        self.assertUntouched(before)
        result, code, _ = run()
        self.assertEqual((code, result['status']), (0, 'nothing'))

    def test_a_changed_plan_is_refused_and_nothing_is_deleted(self):
        before = self.snapshot()
        result, code, _ = run('--apply', '--expect-sha256', '0' * 64)
        self.assertEqual((code, result['status'], result['reason']), (2, 'refused', 'plan_changed'))
        self.assertRegex(result['plan_sha256'], r'^[0-9a-f]{64}$')
        self.assertUntouched(before)

    def test_a_bad_digest_is_a_command_error(self):
        with self.assertRaisesRegex(CommandError, 'expect-sha256'):
            call_command('purge_uat_demo', '--apply', '--expect-sha256', 'nope', stdout=StringIO())

    def test_a_real_users_enrolment_keeps_the_demo_course_and_counts_it(self):
        Enrollment.objects.create(user=self.real, course=self.course, source='FREE')
        plan = run()[0]
        self.assertEqual(plan['kept'], 1)
        self.assertNotIn('courses.course', plan['counts'])
        result, code, _ = run('--apply', '--expect-sha256', plan['plan_sha256'])
        self.assertEqual((code, result['status'], result['kept']), (0, 'applied', 1))
        self.assertTrue(Course.objects.filter(pk=self.course.pk).exists())
        self.assertTrue(Enrollment.objects.filter(user=self.real, course=self.course).exists())
        self.assertFalse(User.objects.filter(pk=self.demo.pk).exists())
        again = run('--apply')[0]   # the kept course stays registered, but there is nothing left to delete
        self.assertEqual((again['status'], again['kept']), ('nothing', 1))

    def test_a_real_users_order_in_any_status_keeps_the_demo_course(self):
        for status in ('PENDING', 'PAID', 'CANCELLED'):
            with self.subTest(status), transaction.atomic():
                order = Order.objects.create(user=self.real, payment_method='DUMMY_CARD', total_amount=250, status=status)
                item = OrderItem.objects.create(order=order, course=self.course, title=TITLE, price=250)
                plan = run()[0]
                self.assertEqual(plan['kept'], 1)
                self.assertNotIn('courses.course', plan['counts'])
                self.assertNotIn('set_null.payments_orderitem_course', plan['counts'])
                result, code, _ = run('--apply', '--expect-sha256', plan['plan_sha256'])
                self.assertEqual((code, result['status'], result['kept']), (0, 'applied', 1))
                item.refresh_from_db()
                self.assertEqual(item.course_id, self.course.pk)
                self.assertFalse(Order.objects.filter(pk=self.order.pk).exists())   # the demo user's own order goes
                if status == 'PENDING':
                    order.refresh_from_db()
                    order.mark_paid()   # staff can still approve it after the purge
                    self.assertTrue(Enrollment.objects.filter(user=self.real, course=self.course).exists())
                transaction.set_rollback(True)

    def test_a_real_users_only_trace_being_an_answer_keeps_the_demo_course(self):
        from courses.models import Assessment, AssessmentAttempt
        from interactive.models import CheckpointAttempt, LectureCheckpoint
        from speaking.models import SpeakingAttempt
        question = track(Factory.question())
        exam = track(Factory.assessment([(question, 2)]))
        lecture = track(Factory.lecture())
        for item in (exam, lecture):
            track(Factory.place(item, course=self.course))
        checkpoint = track(LectureCheckpoint.objects.create(lecture=lecture, question=question, at_seconds=5))
        who = {'user': self.real, 'course': self.course}
        for make in (
            lambda: AssessmentAttempt.objects.create(assessment=exam, answers=[], **who),
            lambda: SpeakingAttempt.objects.create(assessment=exam, question_id=question.pk, attempt_no=1,
                                                   attempt_key='real-1', **who),
            lambda: CheckpointAttempt.objects.create(checkpoint=checkpoint, attempt_number=1, **who),
        ):
            with transaction.atomic():
                row = make()
                with self.subTest(type(row).__name__):
                    plan = run()[0]
                    result, code, _ = run('--apply', '--expect-sha256', plan['plan_sha256'])
                    self.assertEqual((code, result['status'], result['kept']), (0, 'applied', 1))
                    row.refresh_from_db()
                    self.assertEqual(row.course_id, self.course.pk)
                    self.assertTrue(Assessment.objects.filter(pk=exam.pk).exists())
                transaction.set_rollback(True)

    # ── refusals: the whole run, nothing deleted ──
    def test_refuses_a_registry_row_of_an_unknown_model(self):
        track(Governorate.objects.create(name_ar='x', name_en='x'))
        before = self.snapshot()
        for args in ((), ('--apply',)):
            result, code, _ = run(*args)
            self.assertEqual((code, result['status'], result['reason']), (2, 'refused', 'unknown_rows'))
            self.assertEqual(result['counts'], {})
        self.assertUntouched(before)

    def test_refuses_a_registry_row_whose_model_is_gone(self):
        DemoRecord.objects.create(content_type=ContentType.objects.get_for_model(Course), object_id=999999)
        ContentType.objects.create(app_label='gone', model='nomodel')
        DemoRecord.objects.create(content_type=ContentType.objects.get(app_label='gone', model='nomodel'), object_id=1)
        before = self.snapshot()
        self.assertEqual(run('--apply')[0]['reason'], 'unknown_rows')
        self.assertUntouched(before)

    def test_refuses_a_registered_staff_account(self):
        for kw in ({'is_staff': True}, {'is_superuser': True}):
            User.objects.filter(pk=self.demo.pk).update(**kw)
            before = self.snapshot()
            for args in ((), ('--apply',)):
                result, code, _ = run(*args)
                self.assertEqual((code, result['status'], result['reason']), (2, 'refused', 'staff_in_registry'))
            self.assertUntouched(before)
            User.objects.filter(pk=self.demo.pk).update(is_staff=False, is_superuser=False)
        track(self.owner)
        self.assertEqual(run()[0]['reason'], 'staff_in_registry')

    def test_refuses_when_the_set_of_other_users_would_change(self):
        real_pk = self.real.pk
        original = SeedDemoCommand.remove

        def removes_a_real_user_too(inner, *a, **kw):
            files = original(inner, *a, **kw)
            User.objects.filter(pk=real_pk).delete()
            return files
        before = self.snapshot()
        with mock.patch.object(SeedDemoCommand, 'remove', removes_a_real_user_too):
            for args in ((), ('--apply',)):
                result, code, _ = run(*args)
                self.assertEqual((code, result['status'], result['reason']), (2, 'refused', 'users_would_change'))
                self.assertEqual((result['counts'], result['plan_sha256']), ({}, None))
        self.assertUntouched(before)
        self.assertTrue(User.objects.filter(pk=real_pk).exists())

    def test_a_failure_rolls_everything_back(self):
        original = SeedDemoCommand.remove

        def fails_late(inner, *a, **kw):
            original(inner, *a, **kw)
            raise RuntimeError(f'boom {NAME}')
        before = self.snapshot()
        with mock.patch.object(SeedDemoCommand, 'remove', fails_late):
            result, code, line = run('--apply')
        self.assertEqual((code, result['status'], result['reason']), (1, 'failed', 'apply_failed'))
        self.assertNotIn(NAME, line)
        self.assertUntouched(before)
        self.assertTrue(User.objects.filter(pk=self.demo.pk).exists())

    # ── the stage marker and the backup: the old --confirm / --backup-taken protections ──
    def test_only_a_uat_stack_may_be_purged(self):
        before = self.snapshot()
        for stage in ('', 'live', 'UAT', 'uat '):
            for args in ((), ('--apply',)):
                result, code, _ = run(*args, stage=stage)
                self.assertEqual((code, result['status'], result['reason']), (2, 'refused', 'not_uat'), stage)
                self.assertEqual((result['counts'], result['plan_sha256']), ({}, None))
        self.assertUntouched(before)
        DemoRecord.objects.all().delete()   # even with nothing registered a Live stack is refused, not "nothing"
        self.assertEqual(run(stage='live')[0]['reason'], 'not_uat')

    def test_apply_needs_the_backup_id(self):
        before = self.snapshot()
        for bad in ('', 'a b', '../x', 'x' * 121):
            out = StringIO()
            with mock.patch.dict(os.environ, {'EDTECH_STAGE': 'uat'}), self.assertRaises(CommandError):
                call_command('purge_uat_demo', '--json', '--apply', '--backup-id', bad, stdout=out, stderr=StringIO())
            self.assertEqual(json.loads(out.getvalue())['reason'], 'backup_failed')
        result, code, _ = run('--apply', backup=False)
        self.assertEqual((code, result['status'], result['reason']), (2, 'refused', 'backup_failed'))
        self.assertUntouched(before)
        self.assertEqual(run()[0]['status'], 'planned')   # a dry run needs no backup

    # ── links set to empty are part of the plan ──
    def test_a_link_set_to_empty_is_in_the_plan_and_the_digest(self):
        from courses.models import Assessment, Question
        quiz = track(Assessment.objects.create(title='Demo quiz', assessment_type='QUIZ'))
        real_q = Question.objects.create(question_type='SHORT_ANSWER', text='Real question?', assessment=quiz)
        plan = run()[0]
        self.assertEqual(plan['counts']['set_null.rows'], 1)
        self.assertNotIn('Real question', json.dumps(plan))
        run('--apply', '--expect-sha256', plan['plan_sha256'])
        real_q.refresh_from_db()
        self.assertIsNone(real_q.assessment_id)
        # the same plan without that link has another digest
        quiz2 = track(Assessment.objects.create(title='Demo quiz 2', assessment_type='QUIZ'))
        first = run()[0]['plan_sha256']
        Question.objects.create(question_type='SHORT_ANSWER', text='Another?', assessment=quiz2)
        self.assertNotEqual(first, run()[0]['plan_sha256'])

    def test_a_link_on_a_row_that_is_deleted_anyway_is_not_counted(self):
        plan = run()[0]
        self.assertFalse([k for k in plan['counts'] if k.startswith('set_null.') and 'order' in k])

    # ── a real lock rule whose controlling exam is a demo exam ──
    def test_a_real_lock_rule_on_a_demo_exam_refuses_the_run(self):
        from courses.models import Assessment, ContentLockRule
        exam = track(Assessment.objects.create(title='Demo exam', assessment_type='EXAM'))
        rule = ContentLockRule.objects.create(course=self.real_course, assessment=exam)
        before = self.snapshot()
        for args in ((), ('--apply',)):
            result, code, _ = run(*args)
            self.assertEqual((code, result['status'], result['reason']), (2, 'refused', 'real_lock_rule'))
        self.assertUntouched(before)
        self.assertTrue(ContentLockRule.objects.filter(pk=rule.pk).exists())
        rule.delete()   # the teacher removed the rule: the purge may go on
        self.assertEqual(run()[0]['status'], 'planned')

    def test_a_lock_rule_inside_a_deleted_demo_course_goes_with_it(self):
        from courses.models import Assessment, ContentLockRule
        exam = track(Assessment.objects.create(title='Demo exam', assessment_type='EXAM'))
        ContentLockRule.objects.create(course=self.course, assessment=exam)
        result, code, _ = run('--apply')
        self.assertEqual((code, result['status']), (0, 'applied'))
        self.assertFalse(ContentLockRule.objects.exists())

    def test_a_real_rule_with_a_target_that_is_a_demo_item_refuses_the_run(self):
        from courses.models import ContentLockRule, ContentLockTarget
        real_exam = Factory.assessment(title='Real exam')
        rule = ContentLockRule.objects.create(course=self.real_course, assessment=real_exam)
        for make in (lambda: Factory.lecture(title='Demo lecture'), lambda: Factory.module(title='Demo unit'),
                     lambda: Factory.document(title='Demo doc'), lambda: Factory.assessment(title='Demo exam 2')):
            item = track(make())
            kind = {'Lecture': 'lecture', 'CourseModule': 'module', 'Document': 'document',
                    'Assessment': 'assessment'}[type(item).__name__]
            target = ContentLockTarget.objects.create(rule=rule, **{kind: item})
            before = self.snapshot()
            for args in ((), ('--apply',)):
                result, code, _ = run(*args)
                self.assertEqual((code, result['status'], result['reason']), (2, 'refused', 'real_lock_rule'), kind)
            self.assertUntouched(before)
            self.assertTrue(ContentLockTarget.objects.filter(pk=target.pk).exists())
            target.delete()
            DemoRecord.objects.filter(object_id=item.pk, content_type=ContentType.objects.get_for_model(item)).delete()
            item.delete()

    def test_a_target_inside_a_deleted_demo_course_goes_with_its_rule(self):
        from courses.models import Assessment, ContentLockRule, ContentLockTarget
        exam = track(Assessment.objects.create(title='Demo exam', assessment_type='EXAM'))
        lecture = track(Factory.lecture(title='Demo lecture'))
        rule = ContentLockRule.objects.create(course=self.course, assessment=exam)
        ContentLockTarget.objects.create(rule=rule, lecture=lecture)
        result, code, _ = run('--apply')
        self.assertEqual((code, result['status']), (0, 'applied'))
        self.assertFalse(ContentLockTarget.objects.exists())

    # ── real content placed in a demo course or unit ──
    def test_real_content_in_an_unused_demo_course_or_unit_refuses_the_run(self):
        unit = track(Factory.module(title='Demo unit'))
        track(Factory.place(unit, course=self.course))
        for item in (Factory.lecture(title='Real lecture'), Factory.module(title='Real unit'),
                     Factory.document(title='Real doc'), Factory.assessment(title='Real exam')):
            for where, container in (({'course': self.course}, f'courses.course:{self.course.pk}'),
                                     ({'module': unit}, f'courses.coursemodule:{unit.pk}')):
                with self.subTest(item=type(item).__name__, container=container):
                    placement = Factory.place(item, **where)
                    before = self.snapshot()
                    for args in ((), ('--apply',)):
                        result, code, line = run(*args)
                        self.assertEqual((code, result['status'], result['reason'], result['counts']),
                                         (2, 'refused', 'real_content_in_demo', {}))
                        self.assertNotIn('Real', line)
                    self.assertUntouched(before)
                    self.assertTrue(type(placement).objects.filter(pk=placement.pk).exists())
                    out = StringIO()   # the plain output says which: ids, never titles
                    with mock.patch.dict(os.environ, {'EDTECH_STAGE': 'uat'}), self.assertRaises(CommandError):
                        call_command('purge_uat_demo', stdout=out, stderr=StringIO())
                    self.assertIn(f'{container} holds real {item._meta.label_lower}:{item.pk}', out.getvalue())
                    self.assertNotIn('Real', out.getvalue())
                    placement.delete()   # staff moved it out: the purge may go on
                    self.assertEqual(run()[0]['status'], 'planned')

    def test_real_content_in_a_demo_course_that_is_kept_does_not_refuse(self):
        placement = Factory.place(Factory.lecture(title='Real lecture'), course=self.course)
        Enrollment.objects.create(user=self.real, course=self.course, source='FREE')
        result, code, _ = run('--apply')
        self.assertEqual((code, result['status'], result['kept']), (0, 'applied', 1))
        self.assertTrue(type(placement).objects.filter(pk=placement.pk).exists())

    def test_many_labels_are_summarised_not_failed(self):
        rows = {(f'set_null.app_model_field{chr(97 + i % 26)}{chr(97 + i // 26)}', 1) for i in range(90)}
        rows |= {(f'a_{chr(97 + i // 26)}.{chr(97 + i % 26)}', n) for i in range(80) for n in (1, 2)}
        counts = purge.result_counts(rows)
        self.assertLessEqual(len(counts), 64)
        self.assertEqual(sum(counts.values()), len(rows))
        self.assertEqual(counts['set_null.rows'], 90)
        for label in counts:
            self.assertRegex(label, r'^[a-z_]+\.[a-z_]+$')

    def test_set_null_labels_are_grouped_in_the_result(self):
        counts = purge.result_counts({('set_null.courses_question_assessment', 1), ('set_null.courses_lecture_module', 2),
                                      ('accounts.user', 5)})
        self.assertEqual(counts, {'accounts.user': 1, 'set_null.rows': 2})

    # ── nothing to do ──
    def test_an_empty_registry_is_nothing(self):
        DemoRecord.objects.all().delete()
        for args in ((), ('--apply',)):
            result, code, _ = run(*args)
            self.assertEqual((code, result['status'], result['counts'], result['reason']), (0, 'nothing', {}, None))
            self.assertRegex(result['plan_sha256'], r'^[0-9a-f]{64}$')
        self.assertTrue(User.objects.filter(pk=self.demo.pk).exists())

    def test_registry_rows_of_deleted_objects_are_cleaned_by_apply_and_reported_as_nothing(self):
        self.demo.delete()
        DemoRecord.objects.exclude(content_type=ContentType.objects.get_for_model(Course)).delete()
        Course.objects.filter(pk=self.course.pk).delete()
        self.assertTrue(DemoRecord.objects.exists())
        self.assertEqual(run()[0]['status'], 'nothing')
        self.assertTrue(DemoRecord.objects.exists())   # a dry run cleans nothing
        self.assertEqual(run('--apply')[0]['status'], 'nothing')
        self.assertFalse(DemoRecord.objects.exists())

    # ── stored files ──
    def test_files_go_after_the_commit_only(self):
        with tempfile.TemporaryDirectory() as media, override_settings(MEDIA_ROOT=media):
            Order.objects.filter(pk=self.order.pk).update(payment_proof='')
            order = Order.objects.get(pk=self.order.pk)
            order.payment_proof.save('proof.png', ContentFile(b'x'), save=True)
            name = order.payment_proof.name
            storage = order.payment_proof.storage
            run()
            self.assertTrue(storage.exists(name), 'a dry run deletes no file')
            original = SeedDemoCommand.remove

            def fails_late(inner, *a, **kw):
                original(inner, *a, **kw)
                raise RuntimeError('boom')
            with mock.patch.object(SeedDemoCommand, 'remove', fails_late):
                run('--apply')
            self.assertTrue(storage.exists(name), 'a rolled-back run deletes no file')
            self.assertEqual(run('--apply')[0]['status'], 'applied')
            self.assertFalse(storage.exists(name))

    def test_a_file_shared_with_a_real_copy_stays_and_an_unshared_one_goes(self):
        from courses.models import Document
        from courses.tree import duplicate_entity
        for remove in (lambda: run('--apply'), lambda: call_command('seed_demo', '--remove', stdout=StringIO())):
            with tempfile.TemporaryDirectory() as media, override_settings(MEDIA_ROOT=media, DEBUG=True):
                shared, alone = (track(Document.objects.create(title=t, file=ContentFile(b'x', f'{t}.pdf'))) for t in 'ab')
                copy = duplicate_entity('document', shared.pk, user=self.owner)   # staff's own copy: a real row
                self.assertEqual(copy.file.name, shared.file.name)
                storage = shared.file.storage
                remove()
                self.assertFalse(Document.objects.filter(pk__in=(shared.pk, alone.pk)).exists())
                self.assertTrue(storage.exists(copy.file.name), 'the real copy keeps its file')
                self.assertFalse(storage.exists(alone.file.name))

    def test_a_demo_question_in_a_real_exam_or_lecture_stays_and_the_others_go(self):
        from courses.models import AssessmentQuestion, Question, QuestionTopic
        from interactive.models import LectureCheckpoint
        topic = track(QuestionTopic.objects.create(name='demo topic'))
        in_exam, in_lecture, unused = (track(Question.objects.create(text=t, topic=topic)) for t in 'abc')
        exam = Factory.assessment()
        AssessmentQuestion.objects.create(assessment=exam, question=in_exam, order=99, marks=1)
        LectureCheckpoint.objects.create(lecture=Factory.lecture(), question=in_lecture, at_seconds=5)
        result, code, _ = run('--apply')
        self.assertEqual((result['status'], code, result['counts']['courses.question']), ('applied', 0, 1))
        self.assertFalse(Question.objects.filter(pk=unused.pk).exists())
        self.assertEqual({q.topic_id for q in Question.objects.filter(pk__in=(in_exam.pk, in_lecture.pk))}, {topic.pk})
        self.assertTrue(exam.assessment_questions.filter(question=in_exam).exists())
        self.assertFalse(Course.objects.filter(pk=self.course.pk).exists())

    # ── the usage of real people is never deleted ──
    def used_demo_content(self):
        """A demo lecture and exam that staff placed in a real course, that a real student used, and that staff took out
        again. Returns (what must stay, the student's rows)."""
        from courses.models import AssessmentAttempt, AssessmentStart, LectureOpening, LectureProgress, WatchBeat
        from speaking.models import MinutesRefusal
        from vstream.models import VStreamPlaybackGrant
        watched, opened, played = (track(Factory.lecture(title=t)) for t in ('watched', 'opened', 'played'))
        begun, answered, refused = (track(Factory.assessment([(track(Factory.question()), 1)], title=t)) for t in 'abc')
        who = dict(user=self.real, course=self.real_course)
        rows = [
            LectureProgress.objects.create(lecture=watched, **who),
            WatchBeat.objects.create(lecture=watched, position=5, **who),
            LectureOpening.objects.create(lecture=opened, **who),
            VStreamPlaybackGrant.objects.create(user=self.real, lecture=played, user_ref=self.real.pk, lecture_ref=played.pk,
                                                video_uuid='v', issued_at=timezone.now(), expires_at=timezone.now()),
            AssessmentStart.objects.create(assessment=begun, **who),
            AssessmentAttempt.objects.create(assessment=answered, total_marks=1, **who),
            MinutesRefusal.objects.create(user=self.real, assessment=refused,
                                          question_id=refused.assessment_questions.get().question_id),
        ]
        items = [watched, opened, played, begun, answered, refused]
        return items + [a.assessment_questions.get().question for a in (begun, answered, refused)], rows

    def test_demo_items_a_real_person_used_stay_with_every_row_of_that_person(self):
        for remove in (lambda: run('--apply')[0]['status'], lambda: call_command('seed_demo', '--remove', stdout=StringIO())):
            with override_settings(DEBUG=True):
                items, rows = self.used_demo_content()
                unused = [track(Factory.lecture(title='unused')), track(Factory.assessment(title='unused'))]
                before = [model_to_dict(row) for row in rows]
                self.assertIn(remove(), ('applied', None))
                for row in rows:
                    row.refresh_from_db()   # still there
                self.assertEqual([model_to_dict(row) for row in rows], before, 'and names the same lecture, exam and course')
                for item in items:
                    self.assertTrue(type(item).objects.filter(pk=item.pk).exists(), item)
                for item in unused:
                    self.assertFalse(type(item).objects.filter(pk=item.pk).exists(), item)

    def test_the_run_is_refused_when_a_real_persons_row_would_still_go(self):
        items, rows = self.used_demo_content()
        with mock.patch.object(SeedDemoCommand, '_content_in_real_use', staticmethod(lambda ids, gone=None: defaultdict(set))):
            for args in ((), ('--apply',)):
                result, code, _ = run(*args)
                self.assertEqual((result['status'], result['reason'], code, result['counts']), ('refused', 'real_usage', 2, {}))
            with override_settings(DEBUG=True), self.assertRaisesMessage(CommandError, 'courses.lectureprogress:'):
                call_command('seed_demo', '--remove', stdout=StringIO())
        for row in (*rows, *items):
            self.assertTrue(type(row).objects.filter(pk=row.pk).exists(), row)
        self.assertTrue(User.objects.filter(pk=self.demo.pk).exists())

    def test_every_table_that_ties_a_person_to_content_is_known_to_the_removal(self):
        """A new usage table fails here: add it to SeedDemoCommand._content_in_real_use first."""
        from courses.models import Assessment, Lecture, Question
        from interactive.models import LectureCheckpoint
        found = {(target._meta.model_name, rel.related_model._meta.label_lower)
                 for target in (Lecture, Assessment, Question, LectureCheckpoint)
                 for rel in target._meta.get_fields(include_hidden=True)
                 if rel.auto_created and not rel.concrete and any(f.name == 'user' for f in rel.related_model._meta.concrete_fields)}
        self.assertEqual(found, {
            ('lecture', 'courses.lectureprogress'), ('lecture', 'courses.lectureopening'), ('lecture', 'courses.watchbeat'),
            ('lecture', 'vstream.vstreamplaybackgrant'), ('lecturecheckpoint', 'interactive.checkpointattempt'),
            ('assessment', 'courses.assessmentstart'), ('assessment', 'courses.assessmentattempt'),
            ('assessment', 'speaking.speakingattempt'), ('assessment', 'speaking.minutesrefusal')})

    def test_a_demo_question_a_real_person_answered_stays_after_it_left_the_exam(self):
        from courses.models import AssessmentAttempt, QuestionTopic
        topic = track(QuestionTopic.objects.create(name='Tenses'))
        asked, unused = track(Factory.question()), track(Factory.question())
        asked.topic = topic
        asked.save()
        exam = Factory.assessment([(asked, 1)], title='real exam')
        AssessmentAttempt.objects.create(user=self.real, assessment=exam, total_marks=1, answers=[{'id': asked.pk}])
        exam.assessment_questions.all().delete()
        self.assertEqual(run('--apply')[0]['status'], 'applied')
        asked.refresh_from_db()
        self.assertEqual(asked.topic, topic)
        self.assertFalse(type(unused).objects.filter(pk=unused.pk).exists())

    def test_viewing_of_a_real_account_deleted_since_keeps_its_course_and_lecture(self):
        from courses.models import LectureOpening, WatchBeat
        lecture, unused = track(Factory.lecture(title='seen')), track(Factory.lecture(title='only by the demo'))
        rows = [WatchBeat.objects.create(user=None, course=self.real_course, lecture=lecture, position=5),
                LectureOpening.objects.create(user=None, course=self.real_course, lecture=lecture)]
        own = WatchBeat.objects.create(user=self.demo, course=self.real_course, lecture=unused, position=5)
        with mock.patch.object(SeedDemoCommand, '_usage_of_deleted_accounts', staticmethod(lambda ids: {})):
            self.assertEqual(run()[0]['reason'], 'real_usage', 'the second lock sees a lost link too')
        self.assertEqual(run('--apply')[0]['status'], 'applied')
        for row in rows:
            row.refresh_from_db()
            self.assertEqual(row.lecture, lecture)
        own.refresh_from_db()   # the demo user's own viewing holds nothing back
        self.assertEqual((own.user, own.lecture), (None, None))
        self.assertEqual(run()[0]['status'], 'nothing', 'kept demo items do not block go-live')

    def test_a_demo_account_that_reviewed_a_real_attempt_does_not_block_the_run(self):
        from courses.models import AssessmentAttempt
        attempt = AssessmentAttempt.objects.create(user=self.real, assessment=Factory.assessment(title='real'), total_marks=1,
                                                   reviewed_by=self.demo)
        self.assertEqual(run('--apply')[0]['status'], 'applied')
        attempt.refresh_from_db()
        self.assertEqual((attempt.user, attempt.reviewed_by), (self.real, None))
