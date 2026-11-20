import {
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { AuthResponse, LoginInput, RegisterInput } from '@fieldnotes/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { PasswordService } from '../users/password.service.js';
import { toPublicUser, UsersService } from '../users/users.service.js';
import { SessionsService } from './sessions.service.js';

const FIRST_ADMIN_LOCK = 'fieldnotes:register-first-admin';

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionsService,
  ) {}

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

  async login(input: LoginInput): Promise<AuthResponse> {
    const user = await this.users.findForLogin(input.email);
    const valid = user
      ? await this.passwords.verify(user.passwordHash, input.password)
      : await this.passwords.verifyAgainstDummy(input.password);

    // Same status, same message, same timing, whether the email exists or not.
    if (!user || !valid) {
      throw new UnauthorizedException('Invalid email or password');
    }
    return this.sessions.start(toPublicUser(user));
  }
}
