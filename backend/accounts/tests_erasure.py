"""Deleting an account erases the person and keeps the figures (accounts/erasure.py, docs/ACCOUNT_ERASURE.md)."""
import re
import shutil
import tempfile
import uuid
from datetime import timedelta
from io import StringIO
from pathlib import Path
from unittest import mock

from django.apps import apps
from django.conf import settings
from django.contrib.admin.models import ADDITION, CHANGE, DELETION, LogEntry
from django.contrib.auth import get_user_model
from django.contrib.contenttypes.models import ContentType
from django.core.files.base import ContentFile
from django.core.files.storage import default_storage
from django.core.management import CommandError, call_command
from django.db import models
from django.test import override_settings
from django.utils import timezone
from rest_framework_simplejwt.tokens import RefreshToken

from accounts.erasure import ERASED_NAME, delete_account, finish_files
from accounts.erasure_map import DECISIONS, DETACHED, ERASED, KEPT
from accounts.models import AccountErasure
from core.feature_flags import flags
from core.testing import STRONG_PASSWORD, BaseAPITest, Factory, image_upload
from courses.models import (
    AnswerReview, AssessmentAttempt, AssessmentStart, ContentLockOverride, ContentLockRule, LectureOpening,
    LectureProgress, StudyDay, StudyGoal, WatchBeat,
)
from devices.models import ExamDevice, StudentDevice, StudentDeviceLimit
from interactive.models import CheckpointAttempt, LectureCheckpoint
from notifications.models import Notification
from payments.models import Cart, CartItem, Enrollment, Order, OrderItem, SaleEvent
from settings_app.models import EnglishLevel
from speaking.models import MinutesRefusal, SpeakingAttempt
from students.models import (
    AdultLearner, FormerParentLink, GeneralSecondaryStudent, IGStudent, ParentStudentLink, StudentNote,
)
from tracking.models import BehaviorEvent, BehaviorSession
from vstream.models import VStreamPlaybackGrant

User = get_user_model()
SECRET = 'zqsecret'   # every personal text of the fixture holds it: after the erasure no column of any table may


def counts():
    return {m._meta.label: m._base_manager.count() for m in apps.get_models() if m._meta.managed}


def holding(*needles):
    """'<model>.<field>' of every column of the whole database that still holds one of the texts."""
    found = []
    for model in apps.get_models():
        if not model._meta.managed:
            continue
        for f in model._meta.concrete_fields:
            if isinstance(f, (models.CharField, models.TextField, models.JSONField, models.FileField,
                              models.GenericIPAddressField)):
                for value in model._base_manager.values_list(f.attname, flat=True):
                    if any(n in str(value) for n in needles):
                        found.append(f'{model._meta.label}.{f.name}')
    return sorted(set(found))


