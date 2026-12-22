from django.core.management.base import BaseCommand

from speaking import services
from core.feature_entitlements import is_feature_enabled


class Command(BaseCommand):
    help = ('Refresh pending AI speaking recordings from the reviewer service (cron, e.g. every 2 minutes). '
            'Does nothing while the feature ai_speaking is off or the service is not configured.')

    def add_arguments(self, parser):
        parser.add_argument('--limit', type=int, default=200)

    def handle(self, *args, **options):
        if not is_feature_enabled('ai_speaking'):
            self.stdout.write('ai_speaking is off: nothing to do.')
            return
        checked, changed, dropped = services.refresh_pending(limit=options['limit'])
        self.stdout.write(f'checked {checked}, updated {changed}, dropped {dropped} unsent.')
