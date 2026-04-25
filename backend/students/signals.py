from django.db.models.signals import post_save
from django.dispatch import receiver
from django.contrib.auth import get_user_model
from django.utils.timezone import now

User = get_user_model()


def _get_or_create_user(phone, user_type, student_type=None):
    user, created = User.objects.get_or_create(
        phone_number=phone,
        defaults={
            'user_type': user_type,
            'student_type': student_type,
            'is_active': True,
        }
    )
    if created:
        user.set_password(phone)
        user.save()
    return user, created


@receiver(post_save, sender='students.GeneralSecondaryStudent')
def handle_school_student_save(sender, instance, created, **kwargs):
    if created:
        student_user, _ = _get_or_create_user(instance.personal_phone, 'STUDENT', 'SCHOOL')
        if instance.user_id != student_user.pk:
            sender.objects.filter(pk=instance.pk).update(user=student_user)
            instance.user = student_user

        _get_or_create_user(instance.father_phone, 'PARENT')
        _get_or_create_user(instance.mother_phone, 'PARENT')
    else:
        if instance.is_approved and instance.approved_at is None:
            sender.objects.filter(pk=instance.pk).update(approved_at=now())


@receiver(post_save, sender='students.IGStudent')
def handle_ig_student_save(sender, instance, created, **kwargs):
    if created:
        student_user, _ = _get_or_create_user(instance.whatsapp_number, 'STUDENT', 'IG')
        if instance.user_id != student_user.pk:
            sender.objects.filter(pk=instance.pk).update(user=student_user)
            instance.user = student_user
    else:
        if instance.is_approved and instance.approved_at is None:
            sender.objects.filter(pk=instance.pk).update(approved_at=now())


@receiver(post_save, sender='students.AdultLearner')
def handle_adult_learner_save(sender, instance, created, **kwargs):
    if created:
        student_user, _ = _get_or_create_user(instance.phone_number, 'STUDENT', 'ADULT')
        if instance.user_id != student_user.pk:
            sender.objects.filter(pk=instance.pk).update(user=student_user)
            instance.user = student_user
    else:
        if instance.is_approved and instance.approved_at is None:
            sender.objects.filter(pk=instance.pk).update(approved_at=now())
