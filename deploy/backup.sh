#!/usr/bin/env bash
# Nightly backup of the PostgreSQL database and media files for one deployment.
# Usage (cron, as root on the server):  0 3 * * *  /opt/lms/deploy/backup.sh >> /var/log/lms-backup.log 2>&1
# Copies must ALSO leave the server (e.g. `aws s3 sync`, rclone) — set OFFSITE_CMD.
set -euo pipefail
cd "$(dirname "$0")/.."
source ./.env                                       # DB_NAME / DB_USER
STAMP=$(date +%Y%m%d-%H%M%S)
DEST=${BACKUP_DIR:-/var/backups/lms}
KEEP_DAYS=${KEEP_DAYS:-14}
mkdir -p "$DEST"

docker compose -f docker-compose.prod.yml exec -T pgdb \
  pg_dump -U "$DB_USER" -d "$DB_NAME" --format=custom --no-owner > "$DEST/db-$STAMP.dump"
tar -C backend -czf "$DEST/media-$STAMP.tar.gz" media    # no-op content when MEDIA_BACKEND=s3 (bucket versioning instead)

# Integrity check: the dump must be readable.
docker compose -f docker-compose.prod.yml exec -T pgdb pg_restore --list < "$DEST/db-$STAMP.dump" > /dev/null

find "$DEST" -type f -mtime +"$KEEP_DAYS" -delete
if [ -n "${OFFSITE_CMD:-}" ]; then eval "$OFFSITE_CMD"; fi
echo "backup ok: $STAMP"
