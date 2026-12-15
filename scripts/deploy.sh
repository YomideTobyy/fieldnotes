#!/usr/bin/env bash
# Deploys the latest `main` on the server.
#
#   ./scripts/deploy.sh                # the normal way
#   ./scripts/deploy.sh --skip-backup  # only if a backup was made just now
#
# Steps: get the latest main -> keep the running images as "previous" ->
# build -> back up -> apply migrations -> start the new apps -> wait for their
# health checks. If a health check fails, the previous images are started
# again (a rollback) and the script exits with an error.
#
# A rollback brings back the previous CODE. Migrations already applied stay
# (they are written to only add things, so the previous code keeps working with
# them). If a migration itself fails, the running apps are not touched at all.

# shellcheck source=scripts/prod-common.sh
source "$(dirname "${BASH_SOURCE[0]}")/prod-common.sh"

SKIP_BACKUP=0
for arg in "$@"; do
  case "$arg" in
    --skip-backup) SKIP_BACKUP=1 ;;
    *) fail "Unknown option: $arg (only --skip-backup)" ;;
  esac
done

require_env_file
cd "$ROOT"

# One deploy at a time.
exec 9>"$ROOT/.deploy.lock"
flock -n 9 || fail "Another deploy is running."

say "1/8 Getting the latest main"
[[ "$(git rev-parse --abbrev-ref HEAD)" == main ]] || fail "This folder is not on the main branch."
[[ -z "$(git status --porcelain --untracked-files=no)" ]] || fail "This folder has local changes to tracked files. The server should only run what is on GitHub: undo them (git status, git checkout -- <file>) and run again."
before="$(git rev-parse --short HEAD)"
git fetch --quiet origin main
git merge --ff-only --quiet origin/main || fail "Could not fast-forward to origin/main (the server's copy has its own commits?)."
after="$(git rev-parse --short HEAD)"
note "code: $before -> $after"

say "2/8 Keeping the running images for a rollback"
have_previous=0
for app in "${APP_IMAGES[@]}"; do
  if docker image inspect "fieldnotes-$app:current" >/dev/null 2>&1; then
    docker image tag "fieldnotes-$app:current" "fieldnotes-$app:previous"
    have_previous=1
  fi
done
((have_previous)) && note "tagged as :previous" || note "first deploy: nothing to keep"

# The new images are built as :candidate and become :current only once the
# migrations have worked. A deploy that stops before that leaves :current and
# :previous exactly as they were.
say "3/8 Building the new images as :$CANDIDATE_TAG (a few minutes)"
IMAGE_TAG="$CANDIDATE_TAG" "${COMPOSE[@]}" --profile tools build

say "4/8 Starting the database and Redis"
"${COMPOSE[@]}" up -d postgres redis
wait_healthy 120 postgres redis || fail "The database or Redis did not become healthy. The apps were not changed."

if ((SKIP_BACKUP)); then
  say "5/8 Backup skipped (--skip-backup)"
else
  say "5/8 Backing up before migrating"
  "$ROOT/scripts/backup.sh" || fail "The backup failed, so nothing was changed. Fix it, or rerun with --skip-backup if you have a fresh one."
fi

say "6/8 Applying database migrations"
IMAGE_TAG="$CANDIDATE_TAG" "${COMPOSE[@]}" --profile tools run --rm -T migrate ||
  fail "A migration failed. The running apps were NOT changed (they still run the previous version). Read the error above."
ensure_app_db_user

say "7/8 Starting the new version"
for app in "${APP_IMAGES[@]}"; do
  docker image tag "fieldnotes-$app:$CANDIDATE_TAG" "fieldnotes-$app:current"
done
"${COMPOSE[@]}" up -d --remove-orphans api worker web

say "8/8 Waiting for the health checks (up to 3 minutes)"
if wait_healthy 180 api worker web; then
  "${COMPOSE[@]}" ps
  note ""
  note "API health: $(curl -fsS "http://127.0.0.1:$(env_value API_HOST_PORT 3101)/health" || echo 'no answer')"
  # Phase 9: say whether "Forgot password?" can send email.
  recovery="$(curl -fsS "http://127.0.0.1:$(env_value API_HOST_PORT 3101)/auth/recovery-options" 2>/dev/null || true)"
  if [[ "$recovery" == *'"email":true'* ]]; then
    note "Password recovery by email: on. Check it once with \"Send test email\" on the Accounts page."
  else
    note "Password recovery by email: OFF (no SMTP_ settings). Reset links from research leads and the platform owner still work."
  fi
  note "Deployed $after. Done."
  exit 0
fi

say "The new version is not healthy: its last log lines"
"${COMPOSE[@]}" logs --tail 40 api worker web || true

if ((!have_previous)); then
  fail "First deploy and the apps are not healthy. Nothing to roll back to: read the logs above, fix .env.production or the code, and run again."
fi

say "Rolling back to the previous images"
for app in "${APP_IMAGES[@]}"; do
  if docker image inspect "fieldnotes-$app:previous" >/dev/null 2>&1; then
    docker image tag "fieldnotes-$app:previous" "fieldnotes-$app:current"
  fi
done
"${COMPOSE[@]}" up -d --force-recreate api worker web
if wait_healthy 180 api worker web; then
  "${COMPOSE[@]}" ps
  fail "Deploy of $after FAILED and was rolled back: the previous images run again (healthy). The code folder is at $after; the next deploy will try again."
fi
fail "Deploy of $after FAILED, and the rollback is not healthy either. Check: ${COMPOSE[*]} logs --tail 100"
