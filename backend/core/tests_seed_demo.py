"""seed_demo builds a full demo academy, is idempotent, fills every page (seed_coverage), and --remove deletes
exactly what it created. One seed per class (setUpTestData); each test rolls back to it."""
import ipaddress
import os
import stat
import tempfile
from datetime import datetime, timedelta
from io import StringIO
from unittest import mock

from django.apps import apps
from django.conf import settings
from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import TestCase, override_settings
from django.utils import timezone

from accounts.models import User
from core.features import released_keys
from core.management.commands import seed_demo as demo
from core.management.commands.seed_coverage import Coverage
from core.models import DemoRecord
from core.testing import Factory
from courses.models import AssessmentAttempt, ContentPlacement, Course, CourseModule, Lecture
from interactive.testing import features
from payments.models import Enrollment, Order
from students.models import AdultLearner, GeneralSecondaryStudent
from tracking.models import BehaviorEvent, BehaviorSession

PASSWORD = 'Seed-Test-Pw-7c1e'   # a test value only, never a demo password
# one fixed "now" (the current hour) for every run in a test: the same history, and today's figures are today's
NOW = timezone.localtime().replace(minute=0, second=0, microsecond=0).isoformat()
SEED = ('seed_demo', '--days', '14', '--now', NOW)
DOC_NETS = [ipaddress.ip_network(n) for n in ('192.0.2.0/24', '198.51.100.0/24', '203.0.113.0/24')]


def counts():
    return {m._meta.label: m.objects.count() for m in apps.get_models()
            if m._meta.managed and not m._meta.proxy and m._meta.app_label not in ('sessions', 'admin', 'token_blacklist')}


def seed(**kwargs):
    with mock.patch.dict(os.environ, {'DEMO_PASSWORD': PASSWORD}):
        call_command(*SEED, **kwargs)


