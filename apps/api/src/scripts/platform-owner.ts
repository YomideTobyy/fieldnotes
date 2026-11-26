// `pnpm platform-owner [new-email] [--choose-password]`: a new password for the
// account that runs this server (the platform owner), and optionally a new
// email for it, in the local dev database. For when the owner's password is
// forgotten (no one else may reset it). The password is made up and printed
// once, or, with --choose-password, typed by you (twice, hidden, never on the
// command line, so it isn't kept in the terminal's history). Every old
// session of that account is ended.
//
// Refuses to run unless DATABASE_URL points at this computer.
import { randomInt } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { databaseTarget, PrismaClient, prismaClientOptions } from '@fieldnotes/db';
import { newPasswordSchema, normalizeEmail } from '@fieldnotes/shared';
import { z } from 'zod';
import { PasswordService } from '../users/password.service.js';
import { isLocalDatabase } from './local-only.js';

/** Easy to type: no 0/O, 1/l/I. */
const ALPHABET = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** Reads a line from the terminal without showing what is typed. */
function askHidden(question: string): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    const input = process.stdin;
    if (!input.isTTY) {
      reject(new Error('--choose-password needs a terminal to type in.'));
      return;
    }
    process.stdout.write(question);
    input.setRawMode(true);
    input.resume();
    input.setEncoding('utf8');
    let typed = '';
    const onData = (chunk: string) => {
      for (const char of chunk) {
        if (char === '\r' || char === '\n') {
          input.setRawMode(false);
          input.pause();
          input.off('data', onData);
          process.stdout.write('\n');
          resolvePromise(typed);
          return;
        }
        if (char === '\u0003') {
          // Ctrl+C
          input.setRawMode(false);
          process.stdout.write('\n');
          process.exit(130);
        }
        if (char === '\u007f' || char === '\b') typed = typed.slice(0, -1);
        else typed += char;
      }
    };
    input.on('data', onData);
  });
}

function readablePassword(): string {
  const chars = Array.from({ length: 16 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
  return chars.match(/.{4}/g)!.join('-');
}

async function main() {
  const rootEnv = resolve(import.meta.dirname, '../../../../.env');
  if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);
  const url = process.env.DATABASE_URL;
  if (process.env.NODE_ENV === 'production' || !isLocalDatabase(url)) {
    console.error(
      `Refusing to run: platform-owner only changes a database on this computer (localhost / 127.0.0.1).\n` +
        `DATABASE_URL points at ${url ? databaseTarget(url) : '(not set)'}.`,
    );
    process.exit(1);
  }

  const args = process.argv.slice(2).filter((arg) => arg !== '--');
  const choose = args.includes('--choose-password');
  const requested = args.find((arg) => !arg.startsWith('--'));
  let newEmail: string | null = null;
  if (requested) {
    const parsed = z.email().safeParse(requested.trim());
    if (!parsed.success) {
      console.error(`"${requested}" is not an email address.`);
      process.exit(1);
    }
    newEmail = normalizeEmail(parsed.data);
  }

  const db = new PrismaClient(prismaClientOptions(url!));
  try {
    const owners = await db.user.findMany({ where: { isPlatformOwner: true }, select: { id: true, email: true, name: true } });
    if (owners.length !== 1) {
      console.error(`Expected one platform owner, found ${owners.length}. Nothing changed.`);
      process.exitCode = 1;
      return;
    }
    const owner = owners[0]!;
    if (newEmail && newEmail !== owner.email) {
      const taken = await db.user.findUnique({ where: { email: newEmail }, select: { id: true } });
      if (taken) {
        console.error(`Another account already uses ${newEmail}. Nothing changed.`);
        process.exitCode = 1;
        return;
      }
    }
    let password = readablePassword();
    if (choose) {
      const first = await askHidden('New password (at least 8 characters, not shown): ');
      const checked = newPasswordSchema.safeParse(first);
      if (!checked.success) {
        console.error(`${checked.error.issues[0]?.message ?? 'Not a usable password'}. Nothing changed.`);
        process.exitCode = 1;
        return;
      }
      if ((await askHidden('Type it again: ')) !== first) {
        console.error('The two passwords differ. Nothing changed.');
        process.exitCode = 1;
        return;
      }
      password = first;
    }
    const passwordHash = await new PasswordService().hash(password);
    await db.$transaction([
      db.user.update({
        where: { id: owner.id },
        data: { passwordHash, isActive: true, ...(newEmail ? { email: newEmail } : {}) },
      }),
      db.session.updateMany({
        where: { userId: owner.id, revokedAt: null },
        data: { revokedAt: new Date(), revokedReason: 'password_reset' },
      }),
    ]);

    console.log(`\nThe platform owner (${owner.name}) in ${databaseTarget(url!)}:\n`);
    if (newEmail && newEmail !== owner.email) console.log(`  Email:     ${newEmail}   (was ${owner.email})`);
    else console.log(`  Email:     ${owner.email}`);
    if (choose) {
      console.log('  Password:  the one you typed\n');
    } else {
      console.log(`  Password:  ${password}\n`);
      console.log('The password is shown only this once (only a hash is stored).');
    }
    console.log('Sign in to the dashboard with these; change nothing else. Run again for a new password.\n');
  } finally {
    await db.$disconnect();
  }
}

await main();
