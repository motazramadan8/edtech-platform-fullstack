"""Every migration this code base ships, in apply order (CI runs it in the backend image for release.json).

Needs no database: reads the migration graph from disk. Prints a JSON list of
{"name", "source": "project"|"third-party", "policy", "operations", "reason"} (see release_gate.describe).
scripts/release.py compares it with the previous release's inventory, so release.json lists the Django and
library migrations a release adds with policy "needs-review", next to the project migrations.
"""
import json

from django.core.management.base import BaseCommand
from django.db.migrations.loader import MigrationLoader

from core.management.commands.release_gate import describe


class Command(BaseCommand):
    help = 'Print every migration in the graph (project and third-party) as JSON, in apply order.'

    def handle(self, *args, **options):
        loader = MigrationLoader(None, ignore_no_migrations=True)
        seen, order = set(), []
        for leaf in sorted(loader.graph.leaf_nodes()):
            for node in loader.graph.forwards_plan(leaf):
                if node not in seen:
                    seen.add(node)
                    order.append(node)
        self.stdout.write(json.dumps([describe(loader.graph.nodes[key]) for key in order], ensure_ascii=False))
