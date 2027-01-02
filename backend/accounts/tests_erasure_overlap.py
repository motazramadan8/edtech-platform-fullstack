"""A write that overlaps an erasure (accounts.erasure.hold_account): either it is erased too, or nothing of it is written.

`InFlightTests` erase the account in the middle of a request, after it was let in: on any database. `OverlapTests` run both
at the same moment in two transactions, so they need a database with row locks (CI: PostgreSQL)."""
import threading
import time
from unittest import mock

from django.core.files.storage import default_storage
from django.db import connection, connections
from django.test import TransactionTestCase, skipUnlessDBFeature
from django.utils import timezone
from rest_framework.test import APIClient

from accounts import erasure
from accounts.erasure import AccountErased, delete_account
from accounts.models import AccountErasure, User
from accounts.tests_erasure import SECRET, ErasureFixture, holding
from core.feature_flags import flags
from core.testing import STRONG_PASSWORD, Factory, image_upload
from courses.models import AssessmentAttempt
from devices.models import StudentDevice
from interactive.models import CheckpointAttempt
from notifications.models import Notification
from payments.models import Cart, CartItem, Enrollment, Order, OrderItem, SaleEvent
from speaking import services as speaking
from speaking.models import SpeakingAttempt
from students.models import GeneralSecondaryStudent, StudentNote
from tracking.models import BehaviorEvent, BehaviorSession


def client_of(user):
    client = APIClient()
    client.force_authenticate(user)
    return client


def track(user):
    return client_of(user).post('/api/tracking/track/', {'session_id': 'overlap', 'events': [
        {'event_type': 'copy_text', 'page': '/results', 'metadata': {'selected': SECRET}, 'timestamp': timezone.now().isoformat()},
    ]}, format='json', HTTP_USER_AGENT=SECRET)


def send_proof(user, order):
    return client_of(user).post(f'/api/payments/orders/{order.pk}/proof/', {
        'proof': image_upload(f'{SECRET}.png'), 'payment_reference': SECRET, 'note': SECRET}, format='multipart')


def waiting_order(user, course):
    order = Order.objects.create(user=user, payment_method='INSTAPAY', total_amount='100', proof_status='SUBMITTED')
    OrderItem.objects.create(order=order, course=course, title='c', price='100')
    return order


