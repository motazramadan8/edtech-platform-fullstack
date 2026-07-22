ORDER_STATUS_PENDING = 'PENDING'
ORDER_STATUS_PAID = 'PAID'
ORDER_STATUS_CANCELLED = 'CANCELLED'

ORDER_STATUS_CHOICES = [
    (ORDER_STATUS_PENDING, 'بانتظار تفعيل الترخيص'),
    (ORDER_STATUS_PAID, 'مدفوع / مُفعّل'),
    (ORDER_STATUS_CANCELLED, 'ملغي'),
]

# Dummy payment methods — no real gateway is integrated yet.
PAYMENT_METHOD_CHOICES = [
    ('DUMMY_CARD', 'بطاقة بنكية (تجريبي)'),
    ('DUMMY_WALLET', 'محفظة إلكترونية (تجريبي)'),
    ('INSTAPAY', 'انستا باي (تجريبي)'),
]

ENROLLMENT_SOURCE_PURCHASE = 'PURCHASE'
ENROLLMENT_SOURCE_FREE = 'FREE'
ENROLLMENT_SOURCE_ADMIN = 'ADMIN'

ENROLLMENT_SOURCE_CHOICES = [
    (ENROLLMENT_SOURCE_PURCHASE, 'شراء'),
    (ENROLLMENT_SOURCE_FREE, 'مجاني'),
    (ENROLLMENT_SOURCE_ADMIN, 'منح إداري'),
]
