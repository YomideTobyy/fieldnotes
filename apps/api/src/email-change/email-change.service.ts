import { createHash, randomBytes } from 'node:crypto';
import { BadRequestException, ConflictException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  EMAIL_CHANGE_MINUTES,
  EMAIL_LOCK_AFTER_HOURS,
  EMAIL_UNDO_DAYS,
  emailConfig,
  emailLockFrom,
  type ConfirmEmailChangeInput,
  type EmailChanged,
  type EmailChangeRecordEntry,
  type EmailChangeStatus,
  type EmailChangeTokenStatus,
  type EmailChangeUndone,
  type PublicUser,
  type RequestEmailChangeInput,
  type UndoEmailTokenStatus,
} from '@fieldnotes/shared';
import { ipBucket } from '../auth/client-ip.js';
import { RateLimiter } from '../auth/rate-limiter.service.js';
import { SessionsService } from '../auth/sessions.service.js';
import { isUniqueViolation } from '../common/database-errors.js';
import type { Env } from '../config/env.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { JobQueues } from '../queues/job-queues.js';
import { PasswordService } from '../users/password.service.js';
import { isAddressKept, stillUndoable } from './undo-window.js';

const DAY_MS = 24 * 60 * 60_000;
/** Changes one account may ask for, and links one address may be sent, per day. */
const REQUESTS_PER_USER = 5;
const REQUESTS_PER_ADDRESS = 5;
/** Attempts to check or use a link, per visitor address, per rate-limit window. */
const CHECKS_PER_IP = 60;
const USES_PER_IP = 20;

/**
 * After a research lead's reset link was used, the address can't change for
 * this long. The link's maker could have used it themselves; as long as the
 * address stays, its owner can take the account back with "Forgot password?".
 */
const LEAD_RESET_HOLD_DAYS = 7;

const NOT_YOUR_PASSWORD = 'That is not your current password.';
const LINK_GONE = 'This link has expired or was already used. Ask for a new one on your Account page.';
const EMAIL_OFF = "Email addresses can't be changed on this server: it can't send the confirmation link (no SMTP_ settings).";
const TAKEN = 'Another account already uses this email address.';
const STILL_UNDOABLE = `Your email address was changed less than ${EMAIL_UNDO_DAYS} days ago, and the previous address can still undo that. To change it again sooner, first press "Lock this change now" on your Account page (on the dashboard); it works from ${EMAIL_LOCK_AFTER_HOURS} hours after we emailed the previous address about it.`;
const NOTHING_TO_LOCK = 'There is nothing to lock: the change was already locked or undone, or the time to undo it has passed.';
const TOO_EARLY_TO_LOCK = `This change can't be locked yet. Locking works from ${EMAIL_LOCK_AFTER_HOURS} hours after the email to the previous address was sent; until then the previous address can always undo it.`;
/** One answer for every undo link that doesn't work: unknown, used, locked or too old. */
const UNDO_LINK_GONE = 'This link no longer works.';

const logger = new Logger('EmailChange');
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

/** A 400 that the form shows beside one field. */
const fieldProblem = (path: string, message: string) =>
  new BadRequestException({ message: 'Please fix the problem marked below.', issues: [{ path, message }] });

/**
 * Changing your own email address (Phase 10). The email is how you sign in and
 * where reset links go, so whoever controls it controls the account:
 *
 *  1. asking needs the current password (a stolen sign-in is not enough);
 *  2. the link goes to the NEW address (proof that it exists and is read), and
 *     a notice to the OLD one (so you hear about it if it wasn't you);
 *  3. nothing changes until the link is opened AND the password is given
 *     again: a mistyped address means a stranger holds the link, who could
 *     otherwise take the account over with "Forgot password?";
 *  4. then every other sign-in ends, and unused reset links stop working;
 *  5. for 3 days a link sent to the OLD address can undo it (undo), unless
 *     someone signed in at the new address locks the change (lock). That only
 *     works from 24 hours after the link was sent, so that a thief can't switch the
 *     link off before the account's owner has had a day to use it.
 *
 * Only for yourself: there is no route to change anyone else's address. The
 * links' tokens are made in the worker, so they never pass through Redis.
 */
