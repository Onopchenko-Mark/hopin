#!/usr/bin/env bash
# Backs up HopIn's data into /srv/hopin/backups and keeps 14 days: a dump of
# the database and an archive of the uploaded avatars. deploy.sh runs it
# nightly from the deploy user's crontab; it also works by hand:
#
#   bash /srv/hopin/deploy/backup.sh
set -euo pipefail

cd "$(dirname "$0")/.."
compose() { docker compose -f compose.prod.yaml --env-file .env.prod "$@"; }
day=$(date +%F)
umask 077
# Written under a temporary name, so a failed run never leaves a file that
# looks like a good backup
trap 'rm -f backups/*.partial' EXIT

# The dump and the archive are taken one after the other from the running
# app. They agree because the backend keeps an avatar it no longer refers to
# for AVATAR_GRACE_MS (24 hours, backend/lib/avatars.js) before deleting it,
# so a run must finish well within that.
compose exec -T postgres pg_dump -U hopin -Fc hopin >"backups/hopin-$day.dump.partial"
mv "backups/hopin-$day.dump.partial" "backups/hopin-$day.dump"
compose exec -T backend tar czf - -C /app/uploads . >"backups/uploads-$day.tgz.partial"
mv "backups/uploads-$day.tgz.partial" "backups/uploads-$day.tgz"

find backups -maxdepth 1 \( -name 'hopin-*.dump' -o -name 'uploads-*.tgz' \) -mtime +14 -delete
echo "Backed up to $PWD/backups/hopin-$day.dump and uploads-$day.tgz"
