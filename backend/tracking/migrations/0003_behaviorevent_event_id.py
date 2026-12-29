from django.db import migrations, models


class Migration(migrations.Migration):
    """The column only (nullable, so instant on any table size); its unique index is built by the next migration."""

    dependencies = [
        ('tracking', '0002_content_protection'),
    ]

    operations = [
        migrations.AddField(
            model_name='behaviorevent',
            name='event_id',
            field=models.UUIDField(blank=True, editable=False, null=True),
        ),
    ]
