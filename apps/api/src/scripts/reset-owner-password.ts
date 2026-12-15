// Sets a new password for the PLATFORM OWNER, on the server, when they have
// forgotten it (nobody else may reset the platform owner's password from the
// dashboard). Run it with scripts/reset-owner-password.sh, which calls:
//
//   docker compose ... exec api node dist/scripts/reset-owner-password.js
//
// It works only for the account named by PLATFORM_OWNER_EMAIL (the server's
// own setting) and refuses any other email (Phase 9g). It asks for that email
// (as a check that you mean the right account) and the new password twice,
// without showing it. The password never
// appears on a command line, so it isn't kept in the shell's history. Every
// sign-in of that account is ended, and the change is recorded in the
// password reset record (method "Reset on the server", no actor).
//
// Unlike platform-owner.ts (local development only), this runs against
// whatever database DATABASE_URL names: inside the api container, production.
import { PrismaClient, prismaClientOptions } from '@fieldnotes/db';
import { configuredOwnerEmail, findPlatformOwner, OwnerPasswordRefused, passwordProblem, setOwnerPassword } from './owner-password.js';
import { askHidden, askLine } from './terminal-input.js';

function stop(message: string): never {
  console.error(`${message} Nothing changed.`);
  process.exit(1);
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) stop('DATABASE_URL is not set (run this inside the api container: scripts/reset-owner-password.sh).');
  if (!process.stdin.isTTY) stop('This needs a terminal to type in (run it without -T).');

  const ownerEmail = configuredOwnerEmail();
  console.log('\nNew password for the platform owner of this FieldNotes server (the PLATFORM_OWNER_EMAIL account only).\n');
  const db = new PrismaClient(prismaClientOptions(url));
  try {
    const owner = await findPlatformOwner(db, await askLine("The platform owner's email (PLATFORM_OWNER_EMAIL): "), ownerEmail);
    const first = await askHidden('New password (at least 8 characters, not shown): ');
    const problem = passwordProblem(first);
    if (problem) stop(problem);
    if ((await askHidden('Type it again: ')) !== first) stop('The two passwords differ.');
    const ended = await setOwnerPassword(db, owner.id, first, ownerEmail);
    console.log(`\nDone: ${owner.name} (${owner.email}) has the new password.`);
    console.log(`Signed out everywhere (${ended} sign-in${ended === 1 ? '' : 's'} ended). Sign in to the dashboard again.\n`);
  } catch (error) {
    if (error instanceof OwnerPasswordRefused) stop(error.message);
    throw error;
  } finally {
    await db.$disconnect();
  }
}

await main();
