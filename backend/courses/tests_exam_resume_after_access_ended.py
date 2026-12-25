"""H4: access ends (natural expiry, revoke, or a lock) while a student is inside an exam. One rule, see
courses.views.exam_sitting_running: a sitting started with access can be read, resumed and submitted until its own
deadline (submit: plus EXAM_RUNNING_GRACE); staff-revoked access never can; a never-started exam is refused."""
from datetime import timedelta
from unittest.mock import patch

from django.utils import timezone

from core.feature_flags import flags
from core.testing import BaseAPITest, Factory
from courses.models import AssessmentStart, ContentLockRule
from courses.views import EXAM_RUNNING_GRACE
from payments.models import Enrollment


@flags(course_access_duration=True)
class ExamSittingAfterAccessEndedTests(BaseAPITest):
    def setUp(self):
        super().setUp()
        self.course = Factory.course(price='300')
        self.course.access_days = 30
        self.course.save()
        self.exam = Factory.assessment([(Factory.question('MCQ', correct=(1,)), 1)], title='Exam')
        self.exam.time_limit = 10
        self.exam.save()
        Factory.place(self.exam, course=self.course, order=0)
        self.student = Factory.school_student()
        self.client = self.auth(self.student)
        self.enrollment = Enrollment.objects.create(user=self.student, course=self.course)

    def url(self, tail):
        return f'/api/courses/{self.course.pk}/assessments/{self.exam.pk}/{tail}'

    def start(self):
        return self.client.post(self.url('start/'), {}, format='json')

    def page(self):
        return self.client.get(f'/api/courses/{self.course.pk}/assessments/{self.exam.pk}/')

    def submit(self):
        question = self.exam.questions.first()
        answers = {str(question.pk): {'selected_choice_ids': [question.choices.first().pk]}}
        return self.client.post(self.url('submit/'), {'answers': answers}, format='json')

    def expire(self):
        Enrollment.objects.update(expires_at=timezone.now() - timedelta(minutes=1))

    def age_start(self, delta):
        AssessmentStart.objects.update(started_at=timezone.now() - delta)

    def test_natural_expiry_mid_sitting_page_resume_and_submit_work(self):
        self.assertEqual(self.start().status_code, 201)
        self.expire()
        self.assertEqual(self.page().status_code, 200)
        r = self.start()   # reload resumes the same sitting, the clock is not reset
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(AssessmentStart.objects.count(), 1)
        self.assertEqual(self.submit().status_code, 201)

    def test_sitting_that_runs_out_between_the_check_and_the_start_is_not_replaced(self):
        """The race at the deadline: the view saw a running sitting, but it is over when start_attempt looks."""
        self.start()
        self.expire()
        self.age_start(timedelta(minutes=30))
        with patch('courses.views.exam_sitting_running', return_value=True):
            r = self.start()
        self.assertEqual(r.status_code, 403, r.data)
        self.assertEqual(r.data['code'], 'access_expired')   # the ordinary refusal, not a new kind
        self.assertEqual(AssessmentStart.objects.count(), 1)

    def test_a_student_with_access_still_gets_a_fresh_start_after_an_old_one_ran_out(self):
        self.start()
        self.age_start(timedelta(minutes=30))
        self.assertEqual(self.start().status_code, 201)
        self.assertEqual(AssessmentStart.objects.count(), 2)

    def test_after_the_deadline_page_and_start_are_refused_but_a_late_submit_within_grace_is_kept(self):
        self.start()
        self.expire()
        self.age_start(timedelta(minutes=30))   # 10 min limit: deadline passed
        self.assertEqual(self.page().status_code, 403)
        self.assertEqual(self.start().status_code, 403)   # no fresh sitting after access ended
        self.assertEqual(self.submit().status_code, 201)   # answers kept, normal late handling

    def test_after_deadline_plus_grace_everything_is_refused(self):
        self.start()
        self.expire()
        self.age_start(timedelta(minutes=10) + EXAM_RUNNING_GRACE + timedelta(minutes=5))   # long abandoned
        self.assertEqual(self.page().status_code, 403)
        self.assertEqual(self.start().status_code, 403)
        self.assertEqual(self.submit().status_code, 403)

    def test_a_sixty_day_old_start_of_a_short_exam_is_not_running(self):
        self.start()
        self.expire()
        self.age_start(timedelta(days=60))
        self.assertEqual(self.page().status_code, 403)
        self.assertEqual(self.submit().status_code, 403)

    def test_staff_revoked_enrolment_is_refused_everywhere(self):
        self.start()
        self.enrollment.delete()   # staff revoked: row gone
        self.assertEqual(self.page().status_code, 403)
        self.assertEqual(self.start().status_code, 403)
        self.assertEqual(self.submit().status_code, 403)

    def test_never_started_exam_after_expiry_is_refused(self):
        self.expire()
        self.assertEqual(self.page().status_code, 403)
        self.assertEqual(self.start().status_code, 403)
        self.assertEqual(self.submit().status_code, 403)

    def test_a_started_sitting_of_another_exam_does_not_open_this_one(self):
        other = Factory.assessment([(Factory.question('MCQ', correct=(1,)), 1)], title='Other')
        Factory.place(other, course=self.course, order=1)
        self.client.post(f'/api/courses/{self.course.pk}/assessments/{other.pk}/start/', {}, format='json')
        self.expire()
        self.assertEqual(self.page().status_code, 403)


