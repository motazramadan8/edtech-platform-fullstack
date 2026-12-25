from django.core.management.base import BaseCommand, CommandError

from core.feature_entitlements import is_feature_enabled
from speaking import client as reviewer
from speaking.heal import heal_zero_results


class Command(BaseCommand):
    help = ('Find speaking recordings that were stored as 0 although the AI service scored them, and show what the real '
            'result would change. Changes nothing without --apply. Deletes nothing.')

    def add_arguments(self, parser):
        parser.add_argument('--apply', action='store_true', help='write the changes (without it: only show them)')

    def handle(self, *args, **options):
        if not is_feature_enabled('ai_speaking'):
            self.stdout.write('ai_speaking is off: nothing to do.')
            return
        client = reviewer.get_client()
        if client is None:
            raise CommandError('The speaking service is not configured on this server.')
        apply = options['apply']
        self.stdout.write('Writing changes.' if apply else 'DRY RUN: nothing is written.')
        c = heal_zero_results(apply=apply, client=client, log=self.stdout.write)
        self.stdout.write(f"found {c['found']}, {'healed' if apply else 'would heal'} {c['healed']}, really 0: {c['zero']}, "
                          f"no usable answer: {c['unread']}, service did not answer: {c['unreachable']}.")
        if not apply and c['healed']:
            self.stdout.write('Run it again with --apply to write this.')
