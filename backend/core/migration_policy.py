"""Expand/contract policy for database migrations (docs/MIGRATION_POLICY.md).

Every migration must keep the PREVIOUS release working against the migrated database, so rolling back the
image works without a database restore. This module classifies one migration file by reading its source
(standard library only, no Django import), so the same rules run in two places:

  * CI, on every pull request (scripts/check-migrations.py): a new migration with a risky operation and no
    review marker fails the build;
  * the deploy gate inside the backend image (`manage.py release_gate`, run by scripts/server/deploy.sh
    before the switch): a pending migration that is not compatible stops the deploy before anything changes.

Classification of a migration:
  safe          only additive operations (CreateModel, nullable AddField, AddIndex, ...)
  compatible    risky operations, reviewed: a line `# migration-policy: compatible: <why the previous release
                still works>` (e.g. the contract step that drops a column the previous release no longer reads)
  incompatible  marked `# migration-policy: incompatible: <why>`; CI accepts it (it is explicit), but the
                deploy gate refuses an automatic deploy: a human plans it (and its rollback)
  unreviewed    risky operations without a marker: CI fails; the deploy gate refuses it
"""
from __future__ import annotations

import ast
import re

# Operations that can break the previous release while it still runs (or after a rollback to it).
RISKY = {
    'RemoveField': 'the previous release still reads/writes the column',
    'DeleteModel': 'the previous release still uses the table',
    'RenameField': 'the previous release uses the old column name',
    'RenameModel': 'the previous release uses the old table name',
    'AlterModelTable': 'the previous release uses the old table name',
    'AlterField': 'type/null/length changes can reject the previous release\'s writes',
    'AlterUniqueTogether': 'a new uniqueness rule can reject the previous release\'s writes',
    'AddConstraint': 'a new constraint can reject the previous release\'s writes',
    'RunSQL': 'arbitrary SQL: review by hand',
    'RunPython': 'data changes: review by hand',
    'SeparateDatabaseAndState': 'database and model state diverge: review by hand',
}
NOT_NULL_ADD = 'AddField NOT NULL without db_default'
NOT_NULL_WHY = 'the previous release inserts rows without this column (NOT NULL violation)'

MARKER = re.compile(r'^\s*#\s*migration-policy:\s*(compatible|incompatible)\s*:\s*(\S.*)$', re.I)


def _kwarg(call: ast.Call, name: str):
    return next((k.value for k in call.keywords if k.arg == name), None)


def _call_name(node) -> str | None:
    if isinstance(node, ast.Call):
        func = node.func
        if isinstance(func, ast.Attribute):
            return func.attr
        if isinstance(func, ast.Name):
            return func.id
    return None


def _is_true(node) -> bool:
    return isinstance(node, ast.Constant) and node.value is True


def _risky_add_field(call: ast.Call) -> bool:
    """AddField is additive only when old code can still INSERT without the column: nullable, a database
    default (db_default), or a many-to-many field (a separate table)."""
    field = _kwarg(call, 'field')
    if field is None and len(call.args) >= 3:
        field = call.args[2]
    if not isinstance(field, ast.Call):
        return True  # cannot tell: treat as risky
    if _call_name(field) == 'ManyToManyField':
        return False
    return not (_is_true(_kwarg(field, 'null')) or _kwarg(field, 'db_default') is not None)


def risky_operations(source: str) -> list[str]:
    """Names of risky operations in the migration's `operations` (sorted, unique)."""
    found = set()
    for node in ast.walk(ast.parse(source)):
        name = _call_name(node)
        if name in RISKY:
            found.add(name)
        elif name == 'AddField' and _risky_add_field(node):
            found.add(NOT_NULL_ADD)
    return sorted(found)


def classify(source: str) -> dict:
    """{'policy': safe|compatible|incompatible|unreviewed, 'operations': [...], 'reason': str}."""
    ops = risky_operations(source)
    marker = next((m for m in map(MARKER.match, source.splitlines()) if m), None)
    if marker and marker.group(1).lower() == 'incompatible':
        return {'policy': 'incompatible', 'operations': ops, 'reason': marker.group(2).strip()}
    if not ops:
        return {'policy': 'safe', 'operations': [], 'reason': ''}
    if marker:
        return {'policy': 'compatible', 'operations': ops, 'reason': marker.group(2).strip()}
    why = '; '.join(f'{op}: {RISKY.get(op, NOT_NULL_WHY)}' for op in ops)
    return {'policy': 'unreviewed', 'operations': ops, 'reason': why}


def blocks_deploy(result: dict) -> bool:
    """An automatic deploy may only run migrations the previous release survives."""
    return result['policy'] in {'incompatible', 'unreviewed'}
