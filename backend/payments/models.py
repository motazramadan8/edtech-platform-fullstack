import contextlib
import contextvars
import uuid
from datetime import timezone as dt_timezone
from decimal import ROUND_HALF_UP, Decimal

from django.conf import settings
from django.contrib.auth import get_user_model
from django.db import models, transaction
from django.utils import timezone

from courses.models import Course
from .choices import (
    ORDER_STATUS_CHOICES, ORDER_STATUS_PENDING, ORDER_STATUS_PAID,
    PAYMENT_METHOD_CHOICES,
    ENROLLMENT_SOURCE_CHOICES, ENROLLMENT_SOURCE_PURCHASE,
)


class OrderCourseClosed(Exception):
    """Approving the order would grant access to a course whose fixed end date has passed."""
    def __init__(self, titles):
        super().__init__(', '.join(titles))
        self.titles = titles


class OrderNotPending(Exception):
    """The order does not wait for a decision any more (it was cancelled): staff cannot approve it."""


class OrderAccountErased(Exception):
    """The student's account was deleted (accounts/erasure.py): nobody can use the course, so the order is no sale. It can
    only be cancelled."""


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
    # When access ends; empty = lifetime (every enrollment before this field, and every course without a time limit).
    # Set from the course's rule when the enrollment is created (approval = the start), extended by staff, reset on
    # renewal. After it passes, content access is closed; the student's data and results stay.
    expires_at = models.DateTimeField(null=True, blank=True, db_index=True, verbose_name='ينتهي الوصول في')

    class Meta:
        verbose_name = 'ترخيص وصول'
        verbose_name_plural = 'تراخيص الوصول'
        unique_together = ('user', 'course')
        ordering = ['-created_at']

    def __str__(self):
        return f'{self.user} → {self.course}'

    def save(self, *args, **kwargs):
        if self._state.adding and self.expires_at is None and self.course_id:
            self.expires_at = self.course.access_end()
        super().save(*args, **kwargs)

    @property
    def is_expired(self):
        from core.feature_flags import is_enabled
        return is_enabled('course_access_duration') and self.expires_at is not None and self.expires_at <= timezone.now()

    def renew(self, order=None, source=None):
        """A fresh period under the course's CURRENT rule: a new purchase (`order`), or a free staff re-grant
        (`source`, e.g. ADMIN). A free re-grant records its true source and drops the link to the old purchase order
        (that order stays as history); it is never recorded as a purchase."""
        self.expires_at = self.course.access_end()
        fields = ['expires_at']
        if order is not None:
            self.order = order
            fields.append('order')
        elif source is not None and source != ENROLLMENT_SOURCE_PURCHASE:
            self.source = source
            self.order = None
            fields += ['source', 'order']
        self.save(update_fields=fields)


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
        # A change into or out of PAID records a SaleEvent in the same transaction (real-time sales events). The row is
        # locked and its STORED status and total read, so a stale in-memory copy never decides: a save whose
        # update_fields leave out `status` cannot change it (a proof upload racing an approval records nothing).
        update_fields = kwargs.get('update_fields')
        writes_status = update_fields is None or 'status' in update_fields
        with transaction.atomic():
            before = stored_total = None
            if self.pk is not None and writes_status:
                stored = (Order.objects.select_for_update().filter(pk=self.pk)
                          .values_list('status', 'total_amount').first())
                if stored:
                    before, stored_total = stored
            super().save(*args, **kwargs)
            if not writes_status or SaleEvent.recording_off():
                return
            writes_total = update_fields is None or 'total_amount' in update_fields
            total = self.total_amount if writes_total or stored_total is None else stored_total
            if before != ORDER_STATUS_PAID and self.status == ORDER_STATUS_PAID:
                SaleEvent.record(self, SaleEvent.KIND_PAID, self.paid_at or timezone.now(), total)
            elif (before == ORDER_STATUS_PAID and self.status != ORDER_STATUS_PAID
                  and self.sale_events.order_by('-id').values_list('kind', flat=True).first() == SaleEvent.KIND_PAID):
                # only a sale the panel was told about is reversed (an order paid before the outbox existed is not)
                SaleEvent.record(self, SaleEvent.KIND_REVERSED, timezone.now(), total)

    def closed_courses(self):
        """Titles of courses in this order whose fixed end date has already passed: an approval now would grant
        access that is already over (the teacher sets a new date, or the order is handled by hand)."""
        return [i.course.title for i in self.items.select_related('course') if i.course and i.course.access_closed()]

    def lock_with_account(self):
        """Inside a transaction: the student's account row, then this order's, then both as they are now. The one lock order of
        every decision on an order (accounts.erasure.hold_account): an erasure holds the account and wants its orders, so an
        approval that held the order and wanted the account would wait for it for ever. The erased check comes after."""
        account = get_user_model()._base_manager.select_for_update(no_key=True).get(pk=self.user_id)
        self.refresh_from_db(from_queryset=Order.objects.select_for_update(of=('self',)))
        self.user = account

    @transaction.atomic
    def approve(self):
        """Staff approve a request: only one that still waits, decided on the locked row (another staff member may have
        cancelled it since the page was opened). A paid order stays as it is. Raises OrderNotPending, and
        OrderAccountErased when the student was deleted."""
        self.lock_with_account()
        if self.status not in (ORDER_STATUS_PENDING, ORDER_STATUS_PAID):
            raise OrderNotPending(self.status)
        if self.status == ORDER_STATUS_PENDING and self.user.erased_at is not None:
            raise OrderAccountErased
        self.mark_paid()

    @transaction.atomic
    def mark_paid(self):
        """Grant licenses for every course in the order and mark it paid.

        This is what happens when the team approves a checkout request and
        hands over the license (there is no real payment gateway yet).
        """
        if self.status == ORDER_STATUS_PAID:
            return
        closed = self.closed_courses()
        if closed:
            raise OrderCourseClosed(closed)
        self.status = ORDER_STATUS_PAID
        self.paid_at = timezone.now()
        self.save(update_fields=['status', 'paid_at'])
        for item in self.items.select_related('course').all():
            enrollment, created = Enrollment.objects.get_or_create(
                user=self.user,
                course=item.course,
                defaults={'source': ENROLLMENT_SOURCE_PURCHASE, 'order': self},
            )
            if not created and enrollment.is_expired:
                enrollment.renew(order=self)   # price paid = the price at renewal time (the cart's course price)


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


