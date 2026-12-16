#!/usr/bin/env bash
# Restore a backup produced by backup.sh (nightly-*) or by deploy.sh (predeploy-*). DESTRUCTIVE: it REPLACES the
# database. Only with the owner's explicit approval for this specific restore (docs/SERVER_CONTRACT.md §7); rehearse
# with the restore drill first (§9.4). Root shell, on the server:
#   deploy/restore.sh <backup>/db.dump [<backup>/media.tgz]
#
# Order (nothing changes before step 4):
#   1. Image-based servers (an app dir with .deploy/): PLATFORM_VERSION from .deploy/current_version, as backup.sh;
#      a missing or invalid version stops here (exit 2). Build-based servers (no .deploy/): unchanged.
#   2. The dump must be readable (pg_restore --list); the media archive, when given, too (tar -t).
#   3. Type the database name to confirm.
#   4. A safety dump of the CURRENT database, verified, in $BACKUP_DIR/prerestore-<stamp>/db.dump: the way back.
#   5. django and worker stop; the database is DROPPED and created empty; the dump is restored into it with
#      --exit-on-error. Restoring into an empty database (not `--clean` over the live one) is what makes a pre-release
#      dump work after a newer release migrated: a table the newer release added would otherwise keep a foreign key
#      on an old table, so `--clean` cannot drop it and the restore stops half-way (deploy-day rehearsal, 16 Dec).
#   6. Media, when given: the current folder is moved aside (backend/media.before-restore.<epoch>), then extracted.
#   7. django and worker start again.
# A failure after step 5 began leaves django and worker STOPPED: restore the safety dump with this same script.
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

read -r -p "This REPLACES database '$DB_NAME'. Type the database name to continue: " CONFIRM
[ "$CONFIRM" = "$DB_NAME" ] || { echo "aborted"; exit 1; }

mkdir -p "$DEST"; chmod 700 "$DEST"
SAFE="$DEST/prerestore-$(date +%Y%m%d-%H%M%S)"
mkdir "$SAFE"
"${COMPOSE[@]}" exec -T pgdb pg_dump -U "$DB_USER" -d "$DB_NAME" --format=custom --no-owner < /dev/null > "$SAFE/db.dump"
[ -s "$SAFE/db.dump" ] && "${COMPOSE[@]}" exec -T pgdb pg_restore --list < "$SAFE/db.dump" > /dev/null \
  || { echo "restore.sh: the safety dump in $SAFE failed; nothing changed" >&2; exit 1; }
echo "safety dump of the current database: $SAFE/db.dump"

"${COMPOSE[@]}" stop django worker
echo "django and worker stopped; replacing '$DB_NAME' (on a failure from here they stay stopped: restore $SAFE/db.dump)"
"${PSQL[@]}" -c "DROP DATABASE IF EXISTS \"$DB_NAME\" WITH (FORCE)" -c "CREATE DATABASE \"$DB_NAME\" OWNER \"$DB_USER\""
"${COMPOSE[@]}" exec -T pgdb pg_restore -U "$DB_USER" -d "$DB_NAME" --no-owner --exit-on-error < "$DUMP"
if [ -n "$MEDIA" ]; then
  mv backend/media "backend/media.before-restore.$(date +%s)"
  tar -C backend -xzf "$MEDIA"
fi
"${COMPOSE[@]}" start django worker
echo "restore complete (safety dump $SAFE) — verify login, a course page and a protected document."
