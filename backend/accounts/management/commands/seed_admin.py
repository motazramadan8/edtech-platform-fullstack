from django.core.management.base import BaseCommand
from django.contrib.auth import get_user_model

User = get_user_model()


class Command(BaseCommand):
    help = 'ينشئ حساب المشرف الافتراضي'

    def handle(self, *args, **kwargs):
        phone = '01000000000'
        password = 'admin123'
        if User.objects.filter(phone_number=phone).exists():
            self.stdout.write(self.style.WARNING(f'المشرف برقم {phone} موجود بالفعل'))
            return
        User.objects.create_superuser(phone_number=phone, password=password)
        self.stdout.write(self.style.SUCCESS(f'تم إنشاء المشرف: {phone} / {password}'))
