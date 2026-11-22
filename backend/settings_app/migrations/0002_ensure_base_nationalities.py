"""Registration needs at least the local nationality and one non-local option.

Without a non-local row the "non-Egyptian" path cannot be chosen at all, so every
student is forced into the Egyptian document requirements. Idempotent; existing
rows are only re-activated, never renamed or deleted.
"""
from django.conf import settings
from django.db import migrations

OTHER = ('أخرى', 'Other')


def ensure(apps, schema_editor):
    Nationality = apps.get_model('settings_app', 'Nationality')
    local = getattr(settings, 'LOCAL_NATIONALITY_NAME', 'مصرية')
    for name_ar, name_en, order in ((local, 'Egyptian', 0), (OTHER[0], OTHER[1], 999)):
        obj, created = Nationality.objects.get_or_create(
            name_ar=name_ar, defaults={'name_en': name_en, 'is_active': True, 'order': order})
        if not created and not obj.is_active:
            obj.is_active = True
            obj.save(update_fields=['is_active'])


class Migration(migrations.Migration):
    dependencies = [('settings_app', '0001_initial')]
    operations = [migrations.RunPython(ensure, migrations.RunPython.noop)]
