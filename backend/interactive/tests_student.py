"""Student side (failing-first): the answer never reaches the browser before submission, answers are accepted
only from an entitled student for a checkpoint of that lecture, every endpoint is 404 while its flag is off."""
import json
from unittest import mock

from django.core.cache import cache

from accounts.models import User
from core.testing import BaseAPITest, Factory
from courses.models import Lecture
from payments.models import Enrollment

from .models import CheckpointAttempt, LectureChapter, LectureCheckpoint
from .testing import ALL, features
from .throttling import CheckpointAnswerThrottle

CORRECT_FB = 'FEEDBACK-CORRECT-SENTINEL'
WRONG_FB = 'FEEDBACK-WRONG-SENTINEL'
CHECKPOINT_KEYS = {'id', 'at_seconds', 'on_wrong', 'completed', 'attempts', 'question'}
QUESTION_KEYS = {'id', 'question_type', 'text', 'image', 'image_alt', 'max_selections', 'choices'}
CHOICE_KEYS = {'id', 'text', 'order'}
FORBIDDEN = ('correct', 'feedback', 'explanation', 'answer', 'snapshot', 'is_correct')


def keys_everywhere(value, found=None):
    found = set() if found is None else found
    if isinstance(value, dict):
        for k, v in value.items():
            found.add(k)
            keys_everywhere(v, found)
    elif isinstance(value, list):
        for v in value:
            keys_everywhere(v, found)
    return found


class _Setup(BaseAPITest):
    def setUp(self):
        super().setUp()
        cache.clear()
        self.student = Factory.school_student()
        self.course = Factory.course(price='100')
        Enrollment.objects.create(user=self.student, course=self.course)
        self.lecture = Factory.lecture(duration_seconds=600)
        Factory.place(self.lecture, course=self.course)
        self.mcq = Factory.question('MCQ', correct=(1,))
        self.cp = self.checkpoint(self.mcq, 120, 'retry')
        self.base = f'/api/courses/{self.course.pk}/lectures/{self.lecture.pk}'

    def checkpoint(self, question, at, on_wrong, lecture=None):
        return LectureCheckpoint.objects.create(lecture=lecture or self.lecture, at_seconds=at, question=question,
                                                on_wrong=on_wrong, feedback_correct=CORRECT_FB,
                                                feedback_wrong=WRONG_FB)

    def correct_ids(self, q):
        return sorted(q.choices.filter(is_correct=True).values_list('id', flat=True))

    def wrong_ids(self, q):
        return [q.choices.filter(is_correct=False).first().id]

    def answer(self, cp=None, ids=(), text='', user=None, base=None):
        self.client.force_authenticate(user or self.student)
        return self.client.post(f'{base or self.base}/checkpoints/{(cp or self.cp).pk}/answer/',
                                {'selected_choice_ids': list(ids), 'text_answer': text}, format='json')


@features(*ALL)
class AnswerLeakTests(_Setup):
    def setUp(self):
        super().setUp()
        self.multi = Factory.question('MULTI_SELECT', correct=(0, 2), n_choices=4)
        self.tf = Factory.question('TRUE_FALSE', correct=(0,), n_choices=2)
        self.short = Factory.question('SHORT_ANSWER')
        self.checkpoint(self.multi, 200, 'retry')
        self.checkpoint(self.tf, 300, 'continue')
        self.checkpoint(self.short, 400, 'continue')

    def payload(self):
        self.client.force_authenticate(self.student)
        r = self.client.get(f'{self.base}/checkpoints/')
        self.assertEqual(r.status_code, 200)
        return r

    def test_exact_allow_listed_keys_for_every_question_type(self):
        data = self.payload().json()
        self.assertEqual({c['question']['question_type'] for c in data}, {'MCQ', 'MULTI_SELECT', 'TRUE_FALSE', 'SHORT_ANSWER'})
        for cp in data:
            self.assertEqual(set(cp), CHECKPOINT_KEYS)
            self.assertEqual(set(cp['question']), QUESTION_KEYS)
            for choice in cp['question']['choices']:
                self.assertEqual(set(choice), CHOICE_KEYS)

    def test_no_forbidden_key_anywhere(self):
        for key in keys_everywhere(self.payload().json()):
            for word in FORBIDDEN:
                self.assertNotIn(word, key.lower(), f'payload key {key!r} looks like an answer')

    def test_no_feedback_text_in_the_payload(self):
        body = self.payload().content.decode()
        self.assertNotIn(CORRECT_FB, body)
        self.assertNotIn(WRONG_FB, body)

    def test_choice_order_does_not_follow_correctness(self):
        """Choices come in their authored order, never grouped by correctness (no positional leak)."""
        data = self.payload().json()
        multi = next(c for c in data if c['question']['question_type'] == 'MULTI_SELECT')
        self.assertEqual([c['order'] for c in multi['question']['choices']], [0, 1, 2, 3])

    def test_lecture_detail_gains_no_checkpoint_data(self):
        self.client.force_authenticate(self.student)
        body = self.client.get(f'{self.base}/').content.decode()
        self.assertNotIn(CORRECT_FB, body)
        self.assertNotIn('checkpoint', body)

    def test_retry_wrong_answer_returns_no_correct_answer(self):
        r = self.answer(ids=self.wrong_ids(self.mcq))
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json(), {'verdict': 'wrong', 'attempt_number': 1, 'completed': False, 'feedback': WRONG_FB})
        r = self.answer(ids=self.wrong_ids(self.mcq))
        self.assertNotIn('correct_choice_ids', r.json())
        self.assertNotIn(CORRECT_FB, r.content.decode())

    def test_retry_correct_answer_returns_only_its_feedback(self):
        r = self.answer(ids=self.correct_ids(self.mcq))
        self.assertEqual(r.json(), {'verdict': 'correct', 'attempt_number': 1, 'completed': True, 'feedback': CORRECT_FB})

    def test_continue_reveals_the_correct_choice_only_after_submission(self):
        cp = LectureCheckpoint.objects.get(question=self.tf)
        r = self.answer(cp, ids=self.wrong_ids(self.tf))
        self.assertEqual(r.json(), {'verdict': 'wrong', 'attempt_number': 1, 'completed': True, 'feedback': WRONG_FB,
                                    'correct_choice_ids': self.correct_ids(self.tf)})

    def test_short_answer_is_pending_review(self):
        cp = LectureCheckpoint.objects.get(question=self.short)
        r = self.answer(cp, text='my answer')
        self.assertEqual(r.json(), {'verdict': 'pending_review', 'attempt_number': 1, 'completed': True, 'feedback': ''})
        self.assertIsNone(CheckpointAttempt.objects.get(checkpoint=cp).is_correct)


