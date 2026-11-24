// `pnpm seed:dev`: a test enumerator in the local dev database, for trying the
// mobile app. Prints its password once (only a hash is stored, so it can't be
// shown again; run the script again for a new one).
//
// Refuses to run unless DATABASE_URL points at this computer.
import { randomInt } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { databaseTarget, PrismaClient, prismaClientOptions } from '@fieldnotes/db';
import { normalizeEmail } from '@fieldnotes/shared';
import { PasswordService } from '../users/password.service.js';
import { isLocalDatabase } from './local-only.js';

const EMAIL = 'enumerator@example.com';
const NAME = 'Test Enumerator';
/** Easy to type on a phone: no 0/O, 1/l/I. */
const ALPHABET = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function readablePassword(): string {
  const chars = Array.from({ length: 16 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
  return chars.match(/.{4}/g)!.join('-');
}

async function main() {
  // The repository's .env (this file runs from apps/api/dist/scripts).
  const rootEnv = resolve(import.meta.dirname, '../../../../.env');
  if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

  const url = process.env.DATABASE_URL;
  if (process.env.NODE_ENV === 'production' || !isLocalDatabase(url)) {
    console.error(
      `Refusing to run: seed:dev only writes to a database on this computer (localhost / 127.0.0.1).\n` +
        `DATABASE_URL points at ${url ? databaseTarget(url) : '(not set)'}.`,
    );
    process.exit(1);
  }

  const db = new PrismaClient(prismaClientOptions(url!));
  try {
    const email = normalizeEmail(EMAIL);
    const password = readablePassword();
    const passwordHash = await new PasswordService().hash(password);
    const existing = await db.user.findUnique({
      where: { email },
      select: { id: true, isPlatformOwner: true, memberships: { where: { role: 'OWNER' }, select: { projectId: true } } },
    });

    if (existing && (existing.isPlatformOwner || existing.memberships.length > 0)) {
      console.error(`Refusing to change ${email}: it leads a project or runs the server; it is not the test field worker.`);
      process.exitCode = 1;
      return;
    }
    let action: string;
    if (existing) {
      // Run again: a new password, active again, and every old session ended
      // (as an admin's "set new password" does).
      await db.$transaction([
        db.user.update({ where: { id: existing.id }, data: { passwordHash, isActive: true, name: NAME } }),
        db.session.updateMany({
          where: { userId: existing.id, revokedAt: null },
          data: { revokedAt: new Date(), revokedReason: 'password_reset' },
        }),
      ]);
      action = 'Updated the test enumerator with a new password';
    } else {
      await db.user.create({ data: { email, name: NAME, passwordHash } });
      action = 'Created the test enumerator';
    }
    // A field worker in every project on this dev server (existing roles are kept).
    const user = await db.user.findUniqueOrThrow({ where: { email }, select: { id: true } });
    const projects = await db.project.findMany({ select: { id: true, name: true } });
    for (const project of projects) {
      await db.projectMember.upsert({
        where: { projectId_userId: { projectId: project.id, userId: user.id } },
        create: { projectId: project.id, userId: user.id, role: 'COLLECTOR' },
        update: {},
      });
    }

    console.log(`\n${action} in ${databaseTarget(url!)}:\n`);
    console.log(`  Email:     ${email}`);
    console.log(`  Password:  ${password}`);
    console.log(`  Projects:  ${projects.map((p) => p.name).join(', ') || '(none yet: join one with its code)'} (as a field worker)\n`);
    console.log('The password is shown only this once (only a hash is stored).');
    console.log('Run `pnpm seed:dev` again for a new one.\n');
  } finally {
    await db.$disconnect();
  }
}

await main();
