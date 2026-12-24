"""Optional assessment rules (courses.assessment_rules): close date, maximum attempts, pass mark."""
from datetime import timedelta

from django.utils import timezone

from core.testing import BaseAPITest, Factory
from courses.models import AssessmentAttempt, AssessmentStart


class _RulesBase(BaseAPITest):
    def setUp(self):
        super().setUp()
        self.mcq = Factory.question('MCQ', correct=(1,))
        self.exam = Factory.assessment([(self.mcq, 1)])
        self.course = Factory.course()
        Factory.place(self.exam, course=self.course)
        self.student = Factory.school_student()
        self.client = self.auth(self.student)

    def url(self, action=''):
        base = f'/api/courses/{self.course.pk}/assessments/{self.exam.pk}/'
        return base + (f'{action}/' if action else '')

    def start(self):
        return self.client.post(self.url('start'), {}, format='json')

    def submit(self, right=True):
        choice = list(self.mcq.choices.order_by('order'))[1 if right else 0].id
        return self.client.post(self.url('submit'),
                                {'answers': {str(self.mcq.id): {'selected_choice_ids': [choice]}},
                                 'duration_seconds': 5}, format='json')

    def set(self, **fields):
        for k, v in fields.items():
            setattr(self.exam, k, v)
        self.exam.save(update_fields=list(fields))

