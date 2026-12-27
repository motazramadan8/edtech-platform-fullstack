from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('courses', '0021_start_made_at_submit'),
    ]

    operations = [
        migrations.AddField(
            model_name='assessmentattempt',
            name='sitting_key',
            field=models.CharField(blank=True, db_default='', default='', max_length=64, verbose_name='مفتاح الجلسة'),
        ),
    ]
