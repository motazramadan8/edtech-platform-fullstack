"""Pre-switch gate for a deploy (scripts/server/deploy.sh runs it in a one-off container of the NEW image).

Lists the migrations this image would apply to the live database and classifies each one with the
expand/contract policy (core/migration_policy.py, docs/MIGRATION_POLICY.md). Read-only: it never migrates.

Prints one JSON object on stdout:
  {"version": ..., "pending": [{"name", "policy", "operations", "reason"}], "blocked": [names]}
Migrations of Django and libraries are listed with policy "third-party" and never block.
Exit 0: every pending migration keeps the previous release working (or nothing is pending).
Exit 3: at least one pending migration is incompatible or unreviewed; the deploy must stop before the switch.
`--first-install` (empty database, no previous release to protect): report only, never blocks.
"""
import json
from pathlib import Path

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import connection
from django.db.migrations.executor import MigrationExecutor

from core.migration_policy import blocks_deploy, classify

BLOCKED_EXIT = 3


class Command(BaseCommand):
    help = 'Classify pending migrations (expand/contract) before a deploy; exit 3 when one would break rollback.'

    def add_arguments(self, parser):
        parser.add_argument('--first-install', action='store_true',
                            help='No previous release is running: report, never block.')

    def handle(self, *args, **options):
        executor = MigrationExecutor(connection)
        plan = executor.migration_plan(executor.loader.graph.leaf_nodes())
        pending = []
        for migration, backwards in plan:
            if backwards:
                raise CommandError(f'unexpected backwards step in plan: {migration.app_label}.{migration.name}')
            name = f'{migration.app_label}.{migration.name}'
            path = Path(__import__(migration.__module__, fromlist=['_']).__file__).resolve()
            if not path.is_relative_to(Path(settings.BASE_DIR).resolve()):
                # Django / library migrations carry no policy marker; they are reviewed in the dependency
                # upgrade PR (docs/MIGRATION_POLICY.md). Reported, never blocking.
                pending.append({'name': name, 'policy': 'third-party', 'operations': [], 'reason': str(path.parent)})
                continue
            pending.append({'name': name, **classify(path.read_text(encoding='utf-8'))})
        blocked = [] if options['first_install'] else [m['name'] for m in pending if blocks_deploy(m)]
        self.stdout.write(json.dumps({'version': settings.APP_VERSION, 'pending': pending, 'blocked': blocked},
                                     ensure_ascii=False))
        if blocked:
            raise SystemExit(BLOCKED_EXIT)
