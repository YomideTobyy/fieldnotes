import { createHash, randomBytes } from 'node:crypto';
import type { PrismaClient } from '@fieldnotes/db';
import {
  EMAIL_CHANGE_MINUTES,
  EMAIL_RESET_LINK_MINUTES,
  emailChangeConfirmEmail,
  emailChangedEmail,
  emailChangeJobSchema,
  emailChangeLinkUrl,
  emailChangeNoticeEmail,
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
      const token = randomBytes(32).toString('base64url');
      const address = await deps.db.$transaction(async (tx) => {
        // The address is read under the account's lock, in the transaction that
        // makes the link. An email change (Phase 10) happens wholly before (the
        // link goes to the new address) or wholly after (it deletes this link),
        // so a working link can never reach an address just left behind.
        const [user] = await tx.$queryRaw<{ email: string; isActive: boolean }[]>`
          SELECT "email", "isActive" FROM "User" WHERE "id" = ${userId}::uuid FOR UPDATE`;
        if (!user?.isActive) return null;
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
        return user.email;
      });
      if (address === null) {
        log.info(`password reset email: account ${userId} is gone or deactivated, nothing sent`);
        return { sent: false };
      }
      const message = passwordResetEmail({
        requestedByPlatformOwner: Boolean(requestedById),
        email: address,
        link: resetLinkUrl(publicWebUrl, token),
        minutes: EMAIL_RESET_LINK_MINUTES,
      });
      await mailer.send({ to: address, ...message });
      // The log names the account, never the address or the link.
      log.info(`password reset email sent for account ${userId}`);
      return { sent: true };
    },
  });
}

/**
 * The emails of an email change (Phase 10). Two jobs:
 *   link:    first the notice "someone asked to change it" to the OLD address;
 *            only once the mail server has taken that, the one-time link to the
 *            NEW address. Its token is made here and stored only as a hash,
 *            like a reset link's;
 *   changed: "it was changed", to the OLD address.
 */
export function emailChangeJob(deps: EmailDeps) {
  return defineJob({
    schema: emailChangeJobSchema,

    async run({ changeId, email }, { log }) {
      const { mailer, publicWebUrl } = mailerOrThrow(deps);
      const change = await deps.db.emailChange.findUnique({
        where: { id: changeId },
        select: { oldEmail: true, newEmail: true, usedAt: true, expiresAt: true, noticeSentAt: true, user: { select: { isActive: true } } },
      });
      if (!change) {
        // Cancelled, or replaced by a newer request (which sends its own notice).
        log.info(`email change ${changeId} is gone; nothing sent (${email})`);
        return { sent: false };
      }
      if (email === 'changed') {
        if (!change.usedAt) return { sent: false };
        await mailer.send({ to: change.oldEmail, ...emailChangedEmail() });
      } else {
        if (change.usedAt || change.expiresAt <= new Date() || !change.user.isActive) return { sent: false };
        if (!change.noticeSentAt) {
          // If this fails, the job is tried again and no link goes out.
          await mailer.send({ to: change.oldEmail, ...emailChangeNoticeEmail() });
          await deps.db.emailChange.updateMany({ where: { id: changeId }, data: { noticeSentAt: new Date() } });
        }
        const token = randomBytes(32).toString('base64url');
        // A retry makes a new token: the email that failed is worth nothing then.
        const { count } = await deps.db.emailChange.updateMany({
          where: { id: changeId, usedAt: null },
          data: { tokenHash: hashResetToken(token) },
        });
        if (count !== 1) return { sent: false };
        await mailer.send({
          to: change.newEmail,
          ...emailChangeConfirmEmail({ link: emailChangeLinkUrl(publicWebUrl, token), minutes: EMAIL_CHANGE_MINUTES }),
        });
      }
      // The log names the change, never an address or the link.
      log.info(`email change ${changeId}: ${email} email sent`);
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