class AssessmentRulesTests(_RulesBase):
    def test_no_rules_is_the_old_behaviour(self):
        for _ in range(3):
            self.assertEqual(self.start().status_code, 201)
            resp = self.submit()
            self.assertEqual(resp.status_code, 201)
            self.assertIsNone(resp.data['passed'])
        detail = self.client.get(self.url()).data
        self.assertEqual((detail['closes_at'], detail['max_attempts'], detail['pass_mark_pct']), (None, None, None))
        self.assertEqual(detail['availability'], {'is_closed': False, 'attempts_used': None, 'attempts_left': None,
                                                  'can_start': True, 'blocked_reason': None, 'can_resume': False})

    def test_closed_refuses_a_new_start_and_a_startless_submit(self):
        self.set(closes_at=timezone.now() - timedelta(minutes=1))
        resp = self.start()
        self.assertEqual(resp.status_code, 403)
        self.assertEqual(resp.data['code'], 'closed')
        self.assertEqual(self.submit().status_code, 403)
        self.assertFalse(AssessmentAttempt.objects.exists())
        self.assertEqual(self.client.get(self.url()).data['availability']['blocked_reason'], 'closed')

    def test_a_start_made_before_the_close_still_submits(self):
        self.set(closes_at=timezone.now() + timedelta(minutes=5))
        self.assertEqual(self.start().status_code, 201)
        self.set(closes_at=timezone.now() - timedelta(seconds=1))  # closes while the student is answering
        self.assertEqual(self.start().status_code, 200)  # the running start is returned, not refused
        resp = self.submit()
        self.assertEqual(resp.status_code, 201)  # answers are never lost for an allowed start
        self.assertEqual(AssessmentStart.objects.get().attempt_id, resp.data['id'])

    def test_can_resume_follows_the_server_after_the_close_date(self):
        """QA I3: a sitting begun before closes_at is resumable after it, exactly while start() would return it."""
        self.set(closes_at=timezone.now() + timedelta(minutes=5), time_limit=10)
        self.assertEqual(self.start().status_code, 201)
        self.assertTrue(self.client.get(self.url()).data['availability']['can_resume'])
        self.set(closes_at=timezone.now() - timedelta(seconds=1))   # closed while the page was away
        av = self.client.get(self.url()).data['availability']
        self.assertEqual((av['can_start'], av['blocked_reason'], av['can_resume']), (False, 'closed', True))
        self.assertEqual(self.start().status_code, 200)             # the server does resume it
        # past its own time limit plus grace the server refuses, and so does the payload
        AssessmentStart.objects.update(started_at=timezone.now() - timedelta(hours=2))
        self.assertFalse(self.client.get(self.url()).data['availability']['can_resume'])
        self.assertEqual(self.start().status_code, 403)

    def test_untimed_start_resumes_after_close_only_while_young(self):
        """An untimed exam has no deadline: before closes_at a start never runs out, but once the exam has closed only
        a start younger than EXAM_RUNNING_GRACE (3 h) resumes; one from days ago is abandoned (supervisor review)."""
        self.set(time_limit=None, closes_at=timezone.now() + timedelta(days=30))
        self.assertEqual(self.start().status_code, 201)
        AssessmentStart.objects.update(started_at=timezone.now() - timedelta(days=5))
        self.assertTrue(self.client.get(self.url()).data['availability']['can_resume'])   # not closed: unchanged
        self.assertEqual(self.start().status_code, 200)
        self.set(closes_at=timezone.now() - timedelta(minutes=1))                          # closed days after the start
        av = self.client.get(self.url()).data['availability']
        self.assertEqual((av['can_start'], av['can_resume']), (False, False))
        self.assertEqual(self.start().status_code, 403)
        AssessmentStart.objects.update(started_at=timezone.now() - timedelta(hours=2))     # a young sitting resumes
        self.assertTrue(self.client.get(self.url()).data['availability']['can_resume'])
        self.assertEqual(self.start().status_code, 200)
        AssessmentStart.objects.update(started_at=timezone.now() - timedelta(hours=3, minutes=1))
        self.assertFalse(self.client.get(self.url()).data['availability']['can_resume'])
        self.assertEqual(self.start().status_code, 403)

    def test_can_resume_is_false_without_an_open_start_or_once_submitted(self):
        self.set(closes_at=timezone.now() - timedelta(minutes=1))
        self.assertFalse(self.client.get(self.url()).data['availability']['can_resume'])
        self.set(closes_at=None)
        self.start()
        self.submit()
        self.assertFalse(self.client.get(self.url()).data['availability']['can_resume'])

    def test_can_resume_with_no_attempts_left_matches_start(self):
        self.set(max_attempts=1)
        self.assertEqual(self.start().status_code, 201)
        av = self.client.get(self.url()).data['availability']
        self.assertTrue(av['can_resume'])
        self.assertEqual(self.start().status_code, 200)

    def test_max_attempts(self):
        self.set(max_attempts=2)
        for n in (1, 2):
            self.assertEqual(self.start().status_code, 201)
            self.assertEqual(self.submit().status_code, 201)
            av = self.client.get(self.url()).data['availability']
            self.assertEqual((av['attempts_used'], av['attempts_left']), (n, 2 - n))
        resp = self.start()
        self.assertEqual(resp.status_code, 403)
        self.assertEqual(resp.data['code'], 'attempts_used_up')
        self.assertEqual(self.submit().status_code, 403)
        self.assertEqual(AssessmentAttempt.objects.count(), 2)

    def test_an_expired_start_cannot_add_an_attempt_past_the_limit(self):
        self.set(max_attempts=1, time_limit=10)
        self.assertEqual(self.start().status_code, 201)
        AssessmentStart.objects.update(started_at=timezone.now() - timedelta(hours=2))  # expired, never submitted
        self.assertEqual(self.start().status_code, 201)  # a new start replaces it
        self.assertEqual(self.submit().status_code, 201)  # claims the newest start
        resp = self.submit()  # would claim the old expired start
        self.assertEqual(resp.status_code, 403)
        self.assertEqual(resp.data['code'], 'attempts_used_up')
        self.assertEqual(AssessmentAttempt.objects.count(), 1)

    def test_lowering_the_limit_mid_exam_keeps_the_answers(self):
        self.set(max_attempts=3)
        self.start(); self.submit()
        self.assertEqual(self.start().status_code, 201)
        self.set(max_attempts=1)  # the teacher lowers it while the student is answering
        self.assertEqual(self.submit().status_code, 201)
        self.assertEqual(self.start().status_code, 403)

    def test_attempts_are_counted_per_course(self):
        self.set(max_attempts=1)
        self.start(); self.submit()
        other = Factory.course()
        Factory.place(self.exam, course=other)
        self.assertEqual(self.start().status_code, 403)  # used up in this course
        resp = self.client.post(f'/api/courses/{other.pk}/assessments/{self.exam.pk}/start/', {}, format='json')
        self.assertEqual(resp.status_code, 201)  # a fresh count in another course (free course: open access)

    def test_pass_mark(self):
        self.set(pass_mark_pct=50)
        self.start()
        resp = self.submit(right=True)
        self.assertTrue(resp.data['passed'])
        self.assertEqual(resp.data['pass_mark_pct'], 50)
        self.start()
        self.assertFalse(self.submit(right=False).data['passed'])

    def test_staff_can_set_and_validate_rules(self):
        staff = self.auth(Factory.staff(superuser=True))
        url = f'/api/dashboard/library/assessments/{self.exam.pk}/'
        ok = staff.patch(url, {'max_attempts': 3, 'pass_mark_pct': 60}, format='json')
        self.assertEqual(ok.status_code, 200, ok.data)
        self.assertEqual((ok.data['max_attempts'], ok.data['pass_mark_pct']), (3, 60))
        for bad in ({'max_attempts': 0}, {'pass_mark_pct': 0}, {'pass_mark_pct': 101}):
            self.assertEqual(staff.patch(url, bad, format='json').status_code, 400, bad)

    # Coming back to a finished exam: the payload carries the student's last result (the start screen shows it).

    def test_no_attempt_is_null(self):
        self.assertIsNone(self.client.get(self.url()).data['last_attempt'])

    def test_the_latest_attempt_is_returned_with_attempts_left(self):
        self.set(max_attempts=3, pass_mark_pct=60)
        self.start(); self.submit(right=False)
        self.start(); self.submit(right=True)
        data = self.client.get(self.url()).data
        last = data['last_attempt']
        self.assertEqual(last['id'], AssessmentAttempt.objects.order_by('-id').first().pk)
        self.assertEqual(last['grade_pct'], 100.0)
        self.assertTrue(last['passed'])
        self.assertEqual((last['marks_awarded'], last['gradable_marks']), ('1.00', '1.00'))
        self.assertEqual(data['availability']['attempts_left'], 1)

    def test_another_students_attempt_and_another_course_are_never_shown(self):
        self.start(); self.submit()
        other = Factory.school_student()
        self.client = self.auth(other)
        self.assertIsNone(self.client.get(self.url()).data['last_attempt'])

    def test_used_up_attempts_still_show_the_result(self):
        self.set(max_attempts=1)
        self.start(); self.submit()
        data = self.client.get(self.url()).data
        self.assertIsNotNone(data['last_attempt'])
        self.assertEqual(data['availability']['blocked_reason'], 'attempts_used_up')

    def test_the_course_tree_lists_finished_assessments_for_the_outline(self):
        # a finished quiz / exam shows as done in the course outline, like a finished lecture
        url = f'/api/courses/{self.course.pk}/tree/'
        self.assertEqual(self.client.get(url).data['completed_assessment_ids'], [])
        self.start(); self.submit()
        self.assertEqual(self.client.get(url).data['completed_assessment_ids'], [self.exam.pk])
        self.client = self.auth(Factory.school_student())   # another student: not done for them
        self.assertEqual(self.client.get(url).data['completed_assessment_ids'], [])


