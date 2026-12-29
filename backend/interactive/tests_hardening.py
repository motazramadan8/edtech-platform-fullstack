"""PR #41 review NOTEs 1–9 (docs/design/interactive-lectures.md, "Review notes"), each with its rule."""
from unittest import mock

from django.contrib.auth.models import Group, Permission
from django.db import DatabaseError

from core.testing import BaseAPITest, Factory
from courses.models import AssessmentQuestion, ContentPlacement, Lecture, Question
from payments.models import Enrollment

from .models import CheckpointAttempt, LectureChapter, LectureCheckpoint
from .testing import ALL, features


class _Base(BaseAPITest):
    def setUp(self):
        super().setUp()
        self.owner = Factory.staff(roles=('Teacher',))
        self.manager = Factory.staff(roles=('Content Manager',))
        self.superuser = Factory.staff(superuser=True)
        self.student = Factory.school_student()
        self.course = Factory.course(price='0')
        Enrollment.objects.create(user=self.student, course=self.course)
        self.lecture = Factory.lecture(duration_seconds=600, created_by=self.owner)
        self.placement = Factory.place(self.lecture, course=self.course)
        self.q = Factory.question('MCQ', correct=(0,))
        self.url = f'/api/dashboard/studio/lectures/{self.lecture.pk}'
        self.student_url = f'/api/courses/{self.course.pk}/lectures/{self.lecture.pk}'

    def as_(self, user):
        self.client.force_authenticate(user)
        return self.client

    def checkpoint(self, at=30, question=None, on_wrong='continue', **kw):
        return LectureCheckpoint.objects.create(lecture=self.lecture, at_seconds=at, question=question or self.q,
                                                on_wrong=on_wrong, **kw)

    def answered(self, cp, is_correct=False):
        return CheckpointAttempt.objects.create(user=self.student, checkpoint=cp, attempt_number=1,
                                                is_correct=is_correct)


# ── NOTE 1 / NOTE 2: legacy deletes are all-or-nothing ───────────────────────
@features(*ALL, 'exams')   # the legacy dashboard/questions/ endpoint is the assessment editor's, gated by exams
class LegacyDeleteTests(_Base):
    def test_note1_answered_lecture_keeps_its_placement(self):
        self.answered(self.checkpoint())
        r = self.as_(self.manager).delete(f'/api/dashboard/lectures/{self.lecture.pk}/')
        self.assertEqual(r.status_code, 409)
        self.assertTrue(Lecture.objects.filter(pk=self.lecture.pk).exists())
        self.assertTrue(ContentPlacement.objects.filter(pk=self.placement.pk).exists())   # still in the course
        self.assertEqual(CheckpointAttempt.objects.count(), 1)

    def test_note1_failure_midway_deletes_nothing(self):
        LectureChapter.objects.create(lecture=self.lecture, title='Intro', start_seconds=0)
        self.client.raise_request_exception = False
        with mock.patch.object(Lecture, 'delete', side_effect=DatabaseError('disk full')):
            r = self.as_(self.manager).delete(f'/api/dashboard/lectures/{self.lecture.pk}/')
        self.assertEqual(r.status_code, 500)
        self.assertTrue(ContentPlacement.objects.filter(pk=self.placement.pk).exists())   # rolled back
        self.assertTrue(Lecture.objects.filter(pk=self.lecture.pk).exists())
        self.assertEqual(LectureChapter.objects.count(), 1)

    def test_note1_unused_lecture_still_deletes(self):
        r = self.as_(self.manager).delete(f'/api/dashboard/lectures/{self.lecture.pk}/')
        self.assertEqual(r.status_code, 204)
        self.assertFalse(Lecture.objects.filter(pk=self.lecture.pk).exists())

    def test_note2_legacy_question_delete_in_a_video_is_409_not_500(self):
        self.checkpoint()
        quiz = Factory.assessment(())
        link = AssessmentQuestion.objects.create(assessment=quiz, question=self.q, order=0, marks=1)  # older data
        r = self.as_(self.manager).delete(f'/api/dashboard/questions/{self.q.pk}/')
        self.assertEqual(r.status_code, 409)
        self.assertTrue(Question.objects.filter(pk=self.q.pk).exists())
        self.assertTrue(AssessmentQuestion.objects.filter(pk=link.pk).exists())          # nothing half-deleted


