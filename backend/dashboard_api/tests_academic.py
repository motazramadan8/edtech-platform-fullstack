"""Exam review / grading, student profile and staff notes — behaviour and permissions."""
from decimal import Decimal

from accounts.roles import (
    ROLE_ADMINISTRATOR, ROLE_CONTENT_MANAGER, ROLE_SALES, ROLE_STUDENT_AFFAIRS, ROLE_TEACHER,
)
from core.testing import STRONG_PASSWORD, BaseAPITest, Factory
from courses.grading import submit_attempt
from courses.models import AssessmentAttempt
from students.models import StudentNote

STUDENTS = '/api/dashboard/exam-review/students/'
ATTEMPTS = '/api/dashboard/exam-review/attempts/'
NOTES = '/api/dashboard/student-notes/'


def profile_url(user_id):
    return f'/api/dashboard/student-profiles/{user_id}/'


class AcademicBase(BaseAPITest):
    def setUp(self):
        super().setUp()
        self.mcq = Factory.question('MCQ', correct=(1,), text='Pick b')
        self.short = Factory.question('SHORT_ANSWER', text='Write a sentence')
        self.exam = Factory.assessment([(self.mcq, 2), (self.short, 3)], title='Unit 1 quiz')
        self.student = Factory.school_student()
        choice_ids = list(self.mcq.choices.order_by('order').values_list('id', flat=True))
        self.attempt, _ = submit_attempt(user=self.student, assessment=self.exam, course=None, data={
            'answers': {
                str(self.mcq.id): {'selected_choice_ids': [choice_ids[0]]},  # wrong
                str(self.short.id): {'text_answer': 'I goes to school'},
            },
        })
        self.teacher = Factory.staff(roles=[ROLE_TEACHER])


