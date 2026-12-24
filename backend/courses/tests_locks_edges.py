"""QA findings on content_locks (22 Dec): a lock must never be permanent (exam hidden / removed / closed / moved, exams
module off), a running exam keeps its answers, a minimum score waits for the teacher's grading."""
from datetime import timedelta

from django.utils import timezone

from core.feature_flags import flags
from core.testing import BaseAPITest, Factory
from courses.models import AssessmentAttempt, ContentLockOverride, ContentLockRule, ContentLockTarget, ContentPlacement
from interactive.testing import features
from payments.models import Enrollment


class Base(BaseAPITest):
    def setUp(self):
        super().setUp()
        self.course = Factory.course(price='300')
        self.unit = Factory.module('Unit')
        Factory.place(self.unit, course=self.course, order=1)
        self.lec = Factory.lecture('L1')
        Factory.place(self.lec, course=self.course, order=2)
        self.mcq = Factory.question('MCQ', correct=(1,))
        self.exam = Factory.assessment([(self.mcq, 1)], title='Gate exam')
        self.exam_place = Factory.place(self.exam, course=self.course, order=0)
        self.student = Factory.school_student()
        self.client = self.auth(self.student)
        Enrollment.objects.create(user=self.student, course=self.course)

    def url(self, tail):
        return f'/api/courses/{self.course.pk}/{tail}'

    def rule(self, **target):
        rule = ContentLockRule.objects.create(course=self.course, assessment=self.exam)
        ContentLockTarget.objects.create(rule=rule, **(target or {'lecture': self.lec}))
        return rule

    def lecture(self):
        return self.client.get(self.url(f'lectures/{self.lec.pk}/'))

    def exam_start(self):
        return self.client.post(self.url(f'assessments/{self.exam.pk}/start/'), {}, format='json')

    def assert_not_permanently_locked(self):
        lecture, start = self.lecture().status_code, self.exam_start().status_code
        self.assertFalse(lecture == 403 and start >= 400,
                         f'permanent lock: lecture={lecture}, controlling exam start={start}')


@flags(content_locks=True)
class LockEdgeTests(Base):
    def test_hidden_controlling_exam_does_not_lock_forever(self):
        self.rule()
        self.exam.is_active = False
        self.exam.save()
        self.assert_not_permanently_locked()

    def test_exam_removed_from_the_course_does_not_lock_forever(self):
        self.rule()
        self.exam_place.delete()
        self.assert_not_permanently_locked()

    def test_closed_exam_does_not_lock_forever(self):
        self.rule()
        self.exam.closes_at = timezone.now() - timedelta(days=1)
        self.exam.save()
        self.assert_not_permanently_locked()

    def test_exam_moved_into_the_unit_it_locks_does_not_lock_forever(self):
        self.rule(module=self.unit)
        Factory.place(self.lec, module=self.unit, order=0)
        ContentPlacement.objects.filter(pk=self.exam_place.pk).update(course=None, parent_module=self.unit)
        self.assert_not_permanently_locked()

    def test_exams_module_off_does_not_leave_content_locked(self):
        self.rule()
        with features():   # no `exams` module: exam endpoints (and the staff lock API) answer 404
            self.assert_not_permanently_locked()



@flags(content_locks=True)
class MinScoreTests(Base):
    def test_min_score_waits_for_the_teacher_when_answers_are_pending(self):
        essay = Factory.question('ESSAY', correct=(), n_choices=0, text='Write')
        exam = Factory.assessment([(self.mcq, 1), (essay, 9)], title='Mixed exam')
        Factory.place(exam, course=self.course, order=6)
        rule = ContentLockRule.objects.create(course=self.course, assessment=exam, min_score_pct=80)
        ContentLockTarget.objects.create(rule=rule, lecture=self.lec)
        right = list(self.mcq.choices.order_by('order'))[1].id
        r = self.client.post(self.url(f'assessments/{exam.pk}/submit/'), {'answers': {
            str(self.mcq.id): {'selected_choice_ids': [right]}, str(essay.id): {'text': 'x'}}}, format='json')
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual(self.lecture().status_code, 403, 'unlocked on 1 of 10 marks, essay not graded yet')


