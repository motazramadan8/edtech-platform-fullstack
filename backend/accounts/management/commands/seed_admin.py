import os

from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand, CommandError

User = get_user_model()


class Command(BaseCommand):
    help = 'Create an initial superuser from SEED_ADMIN_PHONE / SEED_ADMIN_PASSWORD (no hardcoded credentials).'

    def handle(self, *args, **kwargs):
        phone = os.environ.get('SEED_ADMIN_PHONE')
        password = os.environ.get('SEED_ADMIN_PASSWORD')
        if not phone or not password:
            raise CommandError('Set SEED_ADMIN_PHONE and SEED_ADMIN_PASSWORD (or use `createsuperuser`).')
        if User.objects.filter(phone_number=phone).exists():
            self.stdout.write(self.style.WARNING('Admin already exists; nothing changed.'))
            return
        User.objects.create_superuser(phone_number=phone, password=password)
        self.stdout.write(self.style.SUCCESS('Superuser created.'))
