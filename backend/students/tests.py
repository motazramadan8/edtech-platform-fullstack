from django.core.cache import cache
from django.contrib.auth import get_user_model

from core.testing import STRONG_PASSWORD, BaseAPITest, Factory, image_upload
from students.models import GeneralSecondaryStudent, ParentStudentLink

User = get_user_model()
URL = '/api/students/general/register/'


class SchoolRegistrationTests(BaseAPITest):
    def payload(self, **over):
        lk = Factory.lookups()
        data = {
            'first_name': 'Sara', 'second_name': 'A', 'third_name': 'B', 'last_name': 'C', 'age': 16, 'gender': 'F',
            'nationality': lk['nationality'].pk, 'governorate': lk['governorate'].pk, 'academic_grade': '2',
            'education_system': lk['system'].pk, 'school_name': 'S', 'personal_phone': '+20 100 555 0001',
            'father_phone': '01005550002', 'mother_phone': '01005550003', 'guardian_occupation': 'x',
            'preferred_contact_day': 'sun', 'preferred_contact_time': lk['slot'].pk,
            'password': STRONG_PASSWORD, 'confirm_password': STRONG_PASSWORD, 'accept_terms': 'true',
            'birth_certificate': image_upload(), 'national_id_card': image_upload(),
        }
        data.update(over)
        return data

    def test_registration_creates_student_and_linked_parents(self):
        resp = self.client.post(URL, self.payload(), format='multipart')
        self.assertEqual(resp.status_code, 201, resp.content)
        self.assertEqual(set(resp.data), {'id', 'is_approved', 'created_at'})  # no document URLs echoed
        student = GeneralSecondaryStudent.objects.get()
        self.assertEqual(student.user.phone_number, '01005550001')  # normalized
        self.assertFalse(student.is_approved)
        self.assertEqual(ParentStudentLink.objects.filter(student=student).count(), 2)
        father = User.objects.get(phone_number='01005550002')
        self.assertTrue(father.check_password('01005550002'))  # business requirement preserved

    def test_weak_or_missing_password_rejected(self):
        for pw in ('', '1234', '01005550001', 'password'):
            resp = self.client.post(URL, self.payload(password=pw, confirm_password=pw), format='multipart')
            self.assertEqual(resp.status_code, 400, pw)
            self.assertIn('password', resp.data)
        self.assertFalse(User.objects.filter(phone_number='01005550001').exists())

    def test_existing_phone_cannot_be_hijacked_by_registration(self):
        existing = Factory.school_student()
        resp = self.client.post(URL, self.payload(personal_phone=existing.phone_number), format='multipart')
        self.assertEqual(resp.status_code, 400)
        existing.refresh_from_db()
        self.assertTrue(existing.check_password(STRONG_PASSWORD))

    def test_invalid_document_rejected(self):
        from django.core.files.uploadedfile import SimpleUploadedFile
        fake = SimpleUploadedFile('id.png', b'not an image', content_type='image/png')
        resp = self.client.post(URL, self.payload(national_id_card=fake), format='multipart')
        self.assertEqual(resp.status_code, 400)
        self.assertEqual(User.objects.count(), 0)  # atomic: nothing half-created


