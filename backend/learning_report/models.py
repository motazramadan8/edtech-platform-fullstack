from django.db import models


class LearningDay(models.Model):
    """What the control panel has of one closed Cairo day of the daily learning document (services.py). No figure of a
    student: the state kept here is what is sent, with small counts already withheld. Rows are never deleted."""
    day = models.DateField(unique=True)
    # What measured the day, decided when it is counted first: switching the tracker off later does not change it.
    tracker = models.BooleanField()
    watch = models.CharField(max_length=6)
    revision = models.PositiveIntegerField(default=0)   # the last number used; 0: never sent
    content_sha256 = models.CharField(max_length=64, blank=True, default='')   # of that revision, without the state
    kept = models.BooleanField(default=False)           # the panel has that revision
    kept_at = models.DateTimeField(null=True, blank=True)
    # {'state': ..., 'truncated': [...]}, counted once, on the day's own night, and kept until the panel has it
    state = models.JSONField(null=True, blank=True)
    state_done = models.BooleanField(default=False)     # the panel has a state of the day, or can take none any more
    # {'exams': [id, ...], 'questions': [[exam id, question id], ...]}: withheld that day, for the month's rest
    withheld = models.JSONField(default=dict, blank=True)
    refused_code = models.CharField(max_length=40, blank=True, default='')   # that revision was refused: not sent again
    counted_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ['-day']

    def __str__(self):
        return f'{self.day}: revision {self.revision}'
