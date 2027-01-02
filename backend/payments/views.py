from decimal import Decimal

from django.db import transaction
from django.db.models import Prefetch, prefetch_related_objects
from django.shortcuts import get_object_or_404
from rest_framework import status
from accounts.access import IsApprovedStudentOrStaff
from accounts.erasure import hold_account
from rest_framework.response import Response
from rest_framework.views import APIView

from core.feature_flags import is_enabled
from courses.models import Course
from .access import valid_enrollments
from .models import Cart, CartItem, Order, OrderItem, Enrollment
from .serializers import CartSerializer, OrderSerializer, EnrollmentSerializer
from .choices import PAYMENT_METHOD_CHOICES

VALID_PAYMENT_METHODS = {code for code, _ in PAYMENT_METHOD_CHOICES}


def get_or_create_cart(user):
    cart, _ = Cart.objects.get_or_create(user=user)
    return cart


def with_items(cart):
    """Load the cart's items, their courses (with the level) and the courses' legacy modules in three queries,
    so CartSerializer (items, item_count, total, module_count) no longer queries per item (readiness item 7)."""
    prefetch_related_objects([cart], Prefetch('items', queryset=CartItem.objects.select_related('course__english_level')),
                             'items__course__modules')
    return cart


class CartView(APIView):
    """GET the current user's cart."""
    permission_classes = [IsApprovedStudentOrStaff]

    def get(self, request):
        cart = get_or_create_cart(request.user)
        return Response(CartSerializer(with_items(cart), context={'request': request}).data)