@override_settings(DEBUG=True)
class SeedDemoTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.real_student = Factory.school_student()
        cls.real_course = Factory.course(title='Real course')
        cls.before = counts()
        cls.out = StringIO()
        seed(stdout=cls.out)
        cls.after = counts()

    def test_builds_every_kind_of_row_and_never_prints_the_password(self):
        for label in ('courses.Course', 'courses.Question', 'courses.AssessmentAttempt', 'courses.LectureProgress',
                      'courses.StudyDay', 'courses.StudyGoal', 'payments.Order', 'payments.Cart',
                      'tracking.BehaviorEvent', 'students.StudentNote', 'notifications.Notification',
                      'interactive.LectureChapter', 'interactive.LectureCheckpoint', 'interactive.CheckpointAttempt'):
            self.assertGreater(self.after[label], self.before[label], label)
        self.assertNotIn(PASSWORD, self.out.getvalue())
        self.assertIn('never printed', self.out.getvalue())
        self.assertTrue(User.objects.get(phone_number=demo.MAIN_STUDENT).check_password(PASSWORD))
        self.assertTrue(User.objects.get(phone_number=demo.MAIN_PARENT).check_password(PASSWORD))
        self.assertFalse(User.objects.get(pk=self.real_student.pk).check_password(PASSWORD))

    def test_a_seeded_paper_that_happens_to_be_blank_is_handed_in(self):
        """Each question is skipped now and then, so a short timed quiz can be blank; how often depends on the hour."""
        question, course = Factory.question(), Factory.course()
        quiz = Factory.assessment([(question, 1)])
        quiz.time_limit = 10
        quiz.save()
        for _ in range(2):
            attempt = demo.Command._submit(self.real_student, quiz, course,
                                           {'answers': {str(question.pk): {'selected_choice_ids': []}}, 'duration_seconds': 60})
            self.assertFalse(attempt.start.made_at_submit)

    def test_every_status_is_shown(self):
        users = User.objects.filter(pk__in=demo.demo_user_ids())
        self.assertTrue(users.filter(is_suspended=True).exists())
        self.assertTrue(users.filter(user_type='STUDENT', is_active=False, is_suspended=False).exists())  # rejected
        self.assertTrue(users.filter(must_change_password=True).exists())  # a staff password reset
        self.assertTrue(users.filter(is_staff=True, is_active=False).exists())
        self.assertTrue(users.filter(is_superuser=True).exists())
        self.assertTrue(GeneralSecondaryStudent.objects.filter(user__in=users, is_approved=False,
                                                               user__is_active=True).exists())
        self.assertTrue(AdultLearner.objects.filter(user__in=users, is_approved=False).exists())
        orders = Order.objects.filter(user__in=users)
        self.assertEqual(set(orders.values_list('status', flat=True)), {'PAID', 'PENDING', 'CANCELLED'})
        self.assertEqual(set(orders.values_list('proof_status', flat=True)),
                         {'NONE', 'SUBMITTED', 'REJECTED', 'ACCEPTED'})
        self.assertLessEqual({'PENDING', 'REVIEWED'},
                             set(AssessmentAttempt.objects.filter(user__in=users).values_list('review_status', flat=True)))

    def test_every_timed_attempt_has_an_ordinary_start(self):
        # Without one it would be marked late, and the student would see its grade but not its questions.
        from courses.models import AssessmentAttempt, AssessmentStart
        timed = AssessmentAttempt.objects.filter(assessment__time_limit__isnull=False)
        self.assertTrue(timed.exists())
        self.assertFalse(timed.filter(start__isnull=True).exists())
        self.assertFalse(AssessmentStart.objects.filter(attempt__in=timed, made_at_submit=True).exists())
        self.assertFalse(AssessmentStart.objects.filter(attempt__in=timed, submitted_late=True).exists())
        for start in AssessmentStart.objects.filter(attempt__in=timed).select_related('attempt'):
            self.assertLess(start.started_at, start.attempt.submitted_at)

    def test_in_video_questions_can_be_edited_in_the_studio(self):
        """An exam question can never be an in-video one, so the studio refuses every edit of such a checkpoint."""
        from interactive.models import LectureCheckpoint
        from interactive.services import question_in_assessment, validate_checkpoint
        rows = list(LectureCheckpoint.objects.select_related('lecture', 'question'))
        self.assertTrue(rows)
        for cp in rows:
            self.assertFalse(question_in_assessment(cp.question), cp.question.text)
            self.assertGreater(cp.question.choices.filter(is_correct=True).count(), 0)
            validate_checkpoint(lecture=cp.lecture, at_seconds=cp.at_seconds, question=cp.question, on_wrong=cp.on_wrong,
                                exclude_id=cp.pk)

    def test_made_up_data_only(self):
        ids = demo.demo_user_ids()
        for ph in User.objects.filter(pk__in=ids).values_list('phone_number', flat=True):
            self.assertRegex(ph, r'^0100000\d{4}$')
        for model in (GeneralSecondaryStudent, AdultLearner):
            for email in model.objects.filter(user__in=ids).values_list('email', flat=True):
                self.assertTrue(email.endswith('@example.com'), email)
        for ip in BehaviorSession.objects.filter(user__in=ids).values_list('ip_address', flat=True).distinct():
            self.assertTrue(any(ipaddress.ip_address(ip) in net for net in DOC_NETS), ip)

    # ── AI speaking demo ─────────────────────────────────────────────────────
    def test_speaking_rows_in_every_state_with_the_real_result_shape(self):
        from speaking.models import SpeakingAttempt, SpeakingConfig, SpeakingSettings
        rows = SpeakingAttempt.objects.filter(user__in=demo.demo_user_ids())
        self.assertEqual(set(rows.values_list('status', flat=True)), {'pending', 'ready', 'failed'})
        self.assertEqual(SpeakingConfig.objects.get(language='en-US').criteria_points, {'accuracy': 4, 'fluency': 3, 'completeness': 3})
        self.assertEqual(set(SpeakingConfig.objects.values_list('language', flat=True)), {'en-US', 'en-GB', 'fr-FR'})
        ready = rows.filter(status='ready').first()
        self.assertEqual(set(ready.result), {'scores', 'points', 'transcript', 'evaluation', 'word_errors', 'billed_seconds', 'pauses'})
        self.assertTrue(all(0 <= v <= 1 for v in ready.result['scores'].values()))   # normalised from 0-100
        self.assertTrue(ready.result['evaluation'] and ready.result['transcript'] and ready.result['word_errors'])
        self.assertTrue(rows.filter(status='failed').exclude(error='').exists())
        self.assertTrue(rows.filter(exam_attempt__isnull=False).exists())   # tied to a submitted exam attempt
        self.assertEqual(SpeakingSettings.load().out_of_minutes_policy, 'teacher_decides')
        self.assertTrue(AssessmentAttempt.objects.filter(user__in=demo.demo_user_ids(), review_status='PENDING',
                                                         assessment__title=demo.SPEAKING_COURSE['exam']).exists())

    def test_seeded_word_errors_point_at_their_reference_word(self):
        from speaking.models import SpeakingAttempt, SpeakingConfig
        references = {c.question_id: [w.strip('.,;:!?"\'').lower() for w in c.reference_text.split()]
                      for c in SpeakingConfig.objects.all()}   # one per question (each language has its own)
        seen = 0
        for sa in SpeakingAttempt.objects.filter(user__in=demo.demo_user_ids(), status='ready'):
            for err in sa.result['word_errors']:
                self.assertEqual(references[sa.question_id][err['index']], err['word'].lower(), err)
                self.assertTrue(str(err.get('explanation', '')).strip(), err)   # the review shows it per word
                self.assertNotIn('اتسمعت', err['explanation'])   # a fix to make, never a claim of what was heard
                self.assertNotIn('سمع', err['explanation'])
                seen += 1
        self.assertGreater(seen, 3)

    def test_ran_out_student_has_no_minutes_left_in_the_demo_reviewer(self):
        from speaking import client
        cov = Coverage()
        with override_settings(SPEAKING_DEMO=True):
            standing = client.get_client().student_quota(f'u{cov.refs["speaking_ran_out_student"]}')
        self.assertEqual(standing['student_remaining_ms'], 0)

    def test_speaking_demo_student_who_ran_out_of_minutes_gets_a_decision(self):
        cov = Coverage()
        student_id = cov.refs['speaking_ran_out_student']
        self.assertTrue(student_id)
        attempt = AssessmentAttempt.objects.get(user_id=student_id, assessment__title=demo.SPEAKING_COURSE['exam'])
        self.assertEqual(attempt.review_status, 'PENDING')
        client = cov._client(cov.users['Teacher'])
        url = f'/api/dashboard/exam-review/attempts/{attempt.pk}/'
        with features('exams', 'ai_speaking'):
            detail = client.get(url).json()
            info = next(r for r in detail['records'] if r['type'] == 'SPEAKING')['speaking']
            self.assertIs(info['minutes_ran_out'], True)
            self.assertEqual((info['policy'], info['max_attempts']), ('teacher_decides', 3))
            qid = next(r['id'] for r in detail['records'] if r['type'] == 'SPEAKING')
            r = client.post(url + 'grade/', {'answers': [{'question_id': qid, 'marks_awarded': '0', 'speaking_decision': 'zero'}],
                                             'finalize': False}, format='json')
            self.assertEqual(r.status_code, 200, r.content)
            self.assertEqual(next(x for x in r.json()['records'] if x['id'] == qid)['speaking']['decision'], 'zero')

    def test_speaking_demo_is_never_on_by_itself(self):
        from speaking import client
        self.assertFalse(settings.SPEAKING_DEMO)
        self.assertFalse(client.demo_mode())
        self.assertIsNone(client.get_client())   # no AISR_URL / AISR_API_KEY: not configured, as before
        with override_settings(SPEAKING_DEMO=True, DEBUG=False):
            self.assertFalse(client.demo_mode())
        with override_settings(SPEAKING_DEMO=True), mock.patch.dict(os.environ, {'DEPLOY_CLIENT_SLUG': 'x'}):
            self.assertFalse(client.demo_mode())
        with override_settings(SPEAKING_DEMO=True):
            self.assertIsInstance(client.get_client(), client.DemoReviewerClient)

    @override_settings(SPEAKING_DEMO=True)
    def test_speaking_endpoints_stay_closed_while_the_feature_is_off(self):
        main = User.objects.get(phone_number=demo.MAIN_STUDENT)
        staff = User.objects.get(phone_number=demo.STAFF[0][0])
        from rest_framework.test import APIClient
        for user, url in ((main, '/api/students/me/speaking-usage/'), (staff, '/api/dashboard/speaking/pool/'),
                          (staff, '/api/dashboard/speaking/packs/')):
            hosts = [h for h in settings.ALLOWED_HOSTS if h and h != '*' and not h.startswith('.')]
            c = APIClient(HTTP_HOST=hosts[0] if hosts else 'localhost')
            c.force_authenticate(user)
            with features('exams'):
                self.assertEqual(c.get(url).status_code, 404, url)

    @override_settings(SPEAKING_DEMO=True)
    def test_the_demo_client_serves_canned_figures_and_a_tone(self):
        import io
        import wave
        from speaking import client
        demo_client = client.get_client()
        main = User.objects.get(phone_number=demo.MAIN_STUDENT)
        standing = demo_client.student_quota(f'u{main.pk}')
        self.assertGreater(standing['student_used_ms'], 0)
        self.assertEqual(standing['student_limit_ms'], 20 * 60_000)
        self.assertGreater(demo_client.quota()['tenant_remaining_ms'], 0)
        self.assertEqual({p['minutes'] for p in demo_client.packs()['packs']}, {1000, 5000})
        self.assertEqual({r['status'] for r in demo_client.extra_requests()}, {'approved', 'pending', 'rejected'})
        data, ctype = demo_client.audio('x')
        self.assertEqual(ctype, 'audio/wav')
        with wave.open(io.BytesIO(data)) as w:
            self.assertEqual((w.getframerate(), w.getnchannels()), (16000, 1))

    def test_a_second_run_changes_nothing(self):
        users = dict(User.objects.filter(pk__in=demo.demo_user_ids()).values_list('phone_number', 'pk'))
        courses = sorted(Course.objects.values_list('pk', flat=True))
        records = DemoRecord.objects.count()
        seed(stdout=StringIO())
        self.assertEqual(counts(), self.after)
        self.assertEqual(dict(User.objects.filter(pk__in=demo.demo_user_ids()).values_list('phone_number', 'pk')), users)
        self.assertEqual(sorted(Course.objects.values_list('pk', flat=True)), courses)
        self.assertEqual(DemoRecord.objects.count(), records)

    def test_a_run_the_next_day_keeps_every_stable_row(self):
        users = dict(User.objects.filter(pk__in=demo.demo_user_ids()).values_list('phone_number', 'pk'))
        courses = sorted(Course.objects.values_list('pk', flat=True))
        lectures = sorted(Lecture.objects.values_list('pk', flat=True))
        records = sorted(DemoRecord.objects.values_list('content_type_id', 'object_id'))
        tomorrow = (datetime.fromisoformat(NOW) + timedelta(days=1)).isoformat()
        with mock.patch.dict(os.environ, {'DEMO_PASSWORD': PASSWORD}):
            call_command('seed_demo', '--days', '14', '--now', tomorrow, stdout=StringIO())
        self.assertEqual(dict(User.objects.filter(pk__in=demo.demo_user_ids()).values_list('phone_number', 'pk')), users)
        self.assertEqual(sorted(Course.objects.values_list('pk', flat=True)), courses)
        self.assertEqual(sorted(Lecture.objects.values_list('pk', flat=True)), lectures)
        self.assertEqual(sorted(DemoRecord.objects.values_list('content_type_id', 'object_id')), records)

    def test_a_rerun_puts_statuses_back(self):
        pending = GeneralSecondaryStudent.objects.filter(user__pk__in=demo.demo_user_ids(), is_approved=False,
                                                         user__is_active=True).first()
        GeneralSecondaryStudent.objects.filter(pk=pending.pk).update(is_approved=True)  # approved during a demo
        seed(stdout=StringIO())
        pending.refresh_from_db()
        self.assertFalse(pending.is_approved)

    def test_an_order_is_paid_this_month_on_every_day_of_the_month(self):
        """The seed's own moment is the only time that is surely in the month shown, above all on its first days."""
        self.assertTrue(Order.objects.filter(user__pk__in=demo.demo_user_ids(), status='PAID', paid_at=datetime.fromisoformat(NOW)).exists())

    def test_seed_coverage_finds_no_empty_page(self):
        flags = {**settings.FLAGS, 'pronunciation_reference': True}
        speaking = {**settings.AI_SPEAKING, 'SHOW_PAUSES': True}
        with override_settings(FLAGS=flags, AI_SPEAKING=speaking), features(*released_keys(), 'ai_speaking', 'vstream_video', 'device_limit'):
            cov = Coverage().run()
            out = StringIO()
            call_command('seed_coverage', stdout=out)
        self.assertEqual(cov.empties, [], '\n'.join(cov.lines))
        self.assertEqual(cov.skipped, [])
        self.assertIn(' 0 empty', out.getvalue())

    def test_seed_coverage_finds_no_empty_page_with_no_feature_signed(self):
        # a plain local demo has no signed features file: the home pages leave out every OFF module's figures, so
        # the probes for those figures are skipped, never reported empty (regression: 7 false empties on the homes)
        with features():
            cov = Coverage().run()
        self.assertEqual(cov.empties, [], '\n'.join(cov.lines))
        homes = [ln for ln in cov.lines if '(home)' in ln]
        self.assertTrue(any(ln.startswith('ok') for ln in homes), homes)
        self.assertTrue(any(ln.startswith('SKIP') and 'student_tracking' in ln for ln in homes), homes)

    def test_seed_coverage_flags_an_empty_tab_and_exits_non_zero(self):
        BehaviorEvent.objects.all().delete()
        with features(*released_keys()), self.assertRaisesMessage(CommandError, 'Empty pages / tabs'):
            call_command('seed_coverage', stdout=StringIO())

    def test_remove_restores_the_database(self):
        call_command('seed_demo', '--remove', stdout=StringIO())
        after = counts()
        for label in self.before:   # lookups (seed_choices) and roles (setup_roles) stay
            if label.split('.')[0] not in ('settings_app', 'auth', 'contenttypes'):
                self.assertEqual(after[label], self.before[label], label)
        self.assertFalse(DemoRecord.objects.exists())
        self.assertTrue(User.objects.filter(pk=self.real_student.pk).exists())
        self.assertTrue(Course.objects.filter(pk=self.real_course.pk).exists())

    def test_the_video_that_is_not_on_its_lecture(self):
        """The studio shows it, the button works without VStream, a rerun puts it back, and a removal is not blocked."""
        from vstream import upload
        from vstream.models import VStreamVideo
        video = VStreamVideo.objects.get(attach_failures__gt=0)
        self.assertEqual(upload.attach_state(video), 'failed')
        with mock.patch('vstream.factory.get_client', side_effect=AssertionError('no VStream here')):
            upload.reprocess(video, None)
        lecture = Lecture.objects.get(pk=video.target_lecture_id)
        self.assertEqual((lecture.video_source, lecture.vstream_video_id), ('VSTREAM', video.pk))
        seed(stdout=StringIO())
        lecture.refresh_from_db()
        video.refresh_from_db()
        self.assertEqual((lecture.video_source, upload.attach_state(video)), ('EXTERNAL', 'failed'))
        upload.reprocess(video, None)
        demo.Command.remove_vstream()
        lecture.refresh_from_db()
        self.assertEqual((lecture.video_source, lecture.vstream_video_id), ('NONE', None))

    def test_a_rerun_keeps_a_device_that_really_signed_in_to_the_demo(self):
        from devices.models import DeviceLimitSettings, StudentDevice
        main = User.objects.get(phone_number=demo.MAIN_STUDENT)
        before = StudentDevice.objects.count()
        mine = StudentDevice.objects.create(user=main, device_id='a-real-browser-0001')
        seed(stdout=StringIO())
        self.assertTrue(StudentDevice.objects.filter(pk=mine.pk).exists())
        self.assertEqual(StudentDevice.objects.count(), before + 1)
        self.assertLess(StudentDevice.objects.filter(user=main, removed_at=None).exclude(pk=mine.pk).count(),
                        DeviceLimitSettings.current().limit)   # the demo's own sign-in still fits

    def test_remove_clears_only_the_demo_vstream_library(self):
        from vstream.models import VStreamUsageSnapshot, VStreamVideo, VStreamWebhookEvent
        demo_library, real_library = '00000000-0000-4000-8000-00000000de30', '11111111-1111-4111-8111-111111111111'
        VStreamVideo.objects.create(uuid='real-video', library_uuid=real_library, title='Real')
        VStreamVideo.objects.create(uuid='no-library')   # an empty library is not the demo one
        VStreamUsageSnapshot.objects.create(library_uuid=real_library, date=timezone.localdate(), fetched_at=timezone.now())
        VStreamWebhookEvent.objects.create(event_id='evt_real', library_uuid=real_library)
        models = (VStreamVideo, VStreamUsageSnapshot, VStreamWebhookEvent)
        for model in models:
            self.assertTrue(model.objects.filter(library_uuid=demo_library).exists(), model.__name__)
        call_command('seed_demo', '--remove', stdout=StringIO())
        for model in models:
            self.assertFalse(model.objects.filter(library_uuid=demo_library).exists(), model.__name__)
            self.assertEqual(model.objects.filter(library_uuid=real_library).count(), 1, model.__name__)
        self.assertTrue(VStreamVideo.objects.filter(uuid='no-library').exists())

    def test_the_demo_purge_applies_on_a_full_seed(self):
        from core.tests_purge_uat_demo import run
        self.assertEqual(run()[0]['reason'], 'staff_in_registry')   # seed_demo's own staff: never purged
        staff = User.objects.filter(pk__in=demo.demo_user_ids(), is_staff=True)
        kept_staff = staff.count()
        DemoRecord.objects.filter(content_type__model='user', object_id__in=list(staff.values_list('pk', flat=True))).delete()
        plan, code, _ = run()
        self.assertEqual((code, plan['status'], plan['kept']), (0, 'planned', 0), plan)
        done, code, _ = run('--apply', '--expect-sha256', plan['plan_sha256'])
        self.assertEqual((code, done['status'], done['counts']), (0, 'applied', plan['counts']), done)
        after = counts()
        self.assertEqual(after[User._meta.label], self.before[User._meta.label] + kept_staff)
        for label in self.before:
            if label.split('.')[0] in ('courses', 'students', 'payments', 'interactive', 'speaking'):
                self.assertEqual(after[label], self.before[label], label)

    def test_remove_keeps_a_demo_course_a_real_user_is_enrolled_in(self):
        grammar = Course.objects.get(pk__in=demo.demo_ids(Course), title__icontains='Grammar')
        items = len(demo.Command._items(course=grammar))
        Enrollment.objects.create(user=self.real_student, course=grammar)
        out = StringIO()
        call_command('seed_demo', '--remove', stdout=out)
        self.assertIn('Kept demo courses that real users use', out.getvalue())
        self.assertTrue(Course.objects.filter(pk=grammar.pk).exists())
        self.assertEqual(len(demo.Command._items(course=grammar)), items)   # its content stays
        self.assertFalse(User.objects.filter(pk__in=demo.demo_user_ids()).exists())
        self.assertEqual(set(demo.demo_ids(Course)), {grammar.pk})   # only the removed rows left the registry
        self.assertEqual(Course.objects.filter(pk__in=demo.demo_ids(Course)).count(), 1)

    def test_remove_keeps_a_demo_lecture_placed_in_a_real_course(self):
        lecture = Lecture.objects.filter(pk__in=demo.demo_ids(Lecture)).order_by('pk').first()
        ContentPlacement.objects.create(course=self.real_course, lecture=lecture, order=1)
        call_command('seed_demo', '--remove', stdout=StringIO())
        self.assertTrue(Lecture.objects.filter(pk=lecture.pk).exists())
        self.assertTrue(ContentPlacement.objects.filter(course=self.real_course, lecture=lecture).exists())
        self.assertEqual(set(demo.demo_ids(Lecture)), {lecture.pk})   # kept: a later --remove retries
        self.assertFalse(User.objects.filter(pk__in=demo.demo_user_ids()).exists())

    def test_remove_keeps_a_demo_unit_placed_in_a_real_course_with_what_it_holds(self):
        unit_ids = set(demo.demo_ids(CourseModule))
        nested = ContentPlacement.objects.filter(parent_module_id__in=unit_ids).order_by('pk').first()
        unit = nested.parent_module
        held = list(ContentPlacement.objects.filter(parent_module=unit))
        ContentPlacement.objects.create(course=self.real_course, module=unit, order=1)
        call_command('seed_demo', '--remove', stdout=StringIO())
        self.assertTrue(CourseModule.objects.filter(pk=unit.pk).exists())
        self.assertTrue(ContentPlacement.objects.filter(course=self.real_course, module=unit).exists())
        for p in held:   # the walk-down: everything placed in the unit stays, with its placement
            self.assertTrue(ContentPlacement.objects.filter(pk=p.pk).exists(), p)
            for item in (p.module, p.lecture, p.document, p.assessment):
                if item is not None:
                    self.assertTrue(type(item).objects.filter(pk=item.pk).exists(), item)
        self.assertFalse(User.objects.filter(pk__in=demo.demo_user_ids()).exists())

    def test_reset_with_a_real_account_on_a_demo_phone_removes_nothing(self):
        # a demo staff phone now held by a real account (the demo one moved away, as a staff edit could do)
        User.objects.filter(phone_number=demo.phone(5003)).update(phone_number=demo.phone(9003))
        User.objects.create_user(demo.phone(5003), 'Real-Staff-Pw-1', user_type='ADMIN')
        before = counts()
        with self.assertRaisesMessage(CommandError, f'{demo.phone(5003)} belongs to a real (non-demo) account'):
            with mock.patch.dict(os.environ, {'DEMO_PASSWORD': PASSWORD}):
                call_command(*SEED, '--reset', stdout=StringIO())
        self.assertEqual(counts(), before)   # the pre-flight refused before the removal

    def test_reset_with_a_real_parent_on_a_demo_parent_phone_removes_nothing(self):
        # the demo father of student 1 moved away (a staff edit could do it); a real parent now holds that phone
        father = demo.phone(demo.FATHER_BASE + 1)
        User.objects.filter(phone_number=father).update(phone_number=demo.phone(9201))
        User.objects.create_user(father, 'Real-Parent-Pw-2', user_type='PARENT')
        before = counts()
        with self.assertRaisesMessage(CommandError, f'{father} belongs to a real (non-demo) account'):
            with mock.patch.dict(os.environ, {'DEMO_PASSWORD': PASSWORD}):
                call_command(*SEED, '--reset', stdout=StringIO())
        self.assertEqual(counts(), before)


