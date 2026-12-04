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


class FeatureFileState(models.Model):
    """The highest version of the control plane's signed flags file this server has accepted, per client slug.

    Shared by every worker and kept across restarts, so a flags file older than one already accepted is rejected
    (core/feature_entitlements.py). Only ever raised, never lowered, by the code.
    """
    client = models.CharField(max_length=100, unique=True)
    version = models.BigIntegerField()
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = 'feature flags file state'
        verbose_name_plural = 'feature flags file state'

    def __str__(self):
        return f'{self.client}: v{self.version}'
