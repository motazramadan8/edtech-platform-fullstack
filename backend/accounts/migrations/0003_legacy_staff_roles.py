"""Preserve existing staff access when RBAC is introduced.

Before RBAC every is_staff user could do everything through the dashboard API.
Every existing non-superuser staff member is placed in the 'Administrator' group
(full operational access, excluding staff management which becomes superuser-only),
so nobody loses access on deploy. Group permissions are (re)applied by
accounts.roles.apply_roles() after migrate.
"""
from django.db import migrations


def forwards(apps, schema_editor):
    from django.contrib.auth.management import create_permissions
    for app_config in apps.get_app_configs():
        app_config.models_module = True
        create_permissions(app_config, apps=apps, verbosity=0)
        app_config.models_module = None
    Group = apps.get_model('auth', 'Group')
    User = apps.get_model('accounts', 'User')
    admin_group, _ = Group.objects.get_or_create(name='Administrator')
    for user in User.objects.filter(is_staff=True, is_superuser=False):
        if not user.groups.exists():
            user.groups.add(admin_group)


class Migration(migrations.Migration):
    dependencies = [
        ('accounts', '0002_alter_user_options'),
        ('auth', '0012_alter_user_first_name_max_length'),
        ('courses', '0007_content_library_data'),
        ('students', '0003_backfill_parent_links'),
        ('payments', '0002_alter_enrollment_course'),
        ('media_access', '0001_initial'),
    ]
    operations = [migrations.RunPython(forwards, migrations.RunPython.noop)]