@features(*ALL)
class GradingTests(_Setup):
    def test_retry_until_correct_then_409(self):
        self.assertEqual(self.answer(ids=self.wrong_ids(self.mcq)).json()['attempt_number'], 1)
        self.assertEqual(self.answer(ids=self.wrong_ids(self.mcq)).json()['attempt_number'], 2)
        self.assertEqual(self.answer(ids=self.correct_ids(self.mcq)).json()['verdict'], 'correct')
        self.assertEqual(self.answer(ids=self.correct_ids(self.mcq)).status_code, 409)
        self.assertEqual(list(CheckpointAttempt.objects.order_by('attempt_number').values_list('attempt_number', 'is_correct')),
                         [(1, False), (2, False), (3, True)])

    def test_continue_completes_after_one_attempt(self):
        cp = self.checkpoint(Factory.question('MCQ', correct=(0,)), 300, 'continue')
        self.assertEqual(self.answer(cp, ids=self.wrong_ids(cp.question)).json()['completed'], True)
        self.assertEqual(self.answer(cp, ids=self.correct_ids(cp.question)).status_code, 409)

    def test_attempt_is_stored_with_snapshot_and_course(self):
        self.answer(ids=self.correct_ids(self.mcq))
        a = CheckpointAttempt.objects.get()
        self.assertEqual((a.user, a.course, a.checkpoint, a.is_correct), (self.student, self.course, self.cp, True))
        self.assertEqual(a.question_snapshot['correct_ids'], self.correct_ids(self.mcq))

    def test_multi_select_exact_set_and_max_selections(self):
        q = Factory.question('MULTI_SELECT', correct=(0, 2), n_choices=4)
        cp = self.checkpoint(q, 200, 'retry')
        ids = sorted(q.choices.values_list('id', flat=True))
        self.assertEqual(self.answer(cp, ids=[ids[0]]).json()['verdict'], 'wrong')
        self.assertEqual(self.answer(cp, ids=[ids[0], ids[2], ids[1]]).json()['verdict'], 'wrong')
        self.assertEqual(self.answer(cp, ids=[ids[2], ids[0], ids[0]]).json()['verdict'], 'correct')

    def test_foreign_and_malformed_choice_ids(self):
        other = Factory.question('MCQ', correct=(0,))
        self.assertEqual(self.answer(ids=self.correct_ids(other)).json()['verdict'], 'wrong')
        for bad in (['1'], [True], [1.5], 'x'):
            self.client.force_authenticate(self.student)
            r = self.client.post(f'{self.base}/checkpoints/{self.cp.pk}/answer/', {'selected_choice_ids': bad}, format='json')
            self.assertEqual(r.status_code, 400, bad)

    def test_completed_flag_in_payload_for_rewatch(self):
        self.answer(ids=self.correct_ids(self.mcq))
        self.client.force_authenticate(self.student)
        cp = self.client.get(f'{self.base}/checkpoints/').json()[0]
        self.assertEqual((cp['completed'], cp['attempts']), (True, 1))

    def test_chapters_ordered(self):
        LectureChapter.objects.create(lecture=self.lecture, title='Two', start_seconds=90)
        LectureChapter.objects.create(lecture=self.lecture, title='One', start_seconds=0)
        self.client.force_authenticate(self.student)
        self.assertEqual([c['title'] for c in self.client.get(f'{self.base}/chapters/').json()], ['One', 'Two'])