class TermsConsentTests(BaseAPITest):
    """Every track refuses a registration without "I agree to the terms and the privacy policy" and records when."""

    def ig_payload(self, **over):
        lk = Factory.lookups()
        data = {
            'first_name': 'Omar', 'second_name': 'A', 'third_name': 'B', 'last_name': 'C', 'age': 15,
            'nationality': lk['nationality'].pk, 'whatsapp_number': '01005550011',
            'password': STRONG_PASSWORD, 'accept_terms': 'true',
            'birth_certificate': image_upload(), 'national_id_card': image_upload(),
        }
        data.update(over)
        return data

    def adult_payload(self, **over):
        from settings_app.models import EnglishLevel
        lk = Factory.lookups()
        level, _ = EnglishLevel.objects.get_or_create(name_ar='مبتدئ', defaults={'name_en': 'Beginner'})
        data = {
            'first_name': 'Mona', 'last_name': 'C', 'age': 30, 'gender': 'F', 'nationality': lk['nationality'].pk,
            'governorate': lk['governorate'].pk, 'phone_number': '01005550021', 'preferred_contact_day': 'sun',
            'preferred_contact_time': lk['slot'].pk, 'current_english_level': level.pk, 'learning_goal': 'Work',
            'password': STRONG_PASSWORD, 'accept_terms': True,
        }
        data.update(over)
        return data

    def tracks(self):
        school = SchoolRegistrationTests.payload
        return [
            ('general', lambda **o: school(self, **o), 'multipart', '01005550001'),
            ('ig', self.ig_payload, 'multipart', '01005550011'),
            ('adult', self.adult_payload, 'json', '01005550021'),
        ]

    def test_registration_without_consent_is_refused(self):
        for track, payload, fmt, phone in self.tracks():
            for value in ('missing', False, '1', 'on', 'yes'):
                with self.subTest(track=track, accept_terms=value):
                    cache.clear()  # the registration throttle counts these refusals
                    data = payload()
                    if value == 'missing':
                        del data['accept_terms']
                    elif value is False:
                        data['accept_terms'] = 'false' if fmt == 'multipart' else False
                    else:  # loose truthy spellings DRF would accept: refused, only true / "true" count
                        data['accept_terms'] = value
                    resp = self.client.post(f'/api/students/{track}/register/', data, format=fmt)
                    self.assertEqual(resp.status_code, 400, resp.content)
                    self.assertIn('accept_terms', resp.data)
                    self.assertIn('الشروط', str(resp.data['accept_terms'][0]))
                    self.assertFalse(User.objects.filter(phone_number=phone).exists())

    def test_consent_time_is_recorded(self):
        from django.utils import timezone
        for track, payload, fmt, phone in self.tracks():
            with self.subTest(track=track):
                before = timezone.now()
                resp = self.client.post(f'/api/students/{track}/register/', payload(), format=fmt)
                self.assertEqual(resp.status_code, 201, resp.content)
                user = User.objects.get(phone_number=phone)
                self.assertIsNotNone(user.accepted_terms_at)
                self.assertGreaterEqual(user.accepted_terms_at, before)

    def test_staff_and_parent_accounts_have_no_consent_time(self):
        resp = self.client.post(URL, SchoolRegistrationTests.payload(self), format='multipart')
        self.assertEqual(resp.status_code, 201, resp.content)
        self.assertIsNone(User.objects.get(phone_number='01005550002').accepted_terms_at)  # auto-created parent
        self.assertIsNone(Factory.staff().accepted_terms_at)


class ApprovalEnforcementTests(BaseAPITest):
    def test_unapproved_student_blocked_server_side(self):
        student = Factory.school_student(approved=False)
        course = Factory.course()
        c = self.auth(student)
        self.assertEqual(c.get('/api/courses/').status_code, 403)
        self.assertEqual(c.get(f'/api/courses/{course.pk}/modules/').status_code, 403)
        self.assertEqual(c.post('/api/payments/cart/items/', {'course_id': course.pk}).status_code, 403)

    def test_approval_via_dashboard_grants_access(self):
        student = Factory.school_student(approved=False)
        staff = Factory.staff(roles=['Student Affairs'])
        resp = self.auth(staff).post(f'/api/dashboard/students/{student.student_profile.pk}/approve/')
        self.assertEqual(resp.status_code, 200)
        student = User.objects.get(pk=student.pk)  # fresh instance (profile cache)
        self.assertEqual(self.auth(student).get('/api/courses/').status_code, 200)

    def test_identity_documents_hidden_without_permission(self):
        Factory.school_student()
        sales = Factory.staff(roles=['Sales'])
        affairs = Factory.staff(roles=['Student Affairs'])
        sales_data = self.auth(sales).get('/api/dashboard/students/').data['results'][0]
        self.assertIsNone(sales_data['national_id_card'])  # can list students, not their ID documents
        data = self.auth(affairs).get('/api/dashboard/students/').data['results'][0]
        self.assertTrue(data['national_id_card'].startswith('http'))
        self.assertIn('/api/media/f/', data['national_id_card'])


