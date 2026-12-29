from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('courses', '0020_watch_covered'),
    ]

    operations = [
        migrations.AddField(
            model_name='assessmentstart',
            name='made_at_submit',
            field=models.BooleanField(db_default=False, default=False, verbose_name='سُلّم بدون تسجيل بدء'),
        ),
    ]
