"""Idempotent conversion of legacy structure columns into the content library.

Same rules as data migration courses.0007 (kept in sync deliberately; the migration
must stay frozen, this module serves seeders and the `sync_legacy_structure` command).
"""
import importlib

from django.apps import apps as django_apps
from django.db import transaction


@transaction.atomic
def sync_from_legacy():
    migration = importlib.import_module('courses.migrations.0007_content_library_data')
    migration.forwards(django_apps, None)
