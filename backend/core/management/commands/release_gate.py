"""Pre-switch gate for a deploy (scripts/server/deploy.sh runs it in a one-off container of the NEW image).

Lists the migrations this image would apply to the live database and classifies each one with the
expand/contract policy (core/migration_policy.py, docs/MIGRATION_POLICY.md). Read-only: it never migrates.

Prints one JSON object on stdout:
  {"version", "first_install", "pending": [{"name", "source", "policy", "operations", "reason"}], "blocked": [names]}
  source "project": this repo's migrations, classified safe / compatible / incompatible / unreviewed;
  source "third-party": Django or a library, policy "needs-review", listed but never blocking (reviewed in the
  dependency upgrade PR; owner decision 2026-12-01).
Exit 0: every pending migration keeps the previous release working (or nothing is pending).
Exit 3: a pending project migration is incompatible or unreviewed; the deploy must stop before the switch.
First install (no migration applied yet, or --first-install): no previous release to protect, report only.
"""
import json
from pathlib import Path

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import connection
from django.db.migrations.executor import MigrationExecutor
from django.db.migrations.recorder import MigrationRecorder

from core.migration_policy import blocks_deploy, classify

BLOCKED_EXIT = 3
NEEDS_REVIEW = 'needs-review'


def describe(migration) -> dict:
    """{'name', 'source', 'policy', 'operations', 'reason'} for one loaded migration."""
    name = f'{migration.app_label}.{migration.name}'
    path = Path(__import__(migration.__module__, fromlist=['_']).__file__).resolve()
    if not path.is_relative_to(Path(settings.BASE_DIR).resolve()):
        return {'name': name, 'source': 'third-party', 'policy': NEEDS_REVIEW, 'operations': [],
                'reason': 'Django/library migration: review it in the dependency upgrade PR'}
    return {'name': name, 'source': 'project', **classify(path.read_text(encoding='utf-8'))}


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
            pending.append(describe(migration))
        first_install = options['first_install'] or not MigrationRecorder(connection).applied_migrations()
        blocked = [] if first_install else [m['name'] for m in pending if blocks_deploy(m)]
        self.stdout.write(json.dumps({'version': settings.APP_VERSION, 'first_install': first_install,
                                      'pending': pending, 'blocked': blocked}, ensure_ascii=False))
        if blocked:
            raise SystemExit(BLOCKED_EXIT)
