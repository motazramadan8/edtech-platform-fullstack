"""Test helpers: switch catalog features on without a signed file (the signed path is tested in core)."""
from unittest import mock

from core import feature_entitlements as fe


def features(*keys):
    """`with features('interactive_questions'):` or as a decorator. Keys must be in the catalog."""
    for k in keys:
        fe._known(k)
    on = frozenset(keys)
    return mock.patch.object(fe, 'enabled_features', new=lambda: on)   # new=: no extra argument for decorated tests


ALL = ('interactive_questions', 'lecture_chapters', 'lecture_studio')
