"""Flags PR 5: the exams module behind its key (docs/design/all-modules-behind-flags.md §3.1, §8).

While `exams` is OFF: every exam route answers 404 before DRF (anonymous, student and superuser alike), the admin
pages of its models 404, the course tree leaves assessments out, and every endpoint that also carries exam data
leaves those keys out (never a 0 that would look like "no exams yet"). While ON, everything is as before.
"""
from django.urls import reverse

from accounts.models import User
from core.testing import BaseAPITest, Factory
from courses.models import AssessmentAttempt, ContentPlacement
from interactive.testing import features
from payments.models import Enrollment
from students.models import ParentStudentLink

ON, OFF = features('exams'), features()


class _Exams(BaseAPITest):
    def setUp(self):
        super().setUp()
        self.course = Factory.course()
        self.unit = Factory.module()
        self.lec = Factory.lecture()
        self.quiz = Factory.assessment([(Factory.question(), 1)])
        Factory.place(self.unit, course=self.course, order=0)
        Factory.place(self.lec, module=self.unit, order=0)
        self.quiz_placement = Factory.place(self.quiz, module=self.unit, order=10)
        self.student = Factory.school_student()
        Enrollment.objects.create(user=self.student, course=self.course)
        AssessmentAttempt.objects.create(user=self.student, assessment=self.quiz, course=self.course, score=1,
                                         total_scoreable=1, score_pct=100)
        self.admin = Factory.staff(superuser=True)


class ExamRoutesTests(_Exams):
    def urls(self):
        a, c, m = self.quiz.pk, self.course.pk, self.unit.pk
        return [
            f'/api/courses/{c}/modules/{m}/assessments/', f'/api/courses/{c}/modules/{m}/assessments/{a}/',
            '/api/students/me/results/', '/api/dashboard/library/assessments/',
            '/api/dashboard/exam-review/students/', '/api/dashboard/reports/exams/',
            '/api/dashboard/reports/exam-time/',
        ]

    def test_off_every_exam_route_is_404_for_everyone(self):
        with OFF:
            for user in (None, self.student, self.admin):
                self.client.force_authenticate(user=user)
                for url in self.urls():
                    with self.subTest(user=user, url=url):
                        self.assertEqual(self.client.get(url).status_code, 404)

    def test_on_the_routes_answer_as_before(self):
        with ON:
            self.client.force_authenticate(user=self.admin)
            for url in self.urls()[2:]:
                with self.subTest(url=url):
                    self.assertNotEqual(self.client.get(url).status_code, 404)

    def test_off_admin_pages_of_exam_models_are_404(self):
        self.client.force_login(self.admin)
        for name in ('admin:courses_assessment_changelist', 'admin:courses_assessmentattempt_changelist'):
            with self.subTest(name=name):
                with OFF:
                    self.assertEqual(self.client.get(reverse(name)).status_code, 404)
                with ON:
                    self.assertEqual(self.client.get(reverse(name)).status_code, 200)


class QuestionBankIsCoreTests(_Exams):
    """Design §2.1/§8.1: the bank is core; interactive lecture questions read and edit it with exams OFF."""

    def test_off_the_bank_and_topics_still_answer_without_exam_data(self):
        c = self.auth(self.admin)
        with OFF:
            rows = c.get('/api/dashboard/library/questions/').data['results']
            self.assertTrue(rows)
            self.assertNotIn('usage_count', rows[0])
            self.assertEqual(c.get('/api/dashboard/library/topics/').status_code, 200)
            self.assertEqual(c.get('/api/dashboard/settings/question-topics/').status_code, 200)
            self.client.force_login(self.admin)
            self.assertEqual(self.client.get(reverse('admin:courses_question_changelist')).status_code, 200)
        with ON:
            self.assertEqual(c.get('/api/dashboard/library/questions/').data['results'][0]['usage_count'], 1)

    def test_off_deleting_a_question_used_in_an_assessment_is_refused_without_naming_it(self):
        c = self.auth(self.admin)
        q = self.quiz.assessment_questions.first().question
        with OFF:
            r = c.delete(f'/api/dashboard/library/questions/{q.pk}/')
        self.assertEqual(r.status_code, 409)
        self.assertNotIn(self.quiz.title, str(r.data))
        self.assertNotIn('assessments', r.data)


class CourseTreeTests(_Exams):
    def kinds(self):
        items = self.auth(self.student).get(f'/api/courses/{self.course.pk}/tree/').data['items']
        found = []

        def walk(nodes):
            for n in nodes:
                found.append(n['kind'])
                walk(n.get('children') or [])
        walk(items)
        return found

    def test_assessments_only_while_on(self):
        with ON:
            self.assertIn('assessment', self.kinds())
        with OFF:
            kinds = self.kinds()
            self.assertNotIn('assessment', kinds)
            self.assertIn('lecture', kinds)


