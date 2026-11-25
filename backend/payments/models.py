import uuid
from decimal import Decimal

from django.conf import settings
from django.db import models, transaction
from django.utils import timezone

from courses.models import Course
from .choices import (
    ORDER_STATUS_CHOICES, ORDER_STATUS_PENDING, ORDER_STATUS_PAID,
    PAYMENT_METHOD_CHOICES,
    ENROLLMENT_SOURCE_CHOICES, ENROLLMENT_SOURCE_PURCHASE,
)


class Enrollment(models.Model):
    """A granted license: this user may access this course's content."""
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE,
        related_name='enrollments', verbose_name='المستخدم'
    )
    # PROTECT: a paid license must never disappear because a course was deleted.
    course = models.ForeignKey(
        Course, on_delete=models.PROTECT,
        related_name='enrollments', verbose_name='الكورس'
    )
    source = models.CharField(
        max_length=10, choices=ENROLLMENT_SOURCE_CHOICES,
        default=ENROLLMENT_SOURCE_PURCHASE, verbose_name='مصدر الترخيص'
    )
    order = models.ForeignKey(
        'Order', on_delete=models.SET_NULL, null=True, blank=True,
        related_name='enrollments', verbose_name='الطلب'
    )
    created_at = models.DateTimeField(auto_now_add=True, verbose_name='تاريخ التفعيل')

    class Meta:
        verbose_name = 'ترخيص وصول'
        verbose_name_plural = 'تراخيص الوصول'
        unique_together = ('user', 'course')
        ordering = ['-created_at']

    def __str__(self):
        return f'{self.user} → {self.course}'


class Cart(models.Model):
    user = models.OneToOneField(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE,
        related_name='cart', verbose_name='المستخدم'
    )
    updated_at = models.DateTimeField(auto_now=True, verbose_name='آخر تحديث')

    class Meta:
        verbose_name = 'سلة'
        verbose_name_plural = 'السلات'

    def __str__(self):
        return f'سلة {self.user}'

    @property
    def total(self):
        return sum((item.course.price for item in self.items.all()), Decimal('0'))


class CartItem(models.Model):
    cart = models.ForeignKey(Cart, on_delete=models.CASCADE, related_name='items', verbose_name='السلة')
    course = models.ForeignKey(Course, on_delete=models.CASCADE, related_name='+', verbose_name='الكورس')
    added_at = models.DateTimeField(auto_now_add=True, verbose_name='تاريخ الإضافة')

    class Meta:
        verbose_name = 'عنصر سلة'
        verbose_name_plural = 'عناصر السلة'
        unique_together = ('cart', 'course')
        ordering = ['-added_at']

    def __str__(self):
        return f'{self.cart.user} — {self.course}'


class Order(models.Model):
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE,
        related_name='orders', verbose_name='المستخدم'
    )
    reference = models.CharField(max_length=12, unique=True, editable=False, verbose_name='رقم الطلب')
    status = models.CharField(
        max_length=10, choices=ORDER_STATUS_CHOICES,
        default=ORDER_STATUS_PENDING, verbose_name='الحالة'
    )
    payment_method = models.CharField(
        max_length=15, choices=PAYMENT_METHOD_CHOICES, verbose_name='طريقة الدفع'
    )
    total_amount = models.DecimalField(max_digits=10, decimal_places=2, default=0, verbose_name='الإجمالي')
    created_at = models.DateTimeField(auto_now_add=True, verbose_name='تاريخ الطلب')
    paid_at = models.DateTimeField(null=True, blank=True, verbose_name='تاريخ التفعيل')

    # Proof of payment uploaded by the student (transfer screenshot / receipt), reviewed by staff.
    PROOF_NONE, PROOF_SUBMITTED, PROOF_REJECTED, PROOF_ACCEPTED = 'NONE', 'SUBMITTED', 'REJECTED', 'ACCEPTED'
    PROOF_STATUS_CHOICES = [
        (PROOF_NONE, 'لم يُرفع إثبات'), (PROOF_SUBMITTED, 'بانتظار المراجعة'),
        (PROOF_REJECTED, 'مرفوض — يُرجى إعادة الرفع'), (PROOF_ACCEPTED, 'مقبول'),
    ]
    payment_proof = models.FileField(upload_to='payments/proofs/', blank=True, verbose_name='إثبات الدفع')  # private
    payment_reference = models.CharField(max_length=100, blank=True, default='', verbose_name='رقم العملية / رقم المحوِّل')
    proof_note = models.TextField(blank=True, default='', verbose_name='ملاحظة الطالب')
    proof_status = models.CharField(max_length=10, choices=PROOF_STATUS_CHOICES, default=PROOF_NONE, db_index=True,
                                    verbose_name='حالة إثبات الدفع')
    proof_uploaded_at = models.DateTimeField(null=True, blank=True, verbose_name='تاريخ رفع الإثبات')
    proof_rejection_reason = models.TextField(blank=True, default='', verbose_name='سبب رفض الإثبات')
    reviewed_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True,
                                    related_name='+', verbose_name='راجعه')
    reviewed_at = models.DateTimeField(null=True, blank=True, verbose_name='تاريخ المراجعة')

    class Meta:
        verbose_name = 'طلب شراء'
        verbose_name_plural = 'طلبات الشراء'
        ordering = ['-created_at']

    def __str__(self):
        return f'طلب #{self.reference} — {self.user}'

    def save(self, *args, **kwargs):
        if not self.reference:
            self.reference = uuid.uuid4().hex[:10].upper()
        super().save(*args, **kwargs)

    @transaction.atomic
    def mark_paid(self):
        """Grant licenses for every course in the order and mark it paid.

        This is what happens when the team approves a checkout request and
        hands over the license (there is no real payment gateway yet).
        """
        if self.status == ORDER_STATUS_PAID:
            return
        self.status = ORDER_STATUS_PAID
        self.paid_at = timezone.now()
        self.save(update_fields=['status', 'paid_at'])
        for item in self.items.select_related('course').all():
            Enrollment.objects.get_or_create(
                user=self.user,
                course=item.course,
                defaults={'source': ENROLLMENT_SOURCE_PURCHASE, 'order': self},
            )


class OrderItem(models.Model):
    order = models.ForeignKey(Order, on_delete=models.CASCADE, related_name='items', verbose_name='الطلب')
    course = models.ForeignKey(Course, on_delete=models.SET_NULL, null=True, related_name='+', verbose_name='الكورس')
    title = models.CharField(max_length=200, verbose_name='عنوان الكورس')
    price = models.DecimalField(max_digits=8, decimal_places=2, verbose_name='السعر')

    class Meta:
        verbose_name = 'عنصر طلب'
        verbose_name_plural = 'عناصر الطلب'

    def __str__(self):
        return f'{self.title} ({self.price})'
