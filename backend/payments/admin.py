from django import forms
from django.contrib import admin, messages

from accounts.erasure_admin import HoldAccountMixin
from core.feature_entitlements import GatedAdminMixin, is_feature_enabled

from .models import Enrollment, Cart, CartItem, Order, OrderAccountErased, OrderCourseClosed, OrderItem, OrderNotPending
from .choices import ORDER_STATUS_PAID


@admin.register(Enrollment)
class EnrollmentAdmin(admin.ModelAdmin):
    list_display = ('user', 'course', 'source', 'order', 'created_at')
    list_filter = ('source', 'course')
    search_fields = ('user__phone_number', 'course__title')
    raw_id_fields = ('user', 'course', 'order')
    date_hierarchy = 'created_at'

    # Enrollment is core; the order it came from belongs to online_sales and is left out while that is OFF
    def get_list_display(self, request):
        shown = super().get_list_display(request)
        return shown if is_feature_enabled('online_sales') else tuple(f for f in shown if f != 'order')

    def get_exclude(self, request, obj=None):
        exclude = tuple(super().get_exclude(request, obj) or ())
        return exclude if is_feature_enabled('online_sales') else (*exclude, 'order')


class OrderItemInline(admin.TabularInline):
    model = OrderItem
    extra = 0
    fields = ('title', 'price', 'course')
    readonly_fields = ('title', 'price', 'course')
    can_delete = False

    def has_add_permission(self, request, obj=None):
        return False


class OrderForm(forms.ModelForm):
    """Approving is the list's action (Order.approve). The form can also set the status, so it keeps the same rule for the
    order of a deleted account: it is never turned into a sale."""

    def clean(self):
        data = super().clean()
        user = data.get('user') or (self.instance.user if self.instance.user_id else None)
        if (data.get('status') == ORDER_STATUS_PAID and self.initial.get('status') != ORDER_STATUS_PAID
                and user is not None and user.erased_at is not None):
            self.add_error('status', 'حساب الطالب محذوف، فلا يمكن تفعيل الطلب. يمكنك إلغاؤه فقط.')
        return data


@admin.register(Order)
class OrderAdmin(HoldAccountMixin, GatedAdminMixin, admin.ModelAdmin):
    form = OrderForm
    feature_key = 'online_sales'
    list_display = ('reference', 'user', 'status', 'payment_method', 'total_amount', 'created_at', 'paid_at')
    list_filter = ('status', 'payment_method', 'created_at')
    search_fields = ('reference', 'user__phone_number')
    readonly_fields = ('reference', 'total_amount', 'created_at', 'paid_at')
    inlines = [OrderItemInline]
    date_hierarchy = 'created_at'
    actions = ['approve_orders']

    def get_readonly_fields(self, request, obj=None):
        """Of a deleted account only the status can change: a page opened before the deletion still holds its old texts."""
        shown = super().get_readonly_fields(request, obj)
        if obj is None or obj.user.erased_at is None:
            return shown
        return [f.name for f in Order._meta.fields if f.name not in ('id', 'status')]

    @admin.action(description='تفعيل الطلبات المحددة ومنح التراخيص')
    def approve_orders(self, request, queryset):
        approved = 0
        for order in queryset.exclude(status=ORDER_STATUS_PAID):
            try:
                order.approve()
            except OrderNotPending:
                self.message_user(request, f'الطلب {order.reference} ملغي، لم يُفعَّل.', level=messages.ERROR)
                continue
            except OrderAccountErased:
                self.message_user(request, f'الطلب {order.reference} لم يُفعَّل: حساب الطالب محذوف. يمكن إلغاؤه فقط.',
                                  level=messages.ERROR)
                continue
            except OrderCourseClosed as closed:
                self.message_user(request, f'الطلب {order.reference} لم يُفعَّل: انتهى موعد الاشتراك في {closed}.',
                                  level=messages.ERROR)
                continue
            approved += 1
        if approved:
            self.message_user(
                request,
                f'تم تفعيل {approved} طلب ومنح التراخيص للطلاب.',
                level=messages.SUCCESS,
            )
        else:
            self.message_user(request, 'لا توجد طلبات جديدة للتفعيل.', level=messages.WARNING)


class CartItemInline(admin.TabularInline):
    model = CartItem
    extra = 0
    raw_id_fields = ('course',)


@admin.register(Cart)
class CartAdmin(GatedAdminMixin, admin.ModelAdmin):
    feature_key = 'online_sales'
    list_display = ('user', 'updated_at')
    search_fields = ('user__phone_number',)
    inlines = [CartItemInline]