class GradingTests(AcademicBase):
    def test_short_answers_queue_the_attempt_for_review(self):
        self.assertEqual(self.attempt.review_status, AssessmentAttempt.REVIEW_PENDING)
        mcq_only = Factory.assessment([(self.mcq, 1)])
        auto, _ = submit_attempt(user=self.student, assessment=mcq_only, course=None, data={'answers': {}})
        self.assertEqual(auto.review_status, AssessmentAttempt.REVIEW_AUTO)

    def test_students_list_shows_pending_first(self):
        other = Factory.school_student()
        submit_attempt(user=other, assessment=Factory.assessment([(self.mcq, 1)]), course=None,
                       data={'answers': {}})
        rows = self.auth(self.teacher).get(STUDENTS).data['results']
        self.assertEqual([r['user_id'] for r in rows], [self.student.id, other.id])
        self.assertEqual(rows[0]['pending_count'], 1)
        self.assertIsNone(rows[0]['phone'])  # teachers don't see contact data
        pending = self.client.get(STUDENTS, {'status': 'pending'}).data['results']
        self.assertEqual([r['user_id'] for r in pending], [self.student.id])

    def test_attempts_filter_by_review_state(self):
        auto, _ = submit_attempt(user=self.student, assessment=Factory.assessment([(self.mcq, 1)]), course=None,
                                 data={'answers': {}})
        reviewed, _ = submit_attempt(user=self.student, assessment=Factory.assessment([(self.short, 2)]), course=None,
                                     data={'answers': {str(self.short.id): {'text_answer': 'x'}}})
        AssessmentAttempt.objects.filter(pk=reviewed.pk).update(review_status=AssessmentAttempt.REVIEW_REVIEWED)
        c = self.auth(self.teacher)

        def ids(status=None):
            params = {'user': self.student.id, 'page': 1, **({'status': status} if status else {})}
            return {r['id'] for r in c.get(ATTEMPTS, params).data['results']}

        self.assertEqual(ids('PENDING'), {self.attempt.id})
        self.assertEqual(ids('GRADED'), {auto.id, reviewed.id})
        self.assertEqual(ids(), {self.attempt.id, auto.id, reviewed.id})
        self.assertEqual(ids('bogus'), {self.attempt.id, auto.id, reviewed.id})

    def test_detail_returns_answers(self):
        data = self.auth(self.teacher).get(f'{ATTEMPTS}{self.attempt.id}/').data
        self.assertEqual(len(data['records']), 2)
        short = next(r for r in data['records'] if r['id'] == self.short.id)
        self.assertEqual(short['text_answer'], 'I goes to school')
        self.assertTrue(short['needs_review'])
        self.assertEqual(data['summary']['pending_count'], 1)
        self.assertTrue(data['can_grade'])

    def test_teacher_grades_and_finalizes(self):
        c = self.auth(self.teacher)
        url = f'{ATTEMPTS}{self.attempt.id}/grade/'
        # finalize refused while a manual answer is unmarked
        self.assertEqual(c.post(url, {'answers': [], 'finalize': True}, format='json').status_code, 400)
        resp = c.post(url, {'answers': [
            {'question_id': self.short.id, 'marks_awarded': '2', 'feedback': 'I go, not I goes'},
            {'question_id': self.mcq.id, 'marks_awarded': '1', 'feedback': 'half credit'},
        ], 'feedback': 'Good effort', 'finalize': True}, format='json')
        self.assertEqual(resp.status_code, 200, resp.data)
        self.attempt.refresh_from_db()
        self.assertEqual(self.attempt.review_status, AssessmentAttempt.REVIEW_REVIEWED)
        self.assertEqual(self.attempt.final_marks, Decimal('3.00'))
        self.assertEqual(self.attempt.final_pct, 60.0)
        self.assertEqual(self.attempt.teacher_feedback, 'Good effort')
        self.assertEqual(self.attempt.reviewed_by, self.teacher)
        # the submission snapshot is never rewritten
        mcq = next(r for r in self.attempt.answers if r['id'] == self.mcq.id)
        self.assertEqual(mcq['marks_awarded'], '0.00')

    def test_marks_are_bounded_and_questions_must_belong(self):
        c = self.auth(self.teacher)
        url = f'{ATTEMPTS}{self.attempt.id}/grade/'
        for item in ({'question_id': self.short.id, 'marks_awarded': '4'},
                     {'question_id': self.short.id, 'marks_awarded': '-1'},
                     {'question_id': 999999, 'marks_awarded': '1'},
                     {'question_id': self.short.id, 'marks_awarded': 'abc'}):
            self.assertEqual(c.post(url, {'answers': [item]}, format='json').status_code, 400, item)
        self.assertFalse(self.attempt.answer_reviews.exists())

    def test_draft_save_keeps_pending(self):
        c = self.auth(self.teacher)
        c.post(f'{ATTEMPTS}{self.attempt.id}/grade/',
               {'answers': [{'question_id': self.short.id, 'marks_awarded': '3'}]}, format='json')
        self.attempt.refresh_from_db()
        self.assertEqual(self.attempt.review_status, AssessmentAttempt.REVIEW_PENDING)

    def test_view_only_roles_cannot_grade(self):
        for role in (ROLE_CONTENT_MANAGER, ROLE_STUDENT_AFFAIRS):
            user = Factory.staff(roles=[role])
            c = self.auth(user)
            self.assertEqual(c.get(f'{ATTEMPTS}{self.attempt.id}/').status_code, 200, role)
            self.assertFalse(c.get(f'{ATTEMPTS}{self.attempt.id}/').data['can_grade'])
            resp = c.post(f'{ATTEMPTS}{self.attempt.id}/grade/',
                          {'answers': [{'question_id': self.short.id, 'marks_awarded': '1'}]}, format='json')
            self.assertEqual(resp.status_code, 403, role)

    def test_roles_without_attempt_access_are_refused(self):
        c = self.auth(Factory.staff(roles=[ROLE_SALES]))
        self.assertEqual(c.get(STUDENTS).status_code, 403)
        self.assertEqual(c.get(ATTEMPTS).status_code, 403)

    def test_students_cannot_reach_review_api(self):
        c = self.auth(self.student)
        self.assertEqual(c.get(STUDENTS).status_code, 403)
        self.assertEqual(c.post(f'{ATTEMPTS}{self.attempt.id}/grade/', {}, format='json').status_code, 403)


