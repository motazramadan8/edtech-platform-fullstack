"""Staff side (failing-first for permissions): whoever may edit the lecture manages its chapters and checkpoints
(no new role), the studio upload goes through the storage interface, the preview token is staff-only, teacher
results need the exam-results permission, and every endpoint is 404 while its flag is off."""
from unittest import mock

from django.core.files.uploadedfile import SimpleUploadedFile
from django.db.models import ProtectedError

from core.testing import BaseAPITest, Factory
from courses import hls
from courses.hls_views import PREVIEW_COURSE_ID
from courses.models import Lecture
from media_access.video_storage import DjangoVideoStorage, video_storage

from .models import CheckpointAttempt, LectureChapter, LectureCheckpoint
from .testing import ALL, features

MP4 = b'\x00\x00\x00\x18ftypmp42' + b'\x00' * 64


class _Studio(BaseAPITest):
    def setUp(self):
        super().setUp()
        self.owner = Factory.staff(roles=('Teacher',))
        self.other_teacher = Factory.staff(roles=('Teacher',))
        self.manager = Factory.staff(roles=('Content Manager',))
        self.sales = Factory.staff(roles=('Sales',))
        self.student = Factory.school_student()
        self.lecture = Factory.lecture(duration_seconds=600, created_by=self.owner)
        self.q = Factory.question('MCQ', correct=(0,))
        self.url = f'/api/dashboard/studio/lectures/{self.lecture.pk}'

    def as_(self, user):
        self.client.force_authenticate(user)
        return self.client

    def writes(self):
        """(method, url, body) for every write endpoint on self.lecture."""
        return [
            ('patch', f'{self.url}/', {'title': 'Renamed'}),
            ('post', f'{self.url}/upload/', {'filename': 'a.mp4', 'size': 10}),
            ('put', f'{self.url}/chapters/', {'chapters': [{'title': 'Intro', 'start_seconds': 0}]}),
            ('post', f'{self.url}/checkpoints/', {'at_seconds': 30, 'question': self.q.pk, 'on_wrong': 'retry'}),
        ]


@features(*ALL)
class StudioPermissionTests(_Studio):
    def test_owner_teacher_may_edit(self):
        for method, url, body in self.writes():
            with self.subTest(url):
                r = getattr(self.as_(self.owner), method)(url, body, format='json')
                self.assertIn(r.status_code, (200, 201), r.content)

    def test_content_manager_may_edit_anyones_lecture(self):
        for method, url, body in self.writes():
            with self.subTest(url):
                self.assertIn(getattr(self.as_(self.manager), method)(url, body, format='json').status_code, (200, 201))

    def test_other_teacher_may_view_but_not_edit(self):
        self.assertEqual(self.as_(self.other_teacher).get(f'{self.url}/').status_code, 200)
        for method, url, body in self.writes():
            with self.subTest(url):
                self.assertEqual(getattr(self.as_(self.other_teacher), method)(url, body, format='json').status_code, 403)
        self.assertFalse(LectureChapter.objects.exists())
        self.assertFalse(LectureCheckpoint.objects.exists())

    def test_staff_without_lecture_permissions(self):
        self.assertEqual(self.as_(self.sales).get(f'{self.url}/').status_code, 403)
        for method, url, body in self.writes():
            with self.subTest(url):
                self.assertEqual(getattr(self.as_(self.sales), method)(url, body, format='json').status_code, 403)

    def test_student_and_anonymous(self):
        for user in (self.student, None):
            self.as_(user)
            self.assertIn(self.client.get(f'{self.url}/').status_code, (401, 403))
            for method, url, body in self.writes():
                with self.subTest(url, user=user and user.pk):
                    self.assertIn(getattr(self.client, method)(url, body, format='json').status_code, (401, 403))

    def test_edit_checkpoint_of_someone_elses_lecture(self):
        cp = LectureCheckpoint.objects.create(lecture=self.lecture, at_seconds=10, question=self.q)
        r = self.as_(self.other_teacher).patch(f'{self.url}/checkpoints/{cp.pk}/', {'at_seconds': 20}, format='json')
        self.assertEqual(r.status_code, 403)
        self.assertEqual(self.as_(self.other_teacher).delete(f'{self.url}/checkpoints/{cp.pk}/').status_code, 403)
        self.assertTrue(LectureCheckpoint.objects.filter(pk=cp.pk, at_seconds=10, is_active=True).exists())

    def test_create_draft_needs_add_lecture(self):
        r = self.as_(self.owner).post('/api/dashboard/studio/lectures/', {'title': 'New'}, format='json')
        self.assertEqual(r.status_code, 201)
        self.assertEqual(Lecture.objects.get(pk=r.json()['id']).created_by, self.owner)
        self.assertEqual(self.as_(self.sales).post('/api/dashboard/studio/lectures/', {'title': 'x'}, format='json').status_code, 403)

    def test_teacher_results_need_exam_results_permission(self):
        url = f'/api/dashboard/interactive/students/{self.student.pk}/results/'
        self.assertEqual(self.as_(self.owner).get(url).status_code, 200)        # Teacher has view_assessmentattempt
        self.assertEqual(self.as_(self.sales).get(url).status_code, 403)
        self.assertEqual(self.as_(self.student).get(url).status_code, 403)
        lurl = f'/api/dashboard/interactive/lectures/{self.lecture.pk}/results/'
        self.assertEqual(self.as_(self.manager).get(lurl).status_code, 200)
        self.assertEqual(self.as_(self.sales).get(lurl).status_code, 403)