class ErasureFixture(BaseAPITest):
    def setUp(self):
        super().setUp()
        media = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, media, True)
        self.enterContext(override_settings(MEDIA_ROOT=media))
        self.root = Factory.staff(superuser=True)
        self.course = Factory.course(price='100')
        self.lecture = Factory.lecture()
        Factory.place(self.lecture, course=self.course)
        self.question = Factory.question()
        self.exam = Factory.assessment([(self.question, 2)])
        self.checkpoint = LectureCheckpoint.objects.create(lecture=self.lecture, at_seconds=5, question=self.question)
        self.rule = ContentLockRule.objects.create(course=self.course, assessment=self.exam)

    def student(self, **kw):
        user = Factory.school_student(**kw)
        GeneralSecondaryStudent.objects.filter(user=user).update(
            first_name=f'{SECRET}first', last_name=f'{SECRET}last', school_name=f'{SECRET} school',
            email=f'{SECRET}@example.org', guardian_occupation=SECRET)
        return User.objects.get(pk=user.pk)

    def fill(self, user):
        """At least one row of every kept and every erased kind, full of personal text."""
        now = timezone.now()
        attempt = AssessmentAttempt.objects.create(
            user=user, assessment=self.exam, course=self.course, score=1, total_scoreable=1, score_pct=50, final_pct=75,
            duration_seconds=120, teacher_feedback=f'well done {SECRET}', reviewed_by=self.root, review_status='REVIEWED',
            answers=[{'id': self.question.pk, 'text': 'Q?', 'type': 'SHORT_ANSWER', 'marks': '2.00', 'marks_awarded': '1.00',
                      'selected_ids': [], 'text_answer': f'my name is {SECRET}', 'correct_ids': [], 'is_correct': None,
                      'choices': [], 'an_old_key': SECRET}])
        AnswerReview.objects.create(attempt=attempt, question_id=self.question.pk, marks_awarded='1.50',
                                    feedback=f'{SECRET}, read again', reviewed_by=self.root)
        start = AssessmentStart.objects.create(user=user, assessment=self.exam, course=self.course, attempt=attempt)
        device = StudentDevice.objects.create(user=user, device_id=f'{SECRET}{user.pk:016d}', kind='phone')
        ExamDevice.objects.create(start=start, device=device)
        StudentDeviceLimit.objects.create(user=user, limit=2)
        ContentLockOverride.objects.create(rule=self.rule, user=user, reason=f'{SECRET} was ill', created_by=self.root)
        LectureOpening.objects.create(user=user, course=self.course, lecture=self.lecture)
        LectureProgress.objects.create(user=user, course=self.course, lecture=self.lecture, watched_seconds=90, open_count=3)
        StudyDay.objects.create(user=user, date=timezone.localdate(), seconds=90)
        StudyGoal.objects.create(user=user, weekly_minutes=60)
        WatchBeat.objects.create(user=user, course=self.course, lecture=self.lecture, position=90, segments=[[0, 90]])
        CheckpointAttempt.objects.create(user=user, checkpoint=self.checkpoint, course=self.course, attempt_number=1,
                                         text_answer=SECRET, is_correct=True)
        VStreamPlaybackGrant.objects.create(user=user, lecture=self.lecture, user_ref=user.pk, lecture_ref=self.lecture.pk,
                                            video_uuid=str(uuid.uuid4()), issued_at=now, expires_at=now)
        order = Order.objects.create(
            user=user, payment_method='INSTAPAY', total_amount='100', payment_reference=f'{SECRET}-ref',
            proof_note=f'from {SECRET}', proof_rejection_reason=f'{SECRET}, unreadable', proof_status='ACCEPTED',
            payment_proof=image_upload(f'{SECRET}-proof.png'))
        OrderItem.objects.create(order=order, course=self.course, title=self.course.title, price='100')
        order.mark_paid()   # an enrollment and a sale event
        cart = Cart.objects.create(user=user)
        CartItem.objects.create(cart=cart, course=self.course)
        session = BehaviorSession.objects.create(user=user, session_id=f's{user.pk}', user_agent=f'{SECRET} browser',
                                                 ip_address='203.0.113.77', page_views=4)
        for kind, meta in (('video_pause', {'duration': 60, 'course_id': self.course.pk, 'lecture_id': self.lecture.pk}),
                           ('copy_text', {'selected': SECRET}), ('click', {'tag': 'P', 'text': SECRET}),
                           ('session_start', {'referrer': f'https://x.example/{SECRET}', 'device': 'phone'})):
            BehaviorEvent.objects.create(session=session, user=user, session_key=session.session_id, event_type=kind,
                                         page=f'/courses/1?q={SECRET}', metadata=meta, timestamp=now, event_id=uuid.uuid4())
        for no, status in ((1, 'ready'), (2, 'pending')):
            SpeakingAttempt.objects.create(
                user=user, course=self.course, assessment=self.exam, question_id=self.question.pk, attempt_no=no,
                attempt_key=f'u{user.pk}-n{no}', remote_id=str(uuid.uuid4()) if no == 1 else '', status=status,
                recording_seconds=7, exam_attempt=attempt,
                audio_path=default_storage.save(f'speaking/audio/u{user.pk}-{no}.wav', ContentFile(b'voice')),
                result={'scores': {'accuracy': 0.8}, 'points': {'accuracy': '1.60'}, 'transcript': f'I am {SECRET}',
                        'evaluation': f'{SECRET} reads well', 'billed_seconds': 7,
                        'word_errors': [{'word': SECRET, 'type': 'mispronunciation', 'index': 3}],
                        'superseded': {'scores': {'accuracy': 0}, 'transcript': SECRET}} if no == 1 else {})
        MinutesRefusal.objects.create(user=user, assessment=self.exam, question_id=self.question.pk, code='student')
        FormerParentLink.objects.create(student=user.student_profile, parent=User.objects.create_user(
            Factory.phone(), STRONG_PASSWORD, user_type='PARENT'))
        StudentNote.objects.create(student=user, author=self.root, body=f'{SECRET} lives in my street')
        Notification.objects.create(user=user, kind='exam_graded', title=f'for {SECRET}')
        self.log(user, str(user), CHANGE)
        self.log(order, str(order), CHANGE)
        LogEntry.objects.create(user=user, content_type=ContentType.objects.get_for_model(self.course),
                                object_id=str(self.course.pk), object_repr='the course', action_flag=CHANGE)
        RefreshToken.for_user(user)
        return order

    def log(self, obj, text, flag, message='[{"changed": {"fields": ["Name"]}}]'):
        return LogEntry.objects.create(user=self.root, content_type=ContentType.objects.get_for_model(obj),
                                       object_id=str(obj.pk), object_repr=text, action_flag=flag, change_message=message)

    def erase(self, user, **kw):
        with self.captureOnCommitCallbacks(execute=True):
            return delete_account(user, by=self.root, source='staff_app', **kw)