class StudentProfileTests(AcademicBase):
    def test_teacher_sees_academics_but_not_contacts_or_activity(self):
        data = self.auth(self.teacher).get(profile_url(self.student.id)).data
        self.assertEqual(data['track'], 'SCHOOL')
        self.assertIsNone(data['contact'])
        self.assertIsNone(data['parents'])
        self.assertIsNone(data['account']['phone_number'])
        self.assertNotIn('activity', data)
        self.assertEqual(data['exams']['total_attempts'], 1)
        self.assertEqual(data['exams']['pending_reviews'], 1)
        self.assertTrue(data['permissions']['grade'])
        self.assertTrue(data['permissions']['notes'])
        self.assertEqual(len(data['exams']['mistakes']), 1)  # the wrong MCQ (short answer still pending)

    def test_student_affairs_sees_contacts_and_activity(self):
        data = self.auth(Factory.staff(roles=[ROLE_STUDENT_AFFAIRS])).get(profile_url(self.student.id)).data
        self.assertEqual(data['account']['phone_number'], self.student.phone_number)
        self.assertIn('father_phone', data['contact'])
        self.assertIn('activity', data)
        self.assertFalse(data['permissions']['grade'])

    def test_administrator_sees_everything(self):
        data = self.auth(Factory.staff(roles=[ROLE_ADMINISTRATOR])).get(profile_url(self.student.id)).data
        for key in ('contact', 'activity', 'exams', 'progress'):
            self.assertTrue(data.get(key) is not None, key)

    def test_profile_access_rules(self):
        self.assertEqual(self.auth(Factory.staff(roles=[ROLE_SALES])).get(
            profile_url(self.student.id)).status_code, 200)  # Sales may view school students
        self.assertEqual(self.auth(Factory.staff(roles=[ROLE_CONTENT_MANAGER])).get(
            profile_url(self.teacher.id)).status_code, 404)
        self.assertEqual(self.auth(self.student).get(profile_url(self.student.id)).status_code, 403)

    def test_grades_use_teacher_review(self):
        self.auth(self.teacher).post(f'{ATTEMPTS}{self.attempt.id}/grade/', {'answers': [
            {'question_id': self.short.id, 'marks_awarded': '3'}], 'finalize': True}, format='json')
        data = self.client.get(profile_url(self.student.id)).data
        self.assertEqual(data['exams']['avg_pct'], 60.0)
        self.assertEqual(data['overview']['pending_reviews'], 0)


class StudentNoteTests(AcademicBase):
    def test_teacher_crud_own_notes_only(self):
        c = self.auth(self.teacher)
        from settings_app.models import NoteCategory
        academic = NoteCategory.objects.get(name_en='Academic')
        resp = c.post(NOTES, {'student': self.student.id, 'category': academic.id, 'body': ' Weak in tenses '},
                      format='json')
        self.assertEqual(resp.status_code, 201, resp.data)
        self.assertEqual(resp.data['body'], 'Weak in tenses')
        mine = resp.data['id']
        other_note = StudentNote.objects.create(student=self.student, author=Factory.staff(roles=[ROLE_TEACHER]),
                                                body='x')
        self.assertEqual(c.patch(f'{NOTES}{mine}/', {'body': 'edited'}, format='json').status_code, 200)
        self.assertEqual(c.patch(f'{NOTES}{other_note.id}/', {'body': 'hijack'}, format='json').status_code, 403)
        self.assertEqual(c.delete(f'{NOTES}{other_note.id}/').status_code, 403)
        listing = c.get(NOTES, {'student': self.student.id, 'page': 1}).data
        self.assertEqual(listing['count'], 2)
        flags = {n['id']: n['can_edit'] for n in listing['results']}
        self.assertEqual(flags, {mine: True, other_note.id: False})
        self.assertEqual(c.delete(f'{NOTES}{mine}/').status_code, 204)

    def test_administrator_can_manage_all_notes(self):
        note = StudentNote.objects.create(student=self.student, author=self.teacher, body='x')
        c = self.auth(Factory.staff(roles=[ROLE_ADMINISTRATOR]))
        self.assertEqual(c.delete(f'{NOTES}{note.id}/').status_code, 204)

    def test_notes_require_permission_and_a_student(self):
        self.assertEqual(self.auth(Factory.staff(roles=[ROLE_SALES])).get(
            NOTES, {'student': self.student.id}).status_code, 403)
        c = self.auth(self.teacher)
        self.assertEqual(c.get(NOTES).status_code, 400)
        self.assertEqual(c.post(NOTES, {'student': self.teacher.id, 'body': 'x'}, format='json').status_code, 400)
        self.assertEqual(c.post(NOTES, {'student': self.student.id, 'body': '   '}, format='json').status_code, 400)

    def test_students_and_parents_never_see_notes(self):
        StudentNote.objects.create(student=self.student, author=self.teacher, body='private')
        self.assertEqual(self.auth(self.student).get(NOTES, {'student': self.student.id}).status_code, 403)


