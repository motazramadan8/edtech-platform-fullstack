"""Exam locks (courses/locks.py): off by default; a teacher's rule locks chosen items until the exam is submitted
(optionally with a minimum score); overrides; enforced on every content endpoint; staff API."""
from datetime import timedelta

from django.utils import timezone

from core.feature_flags import flags
from core.testing import BaseAPITest, Factory
from courses import locks
from courses.models import ContentLockOverride, ContentLockRule, ContentLockTarget


@flags(content_locks=True)
class LockTests(BaseAPITest):
    def setUp(self):
        super().setUp()
        self.course = Factory.course()
        self.unit = Factory.module('Unit')
        Factory.place(self.unit, course=self.course, order=0)
        self.lec1 = Factory.lecture('L1')
        self.lec2 = Factory.lecture('L2')
        self.lec_free = Factory.lecture('Free lecture')
        self.doc = Factory.document('Doc')
        Factory.place(self.lec1, module=self.unit, order=0)
        Factory.place(self.lec2, module=self.unit, order=1)
        Factory.place(self.doc, course=self.course, order=2)
        Factory.place(self.lec_free, course=self.course, order=3)
        self.mcq = Factory.question('MCQ', correct=(1,))
        self.exam = Factory.assessment([(self.mcq, 1)], title='Gate exam')
        Factory.place(self.exam, course=self.course, order=1)
        self.student = Factory.school_student()
        self.client = self.auth(self.student)
        self.teacher = Factory.staff(superuser=True)

    def rule(self, *targets, min_score=None, active=True):
        rule = ContentLockRule.objects.create(course=self.course, assessment=self.exam, min_score_pct=min_score,
                                              is_active=active)
        for t in targets:
            kind = {'Lecture': 'lecture', 'Document': 'document', 'CourseModule': 'module'}[type(t).__name__]
            ContentLockTarget.objects.create(rule=rule, **{kind: t})
        return rule

    def lecture_url(self, lec, action=''):
        return f'/api/courses/{self.course.pk}/lectures/{lec.pk}/' + (f'{action}/' if action else '')

    def take_exam(self, right=True):
        base = f'/api/courses/{self.course.pk}/assessments/{self.exam.pk}/'
        self.client.post(base + 'start/', {}, format='json')
        choice = list(self.mcq.choices.order_by('order'))[1 if right else 0].id
        return self.client.post(base + 'submit/', {'answers': {str(self.mcq.id): {'selected_choice_ids': [choice]}},
                                                   'duration_seconds': 5}, format='json')

    def test_no_rule_nothing_is_locked(self):
        self.assertEqual(self.client.get(self.lecture_url(self.lec1)).status_code, 200)
        tree = self.client.get(f'/api/courses/{self.course.pk}/tree/').data
        self.assertNotIn('"locked"', str(tree).replace("'locked'", '"locked"'))

    def test_a_locked_lecture_is_refused_on_every_content_endpoint_until_the_exam_is_submitted(self):
        self.rule(self.lec1, self.doc)
        for action in ('', 'playback', 'search'):
            r = self.client.get(self.lecture_url(self.lec1, action) + ('?q=hello' if action == 'search' else ''))
            self.assertEqual(r.status_code, 403, action)
            self.assertEqual(r.data['code'], 'locked')
            self.assertEqual(r.data['locked_by']['assessment_id'], self.exam.pk)
        for action in ('progress', 'complete'):
            self.assertEqual(self.client.post(self.lecture_url(self.lec1, action), {'position': 5}, format='json').status_code, 403)
        self.assertEqual(self.client.get(f'/api/courses/{self.course.pk}/documents/{self.doc.pk}/').status_code, 403)
        # in-video question endpoints
        self.assertEqual(self.client.get(f'/api/courses/{self.course.pk}/lectures/{self.lec1.pk}/chapters/').status_code in (403, 404), True)
        # other items are not affected
        self.assertEqual(self.client.get(self.lecture_url(self.lec2)).status_code, 200)
        self.assertEqual(self.client.get(self.lecture_url(self.lec_free)).status_code, 200)
        self.assertEqual(self.take_exam().status_code, 201)
        self.assertEqual(self.client.get(self.lecture_url(self.lec1)).status_code, 200)
        self.assertEqual(self.client.get(f'/api/courses/{self.course.pk}/documents/{self.doc.pk}/').status_code, 200)

    def test_the_tree_marks_locked_items_and_sends_no_content_for_them(self):
        self.rule(self.lec1)
        items = self.client.get(f'/api/courses/{self.course.pk}/tree/').data['items']
        unit = next(i for i in items if i['kind'] == 'module')
        l1 = next(c for c in unit['children'] if c['item']['id'] == self.lec1.pk)
        l2 = next(c for c in unit['children'] if c['item']['id'] == self.lec2.pk)
        self.assertEqual(l1['locked'], {'assessment_id': self.exam.pk, 'title': 'Gate exam', 'min_score_pct': None})
        self.assertIsNone(l1['item']['video']['url'])
        self.assertNotIn('locked', l2)
        self.assertTrue(l2['item']['video']['url'])
        self.take_exam()
        l1 = next(c for c in self.client.get(f'/api/courses/{self.course.pk}/tree/').data['items'][0]['children']
                  if c['item']['id'] == self.lec1.pk)
        self.assertNotIn('locked', l1)

    def test_a_minimum_score_keeps_it_locked_until_reached(self):
        self.rule(self.lec1, min_score=60)
        self.take_exam(right=False)
        self.assertEqual(self.client.get(self.lecture_url(self.lec1)).status_code, 403)
        self.take_exam(right=True)
        self.assertEqual(self.client.get(self.lecture_url(self.lec1)).status_code, 200)

    def test_a_locked_unit_locks_everything_inside_and_the_unit_itself(self):
        self.rule(self.unit)
        self.assertEqual(self.client.get(self.lecture_url(self.lec1)).status_code, 403)
        self.assertEqual(self.client.get(self.lecture_url(self.lec2)).status_code, 403)
        self.assertEqual(self.client.get(f'/api/courses/{self.course.pk}/modules/{self.unit.pk}/').status_code, 403)
        legacy = self.client.get(f'/api/courses/{self.course.pk}/modules/').data
        self.assertEqual([lec['video']['url'] for m in legacy for lec in m['lectures']], [None, None])

    def test_the_legacy_unit_payload_sends_no_video_for_a_locked_lecture(self):
        self.rule(self.lec1)
        legacy = self.client.get(f'/api/courses/{self.course.pk}/modules/').data
        by_id = {lec['id']: lec for m in legacy for lec in m['lectures']}
        self.assertIsNone(by_id[self.lec1.pk]['video']['url'])
        self.assertTrue(by_id[self.lec2.pk]['video']['url'])

    def test_off_rules_do_not_lock(self):
        self.rule(self.lec1, active=False)
        self.assertEqual(self.client.get(self.lecture_url(self.lec1)).status_code, 200)

    def test_staff_are_never_locked(self):
        self.rule(self.lec1)
        self.client = self.auth(self.teacher)
        self.assertEqual(self.client.get(self.lecture_url(self.lec1)).status_code, 200)

    def test_overrides_unlock_until_revoked_or_expired(self):
        rule = self.rule(self.lec1)
        o = ContentLockOverride.objects.create(rule=rule, user=self.student, reason='sick', created_by=self.teacher)
        self.assertEqual(self.client.get(self.lecture_url(self.lec1)).status_code, 200)
        o.expires_at = timezone.now() - timedelta(minutes=1); o.save()
        self.assertEqual(self.client.get(self.lecture_url(self.lec1)).status_code, 403)
        o.expires_at = None; o.revoked_at = timezone.now(); o.save()
        self.assertEqual(self.client.get(self.lecture_url(self.lec1)).status_code, 403)
        # another student's override never applies to this one
        ContentLockOverride.objects.create(rule=rule, user=Factory.school_student(), reason='x')
        self.assertEqual(self.client.get(self.lecture_url(self.lec1)).status_code, 403)

    def test_hls_guard_helper(self):
        self.rule(self.lec1)
        self.assertFalse(locks.is_open(self.student, self.course.pk, 'lecture', self.lec1.pk))
        self.assertTrue(locks.is_open(self.student, self.course.pk, 'lecture', self.lec2.pk))
        self.assertTrue(locks.is_open(self.teacher, self.course.pk, 'lecture', self.lec1.pk))

    def test_a_locked_exam_cannot_be_listed_started_or_submitted(self):
        quiz = Factory.assessment([(self.mcq, 1)], title='Second exam')
        Factory.place(quiz, course=self.course, order=4)
        rule = ContentLockRule.objects.create(course=self.course, assessment=self.exam)
        ContentLockTarget.objects.create(rule=rule, assessment=quiz)
        base = f'/api/courses/{self.course.pk}/assessments/{quiz.pk}/'
        self.assertEqual(self.client.post(base + 'start/', {}, format='json').status_code, 403)
        self.assertEqual(self.client.get(base).status_code, 403)
        self.assertEqual(self.take_exam().status_code, 201)
        self.assertEqual(self.client.post(base + 'start/', {}, format='json').status_code, 201)

    def test_another_course_is_not_affected(self):
        self.rule(self.lec1)
        other = Factory.course(title='Other')
        Factory.place(self.lec1, course=other, order=0)
        self.assertEqual(self.client.get(f'/api/courses/{other.pk}/lectures/{self.lec1.pk}/').status_code, 200)


