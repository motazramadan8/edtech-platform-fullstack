"""Question-shape lock (courses.answer_key.ensure_shape_unchanged): once a question has been answered (exam or
in-video checkpoint), no write path may change its type (`question_type`) or its multi-select limit
(`max_selections`); wording stays editable. Each path is covered before attempts (allowed), after attempts
(refused, 400 with the message) and for wording after attempts (allowed).

Also: a nested choice that omits `is_correct` on the bank endpoint used to crash with a 500
(courses.question_types.question_issues); it now keeps the existing value (existing choice) or False (new one)."""
from django.forms import modelform_factory

from core.testing import BaseAPITest, Factory
from courses.admin import QuestionAdminForm
from courses.answer_key import SHAPE_LOCKED_MESSAGE
from courses.grading import submit_attempt
from courses.models import Question
from interactive.models import CheckpointAttempt, LectureCheckpoint

BANK = '/api/dashboard/library/questions/'
LEGACY = '/api/dashboard/questions/{}/'


class _Base(BaseAPITest):
    def setUp(self):
        super().setUp()
        self.admin = Factory.staff(superuser=True)
        self.student = Factory.school_student()
        self.course = Factory.course()
        self.q = Factory.question('MULTI_SELECT', correct=(0, 1), n_choices=3)
        self.q.max_selections = 2
        self.q.save()
        self.c0, self.c1, self.c2 = self.q.choices.order_by('order')
        self.auth(self.admin)

    def take_exam(self):
        exam = Factory.assessment([(self.q, 1)])
        submit_attempt(user=self.student, assessment=exam, course=self.course,
                       data={'answers': {str(self.q.id): {'selected_choice_ids': [self.c1.id]}}})

    def answer_checkpoint(self):
        cp = LectureCheckpoint.objects.create(lecture=Factory.lecture(), at_seconds=10, question=self.q)
        CheckpointAttempt.objects.create(user=self.student, checkpoint=cp, attempt_number=1, is_correct=False)

    def assertLocked(self, res):
        self.assertEqual(res.status_code, 400, res.content)
        self.assertEqual(res.json(), {'detail': str(SHAPE_LOCKED_MESSAGE)})

    def assertShape(self, qtype, max_selections):
        self.q.refresh_from_db()
        self.assertEqual((self.q.question_type, self.q.max_selections), (qtype, max_selections))


