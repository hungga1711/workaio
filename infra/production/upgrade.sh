#!/bin/sh
# Upgrades this installation to another image tag, with a backup first and a roll-back when it does not come up.
#
#   ./upgrade.sh 1.0.0                 # ghcr.io/hungga1711/workaio:1.0.0 (the repository of WORKAIO_IMAGE in .env)
#   ./upgrade.sh ghcr.io/acme/workaio:1.1.0
#   ./upgrade.sh 1.0.0 --no-backup     # skip backup.sh (not recommended)
#
# 1. backup.sh  2. pull the new image  3. WORKAIO_IMAGE in .env  4. migrations (`app migrate`)
# 5. restart the services  6. health checks for 5 minutes. A failure in 2 changes nothing; a failure in 4–6
# puts the previous image back and starts it. Migrations are forward-only and written to keep the previous
# release working, so the previous image normally runs on the migrated database; if it does not, restore the
# backup from step 1 (docs/runbooks/upgrade.md).
set -eu
cd "$(dirname "$0")"

target=${1:-}
[ -n "$target" ] || {
  echo "usage: ./upgrade.sh <tag | image:tag> [--no-backup]" >&2
  exit 1
}
backup=1
[ "${2:-}" = --no-backup ] && backup=0
[ -f .env ] || {
  echo "upgrade.sh: no .env here (run install.sh first)" >&2
  exit 1
}
# An installation made before 1.2 runs as the compose project `workspace-prod` with the database `workspace`: its
# volumes and data are under those names, so .env keeps both (a new installation is `workaio` twice).
legacy_names() {
  [ -z "${COMPOSE_PROJECT_NAME:-}" ] || return 0
  if [ -f .env ] && grep -q '^COMPOSE_PROJECT_NAME=' .env; then return 0; fi
  [ -n "$(docker volume ls -q --filter label=com.docker.compose.project=workspace-prod --filter label=com.docker.compose.volume=pgdata 2> /dev/null)" ] || return 0
  (umask 077 && printf 'COMPOSE_PROJECT_NAME=workspace-prod\nPG_DATABASE=workspace\n' >> .env)
  echo "Found an installation made before 1.2: keeping its compose project (workspace-prod) and database (workspace) in .env" >&2
}
legacy_names
dc() { docker compose "$@"; }
get() { sed -n "s/^$1=//p" .env | tail -n 1; }
set_image() {
  if grep -q '^WORKAIO_IMAGE=' .env; then
    sed "s|^WORKAIO_IMAGE=.*|WORKAIO_IMAGE=$1|" .env > .env.tmp && cat .env.tmp > .env && rm -f .env.tmp
  else
    printf 'WORKAIO_IMAGE=%s\n' "$1" >> .env
  fi
}

# WORKSPACE_IMAGE: the setting's name until 1.2 (compose still reads it; WORKAIO_IMAGE, written below, wins).
previous=$(get WORKAIO_IMAGE)
previous=${previous:-$(get WORKSPACE_IMAGE)}
previous=${previous:-workaio:local}
# A bare tag (0.3.0) is a published release: on the image line in use, or the published one when this install runs a
# local build (workaio:local has no registry to pull from).
repo=${previous%:*}
case "$repo" in */*) ;; *) repo="ghcr.io/hungga1711/workaio" ;; esac
case "$target" in
  *:*) image=$target ;;
  *) image="$repo:$target" ;;
esac
[ "$image" != "$previous" ] || {
  echo "upgrade: already on $image"
  exit 0
}
echo "upgrade: $previous → $image"

if [ "$backup" = 1 ]; then ./backup.sh; fi

if ! docker image inspect "$image" > /dev/null 2>&1; then
  docker pull "$image" || {
    echo "upgrade: could not pull $image; nothing changed" >&2
    exit 1
  }
fi

healthy() {
  [ "$(docker inspect -f '{{.State.Health.Status}}' "$(dc ps -q app)" 2> /dev/null)" = healthy ]
}

rollback() {
  echo "upgrade: $1; rolling back to $previous" >&2
  set_image "$previous"
  dc up -d --remove-orphans || true
  echo "upgrade: rolled back. If $previous does not start on the migrated database, restore the backup:" >&2
  echo "  docker compose down -v && ./restore.sh <latest backup dir> --yes" >&2
  exit 1
}

set_image "$image"
dc run --rm --no-deps app migrate || rollback "migrations failed"
dc up -d --remove-orphans || rollback "the services did not start"
i=0
until healthy; do
  i=$((i + 1))
  [ $i -lt 60 ] || rollback "not healthy after 5 minutes (docker compose logs app)"
  sleep 5
done
echo "$previous" > .upgrade-previous
echo "upgrade: done, running $image (previous image recorded in .upgrade-previous)"
