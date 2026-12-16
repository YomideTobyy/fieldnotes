import { ConflictException, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  normalizeEmail,
  type AuthResponse,
  type LoginInput,
  type RegisterInput,
} from '@fieldnotes/shared';
import type { Env } from '../config/env.js';
import { isAddressKept } from '../email-change/undo-window.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PasswordService } from '../users/password.service.js';
import { EMAIL_IN_USE, toPublicUser, UsersService } from '../users/users.service.js';
import { ipBucket } from './client-ip.js';
import { RateLimiter } from './rate-limiter.service.js';
import { SessionsService } from './sessions.service.js';

const FIRST_ACCOUNT_LOCK = 'fieldnotes:register-first-account';

@Injectable()
export class AuthService {
  private readonly limits: {
    windowMs: number;
    loginPerIp: number;
    failuresPerEmailAndIp: number;
    failuresPerEmail: number;
    refreshPerIp: number;
    registerPerIp: number;
  };
  /** PLATFORM_OWNER_EMAIL (public so tests can switch it). */
  platformOwnerEmail: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionsService,
    private readonly limiter: RateLimiter,
    config: ConfigService<Env, true>,
  ) {
    this.limits = {
      windowMs: config.get('RATE_LIMIT_WINDOW_MINUTES', { infer: true }) * 60_000,
      loginPerIp: config.get('LOGIN_LIMIT_PER_IP', { infer: true }),
      failuresPerEmailAndIp: config.get('LOGIN_FAILURES_PER_EMAIL_AND_IP', { infer: true }),
      failuresPerEmail: config.get('LOGIN_FAILURES_PER_EMAIL', { infer: true }),
      refreshPerIp: config.get('REFRESH_LIMIT_PER_IP', { infer: true }),
      registerPerIp: config.get('REGISTER_LIMIT_PER_IP', { infer: true }),
    };
    this.platformOwnerEmail = config.get('PLATFORM_OWNER_EMAIL', { infer: true });
  }

  /**
   * Creates an account for anyone, and signs it in. The account sees nothing
   * until it joins a project (or creates one). The platform owner is the very
   * first account, or (when PLATFORM_OWNER_EMAIL is set) the account with that
   * email. Rate limited per IP.
   */
  async register(input: RegisterInput, ip: string): Promise<AuthResponse> {
    const { windowMs, registerPerIp } = this.limits;
    this.limiter.consume(`register-ip:${ipBucket(ip)}`, registerPerIp, windowMs, 'Too many new accounts from here.');
    const { password, ...rest } = input;
    // Hash before the transaction: hashing is deliberately slow, and the
    // transaction (with its lock) should stay open as briefly as possible.
    const passwordHash = await this.passwords.hash(password);

    const user = await this.prisma.$transaction(async (tx) => {
      // Without this, two requests arriving together on a new server could both
      // count 0 users and both become platform owner. The lock makes them take
      // turns: the second waits until the first commits, then counts 1.
      // Postgres releases the lock automatically when the transaction ends.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${FIRST_ACCOUNT_LOCK}))`;
      const owner = this.platformOwnerEmail
        ? normalizeEmail(rest.email) === this.platformOwnerEmail && (await tx.user.count({ where: { isPlatformOwner: true } })) === 0
        : (await tx.user.count()) === 0;
      const created = await this.users.insert({ ...rest, passwordHash, isPlatformOwner: owner }, tx);
      // An address someone just left is kept for them while they can still undo
      // the change. The same answer as for an address in use.
      if (await isAddressKept(tx, created.email)) throw new ConflictException(EMAIL_IN_USE);
      return created;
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
