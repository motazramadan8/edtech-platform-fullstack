"""§12: staff exam review shows whether the server marked a submission late (SEC-3 `AssessmentStart.submitted_late`).
Read-only, the same permissions as the rest of the exam-review payload, and nothing else in the payload changes."""
from accounts.roles import ROLE_SALES, ROLE_TEACHER
from core.testing import Factory
from courses.models import AssessmentStart

from .tests_academic import ATTEMPTS, AcademicBase, profile_url

# The exam-review attempt payload before §12 (pinned): only `submitted_late` and `late_reason` are added.
LIST_KEYS = {
    'id', 'user', 'assessment', 'assessment_title', 'assessment_type', 'course', 'course_title', 'score',
    'total_scoreable', 'score_pct', 'marks_awarded', 'gradable_marks', 'total_marks', 'final_marks', 'final_pct',
    'grade_pct', 'review_status', 'pending_count', 'duration_seconds', 'submitted_at', 'reviewed_at',
    'reviewed_by_name',
}
DETAIL_KEYS = LIST_KEYS | {'student', 'teacher_feedback', 'reveal_answers', 'records', 'summary', 'can_grade'}


class LateFlagTests(AcademicBase):
    def setUp(self):
        super().setUp()
        self.course = Factory.course()
        self.start = AssessmentStart.objects.create(user=self.student, assessment=self.exam, course=self.course,
                                                    attempt=self.attempt, submitted_late=True)

    def test_list_and_detail_carry_the_flag_and_nothing_else_changes(self):
        c = self.auth(self.teacher)
        rows = c.get(ATTEMPTS, {'user': self.student.id}).data
        rows = rows['results'] if isinstance(rows, dict) else rows
        self.assertEqual(set(rows[0]), LIST_KEYS | {'submitted_late', 'late_reason'})
        self.assertIs(rows[0]['submitted_late'], True)
        detail = c.get(f'{ATTEMPTS}{self.attempt.id}/').data
        self.assertEqual(set(detail), DETAIL_KEYS | {'submitted_late', 'late_reason'})
        self.assertIs(detail['submitted_late'], True)
        self.assertEqual((rows[0]['late_reason'], detail['late_reason']), ('time', 'time'))

    def test_the_reason_when_it_was_handed_in_without_a_start(self):
        self.start.made_at_submit = True
        self.start.save(update_fields=['made_at_submit'])
        detail = self.auth(self.teacher).get(f'{ATTEMPTS}{self.attempt.id}/').data
        self.assertEqual((detail['submitted_late'], detail['late_reason']), (True, 'no_start'))

    def test_on_time_and_no_start_record_are_not_late(self):
        c = self.auth(self.teacher)
        self.start.submitted_late = False
        self.start.save(update_fields=['submitted_late'])
        self.assertIs(c.get(f'{ATTEMPTS}{self.attempt.id}/').data['submitted_late'], False)
        self.start.delete()   # attempts from before SEC-3 (or without a time limit) have no start record
        self.assertIs(c.get(f'{ATTEMPTS}{self.attempt.id}/').data['submitted_late'], False)

    def test_grade_response_carries_the_flag(self):
        resp = self.auth(self.teacher).post(f'{ATTEMPTS}{self.attempt.id}/grade/', {
            'answers': [{'question_id': self.short.id, 'marks_awarded': '1'}]}, format='json')
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertIs(resp.data['submitted_late'], True)

    def test_read_only_and_same_permissions(self):
        self.assertEqual(self.auth(Factory.staff(roles=[ROLE_SALES])).get(ATTEMPTS).status_code, 403)
        self.assertEqual(self.auth(self.student).get(ATTEMPTS).status_code, 403)
        c = self.auth(self.teacher)
        c.post(f'{ATTEMPTS}{self.attempt.id}/grade/', {
            'answers': [{'question_id': self.short.id, 'marks_awarded': '1'}], 'submitted_late': False},
            format='json')
        self.start.refresh_from_db()
        self.assertTrue(self.start.submitted_late)
        resp = self.auth(Factory.staff(roles=[ROLE_TEACHER])).patch(
            f'{ATTEMPTS}{self.attempt.id}/', {'submitted_late': False}, format='json')
        self.assertIn(resp.status_code, (403, 405))   # the attempt endpoint is read-only
        self.start.refresh_from_db()
        self.assertTrue(self.start.submitted_late)

    def test_student_profile_history_rows_carry_it_too(self):
        # The profile's exam history reuses the same row serializer (same exam-results permission).
        history = self.auth(self.teacher).get(profile_url(self.student.id)).data['exams']['history']
        self.assertIs(history[0]['submitted_late'], True)