@flags(behavior_tracking=True)
class InFlightTests(ErasureFixture):
    def setUp(self):
        super().setUp()
        self.user = self.student()
        self.staff = client_of(self.root)

    def erasing(self, target, name):
        """`target.name` erases the account before it does its work: the request was let in before, and goes on after."""
        real = getattr(target, name)

        def after_the_erasure(*args, **kw):
            if not User.objects.filter(pk=self.user.pk, erased_at__isnull=False).exists():
                self.erase(User.objects.get(pk=self.user.pk))
            return real(*args, **kw)
        return mock.patch.object(target, name, after_the_erasure)

    def assertNothingBack(self, response=None):
        if response is not None:
            self.assertEqual((response.status_code, response.data.get('code')), (409, 'account_erased'), response.data)
        self.user.refresh_from_db()
        self.assertIsNotNone(self.user.erased_at)
        self.assertEqual(holding(SECRET), [])

    def test_payment_proof(self):
        from media_access import validators
        order = waiting_order(self.user, self.course)
        with self.erasing(validators, 'validate_image_upload'), \
                mock.patch.object(type(default_storage._wrapped), '_save', side_effect=AssertionError('a file was stored')):
            self.assertNothingBack(send_proof(self.user, order))
        order.refresh_from_db()
        self.assertEqual((order.payment_proof.name or '', order.proof_uploaded_at), ('', None))

    def test_checkout(self):
        from payments.views import IsApprovedStudentOrStaff as Access
        cart = Cart.objects.create(user=self.user)
        CartItem.objects.create(cart=cart, course=self.course)
        real = Access.has_permission

        def let_in_then_erased(access, request, view):
            allowed = real(access, request, view)
            self.erase(User.objects.get(pk=self.user.pk))
            return allowed
        with mock.patch.object(Access, 'has_permission', let_in_then_erased):
            r = client_of(self.user).post('/api/payments/checkout/', {'payment_method': 'INSTAPAY'}, format='json')
        self.assertNothingBack(r)
        self.assertFalse(Order.objects.exists())

    def test_staff_edit_of_the_profile(self):
        from dashboard_api.serializers import DashStudentSerializer
        url = f'/api/dashboard/students/{self.user.student_profile.pk}/'
        with self.erasing(DashStudentSerializer, 'update'):
            self.assertNothingBack(self.staff.patch(url, {'school_name': SECRET, 'personal_phone': '01055555555'}, format='json'))
        self.assertFalse(GeneralSecondaryStudent.objects.exists())
        self.assertEqual(self.user.phone_number, f'erased-{AccountErasure.objects.get(user_ref=self.user.pk).number}')

    def test_tracking(self):
        from tracking.serializers import BehaviorEventBatchSerializer
        with self.erasing(BehaviorEventBatchSerializer, 'is_valid'):
            self.assertNothingBack(track(self.user))
        self.assertFalse(BehaviorSession.objects.exists() or BehaviorEvent.objects.exists())

    def test_a_signed_playlist_link_outlives_the_account(self):
        from django.test import RequestFactory
        from tracking.protection import flag_download_tool
        self.erase(self.user)
        flag_download_tool(self.user.pk, RequestFactory().get('/x', HTTP_USER_AGENT=SECRET), self.lecture.pk)
        self.assertNothingBack()
        self.assertFalse(BehaviorEvent.objects.exists())

    def record(self):
        link = mock.Mock(question_id=self.question.pk)
        link.question.speaking_config.max_recording_seconds, link.question.speaking_config.max_attempts = 60, 9
        return speaking.submit_recording(user=self.user, course=self.course, assessment=self.exam, link=link, upload=None,
                                         client=None, take_id='t9')

    def test_speaking_before_the_recording_is_stored(self):
        with mock.patch.object(speaking, 'check_wav', lambda upload: (b'voice', 3)), \
                mock.patch.object(speaking, 'send') as send, self.erasing(speaking, 'check_wav'), \
                self.assertRaises(AccountErased):
            self.record()
        self.assertFalse(send.called or SpeakingAttempt.objects.exists())

    def test_speaking_between_the_row_and_the_voice(self):
        """The row is the AI ledger's and stays; the voice is neither stored nor sent."""
        real = SpeakingAttempt.objects.create

        def made_then_erased(**kw):
            row = real(**kw)
            self.erase(User.objects.get(pk=self.user.pk))
            return row
        with mock.patch.object(speaking, 'check_wav', lambda upload: (b'voice', 3)), \
                mock.patch.object(speaking, 'send') as send, mock.patch.object(SpeakingAttempt.objects, 'create', made_then_erased), \
                self.assertRaises(AccountErased):
            self.record()
        sa = SpeakingAttempt.objects.get()
        self.assertEqual((sa.audio_path, sa.status, sa.error, send.called), ('', 'failed', 'account_erased', False))
        self.assertFalse(default_storage.exists(f'{speaking.AUDIO_DIR}/{sa.attempt_key}.wav'))

    def test_typed_exam_answer(self):
        from courses import grading
        essay = Factory.question('SHORT_ANSWER')
        exam = Factory.assessment([(essay, 1)])
        Factory.place(exam, course=self.course)
        Enrollment.objects.create(user=self.user, course=self.course)
        with self.erasing(grading, 'grade'):
            r = client_of(self.user).post(f'/api/courses/{self.course.pk}/assessments/{exam.pk}/submit/', {
                'answers': {str(essay.pk): {'text_answer': SECRET}}, 'duration_seconds': 3}, format='json')
        self.assertNothingBack(r)
        self.assertFalse(AssessmentAttempt.objects.exists())

    def test_typed_answer_inside_a_video(self):
        from interactive import services
        with self.erasing(services, 'parse_answer'), self.assertRaises(AccountErased):
            services.submit_answer(user=self.user, course=self.course, checkpoint=self.checkpoint, data={'text_answer': SECRET})
        self.assertFalse(CheckpointAttempt.objects.exists())

    def test_staff_note_new_and_changed(self):
        from dashboard_api.academic_views import StudentNoteSerializer
        with self.erasing(StudentNoteSerializer, 'validate_body'):
            r = self.staff.post('/api/dashboard/student-notes/', {'student': self.user.pk, 'body': SECRET}, format='json')
        self.assertEqual(holding(SECRET), [])
        self.assertEqual(r.status_code, 409, r.data)
        self.user = self.student()
        note = StudentNote.objects.create(student=self.user, author=self.root, body='x')
        with self.erasing(StudentNoteSerializer, 'validate_body'):
            self.assertNothingBack(self.staff.patch(f'/api/dashboard/student-notes/{note.pk}/', {'body': SECRET}, format='json'))
        self.assertFalse(StudentNote.objects.exists())

    def test_teachers_comment_on_an_exam(self):
        from dashboard_api import academic_views
        self.fill(self.user)
        attempt = AssessmentAttempt.objects.get()
        with self.erasing(academic_views, 'is_feature_enabled'):
            r = self.staff.post(f'/api/dashboard/exam-review/attempts/{attempt.pk}/grade/', {'feedback': SECRET, 'answers': []},
                                format='json')
        self.assertNothingBack(r)

    def test_notification_and_lock_exception(self):
        from dashboard_api import lock_views
        from notifications.services import notify
        with self.captureOnCommitCallbacks(execute=True), self.erasing(lock_views, 'parse_datetime'), flags(content_locks=True):
            notify(self.user.pk, 'exam_graded', SECRET)   # sent after the commit, and the account is erased before
            r = self.staff.post(f'/api/dashboard/course-locks/{self.rule.pk}/overrides/', {
                'user': self.user.pk, 'reason': SECRET, 'expires_at': '2099-01-01T00:00:00Z'}, format='json')
        self.assertNothingBack(r)
        self.assertFalse(Notification.objects.exists())

    def test_passwords_and_staff_decisions(self):
        """No way gives the account a password, or switches it on again."""
        from students import services
        profile = GeneralSecondaryStudent.objects.select_related('user').get(user=self.user)
        from django.contrib.auth import password_validation
        with self.erasing(password_validation, 'validate_password'):
            r = client_of(self.user).post('/api/auth/change-password/', {
                'current_password': STRONG_PASSWORD, 'new_password': 'an0ther-Strong', 'confirm_password': 'an0ther-Strong'},
                format='json')
        self.assertNothingBack(r)
        for call in (lambda: services.approve_student(profile, self.root), lambda: services.reject_student(profile),
                     lambda: services.suspend_student(profile, self.root, SECRET),
                     lambda: services.unsuspend_student(profile, self.root),
                     lambda: services.reset_student_password(profile.user, self.root, STRONG_PASSWORD)):
            with self.assertRaises(AccountErased):
                call()
        self.assertNothingBack()
        self.assertFalse(self.user.is_active or self.user.has_usable_password())

    def test_a_sign_in_or_refresh_stores_no_browser_id(self):
        from rest_framework_simplejwt.tokens import RefreshToken

        from accounts.serializers import CustomTokenObtainPairSerializer
        from devices import services as devices
        raw = str(CustomTokenObtainPairSerializer.get_token(self.user))
        self.erase(self.user)
        with mock.patch('devices.services.applies_to', return_value=True):
            with self.assertRaises(AccountErased):
                devices.sign_in(self.user, raw, {'device_id': 'a' * 32})
            self.assertEqual(devices.before_refresh(raw, {'device_id': 'a' * 32}), (raw, {}))
        self.assertIsNone(RefreshToken(raw, verify=False).get(devices.CLAIM))
        self.assertFalse(StudentDevice.objects.filter(user=self.user).exists())

    def test_a_django_admin_form_opened_before(self):
        """An admin form is saved whole: also one whose page was opened before the account was erased."""
        self.fill(self.user)
        order, session = Order.objects.get(), BehaviorSession.objects.get()
        phone, profile = self.user.phone_number, self.user.student_profile.pk
        self.client.force_login(self.root)
        from django.contrib.admin import ModelAdmin
        account = f'/admin/accounts/user/{self.user.pk}/change/'
        fields = self.client.get(account).context['adminform'].form.initial
        form = {'phone_number': phone, 'user_type': 'STUDENT', 'is_active': 'on',
                'student_type': fields.get('student_type') or ''}
        real = ModelAdmin.get_object

        def read_then_erased(admin, request, object_id, from_field=None):
            obj = real(admin, request, object_id, from_field)
            if User.objects.filter(pk=self.user.pk, erased_at=None).exists():
                self.erase(User.objects.get(pk=self.user.pk))
            return obj
        with mock.patch.object(ModelAdmin, 'get_object', read_then_erased):
            self.client.post(account, form)
        self.assertNothingBack()
        self.assertTrue(self.user.phone_number.startswith('erased-'))
        self.assertEqual(self.client.get(f'/admin/students/generalsecondarystudent/{profile}/change/').status_code, 302)
        r = self.client.post(f'/admin/payments/order/{order.pk}/change/', {
            'user': self.user.pk, 'status': order.status, 'payment_method': order.payment_method, 'payment_reference': SECRET,
            'proof_note': SECRET, 'proof_rejection_reason': SECRET, 'proof_status': order.proof_status,
            'items-TOTAL_FORMS': 0, 'items-INITIAL_FORMS': 0})
        self.assertEqual(r.status_code, 302)
        r = self.client.post(f'/admin/tracking/behaviorsession/{session.pk}/change/', {
            'user': self.user.pk, 'session_id': session.session_id, 'user_agent': SECRET, 'ip_address': '203.0.113.77',
            'total_idle_seconds': 0, 'page_views': 4})
        self.assertEqual(r.status_code, 403)
        self.assertNothingBack()

    def test_the_admin_order_form_makes_no_sale_of_an_erased_account(self):
        order = waiting_order(self.user, self.course)
        mine = waiting_order(Factory.school_student(), self.course)
        self.erase(self.user)
        self.client.force_login(self.root)

        def save(o, status, **extra):
            return self.client.post(f'/admin/payments/order/{o.pk}/change/', {
                'user': o.user_id, 'status': status, 'payment_method': 'INSTAPAY', 'proof_status': 'SUBMITTED',
                'items-TOTAL_FORMS': 0, 'items-INITIAL_FORMS': 0, **extra})
        page = save(order, 'PAID')
        self.assertContains(page, 'حساب الطالب محذوف')
        self.assertContains(save(mine, 'PAID', user=self.user.pk), 'حساب الطالب محذوف')   # nor by moving an order to it
        self.assertEqual(set(Order.objects.values_list('status', flat=True)), {'PENDING'})
        self.assertFalse(SaleEvent.objects.exists())
        self.assertEqual(save(order, 'CANCELLED').status_code, 302)
        self.assertEqual(save(mine, 'PAID').status_code, 302)   # anybody else's: as before
        self.assertEqual([Order.objects.get(pk=o.pk).status for o in (order, mine)], ['CANCELLED', 'PAID'])


