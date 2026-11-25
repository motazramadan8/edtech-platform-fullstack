"""StudentNote.category: fixed choices → editable settings_app.NoteCategory (keeps every note's category)."""
import django.db.models.deletion
from django.db import migrations, models

DEFAULTS = [  # old code, name_ar, name_en, order
    ('GENERAL', 'عام', 'General', 0),
    ('ACADEMIC', 'أكاديمي', 'Academic', 1),
    ('BEHAVIOR', 'سلوكي', 'Behaviour', 2),
    ('PARENT', 'تواصل مع ولي الأمر', 'Parent contact', 3),
]


def forwards(apps, schema_editor):
    NoteCategory = apps.get_model('settings_app', 'NoteCategory')
    StudentNote = apps.get_model('students', 'StudentNote')
    by_code = {}
    for code, ar, en, order in DEFAULTS:
        by_code[code], _ = NoteCategory.objects.get_or_create(name_en=en, defaults={'name_ar': ar, 'order': order})
    for code, cat in by_code.items():
        StudentNote.objects.filter(category=code).update(category_ref=cat)
    StudentNote.objects.filter(category_ref__isnull=True).update(category_ref=by_code['GENERAL'])


def backwards(apps, schema_editor):
    StudentNote = apps.get_model('students', 'StudentNote')
    names = {en: code for code, _ar, en, _o in DEFAULTS}
    for note in StudentNote.objects.select_related('category_ref'):
        note.category = names.get(getattr(note.category_ref, 'name_en', ''), 'GENERAL')
        note.save(update_fields=['category'])


class Migration(migrations.Migration):
    dependencies = [
        ('students', '0005_studentnote'),
        ('settings_app', '0004_notecategory'),
    ]

    operations = [
        migrations.AddField(
            model_name='studentnote', name='category_ref',
            field=models.ForeignKey(null=True, blank=True, on_delete=django.db.models.deletion.PROTECT,
                                    related_name='notes', to='settings_app.notecategory', verbose_name='التصنيف'),
        ),
        migrations.RunPython(forwards, backwards),
        migrations.RemoveField(model_name='studentnote', name='category'),
        migrations.RenameField(model_name='studentnote', old_name='category_ref', new_name='category'),
    ]