class EraseStudentTests(ErasureFixture):
    def test_the_fixture_has_a_row_of_every_kind(self):
        """So that the tests below speak for every line of the decision table."""
        user = self.student()
        self.fill(user)
        for key, d in DECISIONS.items():
            if d.what != DETACHED and key not in ('students.IGStudent.user', 'students.AdultLearner.user',
                                                  'students.ParentStudentLink.parent', 'students.FormerParentLink.parent'):   # tests of their own below
                label, name = key.rsplit('.', 1)
                self.assertTrue(apps.get_model(label)._base_manager.filter(**{d.path or name: user}).exists(), key)

    def test_nothing_personal_is_left_in_any_table(self):
        user = self.student()
        profile = user.student_profile
        phones = [user.phone_number, profile.father_phone, profile.mother_phone]
        self.fill(user)
        self.assertGreater(len(holding(SECRET)), 15)
        record = self.erase(user)
        self.assertEqual(holding(SECRET, *phones, '203.0.113.77'), [])
        user.refresh_from_db()
        self.assertEqual((user.phone_number, user.full_name), (f'erased-{record.number}', ERASED_NAME))
        self.assertFalse(user.has_usable_password() or user.is_active)
        self.assertIsNotNone(user.erased_at)

    def test_every_figure_row_stays_and_still_names_one_account(self):
        user = self.student()
        self.fill(user)
        before = counts()
        self.erase(user)
        after = counts()
        gone = {k for k in before if after[k] < before[k]}
        erased = {k.rsplit('.', 1)[0] for k, d in DECISIONS.items() if d.what == ERASED}
        self.assertLessEqual(gone, erased)
        for key, d in DECISIONS.items():
            if d.what == KEPT:
                label, name = key.rsplit('.', 1)
                self.assertTrue(apps.get_model(label)._base_manager.filter(**{d.path or name: user}).exists(), key)
        for model in (LectureOpening, WatchBeat):
            self.assertEqual(model.objects.get().user_id, user.pk)

    def test_learning_figures_stay_as_they_were(self):
        user = self.student()
        self.fill(user)
        self.erase(user)
        a = AssessmentAttempt.objects.get()
        self.assertEqual((a.score_pct, a.final_pct, a.duration_seconds, a.review_status), (50, 75, 120, 'REVIEWED'))
        self.assertEqual(a.answers, [{'id': self.question.pk, 'text': 'Q?', 'type': 'SHORT_ANSWER', 'marks': '2.00',
                                      'marks_awarded': '1.00', 'selected_ids': [], 'text_answer': '', 'correct_ids': [],
                                      'is_correct': None, 'choices': [], 'text_erased': True}])
        self.assertEqual(str(AnswerReview.objects.get().marks_awarded), '1.50')
        self.assertIs(CheckpointAttempt.objects.get().is_correct, True)
        self.assertEqual(LectureProgress.objects.get().watched_seconds, 90)

    def test_orders_follow_accounting(self):
        order = self.fill(user := self.student())
        before = Order.objects.values('reference', 'status', 'payment_method', 'total_amount', 'created_at', 'paid_at',
                                      'proof_status').get()
        sales = list(SaleEvent.objects.values())
        self.erase(user)
        self.assertEqual(Order.objects.values(*before).get(), before)
        self.assertEqual(order.items.get().course_id, self.course.pk)
        self.assertEqual(list(SaleEvent.objects.values()), sales)
        self.assertEqual(Enrollment.objects.get().order_id, order.pk)

    def test_behaviour_keeps_numbers_and_loses_texts(self):
        self.fill(user := self.student())
        self.erase(user)
        rows = dict(BehaviorEvent.objects.values_list('event_type', 'metadata'))
        self.assertEqual(rows, {
            'video_pause': {'duration': 60, 'course_id': self.course.pk, 'lecture_id': self.lecture.pk},
            'copy_text': {}, 'click': {}, 'session_start': {'device': 'phone'}})
        self.assertEqual(set(BehaviorEvent.objects.values_list('page', flat=True)), {'/courses/1'})
        self.assertEqual(BehaviorSession.objects.get().page_views, 4)

    def test_digits_in_behaviour_are_not_ids(self):
        """Phone and identity numbers, whatever they were typed, selected or shown in. Ids and seconds stay."""
        user = self.student()
        cid, lid, now = self.course.pk, self.lecture.pk, timezone.now()
        lecture_page = f'/courses/{cid}/lectures/{lid}'
        cases = [   # (page, metadata) before -> after
            ('/dashboard', {'selected': user.phone_number}, '/dashboard', {}),
            ('/dashboard', {'text': '29901011234567', 'tag': 'TD', 'id': '01099999999'}, '/dashboard', {}),
            ('/dashboard', {'selected': '٠١٠٩٩٩٩٩٩٩٩', 'a_new_key': 1099999999, 'duration': 1099999999}, '/dashboard', {}),
            ('/p/01099999999#01088888888', {'path': '/x#01077777777'}, '', {}),
            ('/courses/01099999999', {'path': '/courses/1099999999'}, '', {}),
            ('/courses/٠١٠٩٩٩٩٩٩٩٩', {'course_id': '٠١٠٩٩٩٩٩', 'lecture_id': '01099999999'}, '', {}),
            (f'{lecture_page}?t=01099999999#01088888888', {'path': f'{lecture_page}#01077777777'},
             lecture_page, {'path': lecture_page}),
            ('/login/omar-01099999999', {'title': 'call 01099999999', 'referrer': '/01099999999'}, '', {}),
            ('/', {'device': '01099999999', 'reason': 'omar', 'position': True, 'from': [1099999999]}, '/', {}),
            (lecture_page, {'course_id': cid, 'lecture_id': str(lid), 'duration': 21599, 'position': 3.25, 'from': 0, 'to': '12',
                            'device': 'tablet', 'reason': 'leave'}, lecture_page, None)]
        for page, meta, _p, _m in cases:
            BehaviorEvent.objects.create(user=user, session_key='s', event_type='click', page=page, metadata=meta, timestamp=now)
        self.erase(user)
        rows = list(BehaviorEvent.objects.order_by('pk').values_list('page', 'metadata'))
        for (page, meta, want_page, want), got in zip(cases, rows, strict=True):
            with self.subTest(page=page, meta=meta):
                self.assertEqual(got, (want_page, meta if want is None else want))

    def test_every_page_of_the_student_app_is_a_known_page(self):
        """A new route gets its line in accounts.erasure.PAGES, or its name is lost when an account is erased."""
        from accounts.erasure import _page
        router = Path(settings.BASE_DIR).parent / 'frontend/src/router/index.tsx'
        routes = set(re.findall(r'path="(/[^"]*)"', router.read_text(encoding='utf-8')))
        self.assertGreater(len(routes), 15)
        for route in routes:
            path = re.sub(r':\w+', '12', route)
            self.assertEqual(_page(path), path, route)

    def test_speaking_keeps_the_ledger_and_loses_the_voice(self):
        self.fill(user := self.student())
        ledger = list(SpeakingAttempt.objects.values('remote_id', 'attempt_key', 'recording_seconds', 'created_at'))
        self.erase(user)
        self.assertEqual(list(SpeakingAttempt.objects.values(*ledger[0])), ledger)
        ready, pending = SpeakingAttempt.objects.order_by('attempt_no')
        self.assertEqual(ready.result, {
            'scores': {'accuracy': 0.8}, 'points': {'accuracy': '1.60'}, 'billed_seconds': 7,
            'word_errors': [{'type': 'mispronunciation', 'index': 3}], 'superseded': {'scores': {'accuracy': 0}}})
        self.assertEqual((pending.status, pending.error), ('failed', 'account_erased'))   # never sent to the service

    def test_a_result_that_arrives_late_does_not_bring_the_words_back(self):
        from speaking import services
        self.fill(user := self.student())
        sa = SpeakingAttempt.objects.get(attempt_no=2)
        sa.status, sa.result = 'ready', {'transcript': SECRET}   # the answer came while the account was being erased
        self.erase(user)
        services._store(sa)
        self.assertEqual(holding(SECRET), [])

    def test_the_repair_of_zero_results_leaves_erased_accounts_alone(self):
        from speaking.client import FakeReviewerClient
        from speaking.heal import heal_zero_results
        self.fill(user := self.student())
        SpeakingAttempt.objects.filter(attempt_no=1).update(
            result={'scores': dict.fromkeys(('accuracy', 'fluency', 'completeness'), 0)})
        self.assertEqual(heal_zero_results(client=FakeReviewerClient())['found'], 1)
        self.erase(user)
        self.assertEqual(heal_zero_results(client=FakeReviewerClient())['found'], 0)

    def test_every_track_is_erased(self):
        lk = Factory.lookups()
        level = EnglishLevel.objects.create(name_ar='مبتدئ', name_en='Beginner')
        common = {'first_name': SECRET, 'last_name': SECRET, 'age': 20, 'nationality': lk['nationality']}
        for model, kind, extra in (
                (IGStudent, 'IG', {'second_name': SECRET, 'third_name': SECRET, 'birth_certificate': image_upload(),
                                   'national_id_card': image_upload()}),
                (AdultLearner, 'ADULT', {'gender': 'M', 'governorate': lk['governorate'], 'email': f'{SECRET}@example.org',
                                         'preferred_contact_time': lk['slot'], 'preferred_contact_day': 'sun',
                                         'current_english_level': level, 'learning_goal': SECRET, 'occupation': SECRET})):
            with self.subTest(kind=kind):
                phone = Factory.phone()
                user = User.objects.create_user(phone, STRONG_PASSWORD, user_type='STUDENT', student_type=kind)
                model.objects.create(user=user, **common, **extra,
                                     **{'whatsapp_number' if kind == 'IG' else 'phone_number': phone})
                self.erase(user)
                self.assertFalse(model.objects.exists())
                self.assertEqual(holding(SECRET, phone), [])

    def test_files_go_after_the_commit_and_only_the_persons_own(self):
        other = self.student()
        self.fill(user := self.student())
        names = [p for p in (user.student_profile.birth_certificate.name, user.student_profile.national_id_card.name,
                             Order.objects.get().payment_proof.name,
                             *SpeakingAttempt.objects.values_list('audio_path', flat=True))]
        self.assertEqual(len(names), 5)
        with self.captureOnCommitCallbacks() as callbacks:
            record = delete_account(user, by=self.root)
        self.assertTrue(all(default_storage.exists(n) for n in names))
        self.assertEqual(sorted(names), AccountErasure.objects.get(pk=record.pk).pending_files)
        for callback in callbacks:
            callback()
        self.assertFalse(any(default_storage.exists(n) for n in names))
        self.assertEqual(AccountErasure.objects.get(pk=record.pk).pending_files, [])
        self.assertTrue(default_storage.exists(other.student_profile.birth_certificate.name))

    def test_a_file_the_storage_fails_to_delete_is_tried_again(self):
        user = self.student()
        name = user.student_profile.birth_certificate.name
        real = default_storage.delete
        with mock.patch.object(type(default_storage._wrapped), 'delete', autospec=True,
                               side_effect=lambda s, n: real(n) if n != name else (_ for _ in ()).throw(OSError())), \
                self.assertLogs('accounts.erasure', 'ERROR') as logs:
            pass_through = self.erase(user)
            with self.assertRaises(CommandError):
                call_command('finish_erasures', stdout=StringIO())
        self.assertNotIn(name, str(logs.output))
        self.assertEqual(AccountErasure.objects.get(pk=pass_through.pk).pending_files, [name])
        call_command('finish_erasures', stdout=StringIO())
        self.assertFalse(default_storage.exists(name))
        self.assertEqual(finish_files(), 0)

    def test_a_failure_in_the_middle_changes_nothing(self):
        self.fill(user := self.student())
        state, held, phone = counts(), holding(SECRET), user.phone_number
        for step in ('students.services.revoke_user_tokens', 'accounts.erasure._scrub_user',
                     'accounts.erasure._erase_parents'):
            with self.subTest(step=step), mock.patch(step, side_effect=RuntimeError), \
                    self.captureOnCommitCallbacks(execute=True) as callbacks, self.assertRaises(RuntimeError):
                delete_account(user, by=self.root)
            self.assertEqual(callbacks, [])
            self.assertEqual((counts(), holding(SECRET)), (state, held))
            self.assertEqual(User.objects.get(pk=user.pk).phone_number, phone)
        self.assertTrue(default_storage.exists(user.student_profile.birth_certificate.name))

    def test_a_repeat_changes_nothing(self):
        self.fill(user := self.student())
        first = self.erase(user)
        state = counts()
        again = self.erase(User.objects.get(pk=user.pk))
        self.assertEqual((again.pk, again.number, counts()), (first.pk, first.number, state))

    def test_the_audit_says_who_and_when_and_never_whom(self):
        user = self.student()
        phone = user.phone_number
        with self.assertLogs('security', 'INFO') as logs:
            record = self.erase(user)
        self.assertEqual((record.by_ref, record.source, record.user_ref), (self.root.pk, 'staff_app', user.pk))
        line = next(m for m in logs.output if 'event=account_erased' in m and 'source=staff_app' in m)
        self.assertIn(f'number={record.number}', line)
        self.assertNotIn(SECRET, line)
        self.assertNotIn(phone[-3:], line.replace(str(record.number), ''))
        self.root.delete()
        self.assertTrue(AccountErasure.objects.filter(pk=record.pk).exists())

    def test_the_number_is_random_and_each_account_has_its_own(self):
        records = [self.erase(self.student()) for _ in range(3)]
        self.assertEqual(len({r.number for r in records}), 3)
        self.assertNotIn(str(records[0].user_ref), (str(records[0].number),))

    def test_admin_log_rows_stay_without_the_person(self):
        user, other = self.student(), self.student()
        order = self.fill(user)
        gone_note = LogEntry.objects.create(user=self.root, content_type=ContentType.objects.get_for_model(StudentNote),
                                            object_id='99999', object_repr=f'{user.pk}: {SECRET}', action_flag=DELETION)
        inline = self.log(self.course, 'the course', ADDITION,
                          f'[{{"added": {{"name": "cart", "object": "{user.phone_number} x"}}}}]')
        others = self.log(other, str(other), CHANGE)
        n = LogEntry.objects.count()
        record = self.erase(user)
        self.assertEqual(LogEntry.objects.count(), n)
        about = LogEntry.objects.get(content_type=ContentType.objects.get_for_model(Order), object_id=str(order.pk))
        self.assertEqual((about.object_repr, about.user_id, about.change_message),
                         (f'erased-{record.number}', self.root.pk, '[{"changed": {"fields": ["Name"]}}]'))
        for row in (gone_note, inline):
            row.refresh_from_db()
            self.assertEqual(row.object_repr, f'erased-{record.number}')
        self.assertEqual(inline.change_message, '[{"added": {"name": "cart"}}]')
        others.refresh_from_db()
        self.assertEqual(others.object_repr, str(other))