class ApprovalGateCoverageTests(BaseAPITest):
    """Every learning/commerce endpoint must refuse unapproved students and parents (H-2)."""

    def setUp(self):
        super().setUp()
        from payments.models import Order
        self.course = c = Factory.course()
        m = Factory.module()
        Factory.place(m, course=c)
        lec, doc = Factory.lecture(), Factory.document()
        a = Factory.assessment([(Factory.question(), 1)])
        for i, e in enumerate((lec, doc, a)):
            Factory.place(e, module=m, order=i)
        self.student = Factory.school_student(approved=False)
        order = Order.objects.create(user=self.student, payment_method='INSTAPAY')
        self.endpoints = [
            ('get', '/api/courses/'), ('get', f'/api/courses/{c.pk}/'),
            ('get', f'/api/courses/{c.pk}/modules/'), ('get', f'/api/courses/{c.pk}/modules/{m.pk}/'),
            ('get', f'/api/courses/{c.pk}/modules/{m.pk}/assessments/'),
            ('get', f'/api/courses/{c.pk}/modules/{m.pk}/assessments/{a.pk}/'),
            ('get', f'/api/courses/{c.pk}/lectures/{lec.pk}/'),
            ('get', f'/api/courses/{c.pk}/documents/{doc.pk}/'),
            ('get', f'/api/courses/{c.pk}/assessments/{a.pk}/'),
            ('post', f'/api/courses/{c.pk}/assessments/{a.pk}/submit/'),
            ('get', '/api/payments/cart/'), ('post', '/api/payments/cart/items/'),
            ('delete', f'/api/payments/cart/items/{c.pk}/'), ('post', '/api/payments/cart/clear/'),
            ('post', '/api/payments/checkout/'), ('get', '/api/payments/orders/'),
            ('get', f'/api/payments/orders/{order.pk}/'), ('get', '/api/payments/enrollments/'),
        ]

    def assert_all_blocked(self, user):
        from accounts.access import IsApprovedStudentOrStaff
        client = self.auth(user)
        for method, url in self.endpoints:
            resp = getattr(client, method)(url, {'course_id': self.course.pk} if method == 'post' else None,
                                           format='json')
            self.assertEqual(resp.status_code, 403, (method, url, resp.status_code))
            self.assertEqual(str(resp.data['detail']), IsApprovedStudentOrStaff.message, (method, url))

    def test_unapproved_student_is_blocked_everywhere(self):
        self.assert_all_blocked(self.student)

    def test_parent_is_blocked_everywhere(self):
        parent = User.objects.get(phone_number=self.student.student_profile.father_phone)
        self.assert_all_blocked(parent)

    def test_approved_student_passes_the_gate(self):
        from students.services import approve_student
        approve_student(self.student.student_profile, None)
        client = self.auth(User.objects.get(pk=self.student.pk))
        for method, url in self.endpoints:
            if method == 'get':
                self.assertNotEqual(client.get(url).status_code, 403, url)


