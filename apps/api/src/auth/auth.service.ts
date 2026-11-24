import {
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  normalizeEmail,
  type AuthResponse,
  type JoinInput,
  type LoginInput,
  type RegisterInput,
} from '@fieldnotes/shared';
import type { Env } from '../config/env.js';
import { JoinCodesService } from '../join-codes/join-codes.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PasswordService } from '../users/password.service.js';
import { toPublicUser, UsersService } from '../users/users.service.js';
import { ipBucket } from './client-ip.js';
import { RateLimiter } from './rate-limiter.service.js';
import { SessionsService } from './sessions.service.js';

const FIRST_ADMIN_LOCK = 'fieldnotes:register-first-admin';

@Injectable()
export class AuthService {
  private readonly limits: {
    windowMs: number;
    loginPerIp: number;
    failuresPerEmailAndIp: number;
    failuresPerEmail: number;
    refreshPerIp: number;
    joinPerIp: number;
  };

  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionsService,
    private readonly limiter: RateLimiter,
    private readonly joinCodes: JoinCodesService,
    config: ConfigService<Env, true>,
  ) {
    this.limits = {
      windowMs: config.get('RATE_LIMIT_WINDOW_MINUTES', { infer: true }) * 60_000,
      loginPerIp: config.get('LOGIN_LIMIT_PER_IP', { infer: true }),
      failuresPerEmailAndIp: config.get('LOGIN_FAILURES_PER_EMAIL_AND_IP', { infer: true }),
      failuresPerEmail: config.get('LOGIN_FAILURES_PER_EMAIL', { infer: true }),
      refreshPerIp: config.get('REFRESH_LIMIT_PER_IP', { infer: true }),
      joinPerIp: config.get('JOIN_LIMIT_PER_IP', { infer: true }),
    };
  }

  /** Creates the first ADMIN. Refused once any user exists. */
  async register(input: RegisterInput): Promise<AuthResponse> {
    const { password, ...rest } = input;
    // Hash before the transaction: hashing is deliberately slow, and the
    // transaction (with its lock) should stay open as briefly as possible.
    const passwordHash = await this.passwords.hash(password);

    const user = await this.prisma.$transaction(async (tx) => {
      // Without this, two requests arriving together could both count 0 users and
      // both create an admin. The lock makes them take turns: the second one waits
      // until the first commits, then counts 1 and is refused. Postgres releases
      // the lock automatically when the transaction ends.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${FIRST_ADMIN_LOCK}))`;

      if ((await tx.user.count()) > 0) {
        throw new ForbiddenException('Registration is closed');
      }
      return this.users.insert({ ...rest, role: 'ADMIN', passwordHash }, tx);
    });
    return this.sessions.start(user);
  }

  /**
   * Creates an ENUMERATOR account, if joinCode is the server's current join
   * code, and signs it in. Every attempt counts against the caller's IP, so
   * codes can't be guessed by trying many.
   */
  async join(input: JoinInput, ip: string): Promise<AuthResponse> {
    const { windowMs, joinPerIp } = this.limits;
    this.limiter.consume(`join-ip:${ipBucket(ip)}`, joinPerIp, windowMs, 'Too many sign-up attempts.');
    // joinSchema has already normalized the code (and the email).
    const { joinCode, password, email, name } = input;

    // A wrong code is refused before any hashing work.
    await this.joinCodes.check(joinCode);
    const passwordHash = await this.passwords.hash(password);
    const user = await this.prisma.$transaction(async (tx) => {
      // Checked again under a lock: the code may have been replaced or turned
      // off while the password was hashed.
      await this.joinCodes.check(joinCode, tx);
      return this.users.insert({ email, name, role: 'ENUMERATOR', passwordHash }, tx);
    });
    return this.sessions.start(user);
  }

  async login(input: LoginInput, ip: string): Promise<AuthResponse> {
    const { windowMs, loginPerIp, failuresPerEmailAndIp, failuresPerEmail } = this.limits;
    const client = ipBucket(ip);
    const email = normalizeEmail(input.email);
    const lockedMessage = 'Too many failed logins for this account.';

    // Every attempt counts against the caller's IP.
    this.limiter.consume(`login-ip:${client}`, loginPerIp, windowMs, 'Too many login attempts.');

    // Attempts at one email also count, BEFORE the password is checked, so even
    // parallel guesses are limited, and once locked the right password gets no
    // answer either. A success hands its attempt back below, so only failures
    // add up. The same happens whether or not the email exists (reveals nothing).
    //  - per email AND IP: a guesser is stopped after a few tries, while the
    //    real user, on another network, can still log in;
    //  - per email, from all IPs together: a higher ceiling against guessing
    //    spread over many IPs.
    const pairKey = `login-email-ip:${email}|${client}`;
    const emailKey = `login-email:${email}`;
    this.limiter.consume(pairKey, failuresPerEmailAndIp, windowMs, lockedMessage);
    try {
      this.limiter.consume(emailKey, failuresPerEmail, windowMs, lockedMessage);
    } catch (error) {
      this.limiter.refund(pairKey); // the password was never tried
      throw error;
    }

    const user = await this.users.findForLogin(input.email);
    const valid = user
      ? await this.passwords.verify(user.passwordHash, input.password)
      : await this.passwords.verifyAgainstDummy(input.password);

    // Same status, same message, same timing, whether the email exists, the
    // password is wrong or the account is deactivated.
    const refused = () => new UnauthorizedException('Invalid email or password');
    if (!user || !valid || !user.isActive) {
      throw refused();
    }

    // Checking the password takes a moment. If an admin reset the password or
    // deactivated the account during that moment, the session must not be
    // created: it would survive the reset's "end all sessions". So re-read the
    // user under a shared row lock and create the session in that transaction.
    // A reset or deactivation updates this row, so it either happened before
    // (and is seen here) or waits until the new session exists (and revokes it).
    const auth = await this.prisma.$transaction(async (tx) => {
      const [current] = await tx.$queryRaw<{ passwordHash: string; isActive: boolean }[]>`
        SELECT "passwordHash", "isActive" FROM "User" WHERE "id" = ${user.id}::uuid FOR SHARE`;
      if (!current || current.passwordHash !== user.passwordHash || !current.isActive) {
        return null;
      }
      return this.sessions.start(toPublicUser(user), tx);
    });
    if (!auth) {
      throw refused();
    }
    // A successful login is not a failure: give its attempts back.
    this.limiter.refund(pairKey);
    this.limiter.refund(emailKey);
    return auth;
  }

  async refresh(refreshToken: string, ip: string): Promise<AuthResponse> {
    const { windowMs, refreshPerIp } = this.limits;
    this.limiter.consume(`refresh-ip:${ipBucket(ip)}`, refreshPerIp, windowMs, 'Too many token refreshes.');
    return this.sessions.refresh(refreshToken);
  }
}
