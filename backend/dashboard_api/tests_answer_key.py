"""Answer-key lock (courses.answer_key): once a question has been answered (exam or in-video checkpoint), no
write path may change which choice(s) are correct; wording stays editable. Each path is covered before
attempts (allowed), after attempts (refused, 400 with the message) and for wording after attempts (allowed)."""
from django.forms import inlineformset_factory

from core.testing import BaseAPITest, Factory
from courses.admin import QuestionChoiceFormSet
from courses.answer_key import LOCKED_MESSAGE
from courses.grading import submit_attempt
from courses.models import AssessmentQuestion, Question, QuestionChoice
from interactive.models import CheckpointAttempt, LectureCheckpoint

BANK = '/api/dashboard/library/questions/{}/'
CHOICES = '/api/dashboard/choices/'
LINK = '/api/dashboard/library/assessment-questions/{}/'


class _Base(BaseAPITest):
    def setUp(self):
        super().setUp()
        self.admin = Factory.staff(superuser=True)
        self.student = Factory.school_student()
        self.course = Factory.course()
        self.q = Factory.question('MCQ', correct=(0,), n_choices=3)
        self.c0, self.c1, self.c2 = self.q.choices.order_by('order')
        self.auth(self.admin)

    def take_exam(self, question=None):
        question = question or self.q
        exam = Factory.assessment([(question, 1)])
        submit_attempt(user=self.student, assessment=exam, course=self.course,
                       data={'answers': {str(question.id): {'selected_choice_ids': [self.c1.id]}}})
        return exam

    def answer_checkpoint(self, question=None):
        cp = LectureCheckpoint.objects.create(lecture=Factory.lecture(), at_seconds=10, question=question or self.q)
        CheckpointAttempt.objects.create(user=self.student, checkpoint=cp, attempt_number=1, is_correct=False)

    def correct_ids(self, question=None):
        return set((question or self.q).choices.filter(is_correct=True).values_list('id', flat=True))

    def assertLocked(self, res):
        self.assertEqual(res.status_code, 400, res.content)
        self.assertEqual(res.json(), {'detail': str(LOCKED_MESSAGE)})


class BankPatchTests(_Base):
    """dashboard/library/questions/<id>/ PATCH — the bank editor (v1 + v2), the assessment editor's question
    editor and the studio's inline editor all save through it."""

    def body(self, correct=(0,), texts=('c0', 'c1', 'c2'), extra=(), drop=()):
        rows = [{'id': c.id, 'text': t, 'is_correct': i in correct, 'order': i}
                for i, (c, t) in enumerate(zip((self.c0, self.c1, self.c2), texts)) if i not in drop]
        return {'text': 'Q?', 'choices': rows + list(extra)}

    def patch(self, body):
        return self.client.patch(BANK.format(self.q.id), body, format='json')

    def test_key_change_allowed_before_attempts(self):
        self.assertEqual(self.patch(self.body(correct=(1,))).status_code, 200)
        self.assertEqual(self.correct_ids(), {self.c1.id})

    def test_flip_refused_after_exam_attempt(self):
        self.take_exam()
        self.assertLocked(self.patch(self.body(correct=(1,))))
        self.assertEqual(self.correct_ids(), {self.c0.id})

    def test_flip_refused_after_checkpoint_attempt(self):
        self.answer_checkpoint()
        self.assertLocked(self.patch(self.body(correct=(1,))))
        self.assertEqual(self.correct_ids(), {self.c0.id})

    def test_adding_a_correct_choice_refused_after_attempts(self):
        self.q.question_type = 'MULTI_SELECT'
        self.q.save()
        self.take_exam()
        self.assertLocked(self.patch(self.body(extra=[{'text': 'new', 'is_correct': True, 'order': 3}])))
        self.assertEqual(self.q.choices.count(), 3)

    def test_removing_the_correct_choice_refused_after_attempts(self):
        self.take_exam()
        self.assertLocked(self.patch(self.body(correct=(1,), drop=(0,))))
        self.assertTrue(QuestionChoice.objects.filter(pk=self.c0.pk).exists())

    def test_repeated_choice_id_cannot_slip_past_the_lock(self):
        self.take_exam()
        body = {'choices': [{'id': self.c0.id, 'text': 'c0', 'is_correct': True},
                            {'id': self.c0.id, 'text': 'c0', 'is_correct': False},
                            {'id': self.c1.id, 'text': 'c1', 'is_correct': False},
                            {'id': self.c2.id, 'text': 'c2', 'is_correct': False}]}
        self.assertLocked(self.patch(body))
        self.assertEqual(self.correct_ids(), {self.c0.id})

    def test_wording_allowed_after_attempts(self):
        self.take_exam()
        self.answer_checkpoint()
        body = self.body(texts=('alpha', 'beta', 'gamma'))
        body['text'] = 'Reworded?'
        self.assertEqual(self.patch(body).status_code, 200)
        self.q.refresh_from_db()
        self.assertEqual(self.q.text, 'Reworded?')
        self.assertEqual(list(self.q.choices.order_by('order').values_list('text', flat=True)),
                         ['alpha', 'beta', 'gamma'])
        self.assertEqual(self.correct_ids(), {self.c0.id})

    def test_wrong_choice_edits_allowed_after_attempts(self):
        self.take_exam()
        res = self.patch(self.body(drop=(2,), extra=[{'text': 'another wrong', 'is_correct': False, 'order': 5}]))
        self.assertEqual(res.status_code, 200, res.content)
        self.assertEqual(self.correct_ids(), {self.c0.id})

    def test_text_only_patch_allowed_after_attempts(self):
        self.take_exam()
        self.assertEqual(self.client.patch(BANK.format(self.q.id), {'text': 'Only text'}, format='json').status_code,
                         200)

    def test_other_questions_unaffected(self):
        self.take_exam()
        other = Factory.question('MCQ', correct=(0,))
        a, b, _ = other.choices.order_by('order')
        res = self.client.patch(BANK.format(other.id), {'choices': [
            {'id': a.id, 'text': 'c0', 'is_correct': False}, {'id': b.id, 'text': 'c1', 'is_correct': True}]},
            format='json')
        self.assertEqual(res.status_code, 200, res.content)