class AddToCartView(APIView):
    permission_classes = [IsApprovedStudentOrStaff]

    def post(self, request):
        course_id = request.data.get('course_id')
        if not course_id:
            return Response({'detail': 'course_id مطلوب.'}, status=status.HTTP_400_BAD_REQUEST)

        course = get_object_or_404(Course, pk=course_id, is_active=True)

        if course.is_free:
            return Response(
                {'detail': 'هذا الكورس مجاني ومتاح بالفعل دون شراء.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if valid_enrollments(user=request.user, course=course).exists():
            return Response(
                {'detail': 'أنت تمتلك هذا الكورس بالفعل.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if course.access_closed():
            return Response({'detail': 'انتهى موعد الاشتراك في هذا الكورس.', 'code': 'course_closed'},
                            status=status.HTTP_400_BAD_REQUEST)

        cart = get_or_create_cart(request.user)
        if not is_enabled('cart'):
            # No multi-course cart on this server: "Buy now" keeps exactly one course in the cart.
            cart.items.exclude(course=course).delete()
        CartItem.objects.get_or_create(cart=cart, course=course)
        cart.save()  # bump updated_at
        return Response(
            CartSerializer(with_items(cart), context={'request': request}).data,
            status=status.HTTP_201_CREATED,
        )


class RemoveCartItemView(APIView):
    permission_classes = [IsApprovedStudentOrStaff]

    def delete(self, request, course_id):
        cart = get_or_create_cart(request.user)
        CartItem.objects.filter(cart=cart, course_id=course_id).delete()
        cart.save()
        return Response(CartSerializer(with_items(cart), context={'request': request}).data)


class ClearCartView(APIView):
    permission_classes = [IsApprovedStudentOrStaff]

    def post(self, request):
        cart = get_or_create_cart(request.user)
        cart.items.all().delete()
        cart.save()
        return Response(CartSerializer(with_items(cart), context={'request': request}).data)


class CheckoutView(APIView):
    """Turn the current cart into a PENDING order.

    There is no real payment gateway: the payment method is a dummy. The order
    is created as PENDING and the team grants the license (marks it paid) from
    the Django admin, which unlocks the course content for the student.
    """
    permission_classes = [IsApprovedStudentOrStaff]

    @transaction.atomic
    def post(self, request):
        payment_method = request.data.get('payment_method')
        if payment_method not in VALID_PAYMENT_METHODS:
            return Response(
                {'detail': 'طريقة دفع غير صالحة.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        hold_account(request.user.pk)   # no order for an account erased meanwhile
        cart = get_or_create_cart(request.user)
        items = list(cart.items.select_related('course').all())

        # Only bill courses that are payable and not already owned.
        owned_ids = set(valid_enrollments(user=request.user).values_list('course_id', flat=True))
        payable = [
            it for it in items
            if it.course and not it.course.is_free and it.course_id not in owned_ids
            and not it.course.access_closed()
        ]

        if not payable:
            return Response(
                {'detail': 'لا توجد كورسات قابلة للشراء في سلتك.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        total = sum((it.course.price for it in payable), Decimal('0'))
        order = Order.objects.create(
            user=request.user,
            payment_method=payment_method,
            total_amount=total,
        )
        OrderItem.objects.bulk_create([
            OrderItem(order=order, course=it.course, title=it.course.title, price=it.course.price)
            for it in payable
        ])

        # Empty the cart once the order is placed.
        cart.items.all().delete()
        cart.save()

        return Response(
            OrderSerializer(order, context={'request': request}).data,
            status=status.HTTP_201_CREATED,
        )


class OrderListView(APIView):
    permission_classes = [IsApprovedStudentOrStaff]

    def get(self, request):
        orders = (
            Order.objects.filter(user=request.user)
            .prefetch_related('items')
            .order_by('-created_at')
        )
        return Response(OrderSerializer(orders, many=True, context={'request': request}).data)


class OrderDetailView(APIView):
    permission_classes = [IsApprovedStudentOrStaff]

    def get(self, request, pk):
        order = get_object_or_404(
            Order.objects.prefetch_related('items'), pk=pk, user=request.user
        )
        return Response(OrderSerializer(order, context={'request': request}).data)


class EnrollmentListView(APIView):
    permission_classes = [IsApprovedStudentOrStaff]

    def get(self, request):
        enrollments = (
            Enrollment.objects.filter(user=request.user)
            .select_related('course', 'course__english_level')
            .order_by('-created_at')
        )
        return Response(EnrollmentSerializer(enrollments, many=True, context={'request': request}).data)


class OrderProofView(APIView):
    """POST /api/payments/orders/<id>/proof/ (multipart): the student uploads a payment screenshot
    or PDF receipt for an unpaid order, with an optional transaction number and note. Staff then
    review it on the dashboard Orders page. Re-uploading replaces the previous proof."""
    permission_classes = [IsApprovedStudentOrStaff]

    def post(self, request, pk):
        from django.utils import timezone
        from rest_framework.exceptions import ValidationError

        from accounts.security_log import log_event
        from media_access.validators import validate_document_upload, validate_image_upload
        from .choices import ORDER_STATUS_PENDING
        order = get_object_or_404(Order, pk=pk, user=request.user)
        if order.status != ORDER_STATUS_PENDING:
            raise ValidationError({'detail': 'لا يمكن رفع إثبات دفع لهذا الطلب.'})
        f = request.FILES.get('proof')
        if f is None:
            raise ValidationError({'proof': 'اختر صورة إيصال الدفع.'})
        if f.name.lower().endswith('.pdf'):
            validate_document_upload(f)
        else:
            validate_image_upload(f)
        reference = (request.data.get('payment_reference') or '').strip()[:100]
        note = (request.data.get('note') or '').strip()[:1000]
        with transaction.atomic():
            hold_account(request.user.pk)   # before the file is stored: erased meanwhile, nothing of it stays
            old = order.payment_proof.name if order.payment_proof else None
            order.payment_proof.save(f'{order.reference}_{f.name[-40:]}', f, save=False)
            order.payment_reference, order.proof_note = reference, note
            order.proof_status = Order.PROOF_SUBMITTED
            order.proof_uploaded_at = timezone.now()
            order.proof_rejection_reason = ''
            order.save(update_fields=['payment_proof', 'payment_reference', 'proof_note', 'proof_status',
                                      'proof_uploaded_at', 'proof_rejection_reason'])
        if old and old != order.payment_proof.name:
            order.payment_proof.storage.delete(old)
        log_event('payment_proof_uploaded', request, user=request.user, order=order.reference)
        return Response(OrderSerializer(order, context={'request': request}).data)
