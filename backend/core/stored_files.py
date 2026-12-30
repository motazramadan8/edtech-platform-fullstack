"""Deleting stored files safely: a copied lecture, document, unit or course points at the same stored file as its original
(courses/tree.py `_copy_fields`), so a file may go only when no row points at it any more."""
from django.apps import apps
from django.db import models

NAME_FIELDS = {'audio_path'}   # stored names kept in a plain text column (speaking recordings)
BATCH = 500


def names_in_use(names):
    """Those of the stored names that some row still points at. The storage is not compared: in doubt a file stays."""
    names, used = sorted({n for n in names if n}), set()
    for model in apps.get_models():
        if model._meta.proxy or not model._meta.managed:
            continue
        for field in model._meta.concrete_fields:
            if isinstance(field, models.FileField) or field.name in NAME_FIELDS:
                for i in range(0, len(names), BATCH):
                    used |= {str(n) for n in model._base_manager.filter(**{f'{field.name}__in': names[i:i + BATCH]})
                             .values_list(field.name, flat=True)}
    return used


def delete_unused(files):
    """Delete the (storage, name) pairs no row points at. Call it after the rows are gone (after the commit)."""
    files = [(storage, name) for storage, name in files if name]
    used = names_in_use(name for _storage, name in files)
    for storage, name in files:
        if name in used:
            continue
        try:
            storage.delete(name)
        except Exception:  # noqa: BLE001 - best effort file cleanup
            pass