class SignInAndComeBackTests(ErasureFixture):
    def test_the_devices_are_signed_out_and_lose_the_browser_id(self):
        user, other = self.student(), self.student()
        two = [StudentDevice.objects.create(user=user, device_id=f'{SECRET}{n:016d}', kind='phone') for n in range(2)]
        long_gone = timezone.now() - timedelta(days=9)
        old = StudentDevice.objects.create(user=user, device_id=f'{SECRET}{9:016d}', removed_at=long_gone, removed_reason='REPLACED')
        same_browser = StudentDevice.objects.create(user=other, device_id=two[0].device_id)
        StudentDeviceLimit.objects.create(user=user, limit=2)
        delete_account(user, by=self.root)
        rows = StudentDevice.objects.filter(user=user)
        self.assertEqual(set(rows.values_list('pk', flat=True)), {two[0].pk, two[1].pk, old.pk})   # the figures stay
        self.assertEqual(set(rows.values_list('device_id', flat=True)), {''})
        self.assertFalse(rows.filter(removed_at__isnull=True).exists())
        old.refresh_from_db()
        self.assertEqual((old.removed_at, old.removed_reason), (long_gone, 'REPLACED'))
        self.assertFalse(StudentDeviceLimit.objects.filter(user=user).exists())
        same_browser.refresh_from_db()
        self.assertIsNone(same_browser.removed_at)

    def test_no_login_and_no_old_session(self):
        user = self.student()
        phone = user.phone_number
        tokens = self.client.post('/api/auth/login/', {'phone_number': phone, 'password': STRONG_PASSWORD},
                                  format='json').data
        record = self.erase(user)
        self.client.credentials(HTTP_AUTHORIZATION=f'Bearer {tokens["access"]}')
        self.assertEqual(self.client.get('/api/auth/me/').status_code, 401)
        self.client.credentials()
        self.assertEqual(self.client.post('/api/auth/token/refresh/', {'refresh': tokens['refresh']},
                                          format='json').status_code, 401)
        for name in (phone, f'erased-{record.number}', str(record.number)):
            self.assertEqual(self.client.post('/api/auth/login/', {'phone_number': name, 'password': STRONG_PASSWORD},
                                              format='json').status_code, 401, name)

    def test_the_same_phones_can_register_again(self):
        user = self.student()
        p = user.student_profile
        phone, father = p.personal_phone, p.father_phone
        self.fill(user)
        self.erase(user)
        lk = Factory.lookups()
        r = self.client.post('/api/students/general/register/', {
            'first_name': 'Omar', 'second_name': 'B', 'third_name': 'C', 'last_name': 'D', 'age': 17, 'gender': 'M',
            'nationality': lk['nationality'].pk, 'governorate': lk['governorate'].pk, 'academic_grade': '3',
            'education_system': lk['system'].pk, 'school_name': 'S', 'personal_phone': phone, 'father_phone': father,
            'mother_phone': Factory.phone(), 'guardian_occupation': 'x', 'preferred_contact_day': 'sun',
            'preferred_contact_time': lk['slot'].pk, 'password': STRONG_PASSWORD, 'confirm_password': STRONG_PASSWORD,
            'accept_terms': 'true', 'birth_certificate': image_upload(), 'national_id_card': image_upload(),
        }, format='multipart')
        self.assertEqual(r.status_code, 201, r.data)
        again = User.objects.get(phone_number=phone)
        self.assertNotEqual(again.pk, user.pk)
        self.assertFalse(again.orders.exists() or again.enrollments.exists())   # a new person: nothing comes back
        self.assertTrue(ParentStudentLink.objects.filter(parent__phone_number=father, student__user=again).exists())


