#!/usr/bin/env bash
# Nightly backup of the PostgreSQL database and media files for one deployment.
# Cron (root), e.g. /etc/cron.d/lms-backup:
#   0 3 * * * root /opt/<deploy-dir>/deploy/backup.sh >> /var/log/lms-backup.log 2>&1
#
# Layout: $BACKUP_DIR/nightly-YYYYmmdd-HHMMSS/{db.dump,media.tgz} (same folder style as the predeploy backups
# in docs/TESTING_AND_DEPLOYMENT_GUIDE.md §4). media.tgz holds "media/" (restore: tar -C backend -xzf media.tgz).
# Retention, by count, applied only after the new dump has been verified:
#   newest $KEEP_NIGHTLY nightly-* (default 7) and newest $KEEP_PREDEPLOY predeploy-* (default 3).
#   Any other folder in $BACKUP_DIR (nginx-*, secretkey-*, hardening-*, ...) is never touched.
# Off-site copy: set OFFSITE_CMD (e.g. deploy/offsite-restic.sh). Unset = no off-site copy.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
set -a; source ./.env; set +a                       # DB_NAME / DB_USER
DEST=${BACKUP_DIR:-/root/backups}
KEEP_NIGHTLY=${KEEP_NIGHTLY:-7}
KEEP_PREDEPLOY=${KEEP_PREDEPLOY:-3}
COMPOSE=(docker compose -f docker-compose.prod.yml)

mkdir -p "$DEST"; chmod 700 "$DEST"
exec 9>"$DEST/.backup.lock"
flock -n 9 || { echo "another backup is running"; exit 1; }

B="$DEST/nightly-$(date +%Y%m%d-%H%M%S)"
mkdir "$B.partial"
trap 'rm -rf -- "$B.partial"' ERR

"${COMPOSE[@]}" exec -T pgdb \
  pg_dump -U "$DB_USER" -d "$DB_NAME" --format=custom --no-owner < /dev/null > "$B.partial/db.dump"
# Integrity check: the dump must be non-empty and readable.
[ -s "$B.partial/db.dump" ]
"${COMPOSE[@]}" exec -T pgdb pg_restore --list < "$B.partial/db.dump" > /dev/null
tar -C backend -czf "$B.partial/media.tgz" media    # no-op content when MEDIA_BACKEND=s3 (bucket versioning instead)
mv "$B.partial" "$B"
trap - ERR

# prune <prefix> <keep>: folder names sort by their timestamp, newest first.
prune() {
  find "$DEST" -mindepth 1 -maxdepth 1 -type d -name "$1-[0-9]*[0-9]" -printf '%f\n' | sort -r |
    tail -n +"$(($2 + 1))" | while read -r d; do rm -rf -- "${DEST:?}/$d"; echo "pruned $d"; done
}
prune nightly "$KEEP_NIGHTLY"
prune predeploy "$KEEP_PREDEPLOY"

if [ -n "${OFFSITE_CMD:-}" ]; then eval "$OFFSITE_CMD"; fi
echo "backup ok: $B ($(du -sh "$B" | cut -f1))"
