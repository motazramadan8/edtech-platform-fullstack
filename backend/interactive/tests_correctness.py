"""Checkpoint correctness: one definition of "complete", blank short answers, removed checkpoints keep their
answers, and grading happens only after the checkpoint row lock."""
from django.db.models.query import QuerySet
from unittest import mock

from core.testing import Factory
from courses.models import AssessmentQuestion

from . import results, services
from .models import CheckpointAttempt, LectureCheckpoint
from .tests_student import _Setup
from .testing import ALL, features


@features(*ALL)
class SharedCompletionTests(_Setup):
    def test_pending_review_on_retry_checkpoint_is_complete_everywhere(self):
        # A short answer under `retry` (a question edited after placement): pending review completes it.
        short = Factory.question('SHORT_ANSWER')
        cp = self.checkpoint(short, 400, 'retry')
        CheckpointAttempt.objects.create(user=self.student, checkpoint=cp, attempt_number=1, is_correct=None)
        self.assertIn(cp.pk, services.completed_ids(self.student, [cp]))
        mine = results.results_for_user(self.student)
        item = mine['lectures'][0]['items'][0]
        self.assertTrue(item['completed'])
        self.assertEqual(mine['summary']['completed'], 1)
        self.assertEqual(results.results_for_lecture(self.lecture)[-1]['completed'], 1)

    def test_wrong_on_retry_is_incomplete_everywhere(self):
        CheckpointAttempt.objects.create(user=self.student, checkpoint=self.cp, attempt_number=1, is_correct=False)
        self.assertNotIn(self.cp.pk, services.completed_ids(self.student, [self.cp]))
        self.assertEqual(results.results_for_user(self.student)['summary']['completed'], 0)
        self.assertEqual(results.results_for_lecture(self.lecture)[0]['completed'], 0)


@features(*ALL)
class BlankShortAnswerTests(_Setup):
    def setUp(self):
        super().setUp()
        self.short = Factory.question('SHORT_ANSWER')
        self.scp = self.checkpoint(self.short, 400, 'continue')

    def test_blank_and_whitespace_rejected_without_attempt(self):
        for text in ('', '   ', '\n\t '):
            r = self.answer(self.scp, text=text)
            self.assertEqual(r.status_code, 400, text)
            self.assertEqual(r.data['code'], 'blank_answer')   # a plain value, not DRF's one-item list
        self.assertEqual(CheckpointAttempt.objects.count(), 0)
        self.assertNotIn(self.scp.pk, services.completed_ids(self.student, [self.scp]))

    def test_real_answer_after_blank_is_accepted(self):
        self.answer(self.scp, text=' ')
        r = self.answer(self.scp, text='because')
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()['verdict'], 'pending_review')
        self.assertEqual(CheckpointAttempt.objects.get().attempt_number, 1)


@features(*ALL, 'exams')
class RemovedCheckpointTests(_Setup):
    def test_answered_removed_checkpoint_still_blocks_exam_use_and_counts(self):
        q = Factory.question('MCQ', correct=(0,))
        cp = self.checkpoint(q, 500, 'continue')
        CheckpointAttempt.objects.create(user=self.student, checkpoint=cp, attempt_number=1, is_correct=True)
        cp.is_active = False
        cp.save()
        exam = Factory.assessment()
        staff = Factory.staff(superuser=True)
        self.client.force_authenticate(staff)
        r = self.client.post(f'/api/dashboard/library/assessments/{exam.pk}/questions/', {'question': q.pk},
                             format='json')
        self.assertEqual(r.status_code, 400, r.content)
        self.assertFalse(AssessmentQuestion.objects.filter(question=q).exists())
        self.assertEqual(results.results_for_user(self.student)['summary']['attempts'], 1)

    def test_removed_checkpoint_without_answers_frees_the_question(self):
        q = Factory.question('MCQ', correct=(0,))
        cp = self.checkpoint(q, 500, 'continue')
        cp.is_active = False
        cp.save()
        exam = Factory.assessment()
        self.client.force_authenticate(Factory.staff(superuser=True))
        r = self.client.post(f'/api/dashboard/library/assessments/{exam.pk}/questions/', {'question': q.pk},
                             format='json')
        self.assertEqual(r.status_code, 201, r.content)


@features(*ALL)
class LockBeforeGradeTests(_Setup):
    def test_lock_is_taken_before_grading(self):
        order = []
        real_lock = QuerySet.select_for_update
        real_grade = services.grade_one

        def lock(qs, *a, **k):
            if qs.model is LectureCheckpoint:
                order.append('lock')
            return real_lock(qs, *a, **k)

        def grade(*a, **k):
            order.append('grade')
            return real_grade(*a, **k)

        with mock.patch.object(QuerySet, 'select_for_update', lock), \
                mock.patch.object(services, 'grade_one', grade):
            r = self.answer(self.cp, ids=self.correct_ids(self.mcq))
        self.assertEqual(r.status_code, 200)
        self.assertEqual(order, ['lock', 'grade'])

    def test_second_submit_after_completion_is_refused_and_not_counted(self):
        self.assertEqual(self.answer(self.cp, ids=self.correct_ids(self.mcq)).status_code, 200)
        self.assertEqual(self.answer(self.cp, ids=self.correct_ids(self.mcq)).status_code, 409)
        self.assertEqual(CheckpointAttempt.objects.count(), 1)
