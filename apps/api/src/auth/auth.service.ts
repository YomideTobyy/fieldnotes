import {
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type {
  AuthResponse,
  LoginInput,
  PublicUser,
  RegisterInput,
} from '@fieldnotes/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { PasswordService } from '../users/password.service.js';
import { toPublicUser, UsersService } from '../users/users.service.js';
import {
  accessTokenTtlSeconds,
  type AccessTokenPayload,
} from './access-token.js';

const FIRST_ADMIN_LOCK = 'fieldnotes:register-first-admin';

@Injectable()
export class AuthService {
  private readonly expiresIn: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
    private readonly passwords: PasswordService,
    private readonly jwt: JwtService,
    config: ConfigService,
  ) {
    this.expiresIn = accessTokenTtlSeconds(config);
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
    return this.issueToken(user);
  }

  async login(input: LoginInput): Promise<AuthResponse> {
    const user = await this.users.findForLogin(input.email);
    const valid = user
      ? await this.passwords.verify(user.passwordHash, input.password)
      : await this.passwords.verifyAgainstDummy(input.password);

    // Same status, same message, same timing, whether the email exists or not.
    if (!user || !valid) {
      throw new UnauthorizedException('Invalid email or password');
    }
    return this.issueToken(toPublicUser(user));
  }

  private async issueToken(user: PublicUser): Promise<AuthResponse> {
    const payload: AccessTokenPayload = { sub: user.id, role: user.role };
    return {
      accessToken: await this.jwt.signAsync(payload),
      tokenType: 'Bearer',
      expiresIn: this.expiresIn,
      user,
    };
  }
}
