from django.contrib.contenttypes.fields import GenericForeignKey
from django.contrib.contenttypes.models import ContentType
from django.db import models


class DemoRecord(models.Model):
    """Registry of every row created by `manage.py seed_demo`.

    `seed_demo --remove` deletes exactly these rows (never anything else), so demo data can be
    added to and removed from a database that also holds real data.
    """
    content_type = models.ForeignKey(ContentType, on_delete=models.CASCADE)
    object_id = models.PositiveBigIntegerField()
    obj = GenericForeignKey('content_type', 'object_id')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = 'سجل بيانات تجريبية'
        verbose_name_plural = 'سجلات البيانات التجريبية'
        constraints = [models.UniqueConstraint(fields=['content_type', 'object_id'], name='uniq_demo_record')]
