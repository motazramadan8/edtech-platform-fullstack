"""Students and parents see exam grading, teacher feedback and shared notes — and nothing private."""
from accounts.roles import ROLE_TEACHER
from core.feature_flags import flags
from core.testing import BaseAPITest, Factory, pin_clock_to_noon
from courses.grading import apply_review, submit_attempt
from students.models import ParentStudentLink, StudentNote

R = '/api/students/me/results/'
V2 = '/api/students/me/overview/?v=2'   # the redesigned home's call (only it gets the home extras)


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

    def test_home_extras_for_the_redesigned_home(self):
        """Design fix plan PR 8: greeting name, the lecture to continue, what is left to do, average, study time."""
        from django.utils import timezone

        from courses.models import LectureProgress
        from payments.models import Enrollment
        from tracking.models import BehaviorSession
        pin_clock_to_noon(self)   # the session must stay in this week: at Sunday 23:59 it is last week by the request
        course = Factory.course(price='100', title='Fixture course')
        first, second = Factory.lecture(title='Lesson one'), Factory.lecture(title='Lesson two')
        Factory.place(first, course=course, order=0)
        Factory.place(second, course=course, order=1)
        Factory.place(self.exam, course=course, order=2)  # attempted in setUp: not "to do"
        todo_quiz = Factory.assessment([(self.mcq, 1)], title='Fixture quiz')
        Factory.place(todo_quiz, course=course, order=3)
        Enrollment.objects.create(user=self.student, course=course)
        LectureProgress.record_open(self.student, course.pk, first.pk)
        LectureProgress.objects.filter(user=self.student, lecture=first).update(
            last_opened_at=timezone.now() - timezone.timedelta(hours=1))
        LectureProgress.record_open(self.student, course.pk, second.pk)
        now = timezone.now()
        session = BehaviorSession.objects.create(user=self.student)  # started_at is auto_now_add
        today = timezone.localdate()
        week_start = timezone.make_aware(timezone.datetime.combine(
            today - timezone.timedelta(days=today.weekday()), timezone.datetime.min.time()))
        start = max(now - timezone.timedelta(minutes=40), week_start)  # inside this week at any hour
        BehaviorSession.objects.filter(pk=session.pk).update(started_at=start,
                                                             ended_at=start + timezone.timedelta(minutes=30))

        data = self.auth(self.student).get(V2).data
        self.assertEqual(data['first_name'], 'Ali')
        self.assertEqual(data['continue_lecture'], {'course_id': course.pk, 'course_title': 'Fixture course',
                                                    'lecture_id': second.pk, 'title': 'Lesson two'})
        self.assertEqual([(t['title'], t['questions'], t['course_id']) for t in data['todo']],
                         [('Fixture quiz', 1, course.pk)])
        self.assertEqual(data['avg_pct'], self.auth(self.student).get(R).data['overview']['avg_pct'])
        self.assertEqual(data['study_minutes_week'], 30)

    @flags(course_access_duration=True)
    def test_continue_names_the_open_course_after_another_one_expired(self):
        from django.utils import timezone

        from courses.models import LectureProgress
        from payments.models import Enrollment
        rows = []
        for n in (1, 2):
            course, lec = Factory.course(price='100', title=f'Fixture course {n}'), Factory.lecture()
            Factory.place(lec, course=course)
            Enrollment.objects.create(user=self.student, course=course)
            LectureProgress.record_open(self.student, course.pk, lec.pk)
            rows.append((course, lec))
        (kept, kept_lec), (ended, ended_lec) = rows
        LectureProgress.objects.filter(user=self.student, lecture=kept_lec).update(
            last_opened_at=timezone.now() - timezone.timedelta(days=3))
        # the course used last is the one that ended
        self.assertEqual(self.auth(self.student).get(V2).data['continue_course_id'], ended.pk)
        Enrollment.objects.filter(course=ended).update(expires_at=timezone.now() - timezone.timedelta(minutes=1))
        data = self.auth(self.student).get(V2).data
        self.assertEqual((data['continue_course_id'], data['continue_lecture']['course_id']), (kept.pk, kept.pk))
        self.assertIn(ended.pk, [c['course_id'] for c in data['courses']])   # its progress is still listed
        Enrollment.objects.filter(course=kept).update(expires_at=timezone.now() - timezone.timedelta(minutes=1))
        data = self.auth(self.student).get(V2).data
        self.assertEqual((data['continue_course_id'], data['continue_lecture']), (None, None))

    def test_home_extras_hide_content_the_student_cannot_open(self):
        from courses.models import LectureProgress
        course = Factory.course(price='100')
        lec = Factory.lecture()
        Factory.place(lec, course=course)
        Factory.place(Factory.assessment([(self.mcq, 1)], title='Locked quiz'), course=course)
        LectureProgress.record_open(self.student, course.pk, lec.pk)  # opened, but no licence (any more)
        data = self.auth(self.student).get(V2).data
        self.assertIsNone(data['continue_lecture'])
        self.assertEqual(data['todo'], [])
        fresh = self.auth(self.other).get(V2).data
        self.assertEqual((fresh['avg_pct'], fresh['study_minutes_week'], fresh['todo']), (None, 0, []))

    def test_a_v1_request_gets_no_home_extras_and_runs_no_extra_query(self):
        """Supervisor 21:40: the v1 home must run zero extra queries. home_extras is never called for it (so it
        runs exactly the queries it ran before #118); the v2 request is the only one that pays for them."""
        from unittest import mock

        from django.db import connection
        from django.test.utils import CaptureQueriesContext
        from payments.models import Enrollment
        course = Factory.course()
        lec = Factory.lecture()
        Factory.place(lec, course=course)
        Factory.place(Factory.assessment([(self.mcq, 1)], title='Fixture quiz'), course=course)
        Enrollment.objects.create(user=self.student, course=course)
        c = self.auth(self.student)
        c.get(V2)   # warm per-process caches so both counts below measure the view alone
        with mock.patch('students.family_views.home_extras', side_effect=AssertionError('v1 must not compute')), \
                CaptureQueriesContext(connection) as v1:
            data = c.get('/api/students/me/overview/').data
        with CaptureQueriesContext(connection) as v2:
            c.get(V2)
        for key in ('first_name', 'continue_lecture', 'continue_course_id', 'todo', 'study_minutes_week'):  # avg_pct: every answer (main)
            self.assertNotIn(key, data)
        self.assertGreater(len(v2.captured_queries), len(v1.captured_queries))
