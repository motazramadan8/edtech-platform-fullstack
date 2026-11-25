"""Proof of payment: student uploads a transfer screenshot, staff approve or reject it."""
from django.core.files.uploadedfile import SimpleUploadedFile

from accounts.roles import ROLE_SALES, ROLE_TEACHER
from core.testing import BaseAPITest, Factory, image_upload
from payments.models import Enrollment, Order, OrderItem


class PaymentProofTests(BaseAPITest):
    def setUp(self):
        super().setUp()
        self.student = Factory.school_student()
        self.course = Factory.course(price='300')
        self.order = Order.objects.create(user=self.student, payment_method='INSTAPAY', total_amount=300)
        OrderItem.objects.create(order=self.order, course=self.course, title='C', price=300)
        self.url = f'/api/payments/orders/{self.order.id}/proof/'

    def upload(self, user=None, f=None, **extra):
        c = self.auth(user or self.student)
        return c.post(self.url, {'proof': f or image_upload('receipt.png'), **extra}, format='multipart')

    def test_student_uploads_and_staff_approves(self):
        resp = self.upload(payment_reference='TX-123', note='paid from my father\'s account')
        self.assertEqual(resp.status_code, 200, resp.data)
        self.assertEqual(resp.data['proof_status'], 'SUBMITTED')
        self.assertIn('/api/media/f/', resp.data['proof_url'])
        sales = self.auth(Factory.staff(roles=[ROLE_SALES]))
        queue = sales.get('/api/dashboard/orders/', {'proof': 'SUBMITTED', 'page': 1}).data
        self.assertEqual(queue['count'], 1)
        row = queue['results'][0]
        self.assertEqual((row['payment_reference'], row['proof_is_pdf']), ('TX-123', False))
        self.assertEqual(sales.get('/api/dashboard/orders/summary/').data['proofs_to_review'], 1)
        done = sales.post(f'/api/dashboard/orders/{self.order.id}/approve/').data
        self.assertEqual((done['status'], done['proof_status']), ('PAID', 'ACCEPTED'))
        self.assertTrue(Enrollment.objects.filter(user=self.student, course=self.course).exists())

    def test_reject_then_reupload(self):
        self.upload()
        sales = self.auth(Factory.staff(roles=[ROLE_SALES]))
        self.assertEqual(sales.post(f'/api/dashboard/orders/{self.order.id}/reject_proof/', {}, format='json').status_code, 400)
        r = sales.post(f'/api/dashboard/orders/{self.order.id}/reject_proof/', {'reason': 'Amount is 150, not 300'}, format='json')
        self.assertEqual(r.data['proof_status'], 'REJECTED')
        mine = self.auth(self.student).get(f'/api/payments/orders/{self.order.id}/').data
        self.assertEqual((mine['proof_status'], mine['proof_rejection_reason']), ('REJECTED', 'Amount is 150, not 300'))
        again = self.upload()
        self.assertEqual((again.data['proof_status'], again.data['proof_rejection_reason']), ('SUBMITTED', ''))

    def test_pdf_receipt_accepted_and_bad_files_refused(self):
        pdf = SimpleUploadedFile('receipt.pdf', b'%PDF-1.4\n%test\n', content_type='application/pdf')
        self.assertEqual(self.upload(f=pdf).status_code, 200)
        fake = SimpleUploadedFile('receipt.png', b'not an image at all', content_type='image/png')
        self.assertEqual(self.upload(f=fake).status_code, 400)
        exe = SimpleUploadedFile('virus.pdf', b'MZ\x90\x00', content_type='application/pdf')
        self.assertEqual(self.upload(f=exe).status_code, 400)

    def test_ownership_and_state(self):
        other = Factory.school_student()
        self.assertEqual(self.upload(user=other).status_code, 404)
        self.order.mark_paid()
        self.assertEqual(self.upload().status_code, 400)  # already paid
        self.assertIsNone(self.auth(self.student).get(f'/api/payments/orders/{self.order.id}/').data['payment_details'])

    def test_teacher_cannot_review(self):
        self.upload()
        t = self.auth(Factory.staff(roles=[ROLE_TEACHER]))
        self.assertEqual(t.post(f'/api/dashboard/orders/{self.order.id}/reject_proof/', {'reason': 'x'}, format='json').status_code, 403)