class DjangoAdminApprovalTests(BaseAPITest):
    """Django-admin approval must use approve_student(): approve AND activate (A5)."""

    def test_all_student_admins_use_the_service_action(self):
        from django.contrib import admin as django_admin
        from students.admin import ApproveViaServiceMixin
        from students.models import AdultLearner, IGStudent
        for model in (GeneralSecondaryStudent, IGStudent, AdultLearner):
            model_admin = django_admin.site._registry[model]
            self.assertIsInstance(model_admin, ApproveViaServiceMixin, model)
            actions = set(model_admin.get_actions(self._admin_request()))
            self.assertTrue({'approve_selected', 'suspend_selected', 'unsuspend_selected'} <= actions)
            self.assertIn('is_approved', model_admin.readonly_fields)  # no bypass via the change form

    def _admin_request(self):
        from django.test import RequestFactory
        req = RequestFactory().get('/admin/')
        req.user = Factory.staff(superuser=True)
        return req

    def test_admin_action_approves_and_activates(self):
        from django.test import Client
        student = Factory.school_student(approved=False)
        User.objects.filter(pk=student.pk).update(is_active=False)
        admin_user = Factory.staff(superuser=True)
        browser = Client()
        browser.force_login(admin_user)
        resp = browser.post('/admin/students/generalsecondarystudent/', {
            'action': 'approve_selected', '_selected_action': [student.student_profile.pk]})
        self.assertEqual(resp.status_code, 302)
        profile = GeneralSecondaryStudent.objects.select_related('user').get(pk=student.student_profile.pk)
        self.assertTrue(profile.is_approved)
        self.assertEqual(profile.approved_by, admin_user)
        self.assertIsNotNone(profile.approved_at)
        self.assertTrue(profile.user.is_active)
        self.assertEqual(self.auth(profile.user).get('/api/courses/').status_code, 200)


class BackfillApprovalCommandTests(BaseAPITest):
    def run_cmd(self, *args):
        from io import StringIO
        from django.core.management import call_command
        out = StringIO()
        call_command('backfill_approval', *args, stdout=out)
        return out.getvalue()

    def setUp(self):
        super().setUp()
        from payments.models import Enrollment, Order
        self.buyer = Factory.school_student(approved=False)
        Order.objects.create(user=self.buyer, payment_method='INSTAPAY')
        self.enrolled = Factory.school_student(approved=False)
        Enrollment.objects.create(user=self.enrolled, course=Factory.course())
        self.pending = Factory.school_student(approved=False)  # genuine pending sign-up, no activity
        self.staff = Factory.staff()

    def approved(self, user):
        return GeneralSecondaryStudent.objects.get(user=user).is_approved

    def test_dry_run_is_default_and_writes_nothing(self):
        out = self.run_cmd()
        self.assertIn('DRY RUN', out)
        self.assertIn('would approve 2 student(s)', out)
        self.assertNotIn(self.buyer.phone_number, out)  # phones are masked
        self.assertFalse(any(self.approved(u) for u in (self.buyer, self.enrolled, self.pending)))

    def test_apply_approves_only_students_with_activity(self):
        out = self.run_cmd('--apply', '--approved-by', self.staff.phone_number)
        self.assertIn('approved 2 student(s)', out)
        self.assertTrue(self.approved(self.buyer))
        self.assertTrue(self.approved(self.enrolled))
        self.assertFalse(self.approved(self.pending))
        self.assertEqual(GeneralSecondaryStudent.objects.get(user=self.buyer).approved_by, self.staff)

    def test_apply_requires_a_staff_approver(self):
        from django.core.management.base import CommandError
        with self.assertRaises(CommandError):
            self.run_cmd('--apply')
        with self.assertRaises(CommandError):
            self.run_cmd('--apply', '--approved-by', self.pending.phone_number)  # not staff
        self.assertFalse(self.approved(self.buyer))


