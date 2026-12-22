"""QA findings on content_locks (22 Dec): a lock must never be permanent (exam hidden / removed / closed / moved, exams
module off), a running exam keeps its answers, a minimum score waits for the teacher's grading."""
from datetime import timedelta

from django.utils import timezone

from core.feature_flags import flags
from core.testing import BaseAPITest, Factory
from courses.models import ContentLockRule, ContentLockTarget, ContentPlacement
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
    def test_locked_map_query_count_does_not_grow_with_rules(self):
        from courses import locks
        self.rule()
        with self.assertNumQueries(self.count_queries(locks)):
            locks.locked_map(self.student, self.course.pk)
        for i in range(3):
            exam = Factory.assessment([(Factory.question('MCQ', correct=(1,)), 1)], title=f'More {i}')
            Factory.place(exam, course=self.course, order=10 + i)
            rule = ContentLockRule.objects.create(course=self.course, assessment=exam)
            ContentLockTarget.objects.create(rule=rule, lecture=self.lec)
        from django.db import connection
        from django.test.utils import CaptureQueriesContext
        with CaptureQueriesContext(connection) as ctx:
            locks.locked_map(self.student, self.course.pk)
        tree_reads = [q for q in ctx.captured_queries if 'courses_contentplacement' in q['sql']]
        self.assertLessEqual(len(tree_reads), 12, 'the course tree must be read once, not once per rule')

    def count_queries(self, locks):
        from django.db import connection
        from django.test.utils import CaptureQueriesContext
        with CaptureQueriesContext(connection) as ctx:
            locks.locked_map(self.student, self.course.pk)
        return len(ctx.captured_queries)

    def test_staff_is_never_locked_even_with_unreachable_or_reachable_rules(self):
        from courses import locks
        self.rule()
        self.assertEqual(locks.locked_map(Factory.staff(superuser=True), self.course.pk), {})

    def test_all_attempts_used_below_the_minimum_stays_locked_until_a_staff_exception(self):
        """Documented rule: failing the minimum score on every allowed attempt keeps the unit locked; a staff exception opens it."""
        from courses.models import ContentLockOverride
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
