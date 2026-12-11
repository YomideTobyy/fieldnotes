#!/usr/bin/env bash
# shellcheck disable=SC2034  # settings used by the scripts that load this file
# Shared by the server scripts (deploy.sh, migrate.sh, backup.sh, restore.sh).
# Not run on its own.

set -Eeuo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="$ROOT/.env.production"
COMPOSE=(docker compose -f "$ROOT/docker-compose.prod.yml" --env-file "$ENV_FILE")
# The images that make up a release (also tagged :previous for a rollback).
APP_IMAGES=(api worker web migrate)
# Docker names the volumes "<project>_<volume>" (see docker-compose.prod.yml).
STORAGE_VOLUME="fieldnotes-prod_storage"
# The image tag a deploy builds before it is known to work (see deploy.sh).
CANDIDATE_TAG="candidate"

say() { printf '\n==> %s\n' "$*"; }
note() { printf '    %s\n' "$*"; }
fail() {
  printf '\nERROR: %s\n' "$*" >&2
  exit 1
}

require_env_file() {
  [[ -f "$ENV_FILE" ]] || fail ".env.production not found in $ROOT. Copy .env.production.example to .env.production and fill it in (see scripts/server-first-time.md)."
  local mode
  mode="$(stat -c '%a' "$ENV_FILE")"
  if [[ "$mode" != "600" && "$mode" != "400" ]]; then
    note "WARNING: .env.production can be read by other users (mode $mode). Fix with: chmod 600 $ENV_FILE"
  fi
}

# One setting from .env.production, without running the file as a script.
env_value() {
  local key="$1" default="${2:-}" value
  value="$(grep -E "^${key}=" "$ENV_FILE" | tail -n 1 | cut -d= -f2- | tr -d '\r' || true)"
  value="${value#\"}"
  value="${value%\"}"
  printf '%s' "${value:-$default}"
}

container_of() { "${COMPOSE[@]}" ps -q "$1" 2>/dev/null || true; }

# healthy / unhealthy / starting / running (no healthcheck) / missing
health_of() {
  local id
  id="$(container_of "$1")"
  [[ -n "$id" ]] || {
    echo missing
    return
  }
  docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$id" 2>/dev/null || echo missing
}

# wait_healthy SECONDS SERVICE...  (0 when all are healthy in time)
wait_healthy() {
  local timeout="$1"
  shift
  local start=$SECONDS service state
  local pending=()
  while true; do
    pending=()
    for service in "$@"; do
      state="$(health_of "$service")"
      case "$state" in
        healthy) ;;
        unhealthy | exited | dead | missing)
          # Give a fresh container 20 s before calling it broken.
          if ((SECONDS - start > 20)); then
            note "$service is $state"
            return 1
          fi
          pending+=("$service")
          ;;
        *) pending+=("$service") ;;
      esac
    done
    ((${#pending[@]} == 0)) && return 0
    if ((SECONDS - start >= timeout)); then
      for service in "${pending[@]}"; do note "$service: $(health_of "$service") after ${timeout}s"; done
      return 1
    fi
    sleep 3
  done
}

# The apps' own database account ("fieldnotes_app"): reads and writes data, but
# is not a superuser, can't change tables and can't run server commands, so a
# mistake in the apps can't be turned into control of the database server.
# Created or updated (password, privileges on every table) after each
# migration; idempotent. The SQL goes in on stdin, so the password never
# appears on a command line.
ensure_app_db_user() {
  local db_user db_name app_password
  db_user="$(env_value POSTGRES_USER fieldnotes)"
  db_name="$(env_value POSTGRES_DB fieldnotes)"
  app_password="$(env_value APP_DB_PASSWORD)"
  [[ "$app_password" =~ ^[A-Za-z0-9_-]{16,}$ ]] ||
    fail "APP_DB_PASSWORD must be at least 16 letters, digits, '-' or '_' (see .env.production.example)."
  [[ "$db_name" =~ ^[A-Za-z0-9_]+$ ]] || fail "POSTGRES_DB may only use letters, digits and '_'."
  "${COMPOSE[@]}" exec -T postgres psql -q -v ON_ERROR_STOP=1 -U "$db_user" -d "$db_name" >/dev/null <<SQL
DO \$\$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'fieldnotes_app') THEN
    CREATE ROLE fieldnotes_app LOGIN;
  END IF;
END \$\$;
ALTER ROLE fieldnotes_app WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD '$app_password';
GRANT CONNECT ON DATABASE $db_name TO fieldnotes_app;
GRANT USAGE ON SCHEMA public TO fieldnotes_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO fieldnotes_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO fieldnotes_app;
REVOKE ALL ON TABLE public._prisma_migrations FROM fieldnotes_app;
SQL
}
