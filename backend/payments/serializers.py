from rest_framework import serializers

from courses.models import Course
from .models import Cart, CartItem, Order, OrderItem, Enrollment


class CartCourseSerializer(serializers.ModelSerializer):
    """Compact course representation for cart / order line items."""
    english_level_name = serializers.CharField(source='english_level.name_ar', read_only=True, default=None)

    class Meta:
        model = Course
        fields = ('id', 'title', 'thumbnail', 'price', 'is_free', 'english_level_name', 'module_count')

    module_count = serializers.IntegerField(source='modules.count', read_only=True)


class CartItemSerializer(serializers.ModelSerializer):
    course = CartCourseSerializer(read_only=True)

    class Meta:
        model = CartItem
        fields = ('id', 'course', 'added_at')


class CartSerializer(serializers.ModelSerializer):
    items = CartItemSerializer(many=True, read_only=True)
    total = serializers.DecimalField(max_digits=10, decimal_places=2, read_only=True)
    item_count = serializers.IntegerField(source='items.count', read_only=True)

    class Meta:
        model = Cart
        fields = ('id', 'items', 'total', 'item_count', 'updated_at')


class OrderItemSerializer(serializers.ModelSerializer):
    course_id = serializers.IntegerField(source='course.id', read_only=True, default=None)
    thumbnail = serializers.ImageField(source='course.thumbnail', read_only=True, default=None)

    class Meta:
        model = OrderItem
        fields = ('id', 'course_id', 'title', 'price', 'thumbnail')


class OrderSerializer(serializers.ModelSerializer):
    items = OrderItemSerializer(many=True, read_only=True)
    status_display = serializers.CharField(source='get_status_display', read_only=True)
    payment_method_display = serializers.CharField(source='get_payment_method_display', read_only=True)
    proof_url = serializers.SerializerMethodField()
    payment_details = serializers.SerializerMethodField()

    class Meta:
        model = Order
        fields = (
            'id', 'reference', 'status', 'status_display',
            'payment_method', 'payment_method_display',
            'total_amount', 'created_at', 'paid_at', 'items',
            'proof_status', 'proof_url', 'proof_uploaded_at', 'proof_rejection_reason', 'payment_reference',
            'payment_details',
        )

    def get_proof_url(self, obj):
        from media_access.signing import signed_url
        return signed_url(obj.payment_proof, self.context.get('request'))

    def get_payment_details(self, obj):
        """Where to send the money — only while the order is unpaid."""
        from django.conf import settings
        if obj.status != 'PENDING':
            return None
        p = settings.CLIENT.get('PAYMENT', {})
        return {'instapay': p.get('INSTAPAY', ''), 'wallet': p.get('WALLET', ''),
                'instructions': p.get('INSTRUCTIONS', '')}


class EnrollmentSerializer(serializers.ModelSerializer):
    course = CartCourseSerializer(read_only=True)
    is_expired = serializers.BooleanField(read_only=True)

    class Meta:
        model = Enrollment
        fields = ('id', 'course', 'source', 'created_at', 'expires_at', 'is_expired')