class RegistrationRulesTests(BaseAPITest):
    """Distinct student/father/mother phones and nationality-driven document requirements."""

    def payload(self, **over):
        return SchoolRegistrationTests.payload(self, **over)

    def foreign_nationality(self):
        from settings_app.models import Nationality
        return Nationality.objects.get_or_create(name_ar='سودانية', defaults={'name_en': 'Sudanese'})[0]

    def test_father_phone_equal_to_student_phone_rejected(self):
        resp = self.client.post(URL, self.payload(father_phone='0100 555 0001'), format='multipart')
        self.assertEqual(resp.status_code, 400)
        self.assertIn('father_phone', resp.data)
        self.assertIn('الأب', str(resp.data['father_phone'][0]))
        self.assertEqual(User.objects.count(), 0)

    def test_mother_phone_equal_to_student_or_father_rejected(self):
        for mother in ('01005550001', '+201005550002'):
            resp = self.client.post(URL, self.payload(mother_phone=mother), format='multipart')
            self.assertEqual(resp.status_code, 400, mother)
            self.assertIn('mother_phone', resp.data)

    def test_egyptian_requires_national_id_not_foreign_docs(self):
        resp = self.client.post(URL, self.payload(national_id_card=''), format='multipart')
        self.assertEqual(resp.status_code, 400)
        self.assertEqual(set(resp.data), {'national_id_card'})
        self.assertEqual(self.client.post(URL, self.payload(), format='multipart').status_code, 201)

    def test_foreign_student_requires_foreign_docs_not_national_id(self):
        nat = self.foreign_nationality()
        resp = self.client.post(URL, self.payload(nationality=nat.pk, national_id_card=''), format='multipart')
        self.assertEqual(resp.status_code, 400)
        self.assertEqual(set(resp.data), {'passport_copy', 'residence_permit', 'original_nationality_doc'})
        resp = self.client.post(URL, self.payload(
            nationality=nat.pk, national_id_card='', passport_copy=image_upload(),
            residence_permit=image_upload(), original_nationality_doc=image_upload()), format='multipart')
        self.assertEqual(resp.status_code, 201, resp.content)
        self.assertFalse(GeneralSecondaryStudent.objects.get().national_id_card)

    def test_nationality_choices_expose_is_local(self):
        self.foreign_nationality()
        Factory.lookups()
        data = self.client.get('/api/settings/registration-choices/').data
        flags = {n['name_ar']: n['is_local'] for n in data['nationalities']}
        self.assertTrue(flags['مصرية'])
        self.assertFalse(flags['سودانية'])


class SuspensionTests(BaseAPITest):
    LOGIN = '/api/auth/login/'

    def setUp(self):
        super().setUp()
        self.student = Factory.school_student(approved=True)
        self.profile = self.student.student_profile
        self.staff = Factory.staff(roles=['Student Affairs'])

    def login(self, password=STRONG_PASSWORD):
        return self.client.post(self.LOGIN, {'phone_number': self.student.phone_number, 'password': password},
                                format='json')

    def test_suspend_approved_student_blocks_login_and_revokes_tokens(self):
        tokens = self.login().data
        resp = self.auth(self.staff).post(f'/api/dashboard/students/{self.profile.pk}/suspend/',
                                          {'reason': 'late payment'}, format='json')
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(resp.data['status'], 'suspended')
        self.assertEqual(resp.data['suspension_reason'], 'late payment')
        self.assertTrue(resp.data['is_approved'])  # approval history kept

        self.client.force_authenticate(user=None)
        # Existing access token rejected, refresh token revoked.
        self.client.credentials(HTTP_AUTHORIZATION=f'Bearer {tokens["access"]}')
        self.assertEqual(self.client.get('/api/courses/').status_code, 401)
        self.client.credentials()
        self.assertEqual(self.client.post('/api/auth/token/refresh/', {'refresh': tokens['refresh']},
                                          format='json').status_code, 401)
        # Correct password → explicit suspension message; wrong password → generic error.
        resp = self.login()
        self.assertEqual(resp.status_code, 401)
        self.assertIn('إيقاف', str(resp.data['detail']))
        self.assertNotIn('إيقاف', str(self.login('wrong-password').data['detail']))

    def test_approve_does_not_lift_suspension_but_unsuspend_does(self):
        from students.services import approve_student, suspend_student
        suspend_student(self.profile, self.staff)
        approve_student(self.profile, self.staff)
        self.student.refresh_from_db()
        self.assertFalse(self.student.is_active)

        resp = self.auth(self.staff).post(f'/api/dashboard/students/{self.profile.pk}/unsuspend/')
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.data['status'], 'approved')
        self.client.force_authenticate(user=None)
        self.assertEqual(self.login().status_code, 200)

    def test_status_filter(self):
        Factory.school_student(approved=False)
        from students.services import suspend_student
        suspend_student(self.profile, self.staff)
        c = self.auth(self.staff)
        ids = lambda st: {r['id'] for r in c.get(f'/api/dashboard/students/?status={st}').data['results']}
        self.assertEqual(ids('suspended'), {self.profile.pk})
        self.assertNotIn(self.profile.pk, ids('approved'))
        self.assertNotIn(self.profile.pk, ids('pending'))

    def test_suspend_requires_change_permission(self):
        sales = Factory.staff(roles=['Sales'])
        resp = self.auth(sales).post(f'/api/dashboard/students/{self.profile.pk}/suspend/')
        self.assertEqual(resp.status_code, 403)
        self.student.refresh_from_db()
        self.assertFalse(self.student.is_suspended)


