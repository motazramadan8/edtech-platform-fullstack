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