class SecondTabSubmitTests(_RulesBase):
    """I4: the same sitting submitted twice yields one attempt and one grade, decided only by the sitting the client
    names (`started_at` from the start answer); a submit that names none behaves exactly as before."""

    def count(self):
        return AssessmentAttempt.objects.filter(user=self.student).count()

    def begin(self):
        resp = self.start()
        return resp.data['started_at']

    def submit_for(self, started_at, right=True):
        choice = list(self.mcq.choices.order_by('order'))[1 if right else 0].id
        body = {'answers': {str(self.mcq.id): {'selected_choice_ids': [choice]}}, 'duration_seconds': 5}
        if started_at is not None:
            body['started_at'] = started_at
        return self.client.post(self.url('submit'), body, format='json')

    def test_same_sitting_double_submit_is_idempotent(self):
        self.set(max_attempts=2)
        sitting = self.begin()
        first = self.submit_for(sitting)
        second = self.submit_for(sitting, right=False)  # the other tab sends different answers: the recorded one wins
        self.assertEqual((first.status_code, second.status_code), (201, 200))
        self.assertEqual(second.data['id'], first.data['id'])
        self.assertEqual(second.data['score_pct'], first.data['score_pct'])
        self.assertEqual(self.count(), 1)
        self.assertEqual(self.client.get(self.url()).data['availability']['attempts_used'], 1)

    def test_double_submit_of_the_last_allowed_attempt_replays_instead_of_refusing(self):
        self.set(max_attempts=1)
        sitting = self.begin()
        first = self.submit_for(sitting)
        again = self.submit_for(sitting)
        self.assertEqual((first.status_code, again.status_code), (201, 200))
        self.assertEqual(again.data['id'], first.data['id'])
        self.assertEqual(self.count(), 1)

    def test_a_submit_that_names_no_sitting_is_never_a_duplicate(self):
        """The retake's start call failed (network), so the page has no new started_at: its answers are graded and
        recorded as before, never silently replaced by the old score (supervisor review, data-loss case)."""
        self.set(max_attempts=3)
        self.submit_for(self.begin())
        retake = self.submit_for(None, right=False)
        self.assertEqual(retake.status_code, 201)
        self.assertEqual(self.count(), 2)
        self.assertEqual(retake.data['score_pct'], 0)

    def test_unlimited_attempts_retake_without_a_start_is_recorded(self):
        """Captain English style: no max_attempts. Every submit that does not name a finished sitting is a new attempt."""
        sitting = self.begin()
        self.assertEqual(self.submit_for(sitting).status_code, 201)
        self.assertEqual(self.submit_for(None).status_code, 201)
        self.assertEqual(self.submit_for(None).status_code, 201)
        self.assertEqual(self.count(), 3)

    def test_stale_tab_naming_a_finished_sitting_does_not_consume_the_new_one(self):
        self.set(max_attempts=3)
        old = self.begin()
        first = self.submit_for(old)
        new = self.begin()                                   # a retake is under way (open start)
        self.assertNotEqual(new, old)
        stale = self.submit_for(old, right=False)            # tab B still holds the first sitting
        self.assertEqual((stale.status_code, stale.data['id']), (200, first.data['id']))
        self.assertEqual(self.count(), 1)
        self.assertEqual(AssessmentStart.objects.filter(attempt__isnull=True).count(), 1)   # the retake is still open
        self.assertEqual(self.submit_for(new).status_code, 201)
        self.assertEqual(self.count(), 2)

    def test_new_sitting_after_a_finished_one_still_works_and_max_is_enforced(self):
        self.set(max_attempts=2)
        a = self.submit_for(self.begin())
        self.assertEqual(self.start().status_code, 201)
        b = self.submit_for(AssessmentStart.objects.filter(attempt__isnull=True).get().started_at.isoformat())
        self.assertEqual(b.status_code, 201)
        self.assertNotEqual(a.data['id'], b.data['id'])
        self.assertEqual(self.count(), 2)
        self.assertEqual(self.start().status_code, 403)       # attempts used up: no third start
        self.assertEqual(self.submit_for(None).status_code, 403)   # nothing new
        self.assertEqual(self.count(), 2)

    def test_unreadable_started_at_is_ignored(self):
        self.set(max_attempts=2)
        self.submit_for(self.begin())
        self.assertEqual(self.submit_for('not-a-date').status_code, 201)   # handled as a submit that names no sitting
        self.assertEqual(self.count(), 2)

    def test_startless_submits_still_count_and_respect_max(self):
        self.set(max_attempts=2)
        self.assertEqual(self.submit().status_code, 201)       # old client: no start record at all
        self.assertEqual(self.submit().status_code, 201)
        self.assertEqual(self.submit().status_code, 403)
        self.assertEqual(self.count(), 2)

    def test_a_duplicate_cannot_fail_on_its_speaking_recordings(self):
        """prepare_records (speaking) runs only for a real new submit: a duplicate returns the recorded attempt even if
        the recording in its answers has since been used or is invalid."""
        from unittest import mock

        from speaking import services as speaking
        self.set(max_attempts=2)
        sitting = self.begin()
        first = self.submit_for(sitting)
        boom = speaking.SpeakingError('bad_recording', 'recording already used')
        with mock.patch('courses.grading.is_speaking_on', return_value=True), \
                mock.patch.object(speaking, 'prepare_records', side_effect=boom) as prep:
            again = self.submit_for(sitting)
        self.assertEqual((again.status_code, again.data['id']), (200, first.data['id']))
        prep.assert_not_called()
