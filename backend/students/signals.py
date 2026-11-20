from django.db.models.signals import post_save
from django.dispatch import receiver
from django.utils.timezone import now


@receiver(post_save, sender='students.GeneralSecondaryStudent')
def handle_school_student_save(sender, instance, created, **kwargs):
    # Parent linking is idempotent; it also covers students created outside the
    # registration API (Django admin, management commands).
    if created:
        from .services import ensure_parent_links
        ensure_parent_links(instance)
    elif instance.is_approved and instance.approved_at is None:
        sender.objects.filter(pk=instance.pk).update(approved_at=now())


@receiver(post_save, sender='students.IGStudent')
@receiver(post_save, sender='students.AdultLearner')
def handle_other_student_save(sender, instance, created, **kwargs):
    if not created and instance.is_approved and instance.approved_at is None:
        sender.objects.filter(pk=instance.pk).update(approved_at=now())