class BankShapeTests(_Base):
    """dashboard/library/questions/<id>/ PATCH and PUT — the bank editor (v1 + v2), the assessment editor's
    question editor and the studio's inline editor all save through it."""

    def choices(self, correct=(0, 1)):
        return [{'id': c.id, 'text': c.text, 'is_correct': i in correct, 'order': i}
                for i, c in enumerate((self.c0, self.c1, self.c2))]

    def patch(self, body):
        return self.client.patch(f'{BANK}{self.q.id}/', body, format='json')

    def test_type_and_limit_change_allowed_before_attempts(self):
        self.assertEqual(self.patch({'max_selections': 3}).status_code, 200)
        self.assertShape('MULTI_SELECT', 3)
        res = self.patch({'question_type': 'MCQ', 'choices': self.choices(correct=(0,))})
        self.assertEqual(res.status_code, 200, res.content)
        self.assertShape('MCQ', 3)

    def test_type_change_refused_after_exam_attempt(self):
        self.take_exam()
        self.assertLocked(self.patch({'question_type': 'MCQ', 'choices': self.choices(correct=(0,))}))
        self.assertShape('MULTI_SELECT', 2)

    def test_type_change_refused_after_checkpoint_attempt(self):
        self.answer_checkpoint()
        self.assertLocked(self.patch({'question_type': 'SHORT_ANSWER', 'choices': []}))
        self.assertShape('MULTI_SELECT', 2)
        self.assertEqual(self.q.choices.count(), 3)

    def test_legacy_type_alias_is_the_same_type(self):
        self.take_exam()
        self.assertEqual(self.patch({'question_type': 'MULTI_CHOICES', 'text': 'Reworded'}).status_code, 200)

    def test_limit_change_refused_after_attempts(self):
        self.take_exam()
        self.assertLocked(self.patch({'max_selections': 3}))
        self.assertLocked(self.patch({'max_selections': None}))
        self.assertShape('MULTI_SELECT', 2)

    def test_full_save_with_unchanged_shape_allowed_after_attempts(self):
        """What the bank editors send on every save: the whole question, wording changed, shape unchanged."""
        self.take_exam()
        self.answer_checkpoint()
        body = {'question_type': 'MULTI_SELECT', 'text': 'Reworded?', 'max_selections': 2, 'difficulty': 'HARD',
                'default_marks': '2', 'choices': [dict(c, text=f'new {i}') for i, c in enumerate(self.choices())]}
        self.assertEqual(self.client.put(f'{BANK}{self.q.id}/', body, format='json').status_code, 200)
        self.q.refresh_from_db()
        self.assertEqual(self.q.text, 'Reworded?')
        self.assertShape('MULTI_SELECT', 2)

    def test_text_only_patch_allowed_after_attempts(self):
        self.take_exam()
        self.assertEqual(self.patch({'text': 'Only text'}).status_code, 200)

    def test_limit_is_ignored_for_a_single_answer_type(self):
        """max_selections means nothing for MCQ / true-false (grading reads it only for multi-select), so a stale
        or cleared value there is not a shape change."""
        mcq = Factory.question('MCQ', correct=(0,))
        exam = Factory.assessment([(mcq, 1)])
        submit_attempt(user=self.student, assessment=exam, course=self.course,
                       data={'answers': {str(mcq.id): {'selected_choice_ids': [mcq.choices.first().id]}}})
        res = self.client.patch(f'{BANK}{mcq.id}/', {'max_selections': 4, 'text': 'x'}, format='json')
        self.assertEqual(res.status_code, 200, res.content)
        res = self.client.patch(f'{BANK}{mcq.id}/', {'question_type': 'MULTI_SELECT'}, format='json')
        self.assertLocked(res)

    def test_other_questions_unaffected(self):
        self.take_exam()
        other = Factory.question('MCQ', correct=(0,))
        self.assertEqual(self.client.patch(f'{BANK}{other.id}/', {'question_type': 'TRUE_FALSE', 'choices': [
            {'text': 'T', 'is_correct': True}, {'text': 'F', 'is_correct': False}]}, format='json').status_code, 200)


class LegacyQuestionEndpointShapeTests(_Base):
    """dashboard/questions/<id>/ — the v1 exams screen and the legacy course editor."""

    def patch(self, body):
        return self.client.patch(LEGACY.format(self.q.id), body, format='json')

    def test_allowed_before_attempts(self):
        self.assertEqual(self.patch({'max_selections': 3}).status_code, 200)
        self.assertEqual(self.patch({'question_type': 'MCQ'}).status_code, 200)
        self.assertShape('MCQ', 3)

    def test_refused_after_attempts(self):
        self.take_exam()
        self.assertLocked(self.patch({'question_type': 'MCQ'}))
        self.assertLocked(self.patch({'max_selections': 3}))
        self.assertLocked(self.patch({'question_type': 'SHORT_ANSWER', 'text': 'Reworded'}))
        self.assertShape('MULTI_SELECT', 2)
        self.assertEqual(self.q.text, 'Q?')

    def test_wording_and_order_allowed_after_attempts(self):
        self.answer_checkpoint()
        self.assertEqual(self.patch({'text': 'Reworded', 'order': 5}).status_code, 200)
        self.assertEqual(self.patch({'text': 'Again', 'question_type': 'MULTI_SELECT', 'max_selections': 2})
                         .status_code, 200)
        self.q.refresh_from_db()
        self.assertEqual(self.q.text, 'Again')

    def test_create_is_not_affected(self):
        self.take_exam()
        res = self.client.post('/api/dashboard/questions/', {'question_type': 'MCQ', 'text': 'New'}, format='json')
        self.assertEqual(res.status_code, 201, res.content)


