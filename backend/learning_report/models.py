from django.db import models


class LearningDay(models.Model):
    """What is sent of one closed Cairo day of the daily learning document (services.py), small counts already withheld: no
    figure of a student. Rows are never deleted."""
    day = models.DateField(unique=True)
    # What measured the day, decided when it is counted first: switching the tracker off later does not change it.
    tracker = models.BooleanField()
    watch = models.CharField(max_length=6)
    # What is sent: {'hours', 'devices', 'exams', 'questions', 'rest', 'cut'}, set when the day is counted first. From then on
    # no number in it changes: exams that waited for a teacher are added (services.py). Null: not counted yet.
    content = models.JSONField(null=True, blank=True)
    small = models.JSONField(default=list, blank=True)  # ids of the exams sent as "<10": the month's rest adds them up
    done = models.BooleanField(default=False)           # nothing can be added any more
    revision = models.PositiveIntegerField(default=0)   # of `content`; 0: not counted yet
    kept = models.BooleanField(default=False)           # the panel has that revision
    kept_at = models.DateTimeField(null=True, blank=True)
    # Of a month's last day: {'state': ..., 'truncated': [...]}, counted once. It stays: the next months are held against it.
    state = models.JSONField(null=True, blank=True)
    state_kept = models.BooleanField(default=False)     # the panel has it: later revisions go without
    refused_code = models.CharField(max_length=40, blank=True, default='')   # that revision was refused: not sent again
    counted_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ['-day']

    def __str__(self):
        return f'{self.day}: revision {self.revision}'
