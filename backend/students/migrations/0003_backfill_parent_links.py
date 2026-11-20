"""Back-fill ParentStudentLink from father/mother phone numbers (the previous implicit rule:
a PARENT user whose phone equals the student's father_phone or mother_phone). Non-destructive."""
from django.db import migrations


def forwards(apps, schema_editor):
    Student = apps.get_model('students', 'GeneralSecondaryStudent')
    Link = apps.get_model('students', 'ParentStudentLink')
    User = apps.get_model('accounts', 'User')
    parents = {u.phone_number: u.pk for u in User.objects.filter(user_type='PARENT')}
    for s in Student.objects.all():
        for relation, phone in (('FATHER', s.father_phone), ('MOTHER', s.mother_phone)):
            pid = parents.get(phone)
            if pid:
                Link.objects.get_or_create(parent_id=pid, student_id=s.pk, relation=relation)


class Migration(migrations.Migration):
    dependencies = [
        ('students', '0002_parentstudentlink'),
        ('accounts', '0002_alter_user_options'),
    ]
    operations = [migrations.RunPython(forwards, migrations.RunPython.noop)]
