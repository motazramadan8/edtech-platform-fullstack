#!/usr/bin/env bash
# Restore a backup produced by backup.sh (nightly-*) or by deploy.sh (predeploy-*). DESTRUCTIVE: it REPLACES the
# database. Only with the owner's explicit approval for this specific restore (docs/SERVER_CONTRACT.md §7); rehearse
# with the restore drill first (§9.4). Root shell, on the server, inside tmux (a lost SSH session must not stop it):
#   deploy/restore.sh <backup>/db.dump [<backup>/media.tgz]
#
# BEFORE restoring a predeploy-* dump after a bad release: roll the IMAGES back first (deploy.sh <previous version>
# --allow-downgrade from the root shell), so .deploy/current_version is the release the dump belongs to. django's
# entrypoint runs `migrate` when it starts (step 8): on the newer images the old dump would be migrated straight
# forward again.
#
# Order (nothing changes before step 5):
#   1. Image-based servers (an app dir with .deploy/): PLATFORM_VERSION from .deploy/current_version, as backup.sh;
#      a missing or invalid version stops here (exit 2). Build-based servers (no .deploy/): unchanged.
#   2. The dump must be readable (pg_restore --list); the media archive, when given, too (tar -t).
#   3. No deploy (.deploy/deploy.lock, deploy.sh's lock) and no backup ($BACKUP_DIR/.backup.lock) may be running;
#      both locks are held until the end, so neither can start mid-restore.
#   4. Type the database name to confirm.
#   5. django and worker stop (no write between the safety dump and the restore is lost).
#   6. A safety dump of the CURRENT database, verified, in $BACKUP_DIR/prerestore-<stamp>/db.dump: the way back.
#      If it fails, django and worker start again and nothing else changed. If the database does not exist (an
#      earlier run died between the drop and the restore), there is nothing to keep: said, and skipped.
#   7. The database is DROPPED and created empty; the dump is restored into it with --exit-on-error. Restoring into
#      an empty database (not `--clean` over the live one) is what makes a pre-release dump work after a newer release
#      migrated: a table the newer release added would otherwise keep a foreign key on an old table, so `--clean`
#      cannot drop it and the restore stops half-way (deploy-day rehearsal, 16 Dec).
#   8. Media, when given: the current folder (if any) is moved aside (backend/media.before-restore.<epoch>), then the
#      archive is extracted. django and worker start again.
# A failure in step 7 or 8 leaves django and worker STOPPED: run this script again with the safety dump.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
set -a; source ./.env; set +a                       # DB_NAME / DB_USER
if [ -d .deploy ]; then
  state="$PWD/.deploy/current_version"
  version=$( [ -r "$state" ] && tr -d '[:space:]' < "$state" || true)
  if ! [[ $version =~ ^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]]; then
    echo "restore.sh: $state is missing or holds '${version}', not vX.Y.Z; nothing changed" >&2; exit 2
  fi
  export PLATFORM_VERSION=$version
fi
DUMP=${1:?usage: deploy/restore.sh <backup>/db.dump [<backup>/media.tgz]}
MEDIA=${2:-}
DEST=${BACKUP_DIR:-/root/backups}
COMPOSE=(docker compose -f docker-compose.prod.yml)
PSQL=("${COMPOSE[@]}" exec -T pgdb psql -U "$DB_USER" -d postgres -v ON_ERROR_STOP=1 -q)

[ -s "$DUMP" ] || { echo "restore.sh: $DUMP is missing or empty; nothing changed" >&2; exit 1; }
"${COMPOSE[@]}" exec -T pgdb pg_restore --list < "$DUMP" > /dev/null \
  || { echo "restore.sh: $DUMP is not a readable pg_dump archive; nothing changed" >&2; exit 1; }
if [ -n "$MEDIA" ]; then
  tar -tzf "$MEDIA" > /dev/null || { echo "restore.sh: $MEDIA is not a readable archive; nothing changed" >&2; exit 1; }
fi

if [ -d .deploy ]; then
  exec 9> .deploy/deploy.lock
  flock -n 9 || { echo "restore.sh: a deploy is running (.deploy/deploy.lock); nothing changed" >&2; exit 3; }
fi
mkdir -p "$DEST"; chmod 700 "$DEST"
exec 8> "$DEST/.backup.lock"
flock -n 8 || { echo "restore.sh: a backup is running ($DEST/.backup.lock); nothing changed" >&2; exit 3; }

read -r -p "This REPLACES database '$DB_NAME'. Type the database name to continue: " CONFIRM
[ "$CONFIRM" = "$DB_NAME" ] || { echo "aborted"; exit 1; }

"${COMPOSE[@]}" stop django worker
SAFE="$DEST/prerestore-$(date +%Y%m%d-%H%M%S)"
exists=$("${PSQL[@]}" -tA -c "SELECT 1 FROM pg_database WHERE datname = '$DB_NAME'" < /dev/null)
if [ "$exists" = 1 ]; then
  mkdir "$SAFE"
  if "${COMPOSE[@]}" exec -T pgdb pg_dump -U "$DB_USER" -d "$DB_NAME" --format=custom --no-owner < /dev/null > "$SAFE/db.dump" \
     && [ -s "$SAFE/db.dump" ] && "${COMPOSE[@]}" exec -T pgdb pg_restore --list < "$SAFE/db.dump" > /dev/null; then
    echo "safety dump of the current database: $SAFE/db.dump"
  else
    "${COMPOSE[@]}" start django worker
    echo "restore.sh: the safety dump in $SAFE failed; django and worker started again, nothing else changed" >&2; exit 1
  fi
else
  SAFE="(none: database '$DB_NAME' does not exist, an earlier run stopped after the drop)"
  echo "no safety dump: database '$DB_NAME' does not exist"
fi

echo "replacing '$DB_NAME' (on a failure from here django and worker stay stopped: run this script again with the safety dump)"
"${PSQL[@]}" -c "DROP DATABASE IF EXISTS \"$DB_NAME\" WITH (FORCE)" -c "CREATE DATABASE \"$DB_NAME\" OWNER \"$DB_USER\""
"${COMPOSE[@]}" exec -T pgdb pg_restore -U "$DB_USER" -d "$DB_NAME" --no-owner --exit-on-error < "$DUMP"
if [ -n "$MEDIA" ]; then
  [ ! -e backend/media ] || mv backend/media "backend/media.before-restore.$(date +%s)"
  tar -C backend -xzf "$MEDIA"
fi
"${COMPOSE[@]}" start django worker
echo "restore complete (safety dump $SAFE) — verify login, a course page and a protected document."
