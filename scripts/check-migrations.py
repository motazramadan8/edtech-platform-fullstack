#!/usr/bin/env python3
"""CI (pull requests): migrations added since <base> follow the expand/contract policy (docs/MIGRATION_POLICY.md).

  check-migrations.py <base-ref>

Fails when a pull request
  * changes or deletes a migration that already exists on the base branch (published history is immutable), or
  * adds a migration with a risky operation (drop/rename/alter, NOT NULL without db_default, RunSQL/RunPython, ...)
    and no `# migration-policy: compatible: <why>` or `# migration-policy: incompatible: <why>` line.
The rules live in backend/core/migration_policy.py, shared with the deploy gate (`manage.py release_gate`).
"""
import importlib.util
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location('migration_policy', ROOT / 'backend/core/migration_policy.py')
policy = importlib.util.module_from_spec(spec)
spec.loader.exec_module(policy)


def main(base: str) -> int:
    diff = subprocess.check_output(['git', 'diff', '--no-renames', '--name-status', f'{base}...HEAD', '--',
                                    'backend/*/migrations/[0-9]*.py'], cwd=ROOT, text=True)
    errors = []
    for entry in diff.splitlines():
        status, name = entry.split('\t', 1)
        if status != 'A':
            errors.append(f'{name}: published migrations are immutable (status {status}); add a new migration')
            continue
        result = policy.classify((ROOT / name).read_text())
        print(f'{name}: {result["policy"]} {result["operations"] or ""} {result["reason"]}'.rstrip())
        if result['policy'] == 'unreviewed':
            errors.append(f'{name}: {result["reason"]}\n  add `# migration-policy: compatible: <why the previous '
                          f'release keeps working>` or `# migration-policy: incompatible: <why>` (see '
                          f'docs/MIGRATION_POLICY.md)')
    if not diff.strip():
        print('no migrations added')
    if errors:
        print('\n'.join(errors), file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    sys.exit(main(sys.argv[1]))
