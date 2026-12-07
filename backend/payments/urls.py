from django.urls import path

from core.feature_entitlements import gated

from .views import (
    CartView, AddToCartView, RemoveCartItemView, ClearCartView,
    CheckoutView, OrderListView, OrderDetailView, OrderProofView, EnrollmentListView,
)

urlpatterns = [
    path('cart/', gated('online_sales', CartView.as_view()), name='cart'),
    path('cart/items/', gated('online_sales', AddToCartView.as_view()), name='cart-add'),
    path('cart/items/<int:course_id>/', gated('online_sales', RemoveCartItemView.as_view()), name='cart-remove'),
    path('cart/clear/', gated('online_sales', ClearCartView.as_view()), name='cart-clear'),
    path('checkout/', gated('online_sales', CheckoutView.as_view()), name='checkout'),
    path('orders/', gated('online_sales', OrderListView.as_view()), name='order-list'),
    path('orders/<int:pk>/', gated('online_sales', OrderDetailView.as_view()), name='order-detail'),
    path('orders/<int:pk>/proof/', gated('online_sales', OrderProofView.as_view()), name='order-proof'),
    # Core (all-modules-behind-flags.md §2.1): enrollment is access control, not sales; never gated.
    path('enrollments/', EnrollmentListView.as_view(), name='enrollment-list'),
]
