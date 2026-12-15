#!/usr/bin/env bash
# Sets a new password for the PLATFORM OWNER of this server, when it has been
# forgotten. Run it on the server, in /opt/fieldnotes:
#
#   ./scripts/reset-owner-password.sh
#
# It asks for the platform owner's email and the new password (twice, not
# shown on screen). The password is never on a command line, so it isn't kept
# in the shell history. Every sign-in of that account is ended, and the change
# is written to the password reset record ("Reset on the server").
#
# It works only for the account named by PLATFORM_OWNER_EMAIL and refuses any
# other email. Everyone else: "Forgot password?" sends an email (when SMTP_ is
# set up; the platform owner can also have it sent with "Send reset email"), or
# a research lead makes a field worker a reset link on the Team page. The
# platform owner can never reset anyone else's password.

# shellcheck source=scripts/prod-common.sh
source "$(dirname "${BASH_SOURCE[0]}")/prod-common.sh"
require_env_file
cd "$ROOT"

[[ -t 0 && -t 1 ]] || fail "Run this in a terminal (it asks you to type the password)."
[[ "$(health_of api)" == "healthy" ]] ||
  fail "The api container is not running and healthy. Start it first: ./scripts/deploy.sh (or ${COMPOSE[*]} up -d)."

# exec (with a terminal, no -T) runs the script inside the running api
# container, which already has the database settings.
"${COMPOSE[@]}" exec api node dist/scripts/reset-owner-password.js
