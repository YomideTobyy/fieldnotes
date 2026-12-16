import { createHash } from 'node:crypto';
import { BadRequestException, ConflictException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  EMAIL_CHANGE_MINUTES,
  emailConfig,
  type ConfirmEmailChangeInput,
  type EmailChanged,
  type EmailChangeStatus,
  type EmailChangeTokenStatus,
  type PublicUser,
  type RequestEmailChangeInput,
} from '@fieldnotes/shared';
import { ipBucket } from '../auth/client-ip.js';
import { RateLimiter } from '../auth/rate-limiter.service.js';
import { SessionsService } from '../auth/sessions.service.js';
import { isUniqueViolation } from '../common/database-errors.js';
import type { Env } from '../config/env.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { JobQueues } from '../queues/job-queues.js';
import { PasswordService } from '../users/password.service.js';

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
 *  4. then every other sign-in ends, and unused reset links stop working.
 *
 * Only for yourself: there is no route to change anyone else's address. The
 * link's token is made in the worker, so it never passes through the API.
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
    return {
      available: this.emailEnabled,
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
    if (taken) throw fieldProblem('newEmail', TAKEN);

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

    const result = await this.prisma
      .$transaction(async (tx) => {
        const [user] = await tx.$queryRaw<{ passwordHash: string; email: string; isActive: boolean; isPlatformOwner: boolean }[]>`
          SELECT "passwordHash", "email", "isActive", "isPlatformOwner" FROM "User" WHERE "id" = ${change.userId}::uuid FOR UPDATE`;
        if (!user?.isActive || user.email !== change.oldEmail) throw new BadRequestException(LINK_GONE);
        if (user.passwordHash !== passwordHash) throw fieldProblem('currentPassword', NOT_YOUR_PASSWORD);
        const claimed = await tx.emailChange.updateMany({
          where: { id: change.id, usedAt: null, expiresAt: { gt: new Date() } },
          data: { usedAt: new Date() },
        });
        if (claimed.count !== 1) throw new BadRequestException(LINK_GONE);
        await tx.user.update({ where: { id: change.userId }, data: { email: change.newEmail } });
        // Reset links already sent went to the old address.
        await tx.passwordResetToken.deleteMany({ where: { userId: change.userId, usedAt: null } });
        // Every sign-in ends except the one the change was asked from.
        const signedOut = await this.sessions.revokeOthersForUser(change.userId, change.sessionId, 'email_changed', tx);
        return { signedOut, platformOwner: user.isPlatformOwner };
      })
      .catch((error: unknown) => {
        if (isUniqueViolation(error, 'User_email_key')) throw new ConflictException(TAKEN);
        throw error;
      });

    // The address is changed whatever happens to this email.
    await this.queues
      .addEmailChange(change.id, 'changed')
      .catch((error: unknown) => logger.error(`Could not queue the "changed" email of ${change.id}: ${(error as Error).message}`));
    return { email: change.newEmail, ...result };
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