# ── NOTE 3: an exam question is never an in-video question ───────────────────
@features(*ALL, 'exams')   # adding a question to an assessment is an exam route
class ExamQuestionTests(_Base):
    def post(self, **body):
        return self.as_(self.owner).post(f'{self.url}/checkpoints/', body, format='json')

    def test_create_with_exam_question_refused(self):
        exam_q = Factory.question('MCQ', correct=(1,))
        Factory.assessment([(exam_q, 1)])
        r = self.post(at_seconds=30, question=exam_q.pk)
        self.assertEqual(r.status_code, 400)
        self.assertEqual(r.json()['code'], 'question_in_assessment')
        self.assertFalse(LectureCheckpoint.objects.exists())

    def test_legacy_direct_assessment_link_counts(self):
        legacy = Factory.question('MCQ')
        Question.objects.filter(pk=legacy.pk).update(assessment=Factory.assessment(()))
        self.assertEqual(self.post(at_seconds=30, question=legacy.pk).status_code, 400)

    def test_update_to_exam_question_refused(self):
        cp = self.checkpoint()
        exam_q = Factory.question('MCQ')
        Factory.assessment([(exam_q, 1)])
        r = self.as_(self.owner).patch(f'{self.url}/checkpoints/{cp.pk}/', {'question': exam_q.pk}, format='json')
        self.assertEqual(r.status_code, 400)
        cp.refresh_from_db()
        self.assertEqual(cp.question_id, self.q.pk)

    def test_question_in_a_video_cannot_join_an_exam(self):
        self.checkpoint()
        quiz = Factory.assessment(())
        r = self.as_(self.manager).post(f'/api/dashboard/library/assessments/{quiz.pk}/questions/',
                                        {'question': self.q.pk}, format='json')
        self.assertEqual(r.status_code, 400)
        self.assertFalse(AssessmentQuestion.objects.filter(question=self.q).exists())

    def test_bank_question_still_allowed(self):
        self.assertEqual(self.post(at_seconds=30, question=self.q.pk).status_code, 201)


# ── A SPEAKING question has no recorder inside a video ────────────────────────
@features(*ALL, 'exams', 'ai_speaking')
class SpeakingQuestionTests(_Base):
    def setUp(self):
        super().setUp()
        self.sp = Factory.question('SHORT_ANSWER')
        Question.objects.filter(pk=self.sp.pk).update(question_type='SPEAKING')
        self.sp.refresh_from_db()

    def test_it_cannot_be_put_into_a_video(self):
        r = self.as_(self.owner).post(f'{self.url}/checkpoints/', {'at_seconds': 30, 'question': self.sp.pk}, format='json')
        self.assertEqual((r.status_code, r.json()['code']), (400, 'speaking_in_video'))
        cp = self.checkpoint()
        r = self.as_(self.owner).patch(f'{self.url}/checkpoints/{cp.pk}/', {'question': self.sp.pk}, format='json')
        self.assertEqual(r.status_code, 400)

    def test_one_that_is_already_there_never_holds_the_student(self):
        cp, other = self.checkpoint(at=30, question=self.sp), self.checkpoint(at=60)
        r = self.as_(self.student).get(f'{self.student_url}/checkpoints/')
        self.assertEqual([c['id'] for c in r.json()], [other.pk])
        r = self.client.post(f'{self.student_url}/checkpoints/{cp.pk}/answer/', {'text_answer': 'x'}, format='json')
        self.assertEqual(r.status_code, 400)
        self.assertFalse(CheckpointAttempt.objects.exists())
        self.assertEqual(self.as_(self.owner).delete(f'{self.url}/checkpoints/{cp.pk}/').status_code, 204)

    def test_a_question_in_a_video_cannot_become_one(self):
        self.checkpoint()
        r = self.as_(self.superuser).patch(f'/api/dashboard/library/questions/{self.q.pk}/', {
            'question_type': 'SPEAKING', 'speaking': {'reference_text': 'Hello', 'language': 'en-US', 'max_recording_seconds': 30,
            'max_attempts': 3, 'criteria_points': {'accuracy': '5'}}}, format='json')
        self.assertEqual((r.status_code, list(r.json())), (400, ['question_type']))
        self.q.refresh_from_db()
        self.assertEqual(self.q.question_type, 'MCQ')

    def test_the_picker_can_leave_a_type_out(self):
        ids = lambda q: {x['id'] for x in self.as_(self.superuser).get(f'/api/dashboard/library/questions/{q}').json()['results']}
        self.assertEqual(ids(''), {self.q.pk, self.sp.pk})
        self.assertEqual(ids('?exclude_type=SPEAKING'), {self.q.pk})


