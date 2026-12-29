"""Answer details of a submitted exam stay hidden until a date or the teacher's release (courses.results_detail)."""
import json
from datetime import timedelta

from django.utils import timezone

from accounts.roles import ROLE_TEACHER
from core.testing import BaseAPITest, Factory
from courses.grading import apply_review, submit_attempt
from courses.models import Assessment, ResultsDetailChange
from payments.models import Enrollment
from students.models import ParentStudentLink

R = '/api/students/me/results/'
LIB = '/api/dashboard/library/assessments/'
# Words that exist only in the questions, the choices, the student's own text, the comments: none may leave the server.
SECRETS = ('SECRET-QUESTION', 'SECRET-ANSWER', 'SECRET-COMMENT', 'SECRET-OVERALL')


class ResultsDetailTests(BaseAPITest):
    def setUp(self):
        super().setUp()
        self.mcq = Factory.question('MCQ', correct=(1,), text='SECRET-QUESTION one')
        self.short = Factory.question('SHORT_ANSWER', text='SECRET-QUESTION two')
        self.course = Factory.course()
        self.exam = Factory.assessment([(self.mcq, 1), (self.short, 2)], title='Comprehensive')
        self.exam.pass_mark_pct = 50
        self.exam.save()
        Factory.place(self.exam, course=self.course)
        self.student = Factory.school_student()
        Enrollment.objects.create(user=self.student, course=self.course)
        self.teacher = Factory.staff(roles=[ROLE_TEACHER])
        Assessment.objects.filter(pk=self.exam.pk).update(created_by=self.teacher)
        self.exam.refresh_from_db()

    def set(self, mode, at=None, released=None):
        Assessment.objects.filter(pk=self.exam.pk).update(results_detail=mode, results_detail_at=at, results_released_at=released)
        self.exam.refresh_from_db()

    def hand_in(self):
        self.attempt, _ = submit_attempt(user=self.student, assessment=self.exam, course=self.course, data={'answers': {
            str(self.mcq.id): {'selected_choice_ids': [self.mcq.choices.order_by('order').first().id]},
            str(self.short.id): {'text_answer': 'SECRET-ANSWER'}}})
        apply_review(self.attempt, self.teacher, {'answers': [
            {'question_id': self.short.id, 'marks_awarded': '1.5', 'feedback': 'SECRET-COMMENT'}],
            'feedback': 'SECRET-OVERALL', 'finalize': True})

    def family_answers(self):
        """Every answer of the API to the student and the parent that speaks of results."""
        c = self.auth(self.student)
        out = {url: c.get(url).data for url in (
            R, f'{R}{self.attempt.id}/', '/api/students/me/overview/', '/api/students/me/overview/?v=2',
            '/api/notifications/', f'/api/courses/{self.course.id}/tree/')}
        parent = ParentStudentLink.objects.filter(student__user=self.student).first().parent
        out['parent'] = self.auth(parent).get('/api/parent/dashboard/').data
        self.assertEqual(len(out['parent']['students'][0]['assessment_scores']), 1)
        return out

    def assert_hidden(self):
        for url, data in self.family_answers().items():
            text = json.dumps(data, default=str, ensure_ascii=False)
            for word in SECRETS:
                self.assertNotIn(word, text, url)
        detail = self.auth(self.student).get(f'{R}{self.attempt.id}/').data
        self.assertEqual((detail['records'], detail['details_hidden'], detail['teacher_feedback']), ([], True, ''))
        self.assertEqual((detail['grade_pct'], detail['summary']['marks_awarded'], detail['summary']['total_marks']),
                         (50.0, '1.50', '3.00'))   # the grade stays
        overview = self.auth(self.student).get(R).data['overview']
        self.assertEqual((overview['mistakes'], overview['by_topic'], overview['total_attempts']), ([], [], 1))

    def test_the_default_shows_everything_at_once_as_before(self):
        self.hand_in()
        detail = self.auth(self.student).get(f'{R}{self.attempt.id}/').data
        self.assertEqual((len(detail['records']), detail['details_hidden'], detail['details_open_at']), (2, False, None))
        self.assertEqual(detail['teacher_feedback'], 'SECRET-OVERALL')

    def test_hidden_until_the_date_then_shown(self):
        at = timezone.now() + timedelta(days=3)
        self.set('AFTER_DATE', at)
        self.hand_in()
        self.assert_hidden()
        self.assertEqual(self.auth(self.student).get(f'{R}{self.attempt.id}/').data['details_open_at'], at)
        self.set('AFTER_DATE', timezone.now() - timedelta(seconds=1))
        detail = self.auth(self.student).get(f'{R}{self.attempt.id}/').data
        self.assertEqual((len(detail['records']), detail['details_hidden']), (2, False))

    def test_hidden_until_the_teacher_releases(self):
        self.set('ON_RELEASE')
        self.hand_in()
        self.assert_hidden()
        self.assertIsNone(self.auth(self.student).get(f'{R}{self.attempt.id}/').data['details_open_at'])
        t = self.auth(self.teacher)
        r = t.post(f'{LIB}{self.exam.id}/release-details/')
        self.assertEqual((r.status_code, r.data['details_hidden']), (200, False))
        self.assertEqual(t.post(f'{LIB}{self.exam.id}/release-details/').status_code, 200)   # twice is harmless
        self.assertEqual(ResultsDetailChange.objects.filter(assessment=self.exam).count(), 1)
        self.assertEqual(len(self.auth(self.student).get(f'{R}{self.attempt.id}/').data['records']), 2)

    def test_the_submit_answer_holds_the_grade_only(self):
        self.set('ON_RELEASE')
        c = self.auth(self.student)
        base = f'/api/courses/{self.course.id}/assessments/{self.exam.id}/'
        c.post(f'{base}start/')
        r = c.post(f'{base}submit/', {'answers': {
            str(self.mcq.id): {'selected_choice_ids': [self.mcq.choices.order_by('order')[1].id]},
            str(self.short.id): {'text_answer': 'x'}}}, format='json')
        self.assertEqual((r.status_code, r.data['review'], r.data['details_hidden']), (201, [], True))
        self.assertEqual(r.data['marks_awarded'], '1.00')

    def test_staff_always_see_everything(self):
        self.set('ON_RELEASE')
        self.hand_in()
        text = json.dumps(self.auth(self.teacher).get(f'/api/dashboard/exam-review/attempts/{self.attempt.id}/').data,
                          default=str, ensure_ascii=False)
        for word in SECRETS:
            self.assertIn(word, text)

    def test_the_setting_is_validated_defaults_to_the_closing_date_and_is_audited(self):
        t = self.auth(self.teacher)
        url = f'{LIB}{self.exam.id}/'
        self.assertEqual(t.patch(url, {'results_detail': 'AFTER_DATE'}, format='json').status_code, 400)   # no date at all
        closes = timezone.now() + timedelta(days=2)
        Assessment.objects.filter(pk=self.exam.pk).update(closes_at=closes)
        r = t.patch(url, {'results_detail': 'AFTER_DATE'}, format='json')
        self.assertEqual(r.status_code, 200, r.data)
        self.exam.refresh_from_db()
        self.assertEqual(self.exam.results_detail_at, closes)
        t.post(f'{url}release-details/')
        self.assertFalse(t.get(url).data['details_hidden'])
        # a new date starts over: the earlier release belonged to the old one
        self.assertTrue(t.patch(url, {'results_detail_at': (closes + timedelta(days=1)).isoformat()}, format='json').data['details_hidden'])
        rows = list(ResultsDetailChange.objects.filter(assessment_ref=self.exam.pk).order_by('id'))
        self.assertEqual([r.actor_id for r in rows], [self.teacher.pk] * 3)
        self.assertEqual((rows[0].before['results_detail'], rows[0].after['results_detail']), ('IMMEDIATE', 'AFTER_DATE'))
        t.patch(url, {'title': 'Renamed'}, format='json')
        self.assertEqual(ResultsDetailChange.objects.count(), 3)   # another field is no change of this setting
        self.assertEqual(t.patch(url, {'results_released_at': None}, format='json').data['results_detail'], 'AFTER_DATE')

    def test_only_who_may_edit_the_exam_releases_it(self):
        self.set('ON_RELEASE')
        other = Factory.staff(roles=[ROLE_TEACHER])
        self.assertEqual(self.auth(other).post(f'{LIB}{self.exam.id}/release-details/').status_code, 403)
        self.assertEqual(self.auth(self.student).post(f'{LIB}{self.exam.id}/release-details/').status_code, 403)
        self.exam.refresh_from_db()
        self.assertIsNone(self.exam.results_released_at)

    def test_one_setting_with_four_choices(self):
        t = self.auth(self.teacher)
        url = f'{LIB}{self.exam.id}/'
        self.assertEqual(t.get(url).data['results_detail'], 'IMMEDIATE')
        for choice, columns in (('NO_ANSWERS', ('IMMEDIATE', 'NEVER')), ('ON_RELEASE', ('ON_RELEASE', 'AFTER_SUBMIT')),
                                ('IMMEDIATE', ('IMMEDIATE', 'AFTER_SUBMIT'))):
            r = t.patch(url, {'results_detail': choice}, format='json')
            self.assertEqual((r.status_code, r.data['results_detail']), (200, choice))
            self.exam.refresh_from_db()
            self.assertEqual((self.exam.results_detail, self.exam.reveal_answers), columns)
        self.assertEqual(ResultsDetailChange.objects.filter(assessment=self.exam).count(), 3)
        self.assertEqual(t.patch(url, {'results_detail': 'SOMETIMES'}, format='json').status_code, 400)

    def test_an_exam_that_never_showed_the_correct_answers_stays_as_it_was(self):
        Assessment.objects.filter(pk=self.exam.pk).update(reveal_answers='NEVER')   # set long before the one setting
        self.exam.refresh_from_db()
        self.assertEqual(self.auth(self.teacher).get(f'{LIB}{self.exam.id}/').data['results_detail'], 'NO_ANSWERS')
        self.hand_in()
        detail = self.auth(self.student).get(f'{R}{self.attempt.id}/').data
        self.assertEqual((len(detail['records']), detail['details_hidden'], detail['answers_hidden']), (2, False, True))
        self.assertTrue(all(r['correct_ids'] == [] for r in detail['records']))

    def test_an_older_page_that_sends_reveal_answers_changes_no_date_or_release(self):
        t = self.auth(self.teacher)
        url = f'{LIB}{self.exam.id}/'
        self.set('ON_RELEASE')
        self.assertEqual(t.patch(url, {'title': 'x', 'reveal_answers': 'AFTER_SUBMIT'}, format='json').data['results_detail'], 'ON_RELEASE')
        self.assertEqual(t.patch(url, {'reveal_answers': 'NEVER'}, format='json').data['results_detail'], 'NO_ANSWERS')
        self.assertEqual(t.patch(url, {'reveal_answers': 'AFTER_SUBMIT'}, format='json').data['results_detail'], 'IMMEDIATE')
