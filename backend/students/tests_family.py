"""Students and parents see exam grading, teacher feedback and shared notes — and nothing private."""
from accounts.roles import ROLE_TEACHER
from core.testing import BaseAPITest, Factory
from courses.grading import apply_review, submit_attempt
from students.models import ParentStudentLink, StudentNote

R = '/api/students/me/results/'


class FamilyViewTests(BaseAPITest):
    def setUp(self):
        super().setUp()
        self.mcq = Factory.question('MCQ', correct=(1,), text='Pick b')
        self.short = Factory.question('SHORT_ANSWER', text='Write a sentence')
        self.exam = Factory.assessment([(self.mcq, 1), (self.short, 2)], title='Unit quiz')
        self.student = Factory.school_student()
        self.other = Factory.school_student()
        self.teacher = Factory.staff(roles=[ROLE_TEACHER])
        first = self.mcq.choices.order_by('order').first()
        self.attempt, _ = submit_attempt(user=self.student, assessment=self.exam, course=None, data={'answers': {
            str(self.mcq.id): {'selected_choice_ids': [first.id]}, str(self.short.id): {'text_answer': 'I goes'}}})
        StudentNote.objects.create(student=self.student, author=self.teacher, body='Great effort this week')
        StudentNote.objects.create(student=self.student, author=self.teacher, body='INTERNAL only',
                                   visible_to_family=False)

    def test_student_sees_pending_then_teacher_grading(self):
        c = self.auth(self.student)
        row = c.get(R).data['results'][0]
        self.assertEqual((row['review_status'], row['pending_count']), ('PENDING', 1))
        apply_review(self.attempt, self.teacher, {'answers': [
            {'question_id': self.short.id, 'marks_awarded': '1.5', 'feedback': 'I go, not I goes'}],
            'feedback': 'Revise the present simple', 'finalize': True})
        data = c.get(R).data
        row = data['results'][0]
        self.assertEqual((row['review_status'], row['grade_pct'], row['teacher_feedback']),
                         ('REVIEWED', 50.0, 'Revise the present simple'))
        self.assertEqual(data['overview']['graded_by_teacher'], 1)
        detail = c.get(f'{R}{self.attempt.id}/').data
        short = next(r for r in detail['records'] if r['id'] == self.short.id)
        self.assertEqual((short['teacher_marks'], short['feedback']), ('1.50', 'I go, not I goes'))
        mcq = next(r for r in detail['records'] if r['id'] == self.mcq.id)
        self.assertTrue(mcq['correct_ids'])  # AFTER_SUBMIT → correct answers shown

    def test_never_reveal_hides_correct_answers(self):
        self.exam.reveal_answers = 'NEVER'
        self.exam.save()
        detail = self.auth(self.student).get(f'{R}{self.attempt.id}/').data
        self.assertTrue(all(r['correct_ids'] == [] for r in detail['records']))
        self.assertTrue(detail['answers_hidden'])

    def test_privacy(self):
        self.assertEqual(self.auth(self.other).get(f'{R}{self.attempt.id}/').status_code, 404)
        self.assertEqual(self.auth(self.teacher).get(R).status_code, 403)
        notes = self.auth(self.student).get('/api/students/me/notes/').data['results']
        self.assertEqual([n['body'] for n in notes], ['Great effort this week'])

    def test_parent_dashboard_shows_grading_and_shared_notes(self):
        apply_review(self.attempt, self.teacher, {'answers': [
            {'question_id': self.short.id, 'marks_awarded': '2', 'feedback': 'Perfect'}],
            'feedback': 'Well done', 'finalize': True})
        parent = ParentStudentLink.objects.filter(student__user=self.student).first().parent
        child = self.auth(parent).get('/api/parent/dashboard/').data['students'][0]
        score = child['assessment_scores'][0]
        self.assertEqual((score['review_status'], score['teacher_feedback'], score['grade_pct']),
                         ('REVIEWED', 'Well done', 66.7))
        short = next(r for r in score['answers'] if r['id'] == self.short.id)
        self.assertEqual(short['feedback'], 'Perfect')
        self.assertEqual([n['body'] for n in child['teacher_notes']], ['Great effort this week'])
        self.assertIn('weaknesses', child['results_overview'])

    def test_home_overview_uses_real_progress(self):
        from courses.models import LectureProgress
        course = Factory.course()
        lec = Factory.lecture()
        Factory.place(lec, course=course)
        from payments.models import Enrollment
        Enrollment.objects.create(user=self.student, course=course)
        LectureProgress.record_open(self.student, course.pk, lec.pk)
        data = self.auth(self.student).get('/api/students/me/overview/').data
        self.assertEqual((data['courses_current'], data['courses_completed'], data['completion_pct']), (1, 1, 100.0))
        self.assertEqual(len(data['this_week']), 7)
        self.assertEqual(data['latest_results'][0]['title'], 'Unit quiz')
        self.assertEqual(data['pending_reviews'], 1)
