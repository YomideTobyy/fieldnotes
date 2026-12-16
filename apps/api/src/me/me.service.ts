import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  DEFAULT_PREFERENCES,
  readPreferences,
  type ChangePasswordInput,
  type Preferences,
  type PublicUser,
  type SignedOutElsewhere,
  type UpdatePreferencesInput,
} from '@fieldnotes/shared';
import { RateLimiter } from '../auth/rate-limiter.service.js';
import { SessionsService } from '../auth/sessions.service.js';
import type { Env } from '../config/env.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PasswordService } from '../users/password.service.js';
import { publicUserSelect, toPublicUser } from '../users/public-user.js';

/**
 * Your own account (Phase 9): your name, your password, your sign-ins.
 * Everything here acts on the caller only; there is no user id in the URL.
 */
@Injectable()
export class MeService {
  private readonly windowMs: number;
  private readonly failuresPerUser: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionsService,
    private readonly limiter: RateLimiter,
    config: ConfigService<Env, true>,
  ) {
    this.windowMs = config.get('RATE_LIMIT_WINDOW_MINUTES', { infer: true }) * 60_000;
    // The same allowance as wrong logins for one email from one place.
    this.failuresPerUser = config.get('LOGIN_FAILURES_PER_EMAIL_AND_IP', { infer: true });
  }

  async rename(user: PublicUser, name: string): Promise<PublicUser> {
    const updated = await this.prisma.user.update({
      where: { id: user.id },
      data: { name },
      select: publicUserSelect,
    });
    return toPublicUser(updated);
  }

  /** How you like things shown (Phase 10): shared by the dashboard and the app. No row yet: the defaults. */
  async preferences(userId: string): Promise<Preferences> {
    const row = await this.prisma.userPreferences.findUnique({ where: { userId } });
    return row ? readPreferences(row) : { ...DEFAULT_PREFERENCES };
  }

  async updatePreferences(userId: string, changes: UpdatePreferencesInput): Promise<Preferences> {
    const row = await this.prisma.userPreferences.upsert({
      where: { userId },
      create: { userId, ...changes },
      update: changes,
    });
    return readPreferences(row);
  }

  /**
   * Changes your password. The current password must be right; wrong guesses
   * are limited per account (someone at a computer you left signed in can't
   * try passwords forever). Your other sign-ins end; this one stays.
   *
   * Counted per account, not per address: the dashboard calls the API from
   * the web server, so every dashboard user would share one address here.
   */
  async changePassword(
    user: PublicUser,
    sessionId: string,
    input: ChangePasswordInput,
  ): Promise<SignedOutElsewhere> {
    const key = `password-change-user:${user.id}`;
    this.limiter.consume(key, this.failuresPerUser, this.windowMs, 'Too many wrong passwords. Try again later.');

    const row = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { passwordHash: true } });
    if (!(await this.passwords.verify(row.passwordHash, input.currentPassword))) {
      throw new BadRequestException({
        message: 'Please fix the problem marked below.',
        issues: [{ path: 'currentPassword', message: 'That is not your current password.' }],
      });
    }
    this.limiter.refund(key);

    const passwordHash = await this.passwords.hash(input.newPassword);
    return this.prisma.$transaction(async (tx) => {
      // Only if the hash is still the one we checked: two changes at the same
      // moment can't both win with the same old password.
      const { count } = await tx.user.updateMany({
        where: { id: user.id, passwordHash: row.passwordHash },
        data: { passwordHash },
      });
      if (count !== 1) {
        throw new BadRequestException({
          message: 'Your password was changed somewhere else just now. Sign in again if needed.',
          issues: [],
        });
      }
      const signedOut = await this.sessions.revokeOthersForUser(user.id, sessionId, 'password_changed', tx);
      // Reset links made for this account before stop working (Phase 9 review).
      await tx.passwordResetToken.deleteMany({ where: { userId: user.id, usedAt: null } });
      // And so does an email change still waiting: whoever asked for it knew the old password (Phase 10).
      await tx.emailChange.deleteMany({ where: { userId: user.id, usedAt: null } });
      return { signedOut };
    });
  }

  /** "Sign out of all other devices": every sign-in of yours except this one ends now. */
  async signOutOthers(user: PublicUser, sessionId: string): Promise<SignedOutElsewhere> {
    const signedOut = await this.sessions.revokeOthersForUser(user.id, sessionId, 'signed_out_elsewhere');
    return { signedOut };
  }
}
