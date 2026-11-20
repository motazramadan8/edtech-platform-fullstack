from django.core.management.base import BaseCommand

from accounts.roles import apply_roles


class Command(BaseCommand):
    help = 'Create/refresh staff role groups and their permissions (idempotent).'

    def handle(self, *args, **options):
        apply_roles(self.stdout)
        self.stdout.write(self.style.SUCCESS('Roles applied.'))
