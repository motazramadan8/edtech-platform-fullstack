#!/usr/bin/env bash
# Restore a backup produced by backup.sh. DESTRUCTIVE for the target database — rehearse on staging first.
# Usage: deploy/restore.sh /root/backups/nightly-YYYYmmdd-HHMMSS/db.dump [/root/backups/nightly-YYYYmmdd-HHMMSS/media.tgz]
set -euo pipefail
cd "$(dirname "$0")/.."
source ./.env
DUMP=${1:?db dump path required}
MEDIA=${2:-}
read -r -p "This REPLACES database '$DB_NAME'. Type the database name to continue: " CONFIRM
[ "$CONFIRM" = "$DB_NAME" ] || { echo "aborted"; exit 1; }

docker compose -f docker-compose.prod.yml stop django worker
docker compose -f docker-compose.prod.yml exec -T pgdb \
  pg_restore -U "$DB_USER" -d "$DB_NAME" --clean --if-exists --no-owner < "$DUMP"
if [ -n "$MEDIA" ]; then
  mv backend/media "backend/media.before-restore.$(date +%s)"
  tar -C backend -xzf "$MEDIA"
fi
docker compose -f docker-compose.prod.yml start django worker
echo "restore complete — verify login, a course page and a protected document."