@features(*ALL)
class PermissionTests(_Setup):
    def test_anonymous(self):
        self.client.force_authenticate(None)
        self.assertIn(self.client.get(f'{self.base}/checkpoints/').status_code, (401, 403))
        r = self.client.post(f'{self.base}/checkpoints/{self.cp.pk}/answer/', {}, format='json')
        self.assertIn(r.status_code, (401, 403))

    def test_not_enrolled_in_a_paid_course(self):
        other = Factory.school_student()
        self.assertEqual(self.answer(ids=self.correct_ids(self.mcq), user=other).status_code, 403)
        self.client.force_authenticate(other)
        self.assertEqual(self.client.get(f'{self.base}/checkpoints/').status_code, 403)

    def test_unapproved_student(self):
        self.assertEqual(self.answer(user=Factory.school_student(approved=False)).status_code, 403)

    def test_parent(self):
        parent = User.objects.create_user(phone_number=Factory.phone(), password='Str0ng!Passw0rd#', user_type='PARENT')
        self.assertEqual(self.answer(user=parent).status_code, 403)

    def test_staff_cannot_answer(self):
        staff = Factory.staff(superuser=True)
        self.assertEqual(self.answer(user=staff).status_code, 403)
        self.assertFalse(CheckpointAttempt.objects.exists())

    def test_checkpoint_of_another_lecture(self):
        other_lecture = Factory.lecture(duration_seconds=600)
        Factory.place(other_lecture, course=self.course)
        foreign = self.checkpoint(Factory.question('MCQ'), 100, 'retry', lecture=other_lecture)
        self.assertEqual(self.answer(foreign).status_code, 404)

    def test_lecture_not_in_this_course(self):
        other_course = Factory.course(price='0')
        r = self.answer(base=f'/api/courses/{other_course.pk}/lectures/{self.lecture.pk}')
        self.assertEqual(r.status_code, 404)

    def test_inactive_checkpoint(self):
        LectureCheckpoint.objects.filter(pk=self.cp.pk).update(is_active=False)
        self.assertEqual(self.answer(ids=self.correct_ids(self.mcq)).status_code, 404)

    def test_course_not_visible_to_this_student(self):
        hidden = Factory.course(price='0', all_systems=False)
        lecture = Factory.lecture(duration_seconds=600)
        Factory.place(lecture, course=hidden)
        cp = self.checkpoint(Factory.question('MCQ'), 10, 'retry', lecture=lecture)
        self.assertEqual(self.answer(cp, base=f'/api/courses/{hidden.pk}/lectures/{lecture.pk}').status_code, 404)

    def test_free_course_counts_as_access(self):
        free = Factory.course(price='0')
        lecture = Factory.lecture(duration_seconds=600)
        Factory.place(lecture, course=free)
        q = Factory.question('MCQ', correct=(0,))
        cp = self.checkpoint(q, 10, 'retry', lecture=lecture)
        r = self.answer(cp, ids=self.correct_ids(q), base=f'/api/courses/{free.pk}/lectures/{lecture.pk}')
        self.assertEqual(r.status_code, 200)

    def test_rate_limited(self):
        from django.conf import settings
        self.assertEqual(settings.REST_FRAMEWORK['DEFAULT_THROTTLE_RATES']['checkpoint_answer'], '30/min')
        with mock.patch.object(CheckpointAnswerThrottle, 'rate', '3/min', create=True):
            codes = [self.answer(ids=self.wrong_ids(self.mcq)).status_code for _ in range(4)]
        self.assertEqual(codes, [200, 200, 200, 429])


class FlagsOffTests(_Setup):
    """No flag on: every student endpoint is 404, for everyone (the endpoint does not advertise itself)."""

    def test_everything_404(self):
        LectureChapter.objects.create(lecture=self.lecture, title='One', start_seconds=0)
        for user in (None, self.student, Factory.staff(superuser=True)):
            self.client.force_authenticate(user)
            for method, url in (('get', f'{self.base}/chapters/'), ('get', f'{self.base}/checkpoints/'),
                                ('post', f'{self.base}/checkpoints/{self.cp.pk}/answer/')):
                with self.subTest(url, user=user and user.pk):
                    self.assertEqual(getattr(self.client, method)(url, {}, format='json').status_code, 404)

    def test_each_flag_gates_only_its_endpoints(self):
        self.client.force_authenticate(self.student)
        with features('lecture_chapters'):
            self.assertEqual(self.client.get(f'{self.base}/chapters/').status_code, 200)
            self.assertEqual(self.client.get(f'{self.base}/checkpoints/').status_code, 404)
        with features('interactive_questions'):
            self.assertEqual(self.client.get(f'{self.base}/chapters/').status_code, 404)
            self.assertEqual(self.client.get(f'{self.base}/checkpoints/').status_code, 200)
