from django.conf import settings
from django.db import models


class Notification(models.Model):
    KIND_EXAM_GRADED = 'exam_graded'
    KIND_NOTE_SHARED = 'note_shared'
    KIND_CHOICES = [(KIND_EXAM_GRADED, 'تم تصحيح اختبار'), (KIND_NOTE_SHARED, 'ملاحظة جديدة من المعلم')]

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='notifications')
    kind = models.CharField(max_length=30, choices=KIND_CHOICES)
    title = models.CharField(max_length=200)
    body = models.CharField(max_length=500, blank=True, default='')
    # In-app path the bell opens (e.g. /results/12); never an external URL.
    link = models.CharField(max_length=300, blank=True, default='')
    # Producer key so the same event never notifies twice (e.g. "attempt:12").
    source = models.CharField(max_length=100, blank=True, default='')
    created_at = models.DateTimeField(auto_now_add=True)
    read_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        verbose_name = 'إشعار'
        verbose_name_plural = 'الإشعارات'
        ordering = ['-created_at', '-id']
        indexes = [models.Index(fields=['user', '-created_at'], name='notification_user_created_idx')]
        constraints = [models.UniqueConstraint(fields=['user', 'kind', 'source'], condition=~models.Q(source=''),
                                               name='uniq_notification_source')]

    def __str__(self):
        return f'{self.user_id} {self.kind} {self.title[:40]}'