# ── NOTE 4: once answered, the wrong-answer rule is locked ───────────────────
@features(*ALL)
class OnWrongLockTests(_Base):
    def patch(self, cp, **body):
        return self.as_(self.owner).patch(f'{self.url}/checkpoints/{cp.pk}/', body, format='json')

    def test_change_refused_once_answered(self):
        cp = self.checkpoint(on_wrong='continue')
        self.answered(cp)
        r = self.patch(cp, on_wrong='retry')
        self.assertEqual(r.status_code, 400)
        self.assertEqual(r.json()['code'], 'answered_locked')
        self.assertIn('on_wrong', r.json())
        cp.refresh_from_db()
        self.assertEqual(cp.on_wrong, 'continue')

    def test_same_value_and_other_fields_still_editable_once_answered(self):
        cp = self.checkpoint(on_wrong='retry')
        self.answered(cp)
        self.assertEqual(self.patch(cp, on_wrong='retry', feedback_wrong='Look again').status_code, 200)
        cp.refresh_from_db()
        self.assertEqual(cp.feedback_wrong, 'Look again')

    def test_change_allowed_before_any_answer(self):
        cp = self.checkpoint(on_wrong='continue')
        self.assertEqual(self.patch(cp, on_wrong='retry').status_code, 200)

    def test_retry_question_edited_into_short_answer_is_not_asked_forever(self):
        cp = self.checkpoint(on_wrong='retry')
        Question.objects.filter(pk=self.q.pk).update(question_type='SHORT_ANSWER')
        answer = lambda: self.as_(self.student).post(f'{self.student_url}/checkpoints/{cp.pk}/answer/',
                                                      {'text_answer': 'I have never flown.'}, format='json')
        r = answer()
        self.assertEqual((r.status_code, r.json()['verdict'], r.json()['completed']), (200, 'pending_review', True))
        listed = self.as_(self.student).get(f'{self.student_url}/checkpoints/').json()
        self.assertTrue(listed[0]['completed'])
        self.assertEqual(answer().status_code, 409)