@override_settings(DEBUG=True)
class SeedDemoRealAccountTests(TestCase):
    def test_a_real_staff_or_student_on_a_demo_phone_is_never_touched(self):
        for ph, kind in ((demo.phone(5002), 'ADMIN'), (demo.phone(5105), 'STUDENT')):
            with self.subTest(phone=ph):
                real = User.objects.create_user(ph, 'Real-Pw-1', user_type=kind)
                with self.assertRaisesMessage(CommandError, f'{ph} belongs to a real (non-demo) account'):
                    seed(stdout=StringIO())
                real.refresh_from_db()
                self.assertTrue(real.check_password('Real-Pw-1'))
                self.assertFalse(DemoRecord.objects.exists())
                real.delete()

    def test_a_real_parent_on_a_demo_parent_phone_is_never_touched(self):
        parent = User.objects.create_user(demo.phone(demo.FATHER_BASE + 1), 'Real-Parent-Pw-1', user_type='PARENT')
        with self.assertRaisesMessage(CommandError, 'belongs to a real (non-demo) account'):
            seed(stdout=StringIO())
        parent.refresh_from_db()
        self.assertTrue(parent.check_password('Real-Parent-Pw-1'))
        self.assertFalse(DemoRecord.objects.exists())   # nothing tracked, nothing left behind
        self.assertFalse(User.objects.filter(phone_number=demo.MAIN_STUDENT).exists())