@flags(content_locks=True)
class ExamSittingLockAddedMidwayTests(BaseAPITest):
    """A lock added on the exam while the student is inside it follows the same rule: the RUNNING sitting stays open
    (read, resume, submit) so no answers are lost; an exam never started stays locked."""
    def setUp(self):
        super().setUp()
        self.course = Factory.course(price='300')
        self.controller = Factory.assessment([(Factory.question('MCQ', correct=(1,)), 1)], title='Gate')
        Factory.place(self.controller, course=self.course, order=0)
        self.exam = Factory.assessment([(Factory.question('MCQ', correct=(1,)), 1)], title='Exam')
        self.exam.time_limit = 10
        self.exam.save()
        Factory.place(self.exam, course=self.course, order=1)
        self.student = Factory.school_student()
        self.client = self.auth(self.student)
        Enrollment.objects.create(user=self.student, course=self.course)

    def lock(self):
        rule = ContentLockRule.objects.create(course=self.course, assessment=self.controller)
        rule.targets.create(assessment=self.exam)

    def url(self, tail):
        return f'/api/courses/{self.course.pk}/assessments/{self.exam.pk}/{tail}'

    def test_running_sitting_survives_a_lock_but_a_fresh_one_does_not(self):
        self.assertEqual(self.client.post(self.url('start/'), {}, format='json').status_code, 201)
        self.lock()
        self.assertEqual(self.client.get(self.url('')).status_code, 200)
        self.assertEqual(self.client.post(self.url('start/'), {}, format='json').status_code, 200)
        answers = {str(self.exam.questions.get().pk): {'selected_choice_ids': []}}
        self.assertEqual(self.client.post(self.url('submit/'), {'answers': answers}, format='json').status_code, 201)
        # the sitting is now submitted: the lock applies again
        self.assertEqual(self.client.get(self.url('')).status_code, 403)

    def test_locked_sitting_that_runs_out_at_the_last_moment_is_not_replaced(self):
        self.client.post(self.url('start/'), {}, format='json')
        self.lock()
        AssessmentStart.objects.update(started_at=timezone.now() - timedelta(minutes=30))
        with patch('courses.views.exam_sitting_running', return_value=True):
            r = self.client.post(self.url('start/'), {}, format='json')
        self.assertEqual(r.status_code, 403, r.data)
        self.assertEqual(AssessmentStart.objects.filter(assessment=self.exam).count(), 1)

    def test_never_started_exam_stays_locked(self):
        self.lock()
        self.assertEqual(self.client.get(self.url('')).status_code, 403)
        self.assertEqual(self.client.post(self.url('start/'), {}, format='json').status_code, 403)