# ── NOTE 7: a replaced (shorter) video never skips a question ────────────────
@features(*ALL)
class ReplacedVideoTests(_Base):
    def setUp(self):
        super().setUp()
        self.inside = self.checkpoint(at=30)
        self.beyond = self.checkpoint(at=500, question=Factory.question('MCQ', correct=(2,)))
        LectureChapter.objects.create(lecture=self.lecture, title='Intro', start_seconds=0)
        LectureChapter.objects.create(lecture=self.lecture, title='Late', start_seconds=400)
        Lecture.objects.filter(pk=self.lecture.pk).update(duration_seconds=120)   # the new, shorter video

    def test_student_is_still_asked_before_the_end(self):
        data = self.as_(self.student).get(f'{self.student_url}/checkpoints/').json()
        self.assertEqual([c['at_seconds'] for c in data], [30, 119])
        self.assertFalse(any(c['completed'] for c in data))
        r = self.as_(self.student).post(f'{self.student_url}/checkpoints/{self.beyond.pk}/answer/',
                                        {'selected_choice_ids': [self.beyond.question.choices.get(order=2).pk]},
                                        format='json')
        self.assertEqual(r.json()['verdict'], 'correct')

    def test_never_leaks_the_answer_before_submission(self):
        body = str(self.as_(self.student).get(f'{self.student_url}/checkpoints/').json())
        for word in ('is_correct', 'correct_choice_ids', 'feedback'):
            self.assertNotIn(word, body)

    def test_studio_flags_what_is_past_the_end(self):
        data = self.as_(self.owner).get(f'{self.url}/').json()
        self.assertEqual(data['out_of_range'], {'chapters': 1, 'checkpoints': 1})
        cps = {c['id']: c['past_end'] for c in self.as_(self.owner).get(f'{self.url}/checkpoints/').json()}
        self.assertEqual(cps, {self.inside.pk: False, self.beyond.pk: True})

    def test_unknown_duration_while_processing_changes_nothing(self):
        Lecture.objects.filter(pk=self.lecture.pk).update(duration_seconds=None)
        data = self.as_(self.student).get(f'{self.student_url}/checkpoints/').json()
        self.assertEqual([c['at_seconds'] for c in data], [30, 500])
        self.assertEqual(self.as_(self.owner).get(f'{self.url}/').json()['out_of_range'],
                         {'chapters': 0, 'checkpoints': 0})

    def test_moving_it_back_inside_clears_the_flag(self):
        r = self.as_(self.owner).patch(f'{self.url}/checkpoints/{self.beyond.pk}/', {'at_seconds': 90}, format='json')
        self.assertEqual(r.status_code, 200)
        self.assertFalse(r.json()['past_end'])


# ── NOTE 8: every studio endpoint needs lecture_studio ───────────────────────
class StudioFlagTests(_Base):
    def studio_urls(self):
        cp = self.checkpoint()
        return [('get', f'{self.url}/'), ('get', f'{self.url}/status/'), ('get', f'{self.url}/chapters/'),
                ('put', f'{self.url}/chapters/'), ('get', f'{self.url}/checkpoints/'),
                ('post', f'{self.url}/checkpoints/'), ('patch', f'{self.url}/checkpoints/{cp.pk}/'),
                ('delete', f'{self.url}/checkpoints/{cp.pk}/'), ('post', f'{self.url}/upload/'),
                ('post', f'{self.url}/upload/file/'), ('post', f'{self.url}/duration/'),
                ('post', f'{self.url}/publish/'),
                ('post', '/api/dashboard/studio/lectures/'),
                ('get', f'/api/dashboard/interactive/lectures/{self.lecture.pk}/results/')]

    def test_404_without_lecture_studio_even_with_the_other_flags(self):
        with features('interactive_questions', 'lecture_chapters'):
            for method, url in self.studio_urls():
                with self.subTest(method=method, url=url):
                    self.assertEqual(getattr(self.as_(self.superuser), method)(url, {}, format='json').status_code,
                                     404)
            # the student side is not the studio: it follows its own flags
            self.assertEqual(self.as_(self.student).get(f'{self.student_url}/checkpoints/').status_code, 200)
            self.assertEqual(self.as_(self.student).get(f'{self.student_url}/chapters/').status_code, 200)

    def test_open_with_all_flags(self):
        with features(*ALL):
            for method, url in [('get', f'{self.url}/'), ('get', f'{self.url}/chapters/'),
                                ('get', f'{self.url}/checkpoints/'),
                                ('get', f'/api/dashboard/interactive/lectures/{self.lecture.pk}/results/')]:
                with self.subTest(url=url):
                    self.assertEqual(getattr(self.as_(self.superuser), method)(url).status_code, 200)