class StudioFlagsOffTests(_Studio):
    def test_every_staff_endpoint_404_while_off(self):
        superuser = Factory.staff(superuser=True)
        urls = [('get', f'{self.url}/'), ('get', f'{self.url}/status/'), ('get', f'{self.url}/chapters/'),
                ('get', f'{self.url}/checkpoints/'), ('post', '/api/dashboard/studio/lectures/'),
                ('get', f'/api/dashboard/interactive/students/{self.student.pk}/results/'),
                ('get', f'/api/dashboard/interactive/lectures/{self.lecture.pk}/results/')]
        for method, url in urls + [(m, u) for m, u, _ in self.writes()]:
            for user in (superuser, self.owner, None):
                with self.subTest(url, user=user and user.pk):
                    self.assertEqual(getattr(self.as_(user), method)(url, {}, format='json').status_code, 404)

    def test_my_results_404_while_off(self):
        self.assertEqual(self.as_(self.student).get('/api/interactive/me/results/').status_code, 404)

    def test_studio_flag_alone_does_not_open_chapters_or_checkpoints(self):
        with features('lecture_studio'):
            self.assertEqual(self.as_(self.owner).get(f'{self.url}/').status_code, 200)
            self.assertEqual(self.as_(self.owner).get(f'{self.url}/chapters/').status_code, 404)
            self.assertEqual(self.as_(self.owner).get(f'{self.url}/checkpoints/').status_code, 404)