@flags(content_locks=True)
class LockCostAndStaffTests(Base):
    def _more_rule(self, i, **target):
        exam = Factory.assessment([(Factory.question('MCQ', correct=(1,)), 1)], title=f'More {i}')
        Factory.place(exam, course=self.course, order=10 + i)
        rule = ContentLockRule.objects.create(course=self.course, assessment=exam)
        ContentLockTarget.objects.create(rule=rule, **(target or {'lecture': self.lec}))
        return rule

    def _queries(self):
        from django.db import connection
        from django.test.utils import CaptureQueriesContext
        from courses import locks
        with CaptureQueriesContext(connection) as ctx:
            out = locks.locked_map(self.student, self.course.pk)
        return out, ctx.captured_queries

    def test_locked_map_query_count_is_constant_from_one_to_four_rules(self):
        self.rule()
        _, q1 = self._queries()
        self._more_rule(1)
        self._more_rule(2, module=self.unit)   # a unit target, the costly kind
        self._more_rule(3)
        _, q4 = self._queries()
        # 10 = rules + targets + the course tree once (6) + one rule's unlock lookups (2). Every extra rule adds
        # exactly its 2 unlock lookups (3 rules = 6), and the unit target adds its own module + tree read (2).
        self.assertEqual(len(q1), 10, [x['sql'][:80] for x in q1])
        self.assertEqual(len(q4), 18, [x['sql'][:80] for x in q4])
        tree_reads = [q for q in q4 if 'courses_contentplacement' in q['sql']]
        self.assertEqual(len(tree_reads), 3, 'the course tree is read once, plus the one unit target')

    def test_a_student_who_passed_pays_no_unit_tree_reads(self):
        self.rule(module=self.unit)
        _, locked_q = self._queries()
        r = self.exam_start()
        self.assertEqual(r.status_code, 201, r.data)
        self.client.post(self.url(f'assessments/{self.exam.pk}/submit/'), {'answers': {}}, format='json')
        out, passed_q = self._queries()
        self.assertEqual(out, {})
        self.assertFalse([q for q in passed_q if 'courses_contentplacement' in q['sql']],
                         'a rule the student already passed must not read the unit tree')
        self.assertLess(len(passed_q), len(locked_q))

    def test_locked_map_matches_the_straightforward_per_rule_computation(self):
        from courses import locks, tree
        self.rule()                                       # exam -> L1, locked
        passed = self._more_rule(1, module=self.unit)    # passed below
        override = self._more_rule(2)                     # staff exception below
        ContentLockOverride.objects.create(rule=override, user=self.student)
        AssessmentAttempt.objects.create(user=self.student, assessment=passed.assessment, course=self.course)
        reach = tree.reachable(self.course.pk, active_only=True)
        expected = {}
        for rule in ContentLockRule.objects.filter(course=self.course, is_active=True).select_related('assessment'):
            if locks._unlocked(self.student, rule, timezone.now()):
                continue
            keys = set()
            for t in rule.targets.all():
                keys |= locks._target_keys(t)
            if not locks._exam_reachable(rule, keys, timezone.now(), reach):
                continue
            for key in keys:
                expected.setdefault(key, {'assessment_id': rule.assessment_id, 'title': rule.assessment.title,
                                          'min_score_pct': rule.min_score_pct})
        got = locks.locked_map(self.student, self.course.pk)
        self.assertEqual(got, expected)
        self.assertIn(('lecture', self.lec.pk), got)                 # locked
        self.assertNotIn(('module', self.unit.pk), got)              # passed
        self.assertEqual(len(got), 1)                                # override + passed contribute nothing

    def test_staff_is_never_locked_even_with_unreachable_or_reachable_rules(self):
        from courses import locks
        self.rule()
        self.assertEqual(locks.locked_map(Factory.staff(superuser=True), self.course.pk), {})

    def test_all_attempts_used_below_the_minimum_stays_locked_until_a_staff_exception(self):
        """Documented rule: failing the minimum score on every allowed attempt keeps the unit locked; a staff exception opens it."""
        self.exam.max_attempts = 1
        self.exam.save()
        rule = ContentLockRule.objects.create(course=self.course, assessment=self.exam, min_score_pct=100)
        ContentLockTarget.objects.create(rule=rule, lecture=self.lec)
        wrong = list(self.mcq.choices.order_by('order'))[0].id
        self.exam_start()
        r = self.client.post(self.url(f'assessments/{self.exam.pk}/submit/'),
                             {'answers': {str(self.mcq.id): {'selected_choice_ids': [wrong]}}}, format='json')
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual(self.lecture().status_code, 403)
        ContentLockOverride.objects.create(rule=rule, user=self.student, reason='teacher said so')
        self.assertEqual(self.lecture().status_code, 200)
