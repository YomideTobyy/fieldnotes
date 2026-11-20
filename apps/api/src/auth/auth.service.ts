import {
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  normalizeEmail,
  type AuthResponse,
  type LoginInput,
  type RegisterInput,
} from '@fieldnotes/shared';
import type { Env } from '../config/env.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PasswordService } from '../users/password.service.js';
import { toPublicUser, UsersService } from '../users/users.service.js';
import { RateLimiter } from './rate-limiter.service.js';
import { SessionsService } from './sessions.service.js';

const FIRST_ADMIN_LOCK = 'fieldnotes:register-first-admin';

@Injectable()
export class AuthService {
  private readonly limits: {
    windowMs: number;
    loginPerIp: number;
    failuresPerEmail: number;
    refreshPerIp: number;
  };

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
      failuresPerEmail: config.get('LOGIN_FAILURES_PER_EMAIL', { infer: true }),
      refreshPerIp: config.get('REFRESH_LIMIT_PER_IP', { infer: true }),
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

  async login(input: LoginInput, ip: string): Promise<AuthResponse> {
    const { windowMs, loginPerIp, failuresPerEmail } = this.limits;
    // Every attempt counts against the caller's IP...
    this.limiter.consume(`login-ip:${ip}`, loginPerIp, windowMs, 'Too many login attempts.');
    // ...and failed attempts against the email. Checked BEFORE the password, so
    // once an account is locked even the right password gets no answer. Treated
    // the same whether or not the email exists, so it reveals nothing.
    const emailKey = `login-email:${normalizeEmail(input.email)}`;
    this.limiter.check(emailKey, failuresPerEmail, 'Too many failed logins for this account.');

    const user = await this.users.findForLogin(input.email);
    const valid = user
      ? await this.passwords.verify(user.passwordHash, input.password)
      : await this.passwords.verifyAgainstDummy(input.password);

    // Same status, same message, same timing, whether the email exists, the
    // password is wrong or the account is deactivated.
    if (!user || !valid || !user.isActive) {
      this.limiter.record(emailKey, windowMs);
      throw new UnauthorizedException('Invalid email or password');
    }
    return this.sessions.start(toPublicUser(user));
  }

  async refresh(refreshToken: string, ip: string): Promise<AuthResponse> {
    const { windowMs, refreshPerIp } = this.limits;
    this.limiter.consume(`refresh-ip:${ip}`, refreshPerIp, windowMs, 'Too many token refreshes.');
    return this.sessions.refresh(refreshToken);
  }
}
