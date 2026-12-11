#!/usr/bin/env bash
# Restores a backup made by backup.sh.
#
#   ./scripts/restore.sh --test <backup-folder>           # safe: a scratch copy
#   ./scripts/restore.sh --to-production <backup-folder>  # replaces live data
#
# --test (do this regularly: an untested backup isn't a backup):
#   checks the files' checksums, restores the database into a scratch database
#   (fieldnotes_restore_test) and the storage into a scratch volume, compares the
#   row counts with those recorded at backup time, checks every uploaded
#   recording has its audio file, then deletes the scratch copies.
#   Production data is never touched.
#
# --to-production (only to recover from a disaster):
#   asks you to type a confirmation, makes a safety backup of the current state,
#   stops the apps, replaces the database and the storage volume with the
#   backup, and starts the apps again.

# shellcheck source=scripts/prod-common.sh
source "$(dirname "${BASH_SOURCE[0]}")/prod-common.sh"

MODE="${1:-}"
FOLDER="${2:-}"
[[ "$MODE" == --test || "$MODE" == --to-production ]] && [[ -n "$FOLDER" ]] ||
  fail "Usage: $0 --test <backup-folder>   or   $0 --to-production <backup-folder>"
FOLDER="$(cd "$FOLDER" && pwd -P)" || fail "No such folder: $2"
for file in database.dump storage.tar.gz row-counts.txt SHA256SUMS; do
  [[ -f "$FOLDER/$file" ]] || fail "$FOLDER has no $file: not a FieldNotes backup?"
done

require_env_file
cd "$ROOT"
DB_USER="$(env_value POSTGRES_USER fieldnotes)"
DB_NAME="$(env_value POSTGRES_DB fieldnotes)"
HELPER_IMAGE="postgres:16.16-alpine3.23"
psql_in() { "${COMPOSE[@]}" exec -T postgres psql -v ON_ERROR_STOP=1 -U "$DB_USER" "$@"; }
COUNT_SQL="SELECT format('SELECT %L, count(*) FROM %I.%I', table_name, table_schema, table_name)
FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name
\gexec"

say "Checking the backup files"
(cd "$FOLDER" && sha256sum -c --quiet SHA256SUMS) || fail "Checksums don't match: the backup is damaged."
note "checksums OK"

"${COMPOSE[@]}" up -d postgres
wait_healthy 120 postgres || fail "The database is not healthy."

# No backup (the nightly cron) may run during a restore, and none may delete
# the folder being restored.
BACKUP_DIR="$(env_value BACKUP_DIR /www/backup/fieldnotes)"
mkdir -p "$BACKUP_DIR"
exec 8>"$BACKUP_DIR/.backup.lock"
flock -w 600 8 || fail "A backup has been running for 10 minutes; try again later."

if [[ "$MODE" == --test ]]; then
  SCRATCH_DB="fieldnotes_restore_test"
  SCRATCH_VOLUME="fieldnotes_restore_test_storage"
  cleanup() {
    psql_in -d postgres -q -c "DROP DATABASE IF EXISTS $SCRATCH_DB" >/dev/null 2>&1 || true
    docker volume rm -f "$SCRATCH_VOLUME" >/dev/null 2>&1 || true
  }
  trap cleanup EXIT
  cleanup

  say "Restoring the database into a scratch database ($SCRATCH_DB)"
  psql_in -d postgres -q -c "CREATE DATABASE $SCRATCH_DB"
  "${COMPOSE[@]}" exec -T postgres pg_restore -U "$DB_USER" -d "$SCRATCH_DB" --no-owner --exit-on-error <"$FOLDER/database.dump"
  note "restored"

  say "Comparing row counts with the backup's"
  restored_counts="$(psql_in -d "$SCRATCH_DB" -At -F ' ' -f - <<<"$COUNT_SQL")"
  if diff <(sort "$FOLDER/row-counts.txt") <(sort <<<"$restored_counts") >/dev/null; then
    note "all $(wc -l <"$FOLDER/row-counts.txt") tables match"
    counts_ok=1
  else
    note "DIFFERENT (backup <  > restored):"
    diff <(sort "$FOLDER/row-counts.txt") <(sort <<<"$restored_counts") | sed 's/^/      /' || true
    note "(small differences can happen if data was collected during the backup)"
    counts_ok=0
  fi

  say "Restoring the storage into a scratch volume, and checking every recording's file"
  docker volume create "$SCRATCH_VOLUME" >/dev/null
  docker run --rm -i --network none -v "$SCRATCH_VOLUME:/data" "$HELPER_IMAGE" tar -C /data -xzf - <"$FOLDER/storage.tar.gz"
  missing="$(psql_in -d "$SCRATCH_DB" -At -c 'SELECT id FROM "Recording" WHERE "uploadedAt" IS NOT NULL' |
    docker run --rm -i --network none -v "$SCRATCH_VOLUME:/data:ro" "$HELPER_IMAGE" \
      sh -c 'n=0; while read -r id; do [ -f "/data/recordings/$id" ] || n=$((n+1)); done; echo $n')"
  recordings="$(psql_in -d "$SCRATCH_DB" -At -c 'SELECT count(*) FROM "Recording" WHERE "uploadedAt" IS NOT NULL')"
  note "$recordings uploaded recordings, $missing without their audio file"

  if [[ "$missing" == 0 && "$counts_ok" == 1 ]]; then
    say "RESTORE TEST PASSED: $FOLDER can be restored."
  else
    fail "RESTORE TEST FAILED for $FOLDER (see above). Keep older backups until this is understood."
  fi
  exit 0
fi

# --- --to-production ------------------------------------------------------------
say "This REPLACES the live database and the stored recordings with $FOLDER."
note "Everything collected after that backup is lost (a safety backup of the"
note "current state is made first). Type: restore production"
read -r answer
[[ "$answer" == "restore production" ]] || fail "Not confirmed: nothing changed."

# Open the backup's files now: even if something removed the folder, the open
# files stay readable until the restore is done.
exec 6<"$FOLDER/database.dump"
exec 7<"$FOLDER/storage.tar.gz"

say "Safety backup of the current state"
BACKUP_LOCK_HELD=1 BACKUP_PRUNE=0 "$ROOT/scripts/backup.sh"

say "Stopping the apps"
"${COMPOSE[@]}" stop api worker web

say "Replacing the database"
psql_in -d postgres -q -c "DROP DATABASE $DB_NAME WITH (FORCE)" -c "CREATE DATABASE $DB_NAME OWNER $DB_USER"
"${COMPOSE[@]}" exec -T postgres pg_restore -U "$DB_USER" -d "$DB_NAME" --no-owner --exit-on-error <&6
ensure_app_db_user

say "Replacing the storage volume"
docker run --rm -i --network none -v "$STORAGE_VOLUME":/data "$HELPER_IMAGE" \
  sh -c 'find /data -mindepth 1 -delete && tar -C /data -xzf -' <&7

say "Starting the apps"
"${COMPOSE[@]}" up -d api worker web
wait_healthy 180 api worker web || fail "The apps are not healthy after the restore. Check: ${COMPOSE[*]} logs --tail 100"
say "Restored from $FOLDER."
