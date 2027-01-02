"""Delete the stored files of erased accounts that could not be deleted right after the erasure (docs/ACCOUNT_ERASURE.md).
Safe to run at any time and to repeat; exits 1 while a file still waits."""
from django.core.management.base import BaseCommand, CommandError

from accounts.erasure import finish_files


class Command(BaseCommand):
    help = 'Delete the files of erased accounts that still wait to be deleted.'

    def handle(self, *args, **options):
        waiting = finish_files()
        if waiting:
            raise CommandError(f'{waiting} files could not be deleted; run this again later.')
        self.stdout.write('No file of an erased account is left.')
