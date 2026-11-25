from django.urls import path
from .views import (
    CartView, AddToCartView, RemoveCartItemView, ClearCartView,
    CheckoutView, OrderListView, OrderDetailView, OrderProofView, EnrollmentListView,
)

urlpatterns = [
    path('cart/', CartView.as_view(), name='cart'),
    path('cart/items/', AddToCartView.as_view(), name='cart-add'),
    path('cart/items/<int:course_id>/', RemoveCartItemView.as_view(), name='cart-remove'),
    path('cart/clear/', ClearCartView.as_view(), name='cart-clear'),
    path('checkout/', CheckoutView.as_view(), name='checkout'),
    path('orders/', OrderListView.as_view(), name='order-list'),
    path('orders/<int:pk>/', OrderDetailView.as_view(), name='order-detail'),
    path('orders/<int:pk>/proof/', OrderProofView.as_view(), name='order-proof'),
    path('enrollments/', EnrollmentListView.as_view(), name='enrollment-list'),
]