@features(*ALL)
class ChapterAndCheckpointRuleTests(_Studio):
    def put(self, chapters):
        return self.as_(self.owner).put(f'{self.url}/chapters/', {'chapters': chapters}, format='json')

    def test_valid_chapters_replace_all(self):
        self.assertEqual(self.put([{'title': 'B', 'start_seconds': 100}, {'title': 'A', 'start_seconds': 0}]).status_code, 200)
        self.assertEqual(self.put([{'title': 'Only', 'start_seconds': 0}]).json(), [
            {'id': LectureChapter.objects.get().id, 'title': 'Only', 'start_seconds': 0}])

    def test_invalid_chapter_sets_change_nothing(self):
        self.put([{'title': 'Keep', 'start_seconds': 0}])
        bad_sets = [
            [{'title': 'A', 'start_seconds': 10}],                                         # not at 0
            [{'title': 'A', 'start_seconds': 0}, {'title': 'B', 'start_seconds': 3}],      # < 5 s
            [{'title': 'A', 'start_seconds': 0}, {'title': 'B', 'start_seconds': 0}],      # duplicate
            [{'title': 'A', 'start_seconds': 0}, {'title': 'B', 'start_seconds': 600}],    # past the end
            [{'title': 'A', 'start_seconds': 0}, {'title': 'B', 'start_seconds': 598}],    # last < 5 s
            [{'title': '', 'start_seconds': 0}],
            [{'title': 'A', 'start_seconds': '0'}],
            [{'title': 'x' * 121, 'start_seconds': 0}],
        ]
        for chapters in bad_sets:
            with self.subTest(chapters):
                self.assertEqual(self.put(chapters).status_code, 400)
        self.assertEqual(list(LectureChapter.objects.values_list('title', flat=True)), ['Keep'])

    def test_unknown_duration(self):
        Lecture.objects.filter(pk=self.lecture.pk).update(duration_seconds=None)
        self.assertEqual(self.put([{'title': 'A', 'start_seconds': 0}]).status_code, 400)

    def test_checkpoint_rules(self):
        post = lambda **b: self.as_(self.owner).post(f'{self.url}/checkpoints/', b, format='json')
        self.assertEqual(post(at_seconds=30, question=self.q.pk, on_wrong='retry').status_code, 201)
        self.assertEqual(post(at_seconds=30, question=self.q.pk).status_code, 400)            # same second
        self.assertEqual(post(at_seconds=600, question=self.q.pk).status_code, 400)           # past the end
        self.assertEqual(post(at_seconds=40, question=self.q.pk, on_wrong='skip').status_code, 400)
        short = Factory.question('SHORT_ANSWER')
        self.assertEqual(post(at_seconds=50, question=short.pk, on_wrong='retry').status_code, 400)
        self.assertEqual(post(at_seconds=50, question=short.pk, on_wrong='continue').status_code, 201)

    def test_staff_payload_carries_answers(self):
        LectureCheckpoint.objects.create(lecture=self.lecture, at_seconds=10, question=self.q, feedback_correct='yes')
        cp = self.as_(self.owner).get(f'{self.url}/checkpoints/').json()[0]
        self.assertEqual([c['is_correct'] for c in cp['question']['choices']], [True, False, False])
        self.assertEqual(cp['feedback_correct'], 'yes')

    def test_answered_checkpoint_is_deactivated_not_deleted(self):
        cp = LectureCheckpoint.objects.create(lecture=self.lecture, at_seconds=10, question=self.q)
        CheckpointAttempt.objects.create(user=self.student, checkpoint=cp, attempt_number=1, is_correct=True)
        self.assertEqual(self.as_(self.owner).delete(f'{self.url}/checkpoints/{cp.pk}/').status_code, 204)
        cp.refresh_from_db()
        self.assertFalse(cp.is_active)
        self.assertEqual(CheckpointAttempt.objects.count(), 1)
        unanswered = LectureCheckpoint.objects.create(lecture=self.lecture, at_seconds=10, question=self.q)
        self.as_(self.owner).delete(f'{self.url}/checkpoints/{unanswered.pk}/')
        self.assertFalse(LectureCheckpoint.objects.filter(pk=unanswered.pk).exists())

    def test_no_data_loss_on_deletes(self):
        cp = LectureCheckpoint.objects.create(lecture=self.lecture, at_seconds=10, question=self.q)
        CheckpointAttempt.objects.create(user=self.student, checkpoint=cp, attempt_number=1, is_correct=True)
        for obj in (self.q, self.lecture, cp):
            with self.subTest(type(obj).__name__), self.assertRaises(ProtectedError):
                obj.delete()

    def test_external_duration_recorded_once(self):
        ext = Factory.lecture(created_by=self.owner)   # YouTube, duration unknown
        url = f'/api/dashboard/studio/lectures/{ext.pk}/duration/'
        self.assertEqual(self.as_(self.owner).post(url, {'duration_seconds': 321}, format='json').json()['duration_seconds'], 321)
        self.assertEqual(self.as_(self.owner).post(url, {'duration_seconds': 999}, format='json').json()['duration_seconds'], 321)
        self.assertEqual(self.as_(self.owner).post(url, {'duration_seconds': 0}, format='json').status_code, 400)
        self.assertEqual(Lecture.objects.get(pk=ext.pk).duration, 5)  # the minutes follow the real length (321 s)


