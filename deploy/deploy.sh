#!/usr/bin/env bash
# Runs on the server: deploys the HopIn images tagged IMAGE_TAG (a commit SHA
# from the Release workflow, or "latest"). The workflow stages this script,
# backup.sh and compose.prod.yaml in /srv/hopin/.incoming and runs the staged
# copy over SSH; it also works by hand for a rollback, with the files already
# in place:
#
#   /srv/hopin/deploy/deploy.sh <commit-sha>
#
# Checks that the shared proxy is there, installs the nightly backup, pulls,
# installs the staged files and records the tag in .env.prod (so a later
# manual `docker compose ... up -d` runs the same version), recreates what
# changed, and fails unless every service ends up healthy. If they do not, it
# goes back to the version that ran before and still fails.
set -euo pipefail

tag=${1:?usage: deploy.sh IMAGE_TAG}
[[ $tag =~ ^[A-Za-z0-9_.-]+$ ]] || { echo "Invalid image tag: $tag" >&2; exit 1; }
here=$(cd "$(dirname "$0")" && pwd)
cd "$here/.."
# Run from .incoming (by the workflow), the new files are installed only once
# their images are pulled
file=compose.prod.yaml
[[ $here == "$PWD/.incoming" ]] && file=.incoming/compose.prod.yaml

[[ -f .env.prod ]] || { echo "$PWD/.env.prod is missing; see 'Deploy to production' in README.md" >&2; exit 1; }
# The reverse proxy belongs to the server, not to HopIn: it creates this network
if ! docker network inspect proxy >/dev/null 2>&1; then
  echo "The Docker network 'proxy' does not exist, so the shared reverse proxy is not set up." >&2
  echo "Set up the server with the portfolio-server repository first (see its README)." >&2
  exit 1
fi

# Nightly backup at 03:00 in the deploy user's crontab. Only lines with the
# marker are HopIn's; other apps' lines are left as they are
marker='# hopin-backup'
# An unreadable crontab must not be mistaken for an empty one and overwritten
if ! current=$(crontab -l 2>/dev/null); then
  grep -q '^no crontab for' <<<"$(crontab -l 2>&1)" || { echo "Could not read the crontab" >&2; exit 1; }
  current=
fi
others=$(grep -vF "$marker" <<<"$current" || true)
wanted="${others:+$others$'\n'}0 3 * * * bash $PWD/deploy/backup.sh 2>&1 | logger -t hopin-backup $marker"
[[ $current == "$wanted" ]] || crontab - <<<"$wanted"

compose() { docker compose -f "$file" --project-directory "$PWD" --env-file .env.prod "$@"; }
# Not the default table: the cache's command line holds the Redis password
status() { compose ps -a --format 'table {{.Service}}\t{{.Image}}\t{{.Status}}'; }
# The files and the tag are installed only once the images are here: a failed
# preflight or pull leaves the running version's files and tag in place
IMAGE_TAG=$tag compose pull --quiet
if [[ $file != compose.prod.yaml ]]; then
  mv -f .incoming/compose.prod.yaml compose.prod.yaml
  mv -f .incoming/deploy.sh .incoming/backup.sh deploy/
  rmdir .incoming
  file=compose.prod.yaml
fi
set_tag() {
  if grep -q '^IMAGE_TAG=' .env.prod; then
    sed -i "s/^IMAGE_TAG=.*/IMAGE_TAG=$1/" .env.prod
  else
    echo "IMAGE_TAG=$1" >>.env.prod
  fi
}
# The version running now, to go back to if this one fails
previous=$(sed -n 's/^IMAGE_TAG=//p' .env.prod | tail -n 1)
set_tag "$tag"
# --wait also fails when the one-shot migrate service fails
if ! compose up -d --remove-orphans --wait --wait-timeout 300; then
  status
  # Logs of each service that is neither healthy nor a finished one-shot
  mapfile -t failed < <(compose ps -a --format '{{.Service}}:{{.State}}:{{.Health}}:{{.ExitCode}}' |
    awk -F: '!($3 == "healthy" || ($2 == "exited" && $4 == 0)) { print $1 }')
  [[ ${#failed[@]} -eq 0 ]] || compose logs --no-color --tail 50 "${failed[@]}"
  # Back to the previous backend and frontend, with the new compose file. The
  # previous backend then runs against the schema the failed version may have
  # migrated, which is safe only because migrations are additive
  # (expand/contract): a release never drops or renames what the version
  # before it still uses; that removal waits for a later release. migrate is
  # skipped: its older migrations are all applied, and after a failed one
  # `prisma migrate deploy` refuses to run at all until it is resolved.
  if [[ -n $previous && $previous != "$tag" ]]; then
    echo "Deploying $tag failed; rolling back to $previous" >&2
    set_tag "$previous"
    if compose up -d --no-deps --wait --wait-timeout 300 backend frontend; then
      status
      echo "Rolled back to $previous" >&2
    else
      status
      echo "The rollback to $previous failed too" >&2
    fi
  fi
  exit 1
fi
status

# Images that no container uses: older HopIn versions (they stay on GHCR for
# rollbacks) and untagged leftovers such as a replaced postgres:17
docker image prune -af --filter "label=org.opencontainers.image.source=https://github.com/Onopchenko-Mark/hopin" >/dev/null
docker image prune -f >/dev/null
echo "Deployed $tag"