class SeedDemoPasswordTests(TestCase):
    def test_password_file_is_created_mode_600_and_reused(self):
        with tempfile.TemporaryDirectory() as d, mock.patch.dict(os.environ) as env:
            env.pop('DEMO_PASSWORD', None)
            path = os.path.join(d, 'demo_password')
            pw, source = demo.Command.resolve_password(path)
            self.assertEqual(stat.S_IMODE(os.stat(path).st_mode), 0o600)
            self.assertIn('(created)', source)
            self.assertEqual(demo.Command.resolve_password(path)[0], pw)
            env['DEMO_PASSWORD'] = 'from-env'
            self.assertEqual(demo.Command.resolve_password(path), ('from-env', 'DEMO_PASSWORD'))

    def test_warns_when_the_password_file_is_readable_by_others(self):
        with tempfile.TemporaryDirectory() as d, mock.patch.dict(os.environ) as env:
            env.pop('DEMO_PASSWORD', None)
            path = os.path.join(d, 'demo_password')
            with open(path, 'w') as f:
                f.write('x-test-only\n')
            os.chmod(path, 0o644)
            warnings = []
            demo.Command.resolve_password(path, warn=warnings.append)
            self.assertEqual(len(warnings), 1)
            self.assertNotIn('x-test-only', warnings[0])

    def test_no_password_source_means_no_usable_password(self):
        with mock.patch.dict(os.environ) as env:
            env.pop('DEMO_PASSWORD', None)
            env.pop('DEMO_PASSWORD_FILE', None)
            self.assertEqual(demo.Command.resolve_password(''), (None, ''))


