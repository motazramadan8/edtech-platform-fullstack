"""The decision table of account deletion (accounts/erasure_map.py) is complete, and the document says the same."""
import re
from pathlib import Path

from django.apps import apps
from django.contrib.auth import get_user_model
from django.contrib.contenttypes.models import ContentType
from django.core.files.storage import default_storage
from django.db import models
from django.test import SimpleTestCase

from accounts.erasure import REWRITES
from accounts.erasure_map import DECISIONS, DETACHED, ERASED, GENERIC, KEPT, PLAIN_IDS, USER_FIELDS

DOC = Path(__file__).resolve().parents[2] / 'docs' / 'ACCOUNT_ERASURE.md'
HOW = ('\nDecide what a deleted account leaves there: add a line to DECISIONS in backend/accounts/erasure_map.py and the same '
       'line to the table in docs/ACCOUNT_ERASURE.md.')
TEXT = (models.CharField, models.TextField, models.JSONField, models.FileField, models.GenericIPAddressField,
        models.UUIDField, models.BinaryField)
ACCOUNT_ID = re.compile(r'(^|_)(user|student|parent|actor|staff|by|owner|author)_(ref|id|pk)$')
PERSONAL = re.compile(r'phone|email|whatsapp|ip_address|user_agent|national_id|birth')


def relations():
    """Every relation that leads to an account: to the account row itself, and on to the rows of a kept or erased one."""
    found, queue, seen = {}, [get_user_model()], set()
    while queue:
        model = queue.pop()
        if model in seen:
            continue
        seen.add(model)
        for rel in model._meta.get_fields(include_hidden=True):
            if not (rel.is_relation and rel.auto_created and not rel.concrete):
                continue
            field = rel.field
            if field.model._meta.auto_created or not field.concrete:   # the account's own groups and permissions
                continue
            key = f'{field.model._meta.label}.{field.name}'
            found[key] = field
            if key not in DECISIONS or DECISIONS[key].what != DETACHED:
                queue.append(field.model)
    return found


def own_models():
    """Models whose rows are the account's own, with every decision made for them."""
    out = {}
    for key, decision in DECISIONS.items():
        if decision.what != DETACHED:
            out.setdefault(apps.get_model(key.rsplit('.', 1)[0]), []).append(decision)
    return out


class ErasureMapTests(SimpleTestCase):
    def test_every_relation_to_an_account_is_decided(self):
        missing = sorted(set(relations()) - set(DECISIONS))
        self.assertEqual(missing, [], HOW)

    def test_no_decision_is_left_for_a_relation_that_is_gone(self):
        self.assertEqual(sorted(set(DECISIONS) - set(relations())), [])

    def test_every_text_and_file_of_a_kept_row_is_decided(self):
        undecided = []
        for model, decisions in own_models().items():
            if any(d.what == ERASED for d in decisions):
                continue
            known = {f for d in decisions for f in (*d.clear, *d.rewrites, *d.plain)}
            undecided += [f'{model._meta.label}.{f.name}' for f in model._meta.concrete_fields
                          if isinstance(f, TEXT) and not f.choices and f.name not in known]
        self.assertEqual(undecided, [], HOW + ' List the field under clear, rewrites or plain.')

    def test_every_column_of_the_account_is_decided(self):
        User = get_user_model()
        names = {f.name for f in (*User._meta.concrete_fields, *User._meta.many_to_many)}
        self.assertEqual(names, set(USER_FIELDS))

    def test_account_ids_without_a_foreign_key_are_known(self):
        found = {f'{m._meta.label}.{f.name}' for m in apps.get_models() for f in m._meta.concrete_fields
                 if not f.is_relation and ACCOUNT_ID.search(f.name)}
        self.assertEqual(found, PLAIN_IDS)

    def test_personal_columns_live_only_on_decided_models(self):
        known = {get_user_model(), *own_models()}
        found = [f'{m._meta.label}.{f.name}' for m in apps.get_models() if m not in known
                 for f in m._meta.concrete_fields if PERSONAL.search(f.name)]
        self.assertEqual(found, [], HOW)

    def test_models_that_point_at_any_row_are_known(self):
        found = {m._meta.label for m in apps.get_models() for f in m._meta.concrete_fields
                 if f.is_relation and f.related_model is ContentType}
        self.assertEqual(found, set(GENERIC))

    def test_the_table_is_well_formed(self):
        for key, d in DECISIONS.items():
            with self.subTest(key=key):
                self.assertIn(d.what, (KEPT, ERASED, DETACHED))
                self.assertEqual(bool(d.rewrite), bool(d.rewrites))
                if d.rewrite:
                    self.assertIn(d.rewrite, REWRITES)
                if d.what == DETACHED:
                    self.assertTrue(relations()[key].null, 'an emptied link must be nullable')
        for model in own_models():
            for f in model._meta.concrete_fields:
                if isinstance(f, models.FileField):   # erasure.finish_files deletes from this storage
                    self.assertIs(f.storage, default_storage, f'{model._meta.label}.{f.name}')

    def test_the_document_has_the_same_table(self):
        if not DOC.exists():
            self.skipTest('the docs are not part of this image')
        rows = dict(re.findall(r'^\| `([\w.]+\.\w+\.\w+)` \| (\w+) \|', DOC.read_text(encoding='utf-8'), re.M))
        self.assertEqual(rows, {key: d.what for key, d in DECISIONS.items()})
