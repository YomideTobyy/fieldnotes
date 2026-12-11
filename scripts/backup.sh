#!/usr/bin/env bash
# Backs up FieldNotes: the database and the storage/ volume (interview
# recordings and export files). Run nightly by aaPanel's cron (see
# scripts/server-first-time.md), and by deploy.sh before migrations.
#
#   ./scripts/backup.sh
#
# Each run makes one folder, readable by root only:
#   $BACKUP_DIR/fieldnotes-YYYYMMDD-HHMMSS/
#     database.dump        pg_dump, custom format (already compressed)
#     storage.tar.gz       the storage volume
#     row-counts.txt       rows per table at backup time (for restore tests)
#     SHA256SUMS           to check the files later
# Folders older than BACKUP_KEEP_DAYS (default 14) are deleted.
# Redis is not backed up: it only holds the job queue and dashboard sign-ins,
# which are rebuilt (people sign in again; unfinished jobs can be re-requested).
#
# An untested backup isn't a backup: try a restore regularly with
#   ./scripts/restore.sh --test <folder>

# shellcheck source=scripts/prod-common.sh
source "$(dirname "${BASH_SOURCE[0]}")/prod-common.sh"
require_env_file
cd "$ROOT"

BACKUP_DIR="$(env_value BACKUP_DIR /www/backup/fieldnotes)"
KEEP_DAYS="$(env_value BACKUP_KEEP_DAYS 14)"
DB_USER="$(env_value POSTGRES_USER fieldnotes)"
DB_NAME="$(env_value POSTGRES_DB fieldnotes)"
[[ "$KEEP_DAYS" =~ ^[0-9]+$ ]] && ((KEEP_DAYS >= 1)) || fail "BACKUP_KEEP_DAYS must be a whole number of days (1 or more)."
# The Postgres image is also used to read the storage volume (it has tar and gzip).
HELPER_IMAGE="postgres:16.16-alpine3.23"

# Backups hold everyone's data: readable by their owner (root) only.
umask 077
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

# One backup (or restore) at a time. restore.sh holds the lock itself while it
# calls this script for its safety backup (BACKUP_LOCK_HELD=1).
if [[ "${BACKUP_LOCK_HELD:-0}" != 1 ]]; then
  exec 8>"$BACKUP_DIR/.backup.lock"
  flock -w 600 8 || fail "Another backup or restore has been running for 10 minutes."
fi

stamp="$(date +%Y%m%d-%H%M%S)"
target="$BACKUP_DIR/fieldnotes-$stamp"
partial="$target.partial"
mkdir "$partial"
# Never leave a half-written backup looking like a good one.
trap 'rm -rf "$partial"' EXIT

say "Backing up to $target"

note "database..."
"${COMPOSE[@]}" exec -T postgres pg_dump -U "$DB_USER" -d "$DB_NAME" --format=custom --no-owner >"$partial/database.dump"
"${COMPOSE[@]}" exec -T postgres psql -U "$DB_USER" -d "$DB_NAME" -At -F ' ' -f - >"$partial/row-counts.txt" <<'SQL'
SELECT format('SELECT %L, count(*) FROM %I.%I', table_name, table_schema, table_name)
FROM information_schema.tables
WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
ORDER BY table_name
\gexec
SQL

note "storage (recordings and exports)..."
docker run --rm --network none -v "$STORAGE_VOLUME":/data:ro "$HELPER_IMAGE" \
  tar -C /data -czf - . >"$partial/storage.tar.gz"

note "checking the files can be read back..."
"${COMPOSE[@]}" exec -T postgres pg_restore --list <"$partial/database.dump" >/dev/null || fail "The database dump can't be read."
gzip -t "$partial/storage.tar.gz" || fail "The storage archive is damaged."
(cd "$partial" && sha256sum database.dump storage.tar.gz row-counts.txt >SHA256SUMS)

mv "$partial" "$target"
trap - EXIT
ln -sfn "$target" "$BACKUP_DIR/latest"

note "database $(du -h "$target/database.dump" | cut -f1), storage $(du -h "$target/storage.tar.gz" | cut -f1)"

# Keep the last KEEP_DAYS days. Never during a restore (BACKUP_PRUNE=0): the
# backup being restored may be older than that.
[[ "${BACKUP_PRUNE:-1}" == 0 ]] || find "$BACKUP_DIR" -maxdepth 1 -type d -name 'fieldnotes-*' -mtime +"$((KEEP_DAYS - 1))" -print -exec rm -rf {} + |
  sed 's/^/    removed old backup: /'
find "$BACKUP_DIR" -maxdepth 1 -type d -name 'fieldnotes-*.partial' -mmin +120 -exec rm -rf {} + || true

say "Backup done: $target"