class SeedGuardTests(TestCase):
    @override_settings(DEBUG=False)
    def test_refuses_in_production(self):
        for command in ('seed_demo', 'seed_coverage'):
            with self.assertRaisesMessage(CommandError, 'DEBUG is False'):
                call_command(command, stdout=StringIO())
        self.assertFalse(DemoRecord.objects.exists())


@override_settings(DEBUG=True)
class SeedDemoJustAfterMidnightTests(TestCase):
    """A run a few minutes after local midnight still fills "today" (the staff overview's today figures): no
    session of seed_today may start on the previous day or end in the future (seed_coverage found today=0 at 00:02)."""

    def test_monday_just_after_midnight_has_minutes_this_week(self):
        """The week starts on Monday: at 00:02 the home's minutes and the weekly goal were 0 (CI of 28 Dec 2026). The
        history may also have been made for Sunday, by a run that began before midnight."""
        local = timezone.localtime()
        monday = (local - timedelta(days=local.weekday())).replace(hour=0, minute=2, second=0, microsecond=0)
        for history in (monday, monday - timedelta(minutes=62)):
            with mock.patch('django.utils.timezone.now', return_value=monday), \
                    mock.patch.dict(os.environ, {'DEMO_PASSWORD': PASSWORD}), \
                    features(*released_keys(), 'ai_speaking', 'vstream_video', 'device_limit'):
                call_command('seed_demo', '--days', '14', '--now', history.isoformat(), stdout=StringIO())
                cov = Coverage().run()
            self.assertEqual([p.page for p, _r, _d in cov.empties if 'week' in p.page], [], history)
            self.assertFalse(BehaviorSession.objects.filter(ended_at__gt=monday).exists())

    def test_todays_sessions_stay_today(self):
        local = timezone.localtime()
        fake_now = local.replace(hour=0, minute=2, second=0, microsecond=0)
        with mock.patch('django.utils.timezone.now', return_value=fake_now), \
                mock.patch.dict(os.environ, {'DEMO_PASSWORD': PASSWORD}):
            call_command('seed_demo', '--days', '14', '--now', fake_now.isoformat(), stdout=StringIO())
        midnight = fake_now.replace(minute=0)
        today = BehaviorSession.objects.filter(started_at__gte=midnight)
        self.assertGreaterEqual(today.count(), 2, 'seed_today made no session today')
        self.assertEqual(today.filter(ended_at__isnull=True).count(), 2)   # the two "online now"
        self.assertFalse(today.filter(ended_at__gt=fake_now).exists())
        self.assertFalse(BehaviorEvent.objects.filter(timestamp__gt=fake_now).exists())