@features(*ALL)
class UploadAndPreviewTests(_Studio):
    def test_ticket_is_proxy_and_points_at_the_upload_endpoint(self):
        ticket = self.as_(self.owner).post(f'{self.url}/upload/', {'filename': 'a.mp4', 'size': 10}, format='json').json()
        self.assertEqual(ticket['mode'], 'proxy')
        self.assertTrue(ticket['url'].endswith(f'/api/dashboard/studio/lectures/{self.lecture.pk}/upload/file/'))

    def test_upload_validates_stores_and_schedules_processing(self):
        with mock.patch('interactive.studio_views.schedule_video_metadata') as schedule:
            bad = SimpleUploadedFile('a.mp4', b'not a video at all', content_type='video/mp4')
            self.assertEqual(self.as_(self.owner).post(f'{self.url}/upload/file/', {'video_file': bad}).status_code, 400)
            schedule.assert_not_called()
            good = SimpleUploadedFile('lesson.mp4', MP4, content_type='video/mp4')
            r = self.as_(self.owner).post(f'{self.url}/upload/file/', {'video_file': good})
        self.assertEqual(r.status_code, 201, r.content)
        schedule.assert_called_once()
        self.lecture.refresh_from_db()
        self.assertEqual(self.lecture.video_source, 'UPLOAD')
        self.assertTrue(self.lecture.video_file.name.startswith('courses/lectures/'))   # same place as the Library form

    def test_upload_by_another_teacher_refused(self):
        f = SimpleUploadedFile('lesson.mp4', MP4, content_type='video/mp4')
        self.assertEqual(self.as_(self.other_teacher).post(f'{self.url}/upload/file/', {'video_file': f}).status_code, 403)

    def test_storage_interface_default_is_todays_storage(self):
        storage = video_storage()
        self.assertIsInstance(storage, DjangoVideoStorage)
        from django.core.files.storage import default_storage
        self.assertIs(storage.storage, default_storage)

    def _ready(self):
        Lecture.objects.filter(pk=self.lecture.pk).update(video_source='UPLOAD', hls_status='READY',
                                                          hls_dir='courses/hls/x/abc', hls_key='00' * 16)
        self.lecture.refresh_from_db()

    def test_preview_token_is_for_staff_only(self):
        from courses.hls_views import _resolve
        from django.http import Http404
        self._ready()
        staff_token = hls.make_token(self.lecture, self.owner, PREVIEW_COURSE_ID)
        self.assertEqual(_resolve(staff_token, check_access=True), self.lecture)
        for user in (self.student, self.sales):
            with self.subTest(user=user.pk), self.assertRaises(Http404):
                _resolve(hls.make_token(self.lecture, user, PREVIEW_COURSE_ID), check_access=True)

    def test_preview_token_dead_when_studio_off(self):
        from courses.hls_views import _resolve
        from django.http import Http404
        self._ready()
        token = hls.make_token(self.lecture, self.owner, PREVIEW_COURSE_ID)
        with features('interactive_questions'), self.assertRaises(Http404):
            _resolve(token, check_access=True)

    def test_studio_payload_gives_a_preview_url(self):
        self._ready()
        data = self.as_(self.owner).get(f'{self.url}/').json()
        self.assertEqual(data['preview']['kind'], 'hls')
        self.assertIn('/api/courses/hls/', data['preview']['src'])
        self.assertTrue(data['can_edit'])