class CrossModuleReadsTests(_Exams):
    def test_my_overview(self):
        c = self.auth(self.student)
        with ON:
            data = c.get('/api/students/me/overview/').data
            self.assertEqual(len(data['latest_results']), 1)
            self.assertIn('pending_reviews', data)
        with OFF:
            data = c.get('/api/students/me/overview/').data
            self.assertNotIn('latest_results', data)
            self.assertNotIn('pending_reviews', data)
            self.assertIn('courses', data)

    def test_v2_home_todo_only_while_on(self):
        """The v2 home's to-do lists exams and quizzes not attempted yet: exam data, so it is left out while OFF;
        the rest of the v2 extras stay."""
        c = self.auth(self.student)
        with ON:
            self.assertIn('todo', c.get('/api/students/me/overview/?v=2').data)
        with OFF:
            data = c.get('/api/students/me/overview/?v=2').data
            self.assertNotIn('todo', data)
            self.assertNotIn('avg_pct', data)
            self.assertIn('continue_lecture', data)

    def test_parent_dashboard(self):
        parent = User.objects.create_user(phone_number=Factory.phone(), password='Str0ng!Passw0rd#',
                                          user_type='PARENT')
        ParentStudentLink.objects.create(parent=parent, student=self.student.student_profile, relation='FATHER')
        c = self.auth(parent)
        with ON:
            row = c.get('/api/parent/dashboard/').data['students'][0]
            self.assertEqual(len(row['assessment_scores']), 1)
            self.assertIn('results_overview', row)
        with OFF:
            row = c.get('/api/parent/dashboard/').data['students'][0]
            self.assertNotIn('assessment_scores', row)
            self.assertNotIn('results_overview', row)
            self.assertIn('course_progress', row)

    def test_staff_student_profile(self):
        c = self.auth(self.admin)
        url = f'/api/dashboard/student-profiles/{self.student.pk}/'
        with ON:
            data = c.get(url).data
            self.assertEqual(data['exams']['total_attempts'], 1)
            self.assertTrue(data['permissions']['exams'])
        with OFF:
            data = c.get(url).data
            self.assertNotIn('exams', data)
            self.assertFalse(data['permissions']['exams'])
            self.assertIn('progress', data)   # course progress is core: still shown

    def test_reports_and_overview(self):
        c = self.auth(self.admin)
        with ON:
            kpis = c.get('/api/dashboard/reports/overview/').data['kpis']
            self.assertIn('exam_submissions', kpis)
            self.assertIn('exam_submissions', c.get('/api/dashboard/overview/').data['today'])
            self.assertEqual(c.get('/api/dashboard/overview/').data['kpis']['active_students']['value'], 1)
        with OFF:
            kpis = c.get('/api/dashboard/reports/overview/').data['kpis']
            self.assertNotIn('exam_submissions', kpis)
            self.assertNotIn('pending_grading', kpis)
            self.assertNotIn('exam_submissions', c.get('/api/dashboard/overview/').data['today'])
            # the staff home's active students never count exam attempts while OFF (the student only submitted)
            self.assertEqual(c.get('/api/dashboard/overview/').data['kpis']['active_students']['value'], 0)
            for row in c.get('/api/dashboard/reports/courses/').data['results']:
                self.assertNotIn('avg_grade', row)
                self.assertNotIn('exam_submissions', row)

    def test_at_risk_low_grade_reason_only_while_on(self):
        # Aligned with "OFF modules leave no trace" (QUESTIONS flags PR 7 #5): no low-grade card while OFF.
        c = self.auth(self.admin)
        with ON:
            data = c.get('/api/dashboard/reports/at-risk/').data
            self.assertIn('low_grade', data['summary'])
            self.assertIn('low_grade', data['thresholds'])
        with OFF:
            data = c.get('/api/dashboard/reports/at-risk/').data
            self.assertNotIn('low_grade', data['summary'])   # violations follows student_tracking (off here too)
            self.assertLessEqual({'inactive', 'low_completion'}, set(data['summary']))
            self.assertNotIn('low_grade', data['thresholds'])
            for row in data['results']:
                self.assertNotIn('avg_grade', row)
                self.assertNotIn('exams', row)


class PlacementTests(_Exams):
    def test_off_assessment_placements_are_hidden_and_cannot_be_added(self):
        c = self.auth(self.admin)
        other = Factory.assessment(title='Other')
        with OFF:
            listed = c.get(f'/api/dashboard/placements/?parent_module={self.unit.pk}').data
            self.assertEqual([p['id'] for p in listed],
                             list(ContentPlacement.objects.filter(parent_module=self.unit, assessment__isnull=True)
                                  .values_list('id', flat=True)))
            r = c.post('/api/dashboard/placements/', {'kind': 'assessment', 'target_id': other.pk,
                                                       'parent_module': self.unit.pk}, format='json')
            self.assertEqual(r.status_code, 404)
            self.assertEqual(c.get(f'/api/dashboard/placements/{self.quiz_placement.pk}/').status_code, 404)

    def test_off_reorder_keeps_the_hidden_placements_after_the_visible_ones(self):
        c = self.auth(self.admin)
        doc_placement = Factory.place(Factory.document(), module=self.unit, order=20)
        lec_placement = ContentPlacement.objects.get(lecture=self.lec)
        with OFF:
            r = c.post('/api/dashboard/placements/reorder/',
                       {'parent_module': self.unit.pk, 'ordered_ids': [doc_placement.pk, lec_placement.pk]},
                       format='json')
            self.assertEqual(r.status_code, 200, r.data)
        order = list(ContentPlacement.objects.filter(parent_module=self.unit).order_by('order')
                     .values_list('id', flat=True))
        self.assertEqual(order, [doc_placement.pk, lec_placement.pk, self.quiz_placement.pk])