@Injectable()
export class EmailChangeService {
  private readonly windowMs: number;
  private readonly failuresPerUser: number;
  /** Only offered while the server can send email. Public so tests can switch it. */
  emailEnabled: boolean;

  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionsService,
    private readonly limiter: RateLimiter,
    private readonly queues: JobQueues,
    config: ConfigService<Env, true>,
  ) {
    this.windowMs = config.get('RATE_LIMIT_WINDOW_MINUTES', { infer: true }) * 60_000;
    this.failuresPerUser = config.get('LOGIN_FAILURES_PER_EMAIL_AND_IP', { infer: true });
    this.emailEnabled = emailConfig(process.env).status === 'on';
  }

  async status(userId: string): Promise<EmailChangeStatus> {
    const pending = await this.prisma.emailChange.findFirst({
      where: { userId, usedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
      select: { newEmail: true, expiresAt: true },
    });
    const done = await this.prisma.emailChange.findFirst({ where: { userId, ...stillUndoable() }, select: { undoEmailSentAt: true, undoExpiresAt: true } });
    return {
      available: this.emailEnabled,
      undoUntil: done?.undoExpiresAt?.toISOString() ?? null,
      lockFrom: done?.undoEmailSentAt ? emailLockFrom(done.undoEmailSentAt).toISOString() : null,
      pending: pending && { newEmail: pending.newEmail, expiresAt: pending.expiresAt.toISOString() },
    };
  }

  async request(user: PublicUser, sessionId: string, input: RequestEmailChangeInput): Promise<EmailChangeStatus> {
    if (!this.emailEnabled) throw new ConflictException(EMAIL_OFF);
    const passwordHash = await this.checkPassword(user.id, input.currentPassword);
    if (input.newEmail === user.email) throw fieldProblem('newEmail', 'This is already your email address.');
    const tooMany = 'Too many email changes. Try again tomorrow.';
    this.limiter.consume(`email-change-user:${user.id}`, REQUESTS_PER_USER, DAY_MS, tooMany);
    this.limiter.consume(`email-change-address:${input.newEmail}`, REQUESTS_PER_ADDRESS, DAY_MS, tooMany);
    // Said openly, like signing up does, and only after the right password.
    const taken = await this.prisma.user.findUnique({ where: { email: input.newEmail }, select: { id: true } });
    if (taken || (await isAddressKept(this.prisma, input.newEmail, user.id))) throw fieldProblem('newEmail', TAKEN);

    const change = await this.prisma.$transaction(async (tx) => {
      const [current] = await tx.$queryRaw<{ passwordHash: string; email: string }[]>`
        SELECT "passwordHash", "email" FROM "User" WHERE "id" = ${user.id}::uuid FOR UPDATE`;
      if (current?.passwordHash !== passwordHash) throw fieldProblem('currentPassword', NOT_YOUR_PASSWORD);
      const leadReset = await tx.passwordResetAudit.findFirst({
        where: {
          targetId: user.id,
          event: 'PASSWORD_CHANGED',
          method: 'LEAD_LINK',
          createdAt: { gt: new Date(Date.now() - LEAD_RESET_HOLD_DAYS * DAY_MS) },
        },
        select: { id: true },
      });
      if (leadReset) {
        throw new ConflictException(
          `Your password was reset with a research lead's link less than ${LEAD_RESET_HOLD_DAYS} days ago. For your safety, the email address can't be changed until then.`,
        );
      }
      // One change at a time can be undone: a second one could otherwise
      // leave the first owner's undo link pointing at a change long past.
      if ((await tx.emailChange.count({ where: { userId: user.id, ...stillUndoable() } })) > 0) {
        throw new ConflictException(STILL_UNDOABLE);
      }
      // Only the newest request counts: links sent before stop working.
      await tx.emailChange.deleteMany({ where: { userId: user.id, usedAt: null } });
      return tx.emailChange.create({
        data: {
          userId: user.id,
          oldEmail: current.email,
          newEmail: input.newEmail,
          sessionId,
          expiresAt: new Date(Date.now() + EMAIL_CHANGE_MINUTES * 60_000),
        },
        select: { id: true },
      });
    });
    try {
      // One job for both: the worker sends the link only after the notice to the old address.
      await this.queues.addEmailChange(change.id, 'link');
    } catch (error) {
      logger.error(`Could not queue the link of change ${change.id}: ${(error as Error).message}`);
      await this.prisma.emailChange.deleteMany({ where: { id: change.id, usedAt: null } });
      throw new ServiceUnavailableException('The confirmation email could not be sent right now. Please try again later.');
    }
    return this.status(user.id);
  }

  /** Cancels a change that is still waiting: its link stops working. */
  async cancel(userId: string): Promise<void> {
    await this.prisma.emailChange.deleteMany({ where: { userId, usedAt: null } });
  }

  /** Is this link still good, and which address does it confirm? */
  async check(token: string, ip: string): Promise<EmailChangeTokenStatus> {
    this.limiter.consume(`email-change-check-ip:${ipBucket(ip)}`, CHECKS_PER_IP, this.windowMs, 'Too many attempts. Try again later.');
    const change = await this.findLive(token);
    if (!change) return { valid: false };
    return { valid: true, newEmail: change.newEmail, expiresAt: change.expiresAt.toISOString() };
  }

  /** Switches the address: the link once, and the account's password. */
  async confirm(input: ConfirmEmailChangeInput, ip: string): Promise<EmailChanged> {
    this.limiter.consume(`email-change-use-ip:${ipBucket(ip)}`, USES_PER_IP, this.windowMs, 'Too many attempts. Try again later.');
    // Never switch an address without being able to tell the old one.
    if (!this.emailEnabled) throw new ConflictException(EMAIL_OFF);
    const change = await this.findLive(input.token);
    if (!change) throw new BadRequestException(LINK_GONE);
    const passwordHash = await this.checkPassword(change.userId, input.currentPassword);
    const lockToken = randomBytes(32).toString('base64url');

    const result = await this.prisma
      .$transaction(async (tx) => {
        const [user] = await tx.$queryRaw<{ passwordHash: string; email: string; isActive: boolean; isPlatformOwner: boolean }[]>`
          SELECT "passwordHash", "email", "isActive", "isPlatformOwner" FROM "User" WHERE "id" = ${change.userId}::uuid FOR UPDATE`;
        if (!user?.isActive || user.email !== change.oldEmail) throw new BadRequestException(LINK_GONE);
        if (user.passwordHash !== passwordHash) throw fieldProblem('currentPassword', NOT_YOUR_PASSWORD);
        const changedAt = new Date();
        const undoExpiresAt = new Date(changedAt.getTime() + EMAIL_UNDO_DAYS * DAY_MS);
        const claimed = await tx.emailChange.updateMany({
          where: { id: change.id, usedAt: null, expiresAt: { gt: changedAt } },
          data: { usedAt: changedAt, undoExpiresAt, lockTokenHash: hashToken(lockToken) },
        });
        if (claimed.count !== 1) throw new BadRequestException(LINK_GONE);
        await tx.user.update({ where: { id: change.userId }, data: { email: change.newEmail } });
        if (await isAddressKept(tx, change.newEmail)) throw new ConflictException(TAKEN);
        await tx.emailChangeRecord.create({ data: { userId: change.userId, event: 'CHANGED' } });
        // Reset links already sent went to the old address.
        await tx.passwordResetToken.deleteMany({ where: { userId: change.userId, usedAt: null } });
        // Every sign-in ends except the one the change was asked from.
        const signedOut = await this.sessions.revokeOthersForUser(change.userId, change.sessionId, 'email_changed', tx);
        // Last, and inside the transaction: if the old address can't be told
        // (with its undo link), nothing changes. The worker waits for this
        // transaction to end before it reads the change.
        await this.queues.addEmailChange(change.id, 'changed').catch((error: unknown) => {
          logger.error(`Could not queue the "changed" email of ${change.id}: ${(error as Error).message}`);
          throw new ServiceUnavailableException('Your address was not changed: the email about it could not be sent right now. Please try again later.');
        });
        return {
          signedOut,
          platformOwner: user.isPlatformOwner,
          undoUntil: undoExpiresAt.toISOString(),
          // At the earliest: the email goes out only after this.
          lockFrom: emailLockFrom(changedAt).toISOString(),
        };
      }, { timeout: 15_000 })
      .catch((error: unknown) => {
        if (isUniqueViolation(error, 'User_email_key')) throw new ConflictException(TAKEN);
        throw error;
      });

    return { email: change.newEmail, ...result, lockToken };
  }

  /** "Lock this change now" on your Account page: the undo link in the old mailbox stops working at once. From 24 hours after that link was sent. */
  async lockMine(userId: string): Promise<EmailChangeStatus> {
    if (!(await this.lock(userId, { userId }))) throw new ConflictException(NOTHING_TO_LOCK);
    return this.status(userId);
  }

  /** The same button on the confirmation page, which may not be signed in: it holds a token only that page was given. */
  async lockWithToken(token: string, ip: string): Promise<void> {
    this.limiter.consume(`email-change-lock-ip:${ipBucket(ip)}`, USES_PER_IP, this.windowMs, 'Too many attempts. Try again later.');
    const lockTokenHash = hashToken(token);
    const change = await this.prisma.emailChange.findFirst({ where: { lockTokenHash, ...stillUndoable() }, select: { userId: true } });
    if (!change || !(await this.lock(change.userId, { lockTokenHash }))) throw new BadRequestException(NOTHING_TO_LOCK);
  }

  /** Under the account's lock, so that locking and undoing at the same moment can't both happen. */
  private async lock(userId: string, which: { userId: string } | { lockTokenHash: string }): Promise<boolean> {
    const changeId = await this.prisma.$transaction(async (tx) => {
      // Not once the platform owner has deactivated the account to stop a
      // thief, who may still have the confirmation page open.
      const [user] = await tx.$queryRaw<{ isActive: boolean }[]>`SELECT "isActive" FROM "User" WHERE "id" = ${userId}::uuid FOR UPDATE`;
      if (!user?.isActive) return null;
      const change = await tx.emailChange.findFirst({ where: { ...which, ...stillUndoable() }, select: { id: true, undoEmailSentAt: true } });
      if (!change) return null;
      // Never before the previous address was sent its link, and had a day to use it.
      if (!change.undoEmailSentAt || emailLockFrom(change.undoEmailSentAt) > new Date()) throw new ConflictException(TOO_EARLY_TO_LOCK);
      await tx.emailChange.update({
        where: { id: change.id },
        data: { lockedAt: new Date(), undoTokenHash: null, lockTokenHash: null },
      });
      await tx.emailChangeRecord.create({ data: { userId, event: 'LOCKED' } });
      return change.id;
    });
    if (!changeId) return false;
    // The previous address was promised 3 days: tell it that the link is off.
    await this.queues
      .addEmailChange(changeId, 'locked')
      .catch((error: unknown) => logger.error(`Could not queue the "locked" email of ${changeId}: ${(error as Error).message}`));
    return true;
  }

  /** Is this undo link still good? Says which address it brings back only to whoever holds a good link. */
  async checkUndo(token: string, ip: string): Promise<UndoEmailTokenStatus> {
    this.limiter.consume(`email-undo-check-ip:${ipBucket(ip)}`, CHECKS_PER_IP, this.windowMs, 'Too many attempts. Try again later.');
    const change = await this.findUndoable(token);
    if (!change) return { valid: false };
    return { valid: true, email: change.oldEmail, expiresAt: change.undoExpiresAt!.toISOString() };
  }

  /**
   * Undoes a change with the link sent to the previous address. The link is
   * enough: whoever took the account may have changed the password since.
   *
   * It brings the address back and shuts everybody out: every sign-in ends,
   * reset links still waiting (for this account, or made by it) are cancelled, and the password is
   * replaced by one nobody knows, so no way of signing in can accept the old
   * one by mistake. Only a reset link sent by email sets a new password
   * (mustResetByEmail; a research lead's link is refused until then).
   *
   * Works for a deactivated account too: deactivating is how the platform
   * owner stops a thief, and must not cost the person their way back.
   */
  async undo(token: string, ip: string): Promise<EmailChangeUndone> {
    this.limiter.consume(`email-undo-use-ip:${ipBucket(ip)}`, USES_PER_IP, this.windowMs, 'Too many attempts. Try again later.');
    const change = await this.findUndoable(token);
    if (!change) throw new BadRequestException(UNDO_LINK_GONE);
    const nobodyKnows = await this.passwords.hash(randomBytes(32).toString('base64url'));

    const user = await this.prisma
      .$transaction(async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${change.userId}::uuid FOR UPDATE`;
        const claimed = await tx.emailChange.updateMany({
          where: { id: change.id, undoTokenHash: hashToken(token), ...stillUndoable() },
          data: { undoneAt: new Date(), undoTokenHash: null, lockTokenHash: null },
        });
        if (claimed.count !== 1) throw new BadRequestException(UNDO_LINK_GONE);
        const restored = await tx.user.update({
          where: { id: change.userId },
          data: { email: change.oldEmail, passwordHash: nobodyKnows, mustResetByEmail: true },
          select: { isActive: true, isPlatformOwner: true },
        });
        await this.sessions.revokeAllForUser(change.userId, 'email_change_undone', tx);
        await tx.passwordResetToken.deleteMany({ where: { userId: change.userId, usedAt: null } });
        // A thief in a research lead's account may have made reset links for
        // that lead's field workers, to get into their accounts later.
        await tx.passwordResetToken.deleteMany({ where: { createdById: change.userId, usedAt: null } });
        await tx.emailChangeRecord.create({ data: { userId: change.userId, event: 'UNDONE' } });
        return restored;
      })
      .catch((error: unknown) => {
        // Can't happen while the address is kept (isAddressKept), except by hand in the database.
        if (isUniqueViolation(error, 'User_email_key')) throw new ConflictException(TAKEN);
        throw error;
      });

    // The account is safe whatever happens to these emails: "Forgot password?" sends another link.
    let resetEmailSent = false;
    if (user.isActive && this.emailEnabled) {
      resetEmailSent = await this.queues.addPasswordResetEmail(change.userId).then(
        () => true,
        (error: unknown) => {
          logger.error(`Could not queue the reset email after undoing ${change.id}: ${(error as Error).message}`);
          return false;
        },
      );
    }
    await this.queues
      .addEmailChange(change.id, 'undone')
      .catch((error: unknown) => logger.error(`Could not queue the "undone" email of ${change.id}: ${(error as Error).message}`));
    return { email: change.oldEmail, resetEmailSent, platformOwner: user.isPlatformOwner };
  }

  /** What happened to your address: changed, locked, undone, and when. */
  async history(userId: string): Promise<EmailChangeRecordEntry[]> {
    const rows = await this.prisma.emailChangeRecord.findMany({
      where: { userId },
      orderBy: { id: 'desc' },
      take: 50,
      select: { id: true, event: true, createdAt: true },
    });
    return rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() }));
  }

  private async findUndoable(token: string) {
    return this.prisma.emailChange.findFirst({
      where: { undoTokenHash: hashToken(token), ...stillUndoable() },
      select: { id: true, userId: true, oldEmail: true, undoExpiresAt: true },
    });
  }

  private async findLive(token: string) {
    return this.prisma.emailChange.findFirst({
      where: { tokenHash: hashToken(token), usedAt: null, expiresAt: { gt: new Date() }, user: { isActive: true } },
      select: { id: true, userId: true, oldEmail: true, newEmail: true, sessionId: true, expiresAt: true },
    });
  }

  /**
   * The account's password must be right; wrong guesses share one allowance
   * with "Change password". Returns the hash it was checked against, to be
   * compared again under the account's lock.
   */
  private async checkPassword(userId: string, password: string): Promise<string> {
    const key = `password-change-user:${userId}`;
    this.limiter.consume(key, this.failuresPerUser, this.windowMs, 'Too many wrong passwords. Try again later.');
    const row = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { passwordHash: true } });
    if (!(await this.passwords.verify(row.passwordHash, password))) throw fieldProblem('currentPassword', NOT_YOUR_PASSWORD);
    this.limiter.refund(key);
    return row.passwordHash;
  }
}
