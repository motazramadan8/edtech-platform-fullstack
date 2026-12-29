"""An event the app sends again (it never learned that the first request arrived) is stored and counted once."""
import uuid

from django.db import IntegrityError, transaction
from django.utils import timezone

from interactive.testing import features
from core.feature_flags import flags
from core.testing import BaseAPITest, Factory
from tracking.models import BehaviorEvent, BehaviorSession

URL = '/api/tracking/track/'


def event(kind='scroll', id_=None, **metadata):
    out = {'event_type': kind, 'page': '/x', 'metadata': metadata, 'timestamp': timezone.now().isoformat()}
    return {**out, 'event_id': id_} if id_ else out


@flags(behavior_tracking=True)
@features('student_tracking')
class EventIdTests(BaseAPITest):
    def setUp(self):
        super().setUp()
        self.student = Factory.school_student()

    def send(self, events, session='s1', user=None):
        self.client.force_authenticate(user or self.student)
        return self.client.post(URL, {'session_id': session, 'events': events}, format='json')

    def test_a_repeated_batch_is_stored_and_counted_once(self):
        batch = [event('page_view', uuid.uuid4().hex), event('idle_end', uuid.uuid4().hex, idle_duration=40),
                 event('scroll', uuid.uuid4().hex)]
        for _ in range(3):
            self.assertEqual(self.send(batch).status_code, 201)
        session = BehaviorSession.objects.get()
        self.assertEqual((BehaviorEvent.objects.count(), session.page_views, session.total_idle_seconds), (3, 1, 40))

    def test_a_batch_that_partly_arrived_before(self):
        first, second = event('page_view', uuid.uuid4().hex), event('page_view', uuid.uuid4().hex)
        self.send([first])
        self.send([first, second, second])
        self.assertEqual((BehaviorEvent.objects.count(), BehaviorSession.objects.get().page_views), (2, 2))

    def test_events_without_an_id_are_all_stored_as_before(self):
        same = event('page_view')
        self.send([same, same])
        self.send([same])
        self.assertEqual((BehaviorEvent.objects.count(), BehaviorSession.objects.get().page_views), (3, 3))

    def test_ids_belong_to_one_student(self):
        one = event('scroll', uuid.uuid4().hex)
        self.send([one])
        self.assertEqual(self.send([one], session='s2', user=Factory.school_student()).status_code, 201)
        self.assertEqual(BehaviorEvent.objects.count(), 2)

    def test_a_malformed_id_is_refused(self):
        self.assertEqual(self.send([event('scroll', 'not-an-id')]).status_code, 400)
        self.assertEqual(BehaviorEvent.objects.count(), 0)

    def test_the_database_refuses_a_duplicate_too(self):
        id_ = uuid.uuid4()
        self.send([event('scroll', id_.hex)])
        with self.assertRaises(IntegrityError), transaction.atomic():
            BehaviorEvent.objects.create(user=self.student, session_key='x', event_type='scroll', timestamp=timezone.now(), event_id=id_)
