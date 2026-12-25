#!/bin/sh
# Backs up a running installation (this directory's compose project) into BACKUP_DIR/workaio-<date>/:
#   db.dump       the application's database (every module schema, search included), pg_dump custom format (compressed)
#   files.tgz     uploaded files: the local files (`data` volume), or the bundled SeaweedFS data (--profile s3)
#   env           this directory's .env; secrets.env: the secrets the `init` job generated (when .env left them empty)
#   manifest.txt  date, image, storage, sizes
# Your own S3/R2 bucket is not copied: mirror it with that provider's tools (rclone, aws s3 sync).
#
#   ./backup.sh [BACKUP_DIR]            # default ./backups; BACKUP_KEEP_DAYS (default 14) prunes older ones
#   cron: 15 3 * * * cd /opt/workspace/infra/production && ./backup.sh /var/backups/workspace >> backup.log 2>&1
#
# Keep a copy off this server. Restore with ./restore.sh <backup dir> (docs/runbooks/backup-restore.md).
set -eu
cd "$(dirname "$0")"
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
# The application's database: `workaio`, or what .env names (`workspace` on installations made before 1.2).
db=${PG_DATABASE:-$(sed -n 's/^PG_DATABASE=//p' .env 2> /dev/null | tail -n 1)}
db=${db:-workaio}

dest=${1:-${BACKUP_DIR:-./backups}}
keep=${BACKUP_KEEP_DAYS:-14}
stamp=$(date +%Y%m%d-%H%M%S)
out="$dest/workaio-$stamp"
umask 077
mkdir -p "$out"

dc() { docker compose "$@"; }
# A shell with the app's environment and volumes: the running container, else a one-off one (an app that is
# restarting must not turn "files on local disk" into "no files to back up").
in_app() {
  if dc ps --status running --services 2> /dev/null | grep -qx app; then
    dc exec -T app sh -c "$1"
  else
    dc run --rm --no-deps -T --entrypoint sh app -c "$1"
  fi
}
dc exec -T postgres pg_isready -U postgres -q || {
  echo "backup.sh: postgres is not running (docker compose ps)" >&2
  exit 1
}

echo "backup: database"
dc exec -T postgres pg_dump -U postgres -d "$db" -Fc -Z 6 > "$out/db.dump.part"
mv "$out/db.dump.part" "$out/db.dump"

# shellcheck disable=SC2016 # expanded by the app container's shell, not here
storage=$(in_app 'if [ -n "${S3_ENDPOINT:-}" ] && [ "${STORAGE_DRIVER:-}" != local ]; then echo s3; else echo local; fi' 2> /dev/null || echo unknown)
if [ "$storage" = local ]; then
  echo "backup: files (local disk)"
  # exports/: whole-workspace export archives waiting for download (Admin › Settings); they expire in a day and are
  # made from this same data, so they are not backed up.
  in_app 'tar czf - -C /data/files --exclude=./exports .' > "$out/files.tgz"
elif dc ps --status running --services 2> /dev/null | grep -qx s3; then
  echo "backup: files (bundled S3)"
  dc exec -T s3 tar czf - -C /data . > "$out/files.tgz"
else
  echo "backup: files are in your own S3 bucket; mirror it separately"
fi

[ -f .env ] && cp .env "$out/env"
in_app 'cat /run/workspace/secrets.env' > "$out/secrets.env" 2> /dev/null || rm -f "$out/secrets.env"

{
  echo "date: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "image: $(docker inspect -f '{{.Config.Image}}' "$(dc ps -q app)" 2> /dev/null)"
  echo "storage: $storage"
  for f in db.dump files.tgz env secrets.env; do if [ -f "$out/$f" ]; then echo "$f: $(wc -c < "$out/$f" | tr -d ' ') bytes"; fi; done
} > "$out/manifest.txt"

# Older backups go (only directories this script made).
find "$dest" -maxdepth 1 -type d \( -name 'workaio-*' -o -name 'workspace-*' \) -mtime +"$keep" -exec rm -rf {} + 2> /dev/null || true
echo "backup: done → $out"
