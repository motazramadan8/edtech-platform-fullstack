"""Chapters, checkpoints and checkpoint attempts (docs/design/interactive-lectures.md §1).

Nothing here changes a `courses` table. Attempts are never deleted with their checkpoint (PROTECT), and a
checkpoint that has attempts is deactivated instead of deleted, so no student answer is ever lost.
"""
from django.conf import settings
from django.db import models
from django.db.models import Q
from django.utils import timezone

ON_WRONG_CONTINUE = 'continue'
ON_WRONG_RETRY = 'retry'
ON_WRONG_CHOICES = [(ON_WRONG_CONTINUE, 'Show feedback and continue'), (ON_WRONG_RETRY, 'Ask again until correct')]


class _Audit(models.Model):
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True,
                                   related_name='+')
    created_at = models.DateTimeField(default=timezone.now)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        abstract = True


class LectureChapter(_Audit):
    lecture = models.ForeignKey('courses.Lecture', on_delete=models.CASCADE, related_name='chapters')
    title = models.CharField(max_length=120)
    start_seconds = models.PositiveIntegerField()

    class Meta:
        ordering = ['lecture_id', 'start_seconds']
        constraints = [models.UniqueConstraint(fields=['lecture', 'start_seconds'], name='uniq_chapter_start')]

    def __str__(self):
        return f'{self.lecture_id} @{self.start_seconds}s {self.title}'


class LectureCheckpoint(_Audit):
    # CASCADE: a lecture with questions nobody answered can be deleted; once a student answered, the attempts
    # PROTECT their checkpoint, so deleting the lecture is refused (design Q12; the Library answers 409).
    lecture = models.ForeignKey('courses.Lecture', on_delete=models.CASCADE, related_name='checkpoints')
    at_seconds = models.PositiveIntegerField()
    question = models.ForeignKey('courses.Question', on_delete=models.PROTECT, related_name='checkpoints')
    on_wrong = models.CharField(max_length=8, choices=ON_WRONG_CHOICES, default=ON_WRONG_CONTINUE)
    feedback_correct = models.TextField(blank=True, default='')
    feedback_wrong = models.TextField(blank=True, default='')
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ['lecture_id', 'at_seconds']
        constraints = [
            models.UniqueConstraint(fields=['lecture', 'at_seconds'], condition=Q(is_active=True),
                                    name='uniq_active_checkpoint_time'),
            models.CheckConstraint(condition=Q(on_wrong__in=[ON_WRONG_CONTINUE, ON_WRONG_RETRY]),
                                   name='checkpoint_on_wrong_valid'),
        ]

    def __str__(self):
        return f'{self.lecture_id} @{self.at_seconds}s q{self.question_id} ({self.on_wrong})'


class CheckpointAttempt(models.Model):
    """One submitted answer. `is_correct` None = waiting for teacher review (short answer)."""
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='checkpoint_attempts')
    checkpoint = models.ForeignKey(LectureCheckpoint, on_delete=models.PROTECT, related_name='attempts')
    course = models.ForeignKey('courses.Course', on_delete=models.SET_NULL, null=True, blank=True, related_name='+')
    attempt_number = models.PositiveIntegerField()
    selected_choice_ids = models.JSONField(default=list)
    text_answer = models.TextField(blank=True, default='')
    is_correct = models.BooleanField(null=True)
    question_snapshot = models.JSONField(default=dict)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['created_at', 'id']
        constraints = [models.UniqueConstraint(fields=['user', 'checkpoint', 'attempt_number'],
                                               name='uniq_checkpoint_attempt_number')]
        indexes = [models.Index(fields=['user', 'created_at'], name='cpattempt_user_created')]

    def __str__(self):
        return f'u{self.user_id} cp{self.checkpoint_id} #{self.attempt_number} {self.is_correct}'