@features(*ALL)
class ResultsTests(_Studio):
    def test_an_old_speaking_question_nobody_answered_is_not_listed(self):
        speaking = Factory.question('SPEAKING')
        LectureCheckpoint.objects.create(lecture=self.lecture, at_seconds=10, question=self.q)
        old = LectureCheckpoint.objects.create(lecture=self.lecture, at_seconds=20, question=speaking)
        url = f'/api/dashboard/interactive/lectures/{self.lecture.pk}/results/'
        listed = lambda: [r['at_seconds'] for r in self.as_(self.owner).get(url).json()]   # noqa: E731
        self.assertEqual(listed(), [10])
        CheckpointAttempt.objects.create(user=self.student, checkpoint=old, attempt_number=1, is_correct=None,
                                         question_snapshot={'type': 'SPEAKING', 'text': 'x', 'choices': []})
        self.assertEqual(listed(), [10, 20])   # an answer that exists stays visible

    def test_my_results_have_verdicts_but_no_answers(self):
        cp = LectureCheckpoint.objects.create(lecture=self.lecture, at_seconds=10, question=self.q, on_wrong='retry')
        CheckpointAttempt.objects.create(user=self.student, checkpoint=cp, attempt_number=1, is_correct=False,
                                         selected_choice_ids=[1], question_snapshot={'text': 'Q?', 'type': 'MCQ',
                                                                                     'correct_ids': [99], 'choices': []})
        CheckpointAttempt.objects.create(user=self.student, checkpoint=cp, attempt_number=2, is_correct=True)
        data = self.as_(self.student).get('/api/interactive/me/results/').json()
        self.assertEqual(data['summary'], {'checkpoints': 1, 'completed': 1, 'first_try_correct': 0, 'attempts': 2,
                                           'pending_review': 0})
        body = str(data)
        self.assertNotIn('correct_ids', body)
        self.assertNotIn('selected_choice_ids', body)
        staff = self.as_(self.owner).get(f'/api/dashboard/interactive/students/{self.student.pk}/results/').json()
        self.assertEqual(staff['lectures'][0]['items'][0]['attempts'][0]['selected_choice_ids'], [1])


@features(*ALL)
class LibraryDeleteTests(_Studio):
    """Q12: a lecture (or bank question) used by in-video questions: deleting it never loses an answer."""

    def test_lecture_with_unanswered_questions_can_be_deleted(self):
        LectureChapter.objects.create(lecture=self.lecture, title='A', start_seconds=0)
        LectureCheckpoint.objects.create(lecture=self.lecture, at_seconds=10, question=self.q)
        r = self.as_(self.manager).delete(f'/api/dashboard/library/lectures/{self.lecture.pk}/')
        self.assertEqual(r.status_code, 204)
        self.assertFalse(LectureCheckpoint.objects.exists())

    def test_lecture_with_answers_is_refused_with_409(self):
        cp = LectureCheckpoint.objects.create(lecture=self.lecture, at_seconds=10, question=self.q)
        CheckpointAttempt.objects.create(user=self.student, checkpoint=cp, attempt_number=1, is_correct=True)
        r = self.as_(self.manager).delete(f'/api/dashboard/library/lectures/{self.lecture.pk}/')
        self.assertEqual(r.status_code, 409)
        self.assertEqual(CheckpointAttempt.objects.count(), 1)

    def test_bank_question_used_in_a_video_is_refused_with_409(self):
        LectureCheckpoint.objects.create(lecture=self.lecture, at_seconds=10, question=self.q)
        r = self.as_(self.manager).delete(f'/api/dashboard/library/questions/{self.q.pk}/')
        self.assertEqual(r.status_code, 409)
        self.assertTrue(type(self.q).objects.filter(pk=self.q.pk).exists())


