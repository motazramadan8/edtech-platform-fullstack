# migration-policy: compatible: the unique index covers only rows that have an event_id; the previous release never
# writes that column, so none of its inserts can conflict.
from django.db import migrations, models

NAME = 'uniq_behaviorevent_user_event_id'
INDEX = f'{NAME} ON tracking_behaviorevent (user_id, event_id) WHERE event_id IS NOT NULL'


def create(apps, schema_editor):
    """CONCURRENTLY on PostgreSQL: tracking_behaviorevent is the biggest table and students write to it all the time, so
    the scan must not block inserts. A build that was interrupted leaves an INVALID index of the same name, which IF NOT
    EXISTS would take for the finished one: it is dropped first, so running this migration again is always safe."""
    if schema_editor.connection.vendor != 'postgresql':
        schema_editor.execute(f'CREATE UNIQUE INDEX IF NOT EXISTS {INDEX}')
        return
    with schema_editor.connection.cursor() as cursor:
        cursor.execute('SELECT 1 FROM pg_index WHERE indexrelid = to_regclass(%s) AND NOT indisvalid', [NAME])
        broken = cursor.fetchone() is not None
    if broken:
        schema_editor.execute(f'DROP INDEX CONCURRENTLY IF EXISTS {NAME}')
    schema_editor.execute(f'CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS {INDEX}')


def drop(apps, schema_editor):
    how = 'CONCURRENTLY ' if schema_editor.connection.vendor == 'postgresql' else ''
    schema_editor.execute(f'DROP INDEX {how}IF EXISTS {NAME}')


class Migration(migrations.Migration):
    atomic = False   # CREATE INDEX CONCURRENTLY cannot run in a transaction

    dependencies = [
        ('tracking', '0003_behaviorevent_event_id'),
    ]

    operations = [
        migrations.SeparateDatabaseAndState(
            database_operations=[migrations.RunPython(create, drop)],
            state_operations=[
                migrations.AddConstraint(
                    model_name='behaviorevent',
                    constraint=models.UniqueConstraint(condition=models.Q(('event_id__isnull', False)),
                                                       fields=('user', 'event_id'), name=NAME),
                ),
            ],
        ),
    ]