@flags(behavior_tracking=True)
@skipUnlessDBFeature('has_select_for_update')
class OverlapTests(TransactionTestCase):
    """Two transactions at once. Whoever is second waits for the first; nobody waits for ever."""
    student, log = ErasureFixture.student, ErasureFixture.log

    def setUp(self):
        import shutil
        import tempfile

        from django.core.cache import cache
        from django.test import override_settings
        cache.clear()
        media = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, media, True)
        self.enterContext(override_settings(MEDIA_ROOT=media))
        self.root = Factory.staff(superuser=True)
        self.course = Factory.course(price='100')
        self.user = self.student()
        self.order = waiting_order(self.user, self.course)

    def both(self, first, pause_in, second):
        """Start `first`, hold it inside `pause_in` (target, name) until `second` waits for a lock, then let both finish."""
        target, name = pause_in
        real, inside, go, out = getattr(target, name), threading.Event(), threading.Event(), {}

        def paused(*args, **kw):
            inside.set()
            go.wait(20)
            return real(*args, **kw)

        def run(key, call):
            try:
                out[key] = call()
            except Exception as exc:  # noqa: BLE001 - the test reads it
                out[key] = exc
            finally:
                connections.close_all()
        with mock.patch.object(target, name, paused):
            one = threading.Thread(target=run, args=('first', first))
            one.start()
            self.assertTrue(inside.wait(20))
            two = threading.Thread(target=run, args=('second', second))
            two.start()
            self.assertTrue(self.somebody_waits(), 'the second one did not wait for the first')
            go.set()
            for thread in (one, two):
                thread.join(30)
                self.assertFalse(thread.is_alive())
        return out['first'], out['second']

    @staticmethod
    def somebody_waits():
        for _ in range(200):
            with connection.cursor() as cursor:
                cursor.execute("SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() "
                               "AND wait_event_type = 'Lock'")
                if cursor.fetchone()[0]:
                    return True
            time.sleep(0.05)
        return False

    def next_student(self):
        """Another one, once the last was erased."""
        if User.objects.filter(pk=self.user.pk, erased_at__isnull=False).exists():
            self.user = self.student()
            self.order = waiting_order(self.user, self.course)

    def erase(self):
        return delete_account(User.objects.get(pk=self.user.pk), by=self.root)

    def decide(self, action, **data):
        return client_of(self.root).post(f'/api/dashboard/orders/{self.order.pk}/{action}/', data, format='json')

    def state(self):
        self.order.refresh_from_db()
        self.user.refresh_from_db()
        self.assertIsNotNone(self.user.erased_at)
        return self.order.status, Enrollment.objects.count(), SaleEvent.objects.count()

    def test_approval_first_then_the_erasure(self):
        approved, erased = self.both(lambda: self.decide('approve'), (Order, 'closed_courses'), self.erase)
        self.assertEqual(approved.status_code, 200)
        self.assertIsInstance(erased, AccountErasure)   # not a deadlock
        self.assertEqual(self.state(), ('PAID', 1, 1))   # a sale made before the deletion stays, with its figures

    def test_erasure_first_then_the_decisions(self):
        for action, status, want in (('approve', 409, 'PENDING'), ('reject_proof', 409, 'PENDING'), ('cancel', 200, 'CANCELLED')):
            with self.subTest(action=action):
                self.next_student()
                erased, decided = self.both(self.erase, (erasure, '_scrub_user'), lambda a=action: self.decide(a, reason=SECRET))
                self.assertIsInstance(erased, AccountErasure)
                self.assertEqual(decided.status_code, status, decided.data)
                self.assertEqual(self.state(), (want, 0, 0))
        self.assertEqual(holding(SECRET), [])

    def test_the_admin_form_waits_for_the_erasure(self):
        def save():
            from django.test import Client
            client = Client()
            client.force_login(self.root)
            return client.post(f'/admin/payments/order/{self.order.pk}/change/', {
                'user': self.user.pk, 'status': 'PAID', 'payment_method': 'INSTAPAY', 'proof_status': 'SUBMITTED',
                'payment_reference': SECRET, 'items-TOTAL_FORMS': 0, 'items-INITIAL_FORMS': 0})
        erased, page = self.both(self.erase, (erasure, '_scrub_user'), save)
        self.assertIsInstance(erased, AccountErasure)
        self.assertEqual(getattr(page, 'status_code', page), 200)   # the form again, with its error
        self.assertEqual(self.state(), ('PENDING', 0, 0))
        self.assertEqual(holding(SECRET), [])

    def test_personal_writes_during_an_erasure_write_nothing(self):
        for write in (track, lambda user: send_proof(user, self.order),
                      lambda user: client_of(self.root).patch(f'/api/dashboard/students/{self.profile}/', {'school_name': SECRET},
                                                              format='json')):
            self.next_student()
            self.profile = self.user.student_profile.pk
            user = User.objects.get(pk=self.user.pk)
            erased, answer = self.both(self.erase, (erasure, '_scrub_user'), lambda w=write, u=user: w(u))
            self.assertIsInstance(erased, AccountErasure)
            self.assertEqual(getattr(answer, 'status_code', answer), 409)
            self.assertEqual(holding(SECRET), [])
        self.assertFalse(BehaviorSession.objects.exists())

    def test_a_write_that_came_first_is_erased_with_the_rest(self):
        from tracking import views
        answer, erased = self.both(lambda: track(self.user), (views.BehaviorEvent.objects, 'bulk_create'), self.erase)
        self.assertEqual(getattr(answer, 'status_code', answer), 201)
        self.assertIsInstance(erased, AccountErasure)
        self.assertEqual(BehaviorEvent.objects.get().metadata, {})
        self.assertEqual(holding(SECRET), [])

    def test_watching_while_being_erased(self):
        """The progress row was locked before the account: the two waited for each other."""
        from courses import progress
        lecture = Factory.lecture()
        progress.heartbeat(self.user, self.course.pk, lecture, 1)
        beat, erased = self.both(lambda: progress.heartbeat(self.user, self.course.pk, lecture, 9), (progress, '_believed'),
                                 self.erase)
        self.assertEqual(getattr(beat, 'last_position_seconds', beat), 9)
        self.assertIsInstance(erased, AccountErasure)