class StudentActionTests(AcademicBase):
    def url(self, user):
        return f'/api/dashboard/student-profiles/{user.id}/actions/'

    def test_admin_runs_every_action(self):
        from accounts.roles import ROLE_ADMINISTRATOR
        from payments.models import Enrollment
        c = self.auth(Factory.staff(roles=[ROLE_ADMINISTRATOR]))
        pending = Factory.school_student(approved=False)
        self.assertTrue(c.get(profile_url(pending.id)).data['actions']['approve'])
        self.assertEqual(c.post(self.url(pending), {'action': 'approve'}, format='json').status_code, 200)
        self.assertTrue(type(pending).objects.get(pk=pending.pk).student_profile.is_approved)
        self.assertEqual(c.post(self.url(pending), {'action': 'approve'}, format='json').status_code, 403)  # done

        # A password reset has its own endpoint now (tests_student_password_reset.py); the action is refused here.
        self.assertTrue(c.get(profile_url(self.student.id)).data['actions']['reset_password'])
        self.assertEqual(c.post(self.url(self.student), {'action': 'reset_password'}, format='json').status_code, 400)
        self.student.refresh_from_db()
        self.assertTrue(self.student.check_password(STRONG_PASSWORD))

        c.post(self.url(self.student), {'action': 'suspend', 'reason': 'shared account'}, format='json')
        self.student.refresh_from_db()
        self.assertTrue(self.student.is_suspended)
        self.assertEqual(c.get(profile_url(self.student.id)).data['status'], 'suspended')
        c.post(self.url(self.student), {'action': 'unsuspend'}, format='json')
        self.student.refresh_from_db()
        self.assertFalse(self.student.is_suspended)

        course = Factory.course(price='100')
        data = c.get(profile_url(self.student.id)).data
        self.assertIn(course.id, [x['id'] for x in data['grantable_courses']])
        self.assertEqual(c.post(self.url(self.student), {'action': 'grant_course', 'course': course.id}, format='json').status_code, 200)
        self.assertEqual(Enrollment.objects.get(user=self.student, course=course).source, 'ADMIN')
        self.assertEqual(c.post(self.url(self.student), {'action': 'grant_course', 'course': course.id}, format='json').status_code, 400)
        self.assertEqual(c.post(self.url(self.student), {'action': 'revoke_course', 'course': course.id}, format='json').status_code, 200)

    def test_teacher_cannot_run_account_actions(self):
        c = self.auth(self.teacher)
        actions = c.get(profile_url(self.student.id)).data['actions']
        self.assertFalse(any(actions.values()))
        for action in ('suspend', 'grant_course'):
            self.assertEqual(c.post(self.url(self.student), {'action': action}, format='json').status_code, 403, action)
        self.assertEqual(c.post(self.url(self.student), {'action': 'explode'}, format='json').status_code, 400)