class AdminQuestionFormShapeTests(_Base):
    """Django admin: the question page's own form (the choice inline is covered in tests_answer_key)."""
    Form = modelform_factory(Question, form=QuestionAdminForm,
                             fields=('question_type', 'text', 'difficulty', 'default_marks', 'max_selections',
                                     'is_active'))

    def form(self, **over):
        data = {'question_type': 'MULTI_SELECT', 'text': 'Q?', 'difficulty': 'MEDIUM', 'default_marks': '1',
                'max_selections': '2', 'is_active': 'on', **over}
        return self.Form(data, instance=self.q)

    def test_allowed_before_attempts(self):
        self.assertTrue(self.form(question_type='MCQ').is_valid())
        self.assertTrue(self.form(max_selections='3').is_valid())

    def test_refused_after_attempts(self):
        self.take_exam()
        for over in ({'question_type': 'MCQ'}, {'max_selections': '3'}, {'max_selections': ''}):
            form = self.form(**over)
            self.assertFalse(form.is_valid(), over)
            self.assertIn(str(SHAPE_LOCKED_MESSAGE), form.non_field_errors())

    def test_wording_allowed_after_attempts(self):
        self.take_exam()
        self.assertTrue(self.form(text='Reworded', difficulty='HARD').is_valid())

    def test_new_question_is_not_affected(self):
        self.assertTrue(self.Form({'question_type': 'MCQ', 'text': 'New', 'difficulty': 'MEDIUM',
                                   'default_marks': '1', 'is_active': 'on'}).is_valid())


class OmittedIsCorrectTests(_Base):
    """A nested choice without `is_correct` (used to be a 500 KeyError in question_issues)."""

    def setUp(self):
        super().setUp()
        self.mcq = Factory.question('MCQ', correct=(1,), n_choices=3)
        self.m0, self.m1, self.m2 = self.mcq.choices.order_by('order')

    def correct_ids(self):
        return set(self.mcq.choices.filter(is_correct=True).values_list('id', flat=True))

    def test_existing_choice_keeps_its_value(self):
        res = self.client.patch(f'{BANK}{self.mcq.id}/', {'choices': [
            {'id': self.m0.id, 'text': 'a'}, {'id': self.m1.id, 'text': 'b'}, {'id': self.m2.id, 'text': 'c'}]},
            format='json')
        self.assertEqual(res.status_code, 200, res.content)
        self.assertEqual(self.correct_ids(), {self.m1.id})
        self.assertEqual(list(self.mcq.choices.order_by('order').values_list('text', flat=True)), ['a', 'b', 'c'])

    def test_new_choice_is_wrong(self):
        res = self.client.patch(f'{BANK}{self.mcq.id}/', {'choices': [
            {'id': self.m0.id, 'text': 'a'}, {'id': self.m1.id, 'text': 'b'}, {'text': 'new'}]}, format='json')
        self.assertEqual(res.status_code, 200, res.content)
        self.assertEqual(self.correct_ids(), {self.m1.id})
        self.assertFalse(self.mcq.choices.get(text='new').is_correct)

    def test_resolved_values_are_still_validated(self):
        """Omitted values count as resolved: here no choice ends correct, so the usual 400 (not a 500)."""
        res = self.client.patch(f'{BANK}{self.mcq.id}/', {'choices': [
            {'id': self.m0.id, 'text': 'a'}, {'text': 'new'}]}, format='json')
        self.assertEqual(res.status_code, 400, res.content)
        self.assertIn('choices', res.json())
        self.assertEqual(self.correct_ids(), {self.m1.id})

    def test_create_with_omitted_values(self):
        res = self.client.post(BANK, {'question_type': 'MCQ', 'text': 'New', 'choices': [
            {'text': 'right', 'is_correct': True}, {'text': 'wrong'}]}, format='json')
        self.assertEqual(res.status_code, 201, res.content)
        created = Question.objects.get(pk=res.json()['id'])
        self.assertEqual(list(created.choices.order_by('order').values_list('is_correct', flat=True)), [True, False])

    def test_omitted_values_after_attempts_are_not_a_key_change(self):
        exam = Factory.assessment([(self.mcq, 1)])
        submit_attempt(user=self.student, assessment=exam, course=self.course,
                       data={'answers': {str(self.mcq.id): {'selected_choice_ids': [self.m0.id]}}})
        res = self.client.patch(f'{BANK}{self.mcq.id}/', {'choices': [
            {'id': self.m0.id, 'text': 'a'}, {'id': self.m1.id, 'text': 'b'}, {'id': self.m2.id, 'text': 'c'}]},
            format='json')
        self.assertEqual(res.status_code, 200, res.content)
        self.assertEqual(self.correct_ids(), {self.m1.id})
