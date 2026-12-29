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
# Image-based servers: PLATFORM_VERSION comes from .deploy/current_version (see below); exit 2 if it is broken.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
set -a; source ./.env; set +a                       # DB_NAME / DB_USER
# Image-based servers (scripts/server/deploy.sh): the compose file needs PLATFORM_VERSION, which only lives in
# .deploy/current_version (never in .env, docs/SERVER_CONTRACT.md §5.2). Export it for every compose call below.
# Build-based servers have no .deploy/ directory: nothing changes for them. A .deploy/ without a valid version is an
# error: fail loudly before anything is written, never skip the backup silently.
if [ -d .deploy ]; then
  state="$PWD/.deploy/current_version"
  if [ ! -f "$state" ] || [ ! -r "$state" ]; then
    echo "backup.sh: $state is missing or unreadable; cannot tell which release is running" >&2; exit 2
  fi
  version=$(tr -d '[:space:]' < "$state")
  if ! [[ $version =~ ^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]]; then
    echo "backup.sh: $state holds '${version}', not a release version vX.Y.Z; no backup taken" >&2; exit 2
  fi
  export PLATFORM_VERSION=$version
fi
DEST=${BACKUP_DIR:-/root/backups}
KEEP_NIGHTLY=${KEEP_NIGHTLY:-7}
KEEP_PREDEPLOY=${KEEP_PREDEPLOY:-3}
COMPOSE=(docker compose -f docker-compose.prod.yml)

mkdir -p "$DEST"; chmod 700 "$DEST"
exec 9>"$DEST/.backup.lock"
flock -n 9 || { echo "another backup is running"; exit 1; }

# BACKUP_PREFIX=purge: the one-off backup scripts/server/purge-demo.sh takes before a demo purge. Its folder is
# purge-<stamp>, which the retention below never matches, so the 7-nightly rotation cannot delete it. Unset = nightly.
PREFIX=${BACKUP_PREFIX:-nightly}
[[ $PREFIX == nightly || $PREFIX == purge ]] || { echo "backup.sh: BACKUP_PREFIX must be nightly or purge" >&2; exit 2; }
B="$DEST/$PREFIX-$(date +%Y%m%d-%H%M%S)"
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

# purge-<stamp> (scripts/server/purge-demo.sh's one-off backups before a demo purge): never touched by the two rules above.
# Pruned only when older than $PURGE_MAX_DAYS (default 90, by the stamp in the name) AND not among the newest
# $PURGE_KEEP (default 3); with fewer than PURGE_KEEP+1 of them nothing is ever pruned.
PURGE_MAX_DAYS=${PURGE_MAX_DAYS:-90}
PURGE_KEEP=${PURGE_KEEP:-3}
purge_cutoff=$(date -d "$PURGE_MAX_DAYS days ago" +%Y%m%d-%H%M%S)
find "$DEST" -mindepth 1 -maxdepth 1 -type d -name 'purge-[0-9]*[0-9]' -printf '%f\n' | sort -r |
  tail -n +"$((PURGE_KEEP + 1))" | while read -r d; do
    if [[ ${d#purge-} < $purge_cutoff ]]; then rm -rf -- "${DEST:?}/$d"; echo "pruned $d"; fi
  done

if [ -n "${OFFSITE_CMD:-}" ]; then eval "$OFFSITE_CMD"; fi
echo "backup ok: $B ($(du -sh "$B" | cut -f1))"
