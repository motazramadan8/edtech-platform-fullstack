"""The demo removal's second lock: usage of real people is never deleted and never loses the course, lecture or exam it
names. `SeedDemoCommand._content_in_real_use` keeps every demo item a real person used; this notes, while the removal
runs, any row it would still take, also of a table that code does not know yet."""
from django.contrib.auth import get_user_model
from django.db import models
from django.db.models.deletion import Collector
from django.db.models.signals import pre_delete


class NullLinks:
    """While active, notes every row whose field a deletion sets to empty (Collector.field_updates) in `rows`."""

    def __init__(self, rows):
        self.rows = rows
        self.owners = {}   # (set_null label, pk) -> the owner row's (model label, pk)
        self.fields = {}   # (set_null label, pk) -> the field

    def __enter__(self):
        self.original = Collector.delete
        original = self.original

        def delete(collector):
            for (field, _value), groups in collector.field_updates.items():
                meta = field.model._meta
                label = f'set_null.{meta.app_label}_{meta.model_name}_{field.name}'
                for group in groups:
                    pks = group.values_list('pk', flat=True) if isinstance(group, models.QuerySet) else [o.pk for o in group]
                    for pk in list(pks):
                        self.rows.add((label, pk))
                        self.owners[(label, pk)] = (meta.label_lower, pk)
                        self.fields[(label, pk)] = field
            return original(collector)
        Collector.delete = delete
        return self

    def __exit__(self, *exc):
        Collector.delete = self.original


class UsageGuard:
    """`with UsageGuard(registry, demo_users) as guard:` ... `guard.lost()`: the rows (model label, pk) with a `user` field
    that belong to a real person, or to a real account deleted since (their user is empty), and that were deleted or lost
    a link (their course, lecture, exam). A row of a demo user, or one the registry holds, is the demo's own."""

    def __init__(self, registry, demo_users):
        self.registry, self.demo_users = registry, demo_users
        self.deleted = {}   # (model label, pk) -> its user
        self.links = NullLinks(set())

    def __enter__(self):
        pre_delete.connect(self._note, dispatch_uid=id(self))
        self.links.__enter__()
        return self

    def __exit__(self, *exc):
        self.links.__exit__(*exc)
        pre_delete.disconnect(dispatch_uid=id(self))

    def _note(self, sender, instance, **kwargs):
        if hasattr(instance, 'user_id'):
            self.deleted[(sender._meta.label_lower, instance.pk)] = instance.user_id

    def lost(self):
        User = get_user_model()   # a link to a person (who reviewed, who approved) is no course, lecture or exam
        # a row whose user was emptied by this very removal was a demo user's (only demo users are deleted)
        demo = {self.links.owners[key] for key, field in self.links.fields.items() if field.name == 'user'} | self.registry
        gone = {row for row, user in self.deleted.items() if user not in self.demo_users}
        unlinked = {self.links.owners[key] for key, field in self.links.fields.items()
                    if field.related_model is not User and any(f.name == 'user' for f in field.model._meta.concrete_fields)}
        return (gone | (unlinked - set(self.deleted))) - demo
