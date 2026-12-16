import { createHash, randomBytes } from 'node:crypto';
import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { AuthResponse, PublicUser } from '@fieldnotes/shared';
import { Prisma } from '@fieldnotes/db';
import { PrismaService } from '../prisma/prisma.service.js';
import { publicUserSelect, toPublicUser } from '../users/public-user.js';
import {
  accessTokenTtlSeconds,
  refreshTokenTtlSeconds,
  type AccessTokenPayload,
} from './access-token.js';

const logger = new Logger('SessionsService');

export type SessionRevokedReason =
  | 'logout'
  | 'reuse_detected'
  | 'user_deactivated'
  | 'password_reset'
  | 'password_changed'
  | 'signed_out_elsewhere'
  | 'email_changed'
  | 'email_change_undone';

/**
 * Sessions and refresh tokens.
 *
 * A refresh token is 32 random bytes, so it cannot be guessed: storing its
 * SHA-256 hash is enough (a slow hash like argon2 protects guessable human
 * passwords, not random tokens). Each token works once: using it marks it used
 * and returns the next one. If a used token is ever presented again, someone
 * has a copy of it, so the whole session is revoked.
 */
@Injectable()
export class SessionsService {
  private readonly accessTtlSeconds: number;
  private readonly refreshTtlSeconds: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    config: ConfigService,
  ) {
    this.accessTtlSeconds = accessTokenTtlSeconds(config);
    this.refreshTtlSeconds = refreshTokenTtlSeconds(config);
  }

  /**
   * Starts a new session (on login or register) and returns its first token pair.
   * Pass `db` to create it inside an existing transaction.
   */
  async start(user: PublicUser, db: Prisma.TransactionClient = this.prisma): Promise<AuthResponse> {
    const session = await db.session.create({
      data: { userId: user.id },
      select: { id: true },
    });
    const refreshToken = await this.issueRefreshToken(db, session.id);
    return this.tokens(user, session.id, refreshToken);
  }

  /** Exchanges a refresh token for a new pair ("rotation"). */
  async refresh(refreshToken: string): Promise<AuthResponse> {
    const found = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: hashToken(refreshToken) },
      select: {
        id: true,
        sessionId: true,
        usedAt: true,
        expiresAt: true,
        session: { select: { revokedAt: true, user: { select: publicUserSelect } } },
      },
    });
    if (!found || found.session.revokedAt || !found.session.user.isActive) {
      throw invalidRefreshToken();
    }
    if (found.usedAt) {
      await this.reuseDetected(found.sessionId);
      throw invalidRefreshToken();
    }
    if (found.expiresAt.getTime() <= Date.now()) {
      throw invalidRefreshToken();
    }

    const next = await this.prisma.$transaction(async (tx) => {
      // Claim the token atomically: if two requests race with the same token,
      // only one update finds usedAt still empty. The other is treated as reuse.
      const claimed = await tx.refreshToken.updateMany({
        where: { id: found.id, usedAt: null },
        data: { usedAt: new Date() },
      });
      return claimed.count === 1 ? this.issueRefreshToken(tx, found.sessionId) : null;
    });
    if (!next) {
      await this.reuseDetected(found.sessionId);
      throw invalidRefreshToken();
    }
    return this.tokens(toPublicUser(found.session.user), found.sessionId, next);
  }

  /** Ends the session a refresh token belongs to. Says nothing about unknown tokens. */
  async logout(refreshToken: string): Promise<void> {
    const found = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: hashToken(refreshToken) },
      select: { sessionId: true },
    });
    if (found) {
      await this.revoke(found.sessionId, 'logout');
    }
  }

  /**
   * Revokes one session: its refresh tokens and access tokens stop working at once.
   * Returns true if this call revoked it (false if it was already revoked).
   */
  async revoke(sessionId: string, reason: SessionRevokedReason): Promise<boolean> {
    const { count } = await this.prisma.session.updateMany({
      where: { id: sessionId, revokedAt: null },
      data: { revokedAt: new Date(), revokedReason: reason },
    });
    return count === 1;
  }

  /** Revokes every active session of a user (e.g. deactivation, password reset). */
  async revokeAllForUser(
    userId: string,
    reason: SessionRevokedReason,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<void> {
    await db.session.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date(), revokedReason: reason },
    });
  }

  /**
   * Revokes every active session of a user except one (the sign-in making the
   * request), e.g. "sign out of all other devices". Returns how many ended.
   */
  async revokeOthersForUser(
    userId: string,
    keepSessionId: string,
    reason: SessionRevokedReason,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<number> {
    const { count } = await db.session.updateMany({
      where: { userId, revokedAt: null, id: { not: keepSessionId } },
      data: { revokedAt: new Date(), revokedReason: reason },
    });
    return count;
  }

  /**
   * For JwtAuthGuard: the user behind an access token, if its session is still
   * active. Read fresh on every request, so a revoked session or a deactivation
   * takes effect immediately, not when the token expires.
   */
  async activeSessionUser(sessionId: string, userId: string): Promise<PublicUser | null> {
    const session = await this.prisma.session.findUnique({
      where: { id: sessionId },
      select: { userId: true, revokedAt: true, user: { select: publicUserSelect } },
    });
    // Deactivation revokes sessions too; checking isActive here as well means a
    // deactivated user is locked out even if a revocation were ever missed.
    if (!session || session.revokedAt || session.userId !== userId || !session.user.isActive) {
      return null;
    }
    return toPublicUser(session.user);
  }

  private async reuseDetected(sessionId: string) {
    // Log once per session, not once per losing request in a burst of reuse.
    if (await this.revoke(sessionId, 'reuse_detected')) {
      logger.warn(`Refresh token reused in session ${sessionId}: session revoked`);
    }
  }

  private async issueRefreshToken(db: Prisma.TransactionClient, sessionId: string): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    await db.refreshToken.create({
      data: {
        sessionId,
        tokenHash: hashToken(token),
        expiresAt: new Date(Date.now() + this.refreshTtlSeconds * 1000),
      },
    });
    return token;
  }

  private async tokens(user: PublicUser, sessionId: string, refreshToken: string): Promise<AuthResponse> {
    const payload: AccessTokenPayload = { sub: user.id, sid: sessionId };
    return {
      accessToken: await this.jwt.signAsync(payload),
      tokenType: 'Bearer',
      expiresIn: this.accessTtlSeconds,
      refreshToken,
      refreshExpiresIn: this.refreshTtlSeconds,
      user,
    };
  }
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** One message for every failure: unknown, used, expired or revoked. */
function invalidRefreshToken() {
  return new UnauthorizedException('Invalid or expired refresh token');
}