class SaleEvent(models.Model):
    """The durable outbox of real-time sales events (Supervisor 16 Dec 11:40; control plane `edtech-sales/1`).

    One row per change of an order into PAID ("paid") or out of it ("reversed"), written by ``Order.save`` in the
    same transaction as the change: a rolled-back change records nothing, a committed one cannot lose its event.
    Append-only and never deleted (the panel's data is never deleted either; ``delivered_at`` marks what the reporting
    agent handed over). Only what commission needs: no user, name, phone, email or course.

    The reporting agent reads the undelivered rows (``GET /internal/sales-events/``), sends them to the panel and acks
    them by id (``POST /internal/sales-events/ack/``). ``event_id`` is the panel's idempotency key: a resend after a
    crash between the panel's answer and the ack is a duplicate there, not a second sale.

    ``seq`` is gapless and strictly increasing (the panel alerts on a gap). It is NOT the table id: PostgreSQL spends an
    id on a rolled-back insert, and ids commit out of order. It is given at the first read (``assign_seq``), in commit
    order as the reader sees it, under a row lock, and never changes afterwards.
    """
    KIND_PAID, KIND_REVERSED = 'paid', 'reversed'
    KIND_CHOICES = [(KIND_PAID, 'paid'), (KIND_REVERSED, 'reversed')]
    EXPONENT = 2  # Order.total_amount has 2 decimal places
    SEQ_BATCH = 1000

    id = models.BigAutoField(primary_key=True)
    event_id = models.UUIDField(default=uuid.uuid4, unique=True, editable=False)
    seq = models.BigIntegerField(null=True, blank=True, unique=True)
    # SET_NULL: deleting a user (CASCADE to the order) or an order must keep working; the event keeps order_ref
    order = models.ForeignKey(Order, on_delete=models.SET_NULL, null=True, blank=True, related_name='sale_events')
    order_ref = models.CharField(max_length=12)
    kind = models.CharField(max_length=10, choices=KIND_CHOICES)
    amount_minor = models.BigIntegerField()
    currency = models.CharField(max_length=3)
    occurred_at = models.DateTimeField()
    order_status = models.CharField(max_length=10)
    created_at = models.DateTimeField(auto_now_add=True)
    delivered_at = models.DateTimeField(null=True, blank=True, db_index=True)

    class Meta:
        ordering = ['id']

    _off = contextvars.ContextVar('sale_events_off', default=False)

    @classmethod
    @contextlib.contextmanager
    def not_recorded(cls):
        """Orders saved inside record no sales events: demo data (seed_demo) is never a sale for the panel."""
        token = cls._off.set(True)
        try:
            yield
        finally:
            cls._off.reset(token)

    @classmethod
    def recording_off(cls):
        return cls._off.get()

    @classmethod
    def record(cls, order, kind, occurred_at, total):
        quantum = Decimal(1).scaleb(-cls.EXPONENT)
        amount = Decimal(str(total)).quantize(quantum, rounding=ROUND_HALF_UP).scaleb(cls.EXPONENT)
        return cls.objects.create(
            order=order, order_ref=order.reference, kind=kind, amount_minor=int(amount),
            currency=settings.CLIENT['CURRENCY'],
            occurred_at=occurred_at, order_status=order.status,
        )

    @classmethod
    def assign_seq(cls):
        """Give the next seq numbers to every committed event that has none, oldest id first. Two readers at once
        serialise on the row locks; the second re-reads the rows after the first commits and finds them numbered."""
        with transaction.atomic():
            # seq follows commit/read order, not occurred_at; at most SEQ_BATCH a call (a long agent outage never
            # makes one huge lock and update: the next read numbers the rest)
            fresh = list(cls.objects.select_for_update().filter(seq__isnull=True).order_by('id')[:cls.SEQ_BATCH])
            if not fresh:
                return
            last = cls.objects.filter(seq__isnull=False).aggregate(m=models.Max('seq'))['m'] or 0
            for n, row in enumerate(fresh, start=last + 1):
                row.seq = n
            cls.objects.bulk_update(fresh, ['seq'])

    def as_event(self):
        return {
            'event_id': str(self.event_id), 'seq': self.seq, 'order_ref': self.order_ref, 'kind': self.kind,
            'amount_minor': self.amount_minor, 'currency': self.currency, 'exponent': self.EXPONENT,
            'occurred_at': self.occurred_at.astimezone(dt_timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),
            'order_status': self.order_status,
        }