class ParentTests(ErasureFixture):
    def test_a_parent_goes_with_the_last_child_only(self):
        father = Factory.phone()
        first, second = self.student(father_phone=father), self.student(father_phone=father)
        parent = User.objects.get(phone_number=father)
        self.erase(first)
        parent.refresh_from_db()
        self.assertIsNone(parent.erased_at)
        self.assertEqual(parent.child_links.get().student.user_id, second.pk)
        self.auth(parent)
        self.erase(second)
        parent.refresh_from_db()
        self.assertIsNotNone(parent.erased_at)
        self.assertEqual(holding(father), [])
        self.assertEqual(AccountErasure.objects.get(user_ref=parent.pk).source, 'parent_of_student')

    def change_father(self, user, phone):
        r = self.auth(self.root).patch(f'/api/dashboard/students/{user.student_profile.pk}/', {'father_phone': phone}, format='json')
        self.assertEqual(r.status_code, 200, r.data)

    def test_a_parent_staff_unlinked_by_a_new_phone_goes_with_the_student(self):
        old, new = Factory.phone(), Factory.phone()
        user = self.student(father_phone=old)
        parent = User.objects.get(phone_number=old)
        self.change_father(user, new)
        self.assertFalse(parent.child_links.exists())
        self.assertTrue(User.objects.filter(pk=parent.pk, is_active=True, erased_at=None).exists())   # as before: not touched
        self.erase(User.objects.get(pk=user.pk))
        self.assertEqual(holding(old, new), [])
        self.assertEqual(AccountErasure.objects.get(user_ref=parent.pk).source, 'parent_of_student')

    def test_an_unlinked_parent_with_another_child_stays_and_strangers_are_never_guessed(self):
        old = Factory.phone()
        user, sibling = self.student(father_phone=old), self.student(father_phone=old)
        childless = User.objects.create_user(Factory.phone(), STRONG_PASSWORD, user_type='PARENT')
        self.change_father(user, Factory.phone())
        self.erase(User.objects.get(pk=user.pk))
        parent = User.objects.get(phone_number=old)
        self.assertEqual(parent.child_links.get().student.user_id, sibling.pk)
        childless.refresh_from_db()
        self.assertEqual((parent.erased_at, childless.erased_at), (None, None))

    def test_a_staff_member_who_is_a_parent_stays(self):
        father = Factory.phone()
        child = self.student(father_phone=father)
        User.objects.filter(phone_number=father).update(is_staff=True)
        self.erase(child)
        self.assertIsNone(User.objects.get(phone_number=father).erased_at)

    def test_deleting_a_parent_leaves_the_child(self):
        child = self.student()
        parent = User.objects.get(phone_number=child.student_profile.father_phone)
        self.erase(parent)
        self.assertFalse(parent.child_links.exists())
        child.refresh_from_db()
        self.assertIsNone(child.erased_at)
        self.assertEqual(child.student_profile.parent_links.count(), 1)   # the mother


