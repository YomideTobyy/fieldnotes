// The work of reset-owner-password.ts, without the terminal (so tests can run it).
import type { PrismaClient } from '@fieldnotes/db';
import { newPasswordSchema, normalizeEmail } from '@fieldnotes/shared';
import { z } from 'zod';
import { PasswordService } from '../users/password.service.js';
import { ACCOUNT_CHANGES_LOCK } from '../users/users.service.js';

/** A refusal to show as it is ("Nothing changed" is added by the script). */
export class OwnerPasswordRefused extends Error {}

/**
 * The one account this script may change (Phase 9g): the platform owner named
 * by the server's PLATFORM_OWNER_EMAIL setting. Normalized; null when unset.
 */
export function configuredOwnerEmail(env: NodeJS.ProcessEnv = process.env): string | null {
  const value = env.PLATFORM_OWNER_EMAIL?.trim();
  return value ? normalizeEmail(value) : null;
}

const NOT_CONFIGURED =
  'PLATFORM_OWNER_EMAIL is not set on this server. This script only works for the account that setting names: add it to .env.production and run ./scripts/deploy.sh first.';

/**
 * The platform owner's account with this email, or a refusal. The email must
 * be PLATFORM_OWNER_EMAIL (`ownerEmail`), and that account must be a
 * platform owner: the script can never change anybody else's password.
 */
export async function findPlatformOwner(
  db: PrismaClient,
  typedEmail: string,
  ownerEmail: string | null,
): Promise<{ id: string; name: string; email: string }> {
  if (!ownerEmail) throw new OwnerPasswordRefused(NOT_CONFIGURED);
  const parsed = z.email().safeParse(typedEmail.trim());
  if (!parsed.success) throw new OwnerPasswordRefused(`"${typedEmail.trim()}" is not an email address.`);
  const email = normalizeEmail(parsed.data);
  if (email !== ownerEmail) {
    throw new OwnerPasswordRefused(`${email} is not the address in PLATFORM_OWNER_EMAIL. This script resets only that account's password.`);
  }
  const user = await db.user.findUnique({ where: { email }, select: { id: true, name: true, email: true, isPlatformOwner: true } });
  if (!user) throw new OwnerPasswordRefused(`There is no account with ${email} yet: sign up with it on the dashboard first.`);
  if (!user.isPlatformOwner) throw new OwnerPasswordRefused(`${email} is not the platform owner's account.`);
  return { id: user.id, name: user.name, email: user.email };
}

/** Same rules as sign-up; returns the problem, or null when the password is usable. */
export function passwordProblem(password: string): string | null {
  const checked = newPasswordSchema.safeParse(password);
  return checked.success ? null : `${checked.error.issues[0]?.message ?? 'Not a usable password'}.`;
}

/**
 * Sets the new password, ends every sign-in of the account, cancels waiting
 * reset links and records it ("Reset on the server", no actor). Returns how
 * many sign-ins were ended.
 */
export async function setOwnerPassword(db: PrismaClient, ownerId: string, password: string, ownerEmail: string | null): Promise<number> {
  if (!ownerEmail) throw new OwnerPasswordRefused(NOT_CONFIGURED);
  const problem = passwordProblem(password);
  if (problem) throw new OwnerPasswordRefused(problem);
  const passwordHash = await new PasswordService().hash(password);
  return db.$transaction(async (tx) => {
    // The same lock as the dashboard's account changes, so they can't interleave.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ACCOUNT_CHANGES_LOCK}))`;
    // Checked again here, by id: still the platform owner, still PLATFORM_OWNER_EMAIL.
    const owner = await tx.user.findUnique({ where: { id: ownerId }, select: { isPlatformOwner: true, email: true } });
    if (!owner?.isPlatformOwner) throw new OwnerPasswordRefused('That account is not the platform owner.');
    if (owner.email !== ownerEmail) throw new OwnerPasswordRefused('That account is not the one in PLATFORM_OWNER_EMAIL.');
    await tx.user.update({ where: { id: ownerId }, data: { passwordHash, mustResetByEmail: false } });
    const sessions = await tx.session.updateMany({
      where: { userId: ownerId, revokedAt: null },
      data: { revokedAt: new Date(), revokedReason: 'password_reset' },
    });
    await tx.passwordResetToken.deleteMany({ where: { userId: ownerId, usedAt: null } });
    await tx.emailChange.deleteMany({ where: { userId: ownerId, usedAt: null } });
    await tx.passwordResetAudit.create({
      data: { event: 'PASSWORD_CHANGED', method: 'OWNER_SCRIPT', actorId: null, targetId: ownerId },
    });
    return sessions.count;
  });
}
