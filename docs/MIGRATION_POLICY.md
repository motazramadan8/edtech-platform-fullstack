# Migrating while the previous image can still run

Every release must support the previous release reading and writing the upgraded database, including Celery tasks queued by either version. Rollback switches application images while preserving new student records, payments and media.

1. Expand with nullable columns, new tables or compatible server-side defaults. Test old inserts as well as reads. A Django-only default does not supply a value for inserts from an older image.
2. Dual-write and backfill in retryable batches. Check counts, runtime and lock duration on representative data. Keep reads compatible during the transition.
3. Move all reads and writes off the old representation. Let at least one full release that no longer uses it become the rollback target before contracting.
4. Contract only after verifying the immediately previous image and worker still work. Treat renames as add/copy/switch/remove across releases. Review custom SQL, data migrations, destructive cascades, queued tasks, constraints and long locks explicitly.

CI checks new migrations for operations requiring review. Include a comment such as `# previous-release-compatible: v1.2 stopped reading/writing legacy_code; old inserts tested` alongside the operation. The reviewer verifies this claim and the rollback test. CI rejects edits or removals of existing numbered migrations. The check cannot prove compatibility of arbitrary Python, SQL or newly added required fields.

Each changelog section lists new project migrations. Before a deploy, compare it to `manage.py migrate --plan` on the target, including third-party migrations and previously applied migrations. Stop on an unexpected plan. Rehearse migrations and both image versions on a disposable database before approving schema changes.
