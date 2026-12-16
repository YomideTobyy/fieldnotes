import { createHash, randomBytes } from 'node:crypto';
import type { PrismaClient } from '@fieldnotes/db';
import {
  EMAIL_CHANGE_MINUTES,
  EMAIL_RESET_LINK_MINUTES,
  emailChangeConfirmEmail,
  emailChangedEmail,
  emailChangeJobSchema,
  emailChangeLinkUrl,
  emailChangeLockedEmail,
  emailChangeNoticeEmail,
  emailChangeUndoneEmail,
  emailLockFrom,
  passwordResetEmail,
  passwordResetEmailJobSchema,
  resetLinkUrl,
  testEmail,
  testEmailJobSchema,
  undoEmailLinkUrl,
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
 * The emails of an email change (Phase 10). Four jobs:
 *   link:    first the notice "someone asked to change it" to the OLD address;
 *            only once the mail server has taken that, the one-time link to the
 *            NEW address. Its token is made here and stored only as a hash,
 *            like a reset link's;
 *   changed: "it was changed", to the OLD address, with a link that undoes it
 *            for 3 days;
 *   locked:  "it was locked, the link is off", to the OLD address;
 *   undone:  "it was undone", to the address that had been NEW.
 */
export function emailChangeJob(deps: EmailDeps) {
  return defineJob({
    schema: emailChangeJobSchema,

    async run({ changeId, email }, { log }) {
      const { mailer, publicWebUrl } = mailerOrThrow(deps);
      if (email === 'changed') {
        const sent = await sendEmailChanged(deps.db, mailer, publicWebUrl, changeId);
        if (sent) log.info(`email change ${changeId}: changed email sent`);
        return { sent };
      }
      const change = await deps.db.emailChange.findUnique({
        where: { id: changeId },
        select: { oldEmail: true, newEmail: true, usedAt: true, expiresAt: true, noticeSentAt: true, lockedAt: true, undoneAt: true, user: { select: { isActive: true } } },
      });
      if (!change) {
        // Cancelled, or replaced by a newer request (which sends its own notice).
        log.info(`email change ${changeId} is gone; nothing sent (${email})`);
        return { sent: false };
      }
      if (email === 'locked') {
        if (!change.lockedAt) return { sent: false };
        await mailer.send({ to: change.oldEmail, ...emailChangeLockedEmail() });
      } else if (email === 'undone') {
        if (!change.undoneAt) return { sent: false };
        await mailer.send({ to: change.newEmail, ...emailChangeUndoneEmail() });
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

/**
 * "It was changed", to the old address. The undo link's token is made here and
 * stored only as a hash. Once the mail server has taken it, it isn't sent
 * again: another one would switch off the link already in the mailbox. Also
 * used hourly for changes whose email never went out (expire-exports.ts).
 */
export async function sendEmailChanged(db: PrismaClient, mailer: Mailer, publicWebUrl: string, changeId: string): Promise<boolean> {
  const token = randomBytes(32).toString('base64url');
  const message = await db.$transaction(async (tx) => {
    // The API queues this job just before its transaction ends. Waiting for the
    // account's lock means the change is read only once it is final.
    await tx.$queryRaw`
      SELECT "id" FROM "User" WHERE "id" = (SELECT "userId" FROM "EmailChange" WHERE "id" = ${changeId}::uuid) FOR UPDATE`;
    const change = await tx.emailChange.findUnique({ where: { id: changeId } });
    if (!change?.usedAt || change.undoneAt || change.undoEmailSentAt) return null;
    // Locked already, or too late: tell them all the same, without a link.
    const until = change.undoExpiresAt;
    const undoable = !change.lockedAt && until !== null && until > new Date();
    // A retry makes a new token: the email that failed is worth nothing then.
    if (undoable) await tx.emailChange.update({ where: { id: changeId }, data: { undoTokenHash: hashResetToken(token) } });
    const link = undoable ? { undoTokenHash: hashResetToken(token) } : {};
    return { link, to: change.oldEmail, ...emailChangedEmail(undoable ? { link: undoEmailLinkUrl(publicWebUrl, token), until, lockFrom: emailLockFrom(new Date()) } : null) };
  }, { timeout: 20_000 });
  if (!message) return false;
  const { link, ...email } = message;
  await mailer.send(email);
  // The 24 hours before the change can be locked start here, not a moment earlier.
  // Only if this link is still the one that works: another run of this job may
  // have replaced it meanwhile, and must then get its own email out.
  await db.emailChange.updateMany({ where: { id: changeId, ...link }, data: { undoEmailSentAt: new Date() } });
  return true;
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