# ── NOTE 9: attaching a question needs view_question ─────────────────────────
@features(*ALL)
class ViewQuestionPermissionTests(_Base):
    def setUp(self):
        super().setUp()
        group = Group.objects.create(name='Lecture editors only')
        group.permissions.set(Permission.objects.filter(content_type__app_label='courses',
                                                        codename__in=['view_lecture', 'change_lecture']))
        self.editor = Factory.staff(roles=('Lecture editors only',))
        Lecture.objects.filter(pk=self.lecture.pk).update(created_by=self.editor)   # may edit this lecture

    def test_attach_refused_without_view_question(self):
        r = self.as_(self.editor).post(f'{self.url}/checkpoints/', {'at_seconds': 30, 'question': self.q.pk},
                                       format='json')
        self.assertEqual(r.status_code, 403)
        self.assertFalse(LectureCheckpoint.objects.exists())
        self.assertNotIn('is_correct', r.content.decode())

    def test_swap_refused_without_view_question(self):
        cp = self.checkpoint()
        other = Factory.question('MCQ')
        r = self.as_(self.editor).patch(f'{self.url}/checkpoints/{cp.pk}/', {'question': other.pk}, format='json')
        self.assertEqual(r.status_code, 403)
        cp.refresh_from_db()
        self.assertEqual(cp.question_id, self.q.pk)

    def test_other_edits_need_no_bank_access(self):
        cp = self.checkpoint()
        r = self.as_(self.editor).patch(f'{self.url}/checkpoints/{cp.pk}/', {'at_seconds': 45}, format='json')
        self.assertEqual(r.status_code, 200)

    def test_with_view_question_it_works(self):
        self.editor.groups.first().permissions.add(Permission.objects.get(content_type__app_label='courses',
                                                                          codename='view_question'))
        self.editor = type(self.editor).objects.get(pk=self.editor.pk)   # fresh permission cache
        r = self.as_(self.editor).post(f'{self.url}/checkpoints/', {'at_seconds': 30, 'question': self.q.pk},
                                       format='json')
        self.assertEqual(r.status_code, 201)


# ── NOTE 6 (server half): the upload ticket points at the API itself ─────────
@features(*ALL)
class UploadTicketTests(_Base):
    def test_ticket_url_is_a_path_on_the_api(self):
        ticket = self.as_(self.owner).post(f'{self.url}/upload/', {'filename': 'a.mp4', 'size': 10},
                                           format='json').json()
        self.assertEqual(ticket['url'], f'/api/dashboard/studio/lectures/{self.lecture.pk}/upload/file/')


# ── Review of PR #42, stale write: an edit never undoes a concurrent change ──
@features(*ALL)
class NoStaleWriteTests(_Base):
    def test_edit_does_not_reactivate_a_question_removed_meanwhile(self):
        cp = self.checkpoint()
        self.answered(cp)
        real = __import__('interactive.services', fromlist=['validate_checkpoint']).validate_checkpoint

        def removed_meanwhile(**kw):   # staff B removes (deactivates) it while staff A's edit is in flight
            LectureCheckpoint.objects.filter(pk=cp.pk).update(is_active=False, feedback_correct='B wrote this')
            return real(**kw)

        with mock.patch('interactive.services.validate_checkpoint', side_effect=removed_meanwhile):
            r = self.as_(self.owner).patch(f'{self.url}/checkpoints/{cp.pk}/', {'feedback_wrong': 'A wrote this'},
                                           format='json')
        self.assertEqual(r.status_code, 200)
        cp.refresh_from_db()
        self.assertFalse(cp.is_active)                          # still removed for students
        self.assertEqual(cp.feedback_correct, 'B wrote this')   # B's other change kept
        self.assertEqual(cp.feedback_wrong, 'A wrote this')     # A's own field saved

    def test_answer_uses_the_rule_stored_now(self):
        cp = self.checkpoint(on_wrong='continue')
        LectureCheckpoint.objects.filter(pk=cp.pk).update(on_wrong='retry')   # changed after the view loaded it
        from . import services
        stale = LectureCheckpoint.objects.get(pk=cp.pk)
        stale.on_wrong = 'continue'
        wrong = self.q.choices.get(order=1).pk
        body = services.submit_answer(user=self.student, course=self.course, checkpoint=stale,
                                      data={'selected_choice_ids': [wrong]})
        self.assertEqual(body['verdict'], 'wrong')
        self.assertFalse(body['completed'])                    # graded under the stored `retry`
        self.assertNotIn('correct_choice_ids', body)           # so the answer is not revealed
