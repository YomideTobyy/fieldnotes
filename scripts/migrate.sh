#!/usr/bin/env bash
# Applies the database migrations to the PRODUCTION database, once, and exits.
#
#   ./scripts/migrate.sh
#
# It runs `prisma migrate deploy`: it applies the migrations committed in
# packages/db/prisma/migrations that this database doesn't have yet, in order,
# and changes nothing else. deploy.sh runs it before starting new app versions.
#
# NEVER run `prisma migrate dev`, `prisma migrate reset` or `prisma db push`
# against production: they can create new migrations, drop the database, or
# change tables without a migration. Those are for your own computer only.

# shellcheck source=scripts/prod-common.sh
source "$(dirname "${BASH_SOURCE[0]}")/prod-common.sh"
require_env_file
cd "$ROOT"

say "Starting the database (if it isn't running)"
"${COMPOSE[@]}" up -d postgres
wait_healthy 120 postgres || fail "The database did not become healthy. Check: ${COMPOSE[*]} logs postgres"

say "Applying migrations (prisma migrate deploy)"
"${COMPOSE[@]}" --profile tools run --rm -T migrate
ensure_app_db_user
note "Migrations are up to date; the apps' database account has access to every table."