class DeletionPathTests(ErasureFixture):
    """Every way the product deletes an account."""

    def admin(self):
        self.client.force_login(self.root)
        return self.client

    def post(self, *args, **kw):
        with self.captureOnCommitCallbacks(execute=True):
            return self.admin().post(*args, **kw)

    def assertErased(self, user):
        user.refresh_from_db()
        self.assertIsNotNone(user.erased_at)
        self.assertEqual(Order.objects.filter(user=user).count(), 1)
        self.assertFalse(GeneralSecondaryStudent.objects.filter(user=user).exists())
        self.assertEqual(AccountErasure.objects.get(user_ref=user.pk).by_ref, self.root.pk)

    def test_django_admin_one_account(self):
        self.fill(user := self.student())
        phone, url = user.phone_number, f'/admin/accounts/user/{user.pk}/delete/'
        page = self.admin().get(url)
        self.assertContains(page, 'cannot be undone')
        self.assertContains(page, 'الحذف نهائي')
        self.assertContains(page, 'متأكد إنك عايز تمسح ده؟')
        self.assertNotContains(page, 'related items will be deleted')   # nothing related is: the figures stay
        with override_settings(LANGUAGE_CODE='en'):
            self.assertContains(self.client.get(url), 'Are you sure you want to delete this?')
        self.assertEqual(self.post(url, {'post': 'yes'}).status_code, 302)
        self.assertErased(user)
        self.assertEqual(holding(SECRET, phone), [])   # also not in the log row the admin itself writes
        self.assertTrue(LogEntry.objects.filter(action_flag=DELETION, object_id=str(user.pk), user=self.root).exists())
        self.assertNotContains(self.admin().get('/admin/accounts/user/'), 'erased-')

    def test_django_admin_bulk_is_all_or_nothing(self):
        users = [self.student(), self.student()]
        for user in users:
            self.fill(user)
        data = {'action': 'delete_selected', '_selected_action': [u.pk for u in users]}
        page = self.admin().post('/admin/accounts/user/', data)
        self.assertContains(page, 'cannot be undone')
        self.assertContains(page, 'متأكد إنك عايز تمسح ده؟')
        self.assertNotContains(page, 'related items will be deleted')
        from accounts import erasure_admin
        real, calls = erasure_admin.delete_account, []

        def second_fails(*args, **kw):
            calls.append(1)
            if len(calls) == 2:
                raise RuntimeError
            return real(*args, **kw)
        with mock.patch.object(erasure_admin, 'delete_account', second_fails), self.assertRaises(RuntimeError):
            self.post('/admin/accounts/user/', {**data, 'post': 'yes'})
        self.assertFalse(User.objects.filter(erased_at__isnull=False).exists())
        self.assertEqual(self.post('/admin/accounts/user/', {**data, 'post': 'yes'}).status_code, 302)
        for user in users:
            self.assertErased(user)
        self.assertEqual(holding(SECRET), [])

    def test_django_admin_student_profile_one_and_bulk(self):
        base = '/admin/students/generalsecondarystudent/'
        one, many = self.student(), self.student()
        for user in (one, many):
            self.fill(user)
        self.assertContains(self.admin().get(f'{base}{one.student_profile.pk}/delete/'), 'cannot be undone')
        self.assertEqual(self.post(f'{base}{one.student_profile.pk}/delete/', {'post': 'yes'}).status_code, 302)
        self.assertEqual(self.post(base, {'action': 'delete_selected', '_selected_action': [many.student_profile.pk],
                                          'post': 'yes'}).status_code, 302)
        for user in (one, many):
            self.assertErased(user)

    def test_the_profile_needs_the_permission_of_the_account_page(self):
        """Django admin asks for 'delete student profile' there, which the Administrator role has: it erases the account."""
        from accounts.roles import ROLE_ADMINISTRATOR
        user = self.student()
        staff_owned = self.student()
        User.objects.filter(pk=staff_owned.pk).update(is_staff=True)
        base, account = '/admin/students/generalsecondarystudent/', f'/admin/accounts/user/{user.pk}/delete/'
        pid, other = user.student_profile.pk, staff_owned.student_profile.pk
        bulk = {'action': 'delete_selected', '_selected_action': [pid, other], 'post': 'yes'}
        admin = Factory.staff(roles=[ROLE_ADMINISTRATOR])
        self.assertTrue(admin.has_perm('students.delete_generalsecondarystudent'))
        self.assertFalse(admin.has_perm('accounts.delete_user'))
        self.client.force_login(admin)
        for url in (account, f'{base}{pid}/delete/'):
            self.assertEqual((self.client.get(url).status_code, self.client.post(url, {'post': 'yes'}).status_code), (403, 403), url)
        self.assertEqual(self.client.post(base, bulk).status_code, 403)
        self.assertFalse(User.objects.filter(erased_at__isnull=False).exists())
        self.assertEqual(GeneralSecondaryStudent.objects.count(), 2)
        self.client.post(f'{base}{other}/delete/', {'post': 'yes'})   # only a profile: the rule there is as it was
        self.assertEqual(GeneralSecondaryStudent.objects.get().pk, pid)
        from django.contrib.auth.models import Permission
        admin.user_permissions.add(Permission.objects.get(codename='delete_user'))
        with self.captureOnCommitCallbacks(execute=True):
            self.assertEqual(self.client.post(f'{base}{pid}/delete/', {'post': 'yes'}).status_code, 302)
        user.refresh_from_db()
        self.assertIsNotNone(user.erased_at)

    def test_the_profile_of_a_staff_account_goes_alone(self):
        user = self.student()
        User.objects.filter(pk=user.pk).update(is_staff=True)
        self.post(f'/admin/students/generalsecondarystudent/{user.student_profile.pk}/delete/', {'post': 'yes'})
        user.refresh_from_db()
        self.assertIsNone(user.erased_at)
        self.assertTrue(user.is_active)
        self.assertFalse(GeneralSecondaryStudent.objects.exists())

    def test_staff_app_deletes_a_plain_staff_account_as_before(self):
        staff = Factory.staff(roles=['Teacher'])
        self.course.created_by = staff
        self.course.save()
        self.assertEqual(self.auth(self.root).delete(f'/api/dashboard/staff/{staff.pk}/').status_code, 204)
        self.assertFalse(User.objects.filter(pk=staff.pk).exists())
        self.course.refresh_from_db()
        self.assertIsNone(self.course.created_by)
        self.assertFalse(AccountErasure.objects.exists())

    def test_staff_app_keeps_the_rows_of_a_student_who_became_staff(self):
        user = self.student()
        self.fill(user)
        User.objects.filter(pk=user.pk).update(is_staff=True, user_type='ADMIN')
        self.course.created_by = user
        self.course.save()
        page = self.admin().get(f'/admin/accounts/user/{user.pk}/delete/')   # erased in place: no cascade is announced
        self.assertNotContains(page, Order.objects.get().reference)
        self.assertContains(page, 'name="post"')
        before = counts()
        with self.captureOnCommitCallbacks(execute=True):
            self.assertEqual(self.auth(self.root).delete(f'/api/dashboard/staff/{user.pk}/').status_code, 204)
        self.assertErased(user)
        self.assertEqual(counts()['payments.Order'], before['payments.Order'])
        self.assertEqual(holding(SECRET), [])
        self.course.refresh_from_db()
        self.assertIsNone(self.course.created_by)   # the author is empty, as for every deleted staff account
        self.assertEqual(user.is_staff, True)   # their own rows stay out of the student figures
        self.assertEqual(self.client.get(f'/api/dashboard/staff/{user.pk}/').status_code, 404)
        self.assertNotIn(user.pk, [r['id'] for r in self.client.get('/api/dashboard/staff/').data])

    def test_students_cannot_delete_accounts(self):
        user = self.student()
        self.auth(user)
        for url in (f'/api/dashboard/staff/{user.pk}/', f'/api/dashboard/students/{user.student_profile.pk}/'):
            self.assertIn(self.client.delete(url).status_code, (403, 405))
        user.refresh_from_db()
        self.assertIsNone(user.erased_at)


