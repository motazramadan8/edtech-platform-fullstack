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
            'password': STRONG_PASSWORD, 'confirm_password': STRONG_PASSWORD,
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
            self.assertEqual(list(model_admin.get_actions(self._admin_request()))[-1], 'approve_selected')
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