@features(*ALL)
class PublishTests(_Studio):
    """POST <lecture>/publish/ {published}: the lecture's existing is_active, with the other studio writes' rule."""

    def publish(self, user, published):
        return self.as_(user).post(f'{self.url}/publish/', {'published': published}, format='json')

    def test_owner_and_content_manager_may_publish_and_hide(self):
        for user in (self.owner, self.manager):
            with self.subTest(user=user.pk):
                r = self.publish(user, False)
                self.assertEqual(r.status_code, 200, r.content)
                self.assertFalse(r.json()['published'])
                self.lecture.refresh_from_db()
                self.assertFalse(self.lecture.is_active)
                r = self.publish(user, True)
                self.assertEqual(r.status_code, 200, r.content)
                self.assertTrue(r.json()['published'])
                self.lecture.refresh_from_db()
                self.assertTrue(self.lecture.is_active)

    def test_denied_users_change_nothing(self):
        for user in (self.other_teacher, self.sales):
            with self.subTest(user=user.pk):
                self.assertEqual(self.publish(user, False).status_code, 403)
        for user in (self.student, None):
            with self.subTest(user=user and user.pk):
                self.assertIn(self.publish(user, False).status_code, (401, 403))
        self.lecture.refresh_from_db()
        self.assertTrue(self.lecture.is_active)

    def test_only_a_boolean(self):
        for body in ({}, {'published': 'yes'}, {'published': 1}, {'published': None}):
            with self.subTest(body=body):
                r = self.as_(self.owner).post(f'{self.url}/publish/', body, format='json')
                self.assertEqual(r.status_code, 400)
        self.lecture.refresh_from_db()
        self.assertTrue(self.lecture.is_active)

    def test_payload_carries_the_state(self):
        self.assertTrue(self.as_(self.owner).get(f'{self.url}/').json()['published'])

    def test_hidden_lecture_leaves_the_students_course(self):
        from courses.tree import reachable
        course = Factory.course()
        Factory.place(self.lecture, course=course)
        self.assertIn(self.lecture.pk, reachable(course).ids('lecture'))
        self.publish(self.owner, False)
        self.assertNotIn(self.lecture.pk, reachable(course).ids('lecture'))
        self.publish(self.owner, True)
        self.assertIn(self.lecture.pk, reachable(course).ids('lecture'))


@features(*ALL)
class CreateVisibilityTests(_Studio):
    """POST studio/lectures/ with the optional is_active: absent keeps today's default (shown), so the current
    studio and any other caller are unchanged; false (the redesigned studio) starts the lecture hidden."""
    URL = '/api/dashboard/studio/lectures/'

    def create(self, body, user=None):
        return self.as_(user or self.owner).post(self.URL, body, format='json')

    def test_without_is_active_the_default_is_unchanged(self):
        for body in ({'title': 'Plain'}, {'title': 'With text', 'description': 'd'}):
            with self.subTest(body=body):
                r = self.create(body)
                self.assertEqual(r.status_code, 201, r.content)
                self.assertTrue(r.json()['published'])
                self.assertTrue(Lecture.objects.get(pk=r.json()['id']).is_active)

    def test_form_encoded_create_is_unchanged(self):
        r = self.as_(self.owner).post(self.URL, {'title': 'Form'})
        self.assertEqual(r.status_code, 201, r.content)
        self.assertTrue(Lecture.objects.get(pk=r.json()['id']).is_active)

    def test_false_starts_hidden_and_publish_shows_it(self):
        r = self.create({'title': 'Hidden', 'is_active': False})
        self.assertEqual(r.status_code, 201, r.content)
        self.assertFalse(r.json()['published'])
        lecture = Lecture.objects.get(pk=r.json()['id'])
        self.assertFalse(lecture.is_active)
        r = self.as_(self.owner).post(f'/api/dashboard/studio/lectures/{lecture.pk}/publish/', {'published': True}, format='json')
        self.assertEqual(r.status_code, 200, r.content)
        lecture.refresh_from_db()
        self.assertTrue(lecture.is_active)

    def test_true_is_shown(self):
        r = self.create({'title': 'Shown', 'is_active': True})
        self.assertEqual(r.status_code, 201, r.content)
        self.assertTrue(Lecture.objects.get(pk=r.json()['id']).is_active)

    def test_only_a_boolean(self):
        before = Lecture.objects.count()
        for value in ('false', 0, 1, None, 'no'):
            with self.subTest(value=value):
                self.assertEqual(self.create({'title': 'Bad', 'is_active': value}).status_code, 400)
        self.assertEqual(Lecture.objects.count(), before)

    def test_permission_is_unchanged(self):
        before = Lecture.objects.count()
        self.assertEqual(self.create({'title': 'x', 'is_active': False}, user=self.sales).status_code, 403)
        self.assertEqual(Lecture.objects.count(), before)


class PublishFlagOffTests(_Studio):
    def test_404_while_the_studio_is_off(self):
        with features('interactive_questions', 'lecture_chapters'):
            r = self.as_(self.manager).post(f'{self.url}/publish/', {'published': False}, format='json')
            self.assertEqual(r.status_code, 404)
        self.lecture.refresh_from_db()
        self.assertTrue(self.lecture.is_active)
