import { createHash, randomBytes } from 'node:crypto';
import type { PrismaClient } from '@fieldnotes/db';
import {
  EMAIL_RESET_LINK_MINUTES,
  passwordResetEmail,
  passwordResetEmailJobSchema,
  resetLinkUrl,
  testEmail,
  testEmailJobSchema,
} from '@fieldnotes/shared';
import type { Mailer } from '../email/mailer.js';
import { defineJob } from '../job-handler.js';

export interface EmailDeps {
  db: PrismaClient;
  /** null: email is not configured (the API doesn't queue email jobs then). */
  mailer: Mailer | null;
  /** The dashboard's address, which links open. */
  publicWebUrl: string | null;
}

/** Same as the API's: a random 32-byte token is stored only as its SHA-256 hash. */
const hashResetToken = (token: string) => createHash('sha256').update(token).digest('hex');

function mailerOrThrow(deps: EmailDeps): { mailer: Mailer; publicWebUrl: string } {
  if (!deps.mailer || !deps.publicWebUrl) throw new Error('Email is not configured on this worker (SMTP_ settings)');
  return { mailer: deps.mailer, publicWebUrl: deps.publicWebUrl };
}

/**
 * "Forgot password?", or the platform owner's "Send reset email" (Phase 9g):
 * makes a one-hour, one-time link and emails it to the account's own address.
 * The token is made here, not in the API, so it never waits in Redis and the
 * platform owner never sees it; the job carries only account ids. Older
 * emailed links of the account stop working.
 */
export function passwordResetEmailJob(deps: EmailDeps) {
  return defineJob({
    schema: passwordResetEmailJobSchema,

    async run({ userId, requestedById }, { log }) {
      const { mailer, publicWebUrl } = mailerOrThrow(deps);
      // Asked for by the platform owner: the API has already recorded who asked.
      const method = requestedById ? 'OWNER_EMAIL' : 'EMAIL';
      const user = await deps.db.user.findUnique({ where: { id: userId }, select: { email: true, name: true, isActive: true } });
      if (!user?.isActive) {
        log.info(`password reset email: account ${userId} is gone or deactivated, nothing sent`);
        return { sent: false };
      }
      const token = randomBytes(32).toString('base64url');
      await deps.db.$transaction(async (tx) => {
        // Replaces an older emailed link only: a link a research lead or the
        // platform owner just handed over keeps working, so a stranger who
        // knows the address can't cancel it by asking for emails (Phase 9 review).
        await tx.passwordResetToken.deleteMany({ where: { userId, usedAt: null, method: { in: ['EMAIL', 'OWNER_EMAIL'] } } });
        await tx.passwordResetToken.create({
          data: {
            userId,
            tokenHash: hashResetToken(token),
            method,
            createdById: requestedById ?? null,
            expiresAt: new Date(Date.now() + EMAIL_RESET_LINK_MINUTES * 60_000),
          },
        });
        if (!requestedById) await tx.passwordResetAudit.create({ data: { event: 'LINK_CREATED', method: 'EMAIL', targetId: userId } });
      });
      const message = passwordResetEmail({
        requestedByPlatformOwner: Boolean(requestedById),
        email: user.email,
        link: resetLinkUrl(publicWebUrl, token),
        minutes: EMAIL_RESET_LINK_MINUTES,
      });
      await mailer.send({ to: user.email, ...message });
      // The log names the account, never the address or the link.
      log.info(`password reset email sent for account ${userId}`);
      return { sent: true };
    },
  });
}

/** The platform owner's "Send test email", to their own address. */
export function testEmailJob(deps: EmailDeps) {
  return defineJob({
    schema: testEmailJobSchema,

    async run({ userId }, { log }) {
      const { mailer } = mailerOrThrow(deps);
      const user = await deps.db.user.findUnique({ where: { id: userId }, select: { email: true, name: true } });
      if (!user) return { sent: false };
      await mailer.send({ to: user.email, ...testEmail({ name: user.name }) });
      log.info(`test email sent for account ${userId}`);
      return { sent: true };
    },
  });
}