class LockStaffApiTests(LockTests):
    """The same fixture; the staff endpoints."""

    def staff(self):
        self.client = self.auth(self.teacher)
        return f'/api/dashboard/courses/{self.course.pk}/locks/'

    def test_create_edit_delete_and_validation(self):
        url = self.staff()
        r = self.client.post(url, {'assessment': self.exam.pk, 'min_score_pct': 50,
                                   'targets': [{'kind': 'lecture', 'id': self.lec1.pk}, {'kind': 'document', 'id': self.doc.pk}]},
                             format='json')
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual((r.data['min_score_pct'], len(r.data['targets'])), (50, 2))
        rule_id = r.data['id']
        self.assertEqual(self.client.post(url, {'assessment': self.exam.pk, 'targets': [{'kind': 'lecture', 'id': self.lec2.pk}]},
                                          format='json').status_code, 409)
        edit = f'/api/dashboard/course-locks/{rule_id}/'
        self.assertEqual(self.client.patch(edit, {'is_active': False}, format='json').data['is_active'], False)
        self.assertEqual(self.client.patch(edit, {'min_score_pct': 0}, format='json').status_code, 400)
        self.assertEqual(self.client.patch(edit, {'targets': [{'kind': 'lecture', 'id': 99999}]}, format='json').status_code, 400)
        self.assertEqual(len(self.client.get(url).data), 1)
        self.assertEqual(self.client.delete(edit).status_code, 204)
        self.assertEqual(self.client.get(url).data, [])

    def test_an_exam_cannot_lock_itself_or_a_loop(self):
        url = self.staff()
        r = self.client.post(url, {'assessment': self.exam.pk, 'targets': [{'kind': 'assessment', 'id': self.exam.pk}]}, format='json')
        self.assertEqual((r.status_code, r.data['code']), (400, 'deadlock'))
        quiz = Factory.assessment([(self.mcq, 1)], title='Second')
        Factory.place(quiz, course=self.course, order=4)
        self.assertEqual(self.client.post(url, {'assessment': self.exam.pk, 'targets': [{'kind': 'assessment', 'id': quiz.pk}]},
                                          format='json').status_code, 201)
        loop = self.client.post(url, {'assessment': quiz.pk, 'targets': [{'kind': 'assessment', 'id': self.exam.pk}]}, format='json')
        self.assertEqual((loop.status_code, loop.data['code']), (400, 'deadlock'))

    def test_overrides_need_a_reason_and_are_kept_as_a_log(self):
        url = self.staff()
        rule_id = self.client.post(url, {'assessment': self.exam.pk, 'targets': [{'kind': 'lecture', 'id': self.lec1.pk}]},
                                   format='json').data['id']
        ov = f'/api/dashboard/course-locks/{rule_id}/overrides/'
        self.assertEqual(self.client.post(ov, {'user': self.student.pk, 'reason': ' '}, format='json').status_code, 400)
        r = self.client.post(ov, {'user': self.student.pk, 'reason': 'missed the exam: sick'}, format='json')
        self.assertEqual((r.status_code, r.data['active']), (201, True))
        self.client = self.auth(self.student)
        self.assertEqual(self.client.get(self.lecture_url(self.lec1)).status_code, 200)
        self.client = self.auth(self.teacher)
        rv = self.client.post(f'{ov}{r.data["id"]}/revoke/')
        self.assertFalse(rv.data['active'])
        self.assertEqual(len(self.client.get(ov).data), 1)   # still listed: the log
        self.client = self.auth(self.student)
        self.assertEqual(self.client.get(self.lecture_url(self.lec1)).status_code, 403)

    def test_students_cannot_use_the_staff_api(self):
        url = f'/api/dashboard/courses/{self.course.pk}/locks/'
        self.assertEqual(self.client.get(url).status_code, 403)


