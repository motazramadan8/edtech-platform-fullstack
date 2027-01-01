"""Devices of a student and the limit on them. Rows are never deleted by the app: signing a device out fills
`removed_at`, which only frees its slot."""
from django.conf import settings
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models
from django.utils import timezone

MAX_DEVICES = 5
LIMIT = {'null': True, 'blank': True, 'validators': [MinValueValidator(1), MaxValueValidator(MAX_DEVICES)]}


class StudentDevice(models.Model):
    """One stay of one browser on one account, from its first sign-in until it is signed out. The same browser signing in
    again later gets a new row, so the old row's tokens (they carry its pk) stay dead for ever."""
    KINDS = [('phone', 'phone'), ('tablet', 'tablet'), ('laptop', 'laptop')]
    STAFF, REPLACED, IDLE = 'STAFF', 'REPLACED', 'IDLE'
    REASONS = [(STAFF, 'removed by staff'), (REPLACED, 'replaced by a new device'), (IDLE, 'not seen for a long time')]

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='devices')
    # A random value the browser made ('' = an app that sends none). It tells browsers apart, nothing more: access always
    # follows the password or a signed token.
    device_id = models.CharField(max_length=64, blank=True, default='')
    kind = models.CharField(max_length=10, choices=KINDS, blank=True, default='')
    first_seen = models.DateTimeField(default=timezone.now)
    last_seen = models.DateTimeField(default=timezone.now)   # a sign-in or a token refresh (every 30 minutes of use)
    removed_at = models.DateTimeField(null=True, blank=True)
    removed_reason = models.CharField(max_length=10, choices=REASONS, blank=True, default='')
    removed_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True,
                                   related_name='+')

    class Meta:
        default_permissions = ()   # views use the student tracks' and the settings' existing permissions
        constraints = [models.UniqueConstraint(
            fields=['user', 'device_id'], condition=models.Q(removed_at__isnull=True) & ~models.Q(device_id=''),
            name='one_active_row_per_device')]


class StudentDeviceLimit(models.Model):
    """A student's own number; empty = the academy's."""
    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='device_limit')
    limit = models.PositiveSmallIntegerField(**LIMIT)

    class Meta:
        default_permissions = ()


class DeviceLimitSettings(models.Model):
    """One row per server (pk=1; read it with current())."""
    REFUSE, REPLACE = 'REFUSE', 'REPLACE'
    OVER_LIMIT = [(REFUSE, 'refuse the new device'), (REPLACE, 'sign out the least recently used device')]

    limit = models.PositiveSmallIntegerField(**LIMIT)   # empty = no limit
    over_limit = models.CharField(max_length=10, choices=OVER_LIMIT, default=REFUSE)

    class Meta:
        default_permissions = ()

    @classmethod
    def current(cls):
        return cls.objects.filter(pk=1).first() or cls(pk=1)


class ExamDevice(models.Model):
    """The device a student sits an exam on: a running exam is never signed out by a new device."""
    start = models.OneToOneField('courses.AssessmentStart', on_delete=models.CASCADE, related_name='+')
    device = models.ForeignKey(StudentDevice, on_delete=models.CASCADE, related_name='+')

    class Meta:
        default_permissions = ()
