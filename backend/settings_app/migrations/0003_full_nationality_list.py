"""Seed the full nationality list so non-Egyptian students can pick their real nationality.

Before this, production only had "Egyptian" + "Other", so the non-Egyptian path showed
no nationality options at all. Idempotent: matches on name_ar; missing rows are
created, existing rows only get their display order aligned (never renamed,
deleted, or re-activated — an admin's deactivation is kept).
"""
from django.conf import settings
from django.db import migrations


def seed(apps, schema_editor):
    from settings_app.constants_nationalities import ALL_NATIONALITIES
    Nationality = apps.get_model('settings_app', 'Nationality')
    local = getattr(settings, 'LOCAL_NATIONALITY_NAME', 'مصرية')
    for name_ar, name_en, order in ALL_NATIONALITIES:
        if name_en == 'Egyptian':
            name_ar = local
        obj, created = Nationality.objects.get_or_create(
            name_ar=name_ar, defaults={'name_en': name_en, 'is_active': True, 'order': order})
        if not created and obj.order != order:
            obj.order = order
            obj.save(update_fields=['order'])


class Migration(migrations.Migration):
    dependencies = [('settings_app', '0002_ensure_base_nationalities')]
    operations = [migrations.RunPython(seed, migrations.RunPython.noop)]