class LocksOffTests(BaseAPITest):
    """content_locks is OFF by default: rules are ignored, nothing is locked and the staff API answers 404."""
    def test_flag_off_ignores_rules_and_hides_the_staff_api(self):
        from courses.models import ContentLockRule
        course = Factory.course()
        exam = Factory.assessment()
        Factory.place(exam, course=course, order=0)
        lec = Factory.lecture('L')
        Factory.place(lec, course=course, order=1)
        rule = ContentLockRule.objects.create(course=course, assessment=exam)
        rule.targets.create(lecture=lec)
        student = Factory.school_student()
        self.client = self.auth(student)
        self.assertEqual(self.client.get(f'/api/courses/{course.pk}/lectures/{lec.pk}/').status_code, 200)
        self.client = self.auth(Factory.staff(superuser=True))
        self.assertEqual(self.client.get(f'/api/dashboard/courses/{course.pk}/locks/').status_code, 404)


class HomeNextLessonLockTests(BaseAPITest):
    """F11: the home's next_lesson / continue_lecture never point at a lecture that is locked for the student."""
    def setUp(self):
        super().setUp()
        self.course = Factory.course()
        self.lecs = [Factory.lecture(f'L{i}') for i in range(3)]
        for i, lec in enumerate(self.lecs):
            Factory.place(lec, course=self.course, order=i + 1)
        self.exam = Factory.assessment([(Factory.question('MCQ', correct=(1,)), 1)], title='Gate')
        Factory.place(self.exam, course=self.course, order=0)
        self.student = Factory.school_student()
        self.client = self.auth(self.student)

    def lock(self, *lecs):
        rule, _ = ContentLockRule.objects.get_or_create(course=self.course, assessment=self.exam)
        for lec in lecs:
            ContentLockTarget.objects.create(rule=rule, lecture=lec)

    def overview(self):
        return self.client.get('/api/students/me/overview/?v=2').data

    def open_lecture(self, lec):
        from courses.models import LectureProgress
        LectureProgress.objects.create(user=self.student, course=self.course, lecture=lec,
                                       last_opened_at=timezone.now())

    @flags(content_locks=True)
    def test_locked_next_lecture_is_skipped_to_the_first_unlocked_one(self):
        self.open_lecture(self.lecs[2])   # the course shows on the home once the student has opened something
        self.lock(self.lecs[0], self.lecs[1])
        self.assertEqual(self.overview()['next_lesson']['lecture_id'], self.lecs[2].pk)

    @flags(content_locks=True)
    def test_everything_locked_gives_no_next_lesson_and_no_continue(self):
        self.lock(*self.lecs)
        self.open_lecture(self.lecs[0])
        data = self.overview()
        self.assertIsNone(data['next_lesson'])
        self.assertIsNone(data['continue_lecture'])

    @flags(content_locks=True)
    def test_continue_lecture_skips_a_locked_one_for_an_older_unlocked_one(self):
        from courses.models import LectureProgress
        self.open_lecture(self.lecs[2])
        self.open_lecture(self.lecs[0])
        LectureProgress.objects.filter(lecture=self.lecs[2]).update(last_opened_at=timezone.now() - timedelta(hours=1))
        self.lock(self.lecs[0])
        self.assertEqual(self.overview()['continue_lecture']['lecture_id'], self.lecs[2].pk)

    @flags(content_locks=True)
    def test_unlocked_after_the_exam_is_submitted(self):
        self.open_lecture(self.lecs[2])
        self.lock(self.lecs[0])
        self.assertEqual(self.overview()['next_lesson']['lecture_id'], self.lecs[1].pk)
        from courses.models import AssessmentAttempt
        AssessmentAttempt.objects.create(user=self.student, assessment=self.exam, course=self.course)
        self.assertEqual(self.overview()['next_lesson']['lecture_id'], self.lecs[0].pk)

    def test_flag_off_ignores_the_rule(self):
        self.lock(*self.lecs)
        self.open_lecture(self.lecs[1])
        data = self.overview()
        self.assertEqual(data['next_lesson']['lecture_id'], self.lecs[0].pk)
        self.assertEqual(data['continue_lecture']['lecture_id'], self.lecs[1].pk)

    @flags(content_locks=True)
    def test_query_count_does_not_grow_with_the_number_of_lectures(self):
        from django.db import connection
        from django.test.utils import CaptureQueriesContext
        self.open_lecture(self.lecs[2])
        self.lock(self.lecs[0])

        def count():
            with CaptureQueriesContext(connection) as ctx:
                self.overview()
            return len(ctx.captured_queries)
        base = count()
        for i in range(10):
            lec = Factory.lecture(f'Extra{i}')
            Factory.place(lec, course=self.course, order=10 + i)
            self.lock(lec)
        self.assertEqual(count(), base)
