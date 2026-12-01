# Migration policy: expand / contract

**Rule.** Every migration must keep the PREVIOUS release working against the migrated database. Then a deploy
can always roll back by starting the previous images, without restoring the database. `deploy.sh` rolls back
automatically and never restores a database by itself (decision 2026-12-01), so this rule is what makes that
safe.

Why it matters: a deploy runs the new release's migrations, then starts the new containers. If the new release
fails its health check, the previous release starts again on the already-migrated database. During the switch
both versions can also briefly run at the same time (old worker, new web).

## Expand, then contract

A breaking schema change is split over at least two releases:

| Release | Migration | Code |
| --- | --- | --- |
| N (expand) | add the new column/table, nullable or with `db_default`; copy data if needed | writes both old and new, reads new (falls back to old) |
| N+1 | none | uses only the new one; old column untouched |
| N+2 (contract) | drop/rename the old column, marked `compatible` | already did not use it in N+1 |

Rolling back N+2 → N+1 works because N+1 never reads the dropped column.

## What is risky (checked automatically)

`backend/core/migration_policy.py` reads each migration file. These operations need a review marker:

| Operation | Why the previous release can break |
| --- | --- |
| `RemoveField`, `DeleteModel` | it still reads/writes the column or table |
| `RenameField`, `RenameModel`, `AlterModelTable` | it uses the old name |
| `AlterField` | type/null/length changes can reject its writes |
| `AddField` that is NOT NULL without `db_default` | it inserts rows without the column → NOT NULL violation |
| `AlterUniqueTogether`, `AddConstraint` | a new rule can reject its writes |
| `RunSQL`, `RunPython`, `SeparateDatabaseAndState` | arbitrary: review by hand |

Safe without a marker: `CreateModel`, nullable `AddField`, `AddField` with `db_default`, many-to-many fields,
`AddIndex`, `RemoveIndex`, `RemoveConstraint`, model options.

Django tip for the NOT NULL case: `models.BooleanField(default=False, db_default=False)` sets a database default,
so old code inserting without the column still works.

## Markers

Put one line anywhere in the migration file:

```python
# migration-policy: compatible: v1.3.0 stopped reading students.old_phone (expand step 0012)
# migration-policy: incompatible: rewrites payments.amount to minor units; needs a maintenance window
```

| Class | Meaning | CI (PR) | Deploy gate |
| --- | --- | --- | --- |
| `safe` | only additive operations | pass | pass |
| `compatible` | risky operations, reviewed, reason given | pass | pass |
| `incompatible` | explicitly breaks the previous release | pass (it is explicit) | **abort before the switch**: a human plans this deploy and its rollback |
| `unreviewed` | risky operations, no marker | **fail** | **abort before the switch** |
| `needs-review` | Django or a library (`source: third-party`) | n/a | pass, listed; review in the dependency upgrade PR |

## Django and library migrations (rule, owner decision 2026-12-01)

Migrations that come from Django or a library (not from `backend/<app>/migrations/` in this repo) carry no
policy marker and **never block a deploy**. They are:

- listed by the deploy gate (`release_gate`) with `"source": "third-party"`, `"policy": "needs-review"`;
- listed in `release.json` the same way, and in the release notes under "Third-party migrations (needs review)":
  every Django/library migration the release adds compared with the previous release's `migration_inventory`
  (the backend image's `manage.py migration_inventory`), so the control plane can show them;
- reviewed by a human in the pull request that upgrades the dependency (read the library's release notes: is the
  migration additive? does the previous release still work against it?). If it is not compatible, ship the
  upgrade in a major release and deploy it by hand.

## Where it is enforced

1. **CI, every pull request** (`ci.yml` job "release guards", `scripts/check-migrations.py <base>`): migrations
   added by the PR must not be `unreviewed`. Changing or deleting a migration that is already on `main` fails
   (published history is immutable).
2. **Release notes**: `scripts/changelog.py` lists every migration a release runs, with its class, in
   `CHANGELOG.md` and `release.json`.
3. **Deploy gate**: `deploy.sh` runs `python manage.py release_gate` in a one-off container of the NEW image
   against the live database before anything switches. It classifies the migrations that are still pending
   with the same rules and exits 3 when one is `incompatible` or `unreviewed`. On a first install (empty
   database, no previous release) it only reports.

The 34 migrations that existed before this policy (up to `v1.0.0`) are listed as history in the first
release. Captain English has applied all of them, so none of them runs during a deploy there.

## Rollback

- **Images**: `deploy.sh` rolls back automatically to the previous version on failure after the switch.
- **Database**: never restored automatically. If a release ran an `incompatible` migration (only ever deployed
  by a human), or data is wrong, the owner decides whether to restore the verified pre-deploy dump
  (`BACKUP_DIR/predeploy-<stamp>/db.dump`, runbook §5). New servers use `/opt/edtech/<slug>/backups`
  for setup’s `--backup-dir` and the cron `BACKUP_DIR`. Captain keeps `/root/backups`.
