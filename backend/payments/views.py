from decimal import Decimal

from django.db import transaction
from django.shortcuts import get_object_or_404
from rest_framework import status
from accounts.access import IsApprovedStudentOrStaff
from rest_framework.response import Response
from rest_framework.views import APIView

from courses.models import Course
from .models import Cart, CartItem, Order, OrderItem, Enrollment
from .serializers import CartSerializer, OrderSerializer, EnrollmentSerializer
from .choices import PAYMENT_METHOD_CHOICES

VALID_PAYMENT_METHODS = {code for code, _ in PAYMENT_METHOD_CHOICES}


def get_or_create_cart(user):
    cart, _ = Cart.objects.get_or_create(user=user)
    return cart


class CartView(APIView):
    """GET the current user's cart."""
    permission_classes = [IsApprovedStudentOrStaff]

    def get(self, request):
        cart = get_or_create_cart(request.user)
        return Response(CartSerializer(cart, context={'request': request}).data)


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
        if Enrollment.objects.filter(user=request.user, course=course).exists():
            return Response(
                {'detail': 'أنت تمتلك هذا الكورس بالفعل.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        cart = get_or_create_cart(request.user)
        CartItem.objects.get_or_create(cart=cart, course=course)
        cart.save()  # bump updated_at
        return Response(
            CartSerializer(cart, context={'request': request}).data,
            status=status.HTTP_201_CREATED,
        )


class RemoveCartItemView(APIView):
    permission_classes = [IsApprovedStudentOrStaff]

    def delete(self, request, course_id):
        cart = get_or_create_cart(request.user)
        CartItem.objects.filter(cart=cart, course_id=course_id).delete()
        cart.save()
        return Response(CartSerializer(cart, context={'request': request}).data)


class ClearCartView(APIView):
    permission_classes = [IsApprovedStudentOrStaff]

    def post(self, request):
        cart = get_or_create_cart(request.user)
        cart.items.all().delete()
        cart.save()
        return Response(CartSerializer(cart, context={'request': request}).data)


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

        cart = get_or_create_cart(request.user)
        items = list(cart.items.select_related('course').all())

        # Only bill courses that are payable and not already owned.
        owned_ids = set(
            Enrollment.objects.filter(user=request.user).values_list('course_id', flat=True)
        )
        payable = [
            it for it in items
            if it.course and not it.course.is_free and it.course_id not in owned_ids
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