class LegacyChoiceEndpointTests(_Base):
    """dashboard/choices/ — the v1 and v2 exams-manage screens."""

    def test_allowed_before_attempts(self):
        self.assertEqual(self.client.patch(f'{CHOICES}{self.c1.id}/', {'is_correct': True}, format='json')
                         .status_code, 200)
        self.assertEqual(self.client.post(CHOICES, {'question': self.q.id, 'text': 'x', 'is_correct': True},
                                          format='json').status_code, 201)
        self.assertEqual(self.client.delete(f'{CHOICES}{self.c0.id}/').status_code, 204)

    def test_mark_correct_or_wrong_refused_after_attempts(self):
        self.take_exam()
        self.assertLocked(self.client.patch(f'{CHOICES}{self.c1.id}/', {'is_correct': True}, format='json'))
        self.assertLocked(self.client.patch(f'{CHOICES}{self.c0.id}/', {'is_correct': False}, format='json'))
        self.assertEqual(self.correct_ids(), {self.c0.id})

    def test_add_correct_refused_after_attempts(self):
        self.answer_checkpoint()
        self.assertLocked(self.client.post(CHOICES, {'question': self.q.id, 'text': 'x', 'is_correct': True},
                                           format='json'))
        self.assertEqual(self.q.choices.count(), 3)

    def test_delete_correct_refused_after_attempts(self):
        self.take_exam()
        self.assertLocked(self.client.delete(f'{CHOICES}{self.c0.id}/'))
        self.assertTrue(QuestionChoice.objects.filter(pk=self.c0.pk).exists())

    def test_moving_a_correct_choice_refused_after_attempts(self):
        self.take_exam()
        other = Factory.question('MCQ', correct=(0,))
        self.assertLocked(self.client.patch(f'{CHOICES}{self.c0.id}/', {'question': other.id}, format='json'))
        self.c0.refresh_from_db()
        self.assertEqual(self.c0.question_id, self.q.id)

    def test_wording_and_wrong_choices_allowed_after_attempts(self):
        self.take_exam()
        self.assertEqual(self.client.patch(f'{CHOICES}{self.c0.id}/', {'text': 'reworded'}, format='json')
                         .status_code, 200)
        self.assertEqual(self.client.patch(f'{CHOICES}{self.c1.id}/', {'is_correct': False, 'text': 'w'},
                                           format='json').status_code, 200)
        self.assertEqual(self.client.post(CHOICES, {'question': self.q.id, 'text': 'x', 'is_correct': False},
                                          format='json').status_code, 201)
        self.assertEqual(self.client.delete(f'{CHOICES}{self.c2.id}/').status_code, 204)
        self.assertEqual(self.client.patch(f'/api/dashboard/questions/{self.q.id}/', {'text': 'Q reworded'},
                                           format='json').status_code, 200)
        self.assertEqual(self.correct_ids(), {self.c0.id})


class AssessmentQuestionEditingTests(_Base):
    """The assessment editor edits a question through the bank PATCH (above); its own link endpoint takes only
    marks and order, so it can never reach the answer key."""

    def test_link_patch_cannot_touch_choices(self):
        exam = self.take_exam()
        link = AssessmentQuestion.objects.get(assessment=exam, question=self.q)
        res = self.client.patch(LINK.format(link.id), {'marks': '2', 'choices': [
            {'id': self.c1.id, 'is_correct': True}], 'is_correct': True}, format='json')
        self.assertEqual(res.status_code, 200, res.content)
        self.assertEqual(self.correct_ids(), {self.c0.id})


class AdminInlineTests(_Base):
    """Django admin: the question page's choice inline."""
    FormSet = inlineformset_factory(Question, QuestionChoice, formset=QuestionChoiceFormSet,
                                    fields=('text', 'is_correct', 'order'), extra=0, can_delete=True)

    def formset(self, correct=(0,), texts=('c0', 'c1', 'c2'), delete=()):
        data = {'choices-TOTAL_FORMS': '3', 'choices-INITIAL_FORMS': '3'}
        for i, c in enumerate((self.c0, self.c1, self.c2)):
            data.update({f'choices-{i}-id': str(c.id), f'choices-{i}-question': str(self.q.id),
                         f'choices-{i}-text': texts[i], f'choices-{i}-order': str(i)})
            if i in correct:
                data[f'choices-{i}-is_correct'] = 'on'
            if i in delete:
                data[f'choices-{i}-DELETE'] = 'on'
        return self.FormSet(data, instance=self.q, prefix='choices')

    def test_allowed_before_attempts(self):
        self.assertTrue(self.formset(correct=(1,)).is_valid())

    def test_refused_after_attempts(self):
        self.take_exam()
        fs = self.formset(correct=(1,))
        self.assertFalse(fs.is_valid())
        self.assertIn(str(LOCKED_MESSAGE), fs.non_form_errors())
        self.assertFalse(self.formset(correct=(), delete=(0,)).is_valid())

    def test_wording_allowed_after_attempts(self):
        self.take_exam()
        self.assertTrue(self.formset(texts=('a', 'b', 'c')).is_valid())