@flags(content_locks=True)
class StaffViewsTests(ErasureFixture):
    """The figures of the reports do not move; no list of people shows the account any more."""

    def setUp(self):
        super().setUp()
        self.user, self.other = self.student(), self.student()
        for u in (self.user, self.other):
            self.fill(u)
        self.auth(self.root)

    def get(self, url):
        r = self.client.get(f'/api/dashboard/{url}')
        self.assertEqual(r.status_code, 200, url)
        return r.data

    def test_reports_are_the_same_before_and_after(self):
        from observability.stats import business_stats

        def figures():
            overview, exams = self.get('reports/overview/'), self.get('reports/exams/')
            home = self.get('overview/')
            stats = business_stats()
            total = stats.pop('students_total')
            return total, {
                'overview': {k: v['value'] for k, v in overview['kpis'].items()}, 'series': overview['series'],
                'heatmap': overview['heatmap'], 'exams': exams, 'courses': self.get('reports/courses/'),
                'lectures': self.get(f'reports/courses/{self.course.pk}/lectures/'),
                'exam_time': self.get('reports/exam-time/'), 'orders': self.get('orders/summary/'), 'stats': stats,
                'active': home['today']['active_students'], 'kpis': home['kpis'], 'completion': home['completion'],
                'distinct': LectureOpening.objects.values('user').distinct().count(),
                'watched': WatchBeat.objects.values('user').distinct().count()}
        total, before = figures()
        self.erase(self.user)
        total_after, after = figures()
        self.assertEqual((before['active'], before['distinct'], before['watched']), (2, 2, 2))
        self.assertEqual(after, before)
        self.assertEqual((total, total_after), (2, 1))   # the accounts there are now

    def test_no_list_of_people_shows_an_erased_account(self):
        uid, pid = self.user.pk, self.user.student_profile.pk
        AssessmentAttempt.objects.update(review_status='PENDING')
        lists = ('students/', 'pending-students/', 'enrollments/', 'behavior/sessions/', 'behavior/events/',
                 'exam-review/students/', 'exam-review/attempts/', 'reports/at-risk/', f'course-locks/{self.rule.pk}/overrides/', f'search/?q={SECRET}')

        def shown(url):
            data = self.get(url)
            if 'search' in url:
                return {i['id'] for i in data['students']['items']}
            rows = data.get('results', data) if isinstance(data, dict) else data
            return {r.get('user') or r.get('user_id') for r in rows}
        listed = {url for url in lists if uid in shown(url)}
        self.assertGreaterEqual(len(listed), 8, listed)
        self.erase(self.user)
        for url in lists:
            with self.subTest(url=url):
                self.assertNotIn(uid, shown(url))
        home = self.get('overview/')
        self.assertEqual(home['attention']['pending_grading']['count'], 1)
        self.assertEqual([(f['type'], f['user_erased']) for f in home['feed'] if f['user_id'] == uid], [('order_paid', True)])
        attempt = AssessmentAttempt.objects.get(user=uid).pk
        for url in (f'student-profiles/{uid}/', f'students/{pid}/', f'exam-review/attempts/{attempt}/',
                    f'student-notes/?student={uid}'):
            r = self.client.get(f'/api/dashboard/{url}')
            self.assertTrue(r.status_code == 404 or list(r.data) == [], url)
        for url, data in ((f'student-profiles/{uid}/actions/', {'action': 'unsuspend'}),
                          (f'students/{uid}/reset-password/', {'generate': True}),
                          (f'exam-review/attempts/{attempt}/grade/', {}),
                          ('student-notes/', {'student': uid, 'body': 'x'}),
                          (f'course-locks/{self.rule.pk}/overrides/', {'user': uid, 'reason': 'x'})):
            self.assertIn(self.client.post(f'/api/dashboard/{url}', data, format='json').status_code, (400, 404), url)

    def test_report_lists_keep_the_figures_under_the_erased_account(self):
        """Their lines add up to the totals, before and after."""
        BehaviorSession.objects.update(total_idle_seconds=500)
        urls = {'reports/integrity/': 'total', 'reports/idle/': 'total_idle', 'reports/watch-time/': 'total_watch'}

        def sums():
            return {url: sorted(r[key] for r in self.get(url)['results']) for url, key in urls.items()}
        before = sums()
        self.assertTrue(all(len(v) == 2 and min(v) > 0 for v in before.values()), before)
        record = self.erase(self.user)
        self.assertEqual(sums(), before)
        for url in urls:
            with self.subTest(url=url):
                rows = {r.get('user') or r.get('user_id'): r for r in self.get(url)['results']}
                row = rows[self.user.pk]
                self.assertEqual((row['phone'], row['user_erased']), (f'erased-{record.number}', True))
                self.assertIs(rows[self.other.pk]['user_erased'], False)
                self.assertIn(row.get('name'), (None, ERASED_NAME))

    def test_the_order_list_keeps_the_order_and_names_nobody(self):
        record = self.erase(self.user)
        row = next(o for o in self.get('orders/') if o['user'] == self.user.pk)
        self.assertEqual((row['user_name'], row['user_phone']), (ERASED_NAME, f'erased-{record.number}'))
        self.assertEqual((row['proof_url'], row['payment_reference'], row['proof_note']), (None, '', ''))
        self.assertEqual((row['status'], row['total_amount']), ('PAID', '100.00'))

    def test_a_waiting_order_can_be_cancelled_and_not_approved(self):
        from django.contrib.messages import get_messages
        orders = [Order.objects.create(user=self.user, payment_method='INSTAPAY', total_amount='100', proof_status='SUBMITTED')
                  for _ in range(2)]
        for order in orders:
            OrderItem.objects.create(order=order, course=self.course, title=self.course.title, price='100')
        Enrollment.objects.filter(user=self.user).delete()
        self.erase(self.user)
        sales, paid = SaleEvent.objects.count(), self.get('orders/summary/')['revenue']
        url = f'/api/dashboard/orders/{orders[0].pk}/'
        self.assertTrue(self.get(f'orders/{orders[0].pk}/')['user_erased'])
        for action, data in (('approve', {}), ('reject_proof', {'reason': 'unreadable'})):
            r = self.client.post(f'{url}{action}/', data, format='json')
            self.assertEqual((r.status_code, r.data['code']), (409, 'account_erased'), action)
        self.client.force_login(self.root)
        r = self.client.post('/admin/payments/order/', {'action': 'approve_orders', '_selected_action': [o.pk for o in orders]})
        self.assertEqual(sum('حساب الطالب محذوف' in str(m) for m in get_messages(r.wsgi_request)), 2)
        self.assertEqual(set(Order.objects.filter(pk__in=[o.pk for o in orders]).values_list('status', flat=True)), {'PENDING'})
        self.assertEqual((SaleEvent.objects.count(), self.get('orders/summary/')['revenue']), (sales, paid))
        self.assertFalse(Enrollment.objects.filter(user=self.user).exists())
        r = self.client.post('/api/dashboard/enrollments/', {'user': self.user.pk, 'course': self.course.pk}, format='json')
        self.assertIn(r.status_code, (400, 404), r.data)
        self.assertEqual(self.client.post(f'{url}cancel/').data['status'], 'CANCELLED')
        done = Order.objects.get(user=self.user, status='PAID')   # paid before: approving again stays harmless
        self.assertEqual(self.client.post(f'/api/dashboard/orders/{done.pk}/approve/').status_code, 200)

    def test_the_recording_kept_by_the_service_is_not_played(self):
        from speaking import services
        from speaking.client import FakeReviewerClient
        fake = FakeReviewerClient()
        fake.audio_available = True
        sa = SpeakingAttempt.objects.get(user=self.user, attempt_no=1)
        url = f'/api/dashboard/speaking/audio/{services.audio_token(sa, self.root.pk)}/'
        with mock.patch('core.feature_entitlements.is_feature_enabled', return_value=True), \
                mock.patch('speaking.services.is_feature_enabled', return_value=True), \
                mock.patch('speaking.client.get_client', return_value=fake):
            self.assertEqual(self.client.get(url).status_code, 200)
            self.erase(self.user)
            self.assertEqual(self.client.get(url).status_code, 404)


class DemoPurgeTests(ErasureFixture):
    def test_the_demo_purge_still_deletes_its_own_rows(self):
        """Also those of a registered demo student somebody erased by hand before."""
        from core.management.commands.seed_demo import Command
        from core.models import DemoRecord
        demo, erased, real = self.student(), self.student(), self.student()
        for user in (demo, erased, real):
            self.fill(user)
        for user in (demo, erased):
            DemoRecord.objects.create(content_type=ContentType.objects.get_for_model(User), object_id=user.pk)
        self.erase(erased)
        Command(stdout=StringIO(), stderr=StringIO()).remove()
        self.assertFalse(User.objects.filter(pk__in=(demo.pk, erased.pk)).exists())
        self.assertEqual(Order.objects.get().user_id, real.pk)
        self.assertEqual(AssessmentAttempt.objects.get().user_id, real.pk)

    def test_old_usage_without_an_account_is_untouched(self):
        LectureOpening.objects.create(user=None, course=self.course, lecture=self.lecture,
                                      opened_at=timezone.now() - timedelta(days=9))
        self.erase(self.student())
        self.assertEqual(LectureOpening.objects.count(), 1)