class StaffEditStudentTests(BaseAPITest):
    def setUp(self):
        super().setUp()
        self.user = Factory.school_student(approved=False, father_phone='01011110001')
        self.profile = self.user.student_profile
        self.url = f'/api/dashboard/students/{self.profile.pk}/'

    def test_student_affairs_can_edit_details(self):
        staff = Factory.staff(roles=['Student Affairs'])
        resp = self.auth(staff).patch(self.url, {'school_name': 'New School', 'first_name': 'Omar'}, format='json')
        self.assertEqual(resp.status_code, 200, resp.content)
        self.profile.refresh_from_db()
        self.assertEqual((self.profile.school_name, self.profile.first_name), ('New School', 'Omar'))

    def test_without_change_permission_edit_is_forbidden(self):
        sales = Factory.staff(roles=['Sales'])
        self.assertEqual(self.auth(sales).patch(self.url, {'school_name': 'x'}, format='json').status_code, 403)

    def test_phone_rules_and_login_sync(self):
        staff = Factory.staff(roles=['Student Affairs'])
        c = self.auth(staff)
        bad = c.patch(self.url, {'father_phone': self.user.phone_number}, format='json')
        self.assertEqual(bad.status_code, 400)
        self.assertIn('father_phone', bad.data)
        taken = c.patch(self.url, {'personal_phone': '01011110001'}, format='json')  # the father's account
        self.assertIn('personal_phone', taken.data)
        ok = c.patch(self.url, {'personal_phone': '+20 155 000 0001'}, format='json')
        self.assertEqual(ok.status_code, 200, ok.content)
        self.user.refresh_from_db()
        self.assertEqual(self.user.phone_number, '01550000001')  # login number follows

    def test_parent_links_follow_phone_change(self):
        staff = Factory.staff(roles=['Student Affairs'])
        resp = self.auth(staff).patch(self.url, {'father_phone': '01022220002'}, format='json')
        self.assertEqual(resp.status_code, 200, resp.content)
        fathers = ParentStudentLink.objects.filter(student=self.profile, relation='FATHER')
        self.assertEqual([l.parent.phone_number for l in fathers], ['01022220002'])
        self.assertTrue(User.objects.filter(phone_number='01011110001').exists())  # old parent account kept

    def test_create_and_delete_not_allowed(self):
        root = Factory.staff(superuser=True)
        c = self.auth(root)
        self.assertEqual(c.post('/api/dashboard/students/', {}, format='json').status_code, 405)
        self.assertEqual(c.delete(self.url).status_code, 405)


class PendingStudentMeTests(BaseAPITest):
    def test_me_reports_unapproved(self):
        user = Factory.school_student(approved=False)
        self.assertFalse(self.auth(user).get('/api/auth/me/').data['is_approved'])
        self.assertEqual(self.auth(user).get('/api/courses/').status_code, 403)


class MeGradeLabelTests(BaseAPITest):
    """/api/auth/me/ grade_label (design fix plan PR 9): the school student's grade for the v2 header identity card."""

    def test_school_student_gets_the_grade_shown_to_them(self):
        user = Factory.school_student(grade='2')
        self.assertEqual(self.auth(user).get('/api/auth/me/').data['grade_label'], 'الثاني الثانوي')

    def test_other_accounts_get_an_empty_label(self):
        from accounts.models import User
        parent = User.objects.create_user(phone_number=Factory.phone(), password='x-Strong-Pass-123', user_type='PARENT')
        self.assertEqual(self.auth(parent).get('/api/auth/me/').data['grade_label'], '')
