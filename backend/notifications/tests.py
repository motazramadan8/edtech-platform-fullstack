from django.test import TestCase

from core.testing import BaseAPITest, Factory
from notifications.models import Notification
from notifications.services import notify


class NotificationApiTests(BaseAPITest):
    def setUp(self):
        super().setUp()
        self.student = Factory.school_student()
        self.other = Factory.school_student()
        self.client = self.auth(self.student)

    def make(self, user, n=1, source=''):
        with self.captureOnCommitCallbacks(execute=True):
            for i in range(n):
                notify(user.pk, Notification.KIND_EXAM_GRADED, f't{i}', source=source and f'{source}{i}')

    def test_list_unread_and_read(self):
        self.make(self.student, 3)
        self.make(self.other, 2)
        r = self.client.get('/api/notifications/')
        self.assertEqual((r.data['unread_count'], len(r.data['results'])), (3, 3))  # never another user's
        nid = r.data['results'][0]['id']
        self.assertTrue(self.client.post(f'/api/notifications/{nid}/read/').data['read'])
        self.assertEqual(self.client.get('/api/notifications/?unread=1').data['unread_count'], 2)
        self.assertEqual(self.client.post('/api/notifications/read-all/').data['marked'], 2)
        paged = self.client.get('/api/notifications/?page=1')
        self.assertEqual((paged.data['count'], paged.data['unread_count']), (3, 0))

    def test_cannot_touch_another_users_notification(self):
        self.make(self.other)
        nid = Notification.objects.get(user=self.other).pk
        self.assertEqual(self.client.post(f'/api/notifications/{nid}/read/').status_code, 404)
        self.assertIsNone(Notification.objects.get(pk=nid).read_at)
        self.assertIn(self.client_class().get('/api/notifications/').status_code, (401, 403))

    def test_source_is_idempotent(self):
        with self.captureOnCommitCallbacks(execute=True):
            notify(self.student.pk, Notification.KIND_EXAM_GRADED, 'x', source='attempt:1')
            notify(self.student.pk, Notification.KIND_EXAM_GRADED, 'x', source='attempt:1')
        self.assertEqual(Notification.objects.count(), 1)


class ProducerTests(BaseAPITest):
    def test_exam_graded_once_when_finalised(self):
        from courses.grading import apply_review
        from courses.models import AssessmentAttempt
        student = Factory.school_student()
        q = Factory.question('SHORT_ANSWER')
        exam = Factory.assessment([(q, 2)])
        attempt = AssessmentAttempt.objects.create(
            user=student, assessment=exam, score=0, total_scoreable=0, score_pct=0, grading_version=2,
            review_status=AssessmentAttempt.REVIEW_PENDING,
            answers=[{'id': q.pk, 'marks': '2', 'is_correct': None, 'type': 'SHORT_ANSWER'}])
        teacher = Factory.staff(superuser=True)
        with self.captureOnCommitCallbacks(execute=True):
            apply_review(attempt, teacher, {'answers': [{'question_id': q.pk, 'marks_awarded': 1}]})  # draft
        self.assertFalse(Notification.objects.exists())
        with self.captureOnCommitCallbacks(execute=True):
            apply_review(attempt, teacher, {'answers': [{'question_id': q.pk, 'marks_awarded': 2}],
                                            'finalize': True})
        with self.captureOnCommitCallbacks(execute=True):
            apply_review(attempt, teacher, {'answers': [{'question_id': q.pk, 'marks_awarded': 1}],
                                            'finalize': True})  # re-grade: no second notification
        n = Notification.objects.get()
        self.assertEqual((n.user_id, n.kind, n.link), (student.pk, 'exam_graded', f'/results/{attempt.pk}'))

    def test_note_text_is_never_copied_and_hiding_or_deleting_withdraws_it(self):
        from students.models import StudentNote
        student = Factory.school_student()
        teacher = Factory.staff(superuser=True)
        api = self.auth(teacher)
        with self.captureOnCommitCallbacks(execute=True):
            r = api.post('/api/dashboard/student-notes/', {'student': student.pk, 'body': 'سري جدا: مشكلة عائلية',
                                                           'visible_to_family': True}, format='json')
        self.assertEqual(r.status_code, 201, r.data)
        n = Notification.objects.get(user=student)
        self.assertNotIn('سري', n.title + n.body)
        note_id = r.data['id']
        with self.captureOnCommitCallbacks(execute=True):
            api.patch(f'/api/dashboard/student-notes/{note_id}/', {'visible_to_family': False}, format='json')
        self.assertFalse(Notification.objects.filter(user=student).exists())
        with self.captureOnCommitCallbacks(execute=True):
            api.patch(f'/api/dashboard/student-notes/{note_id}/', {'visible_to_family': True}, format='json')
        self.assertEqual(Notification.objects.filter(user=student).count(), 1)
        with self.captureOnCommitCallbacks(execute=True):
            api.delete(f'/api/dashboard/student-notes/{note_id}/')
        self.assertFalse(Notification.objects.filter(user=student).exists())
        self.assertFalse(StudentNote.objects.filter(pk=note_id).exists())

    def test_note_kind_hidden_while_the_module_is_off(self):
        from unittest import mock
        student = Factory.school_student()
        with self.captureOnCommitCallbacks(execute=True):
            notify(student.pk, Notification.KIND_NOTE_SHARED, 'n', source='note:1')
            notify(student.pk, Notification.KIND_EXAM_GRADED, 'e', source='attempt:1')
        api = self.auth(student)
        with mock.patch('notifications.views.enabled_features', return_value=frozenset()):
            r = api.get('/api/notifications/')
            self.assertEqual(([x['kind'] for x in r.data['results']], r.data['unread_count']), (['exam_graded'], 1))
            nid = Notification.objects.get(kind='note_shared').pk
            self.assertEqual(api.post(f'/api/notifications/{nid}/read/').status_code, 404)

    def test_a_failing_notification_never_breaks_the_producer(self):
        from unittest import mock
        with mock.patch('notifications.models.Notification.objects.create', side_effect=RuntimeError('db')):
            with self.assertLogs('notifications.services', level='ERROR'):
                with self.captureOnCommitCallbacks(execute=True):
                    notify(Factory.school_student().pk, Notification.KIND_NOTE_SHARED, 'x')
