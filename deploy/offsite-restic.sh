#!/usr/bin/env bash
# Off-site copy of the local backups ($BACKUP_DIR, default /root/backups) with restic to S3-compatible storage.
# NOT enabled by default. To enable on a server (as root):
#   1. apt install restic
#   2. cp deploy/restic.env.example /etc/restic/restic.env; chmod 600 /etc/restic/restic.env; fill in the target
#      and keys; create the password file it names (random, chmod 600) and keep a copy OFF the server.
#   3. once: set -a; . /etc/restic/restic.env; set +a; restic init
#   4. in /etc/cron.d/lms-backup add the line  OFFSITE_CMD=/opt/<deploy-dir>/deploy/offsite-restic.sh
# Restore: restic snapshots; restic restore latest --target /root/restore --include /root/backups/nightly-...
set -euo pipefail
ENV_FILE=${RESTIC_ENV_FILE:-/etc/restic/restic.env}
[ -r "$ENV_FILE" ] || { echo "offsite: $ENV_FILE not found, nothing copied" >&2; exit 1; }
set -a; . "$ENV_FILE"; set +a
SRC=${BACKUP_DIR:-/root/backups}

restic backup --tag lms --exclude '*.partial' --exclude '.backup.lock' "$SRC"
restic forget --tag lms --keep-daily 7 --keep-weekly 4 --keep-monthly 6 --prune
restic check
echo "offsite ok"
