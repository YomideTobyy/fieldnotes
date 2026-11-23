import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  normalizeEmail,
  type CreateUserInput,
  type PublicUser,
  type UpdateUserInput,
} from '@fieldnotes/shared';
import { SessionsService } from '../auth/sessions.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PasswordService } from './password.service.js';
import { publicUserSelect, toPublicUser } from './public-user.js';

export { publicUserSelect, toPublicUser } from './public-user.js';

// Changes to admins take this lock, so two admins demoting or deactivating each
// other at the same moment cannot leave the system without an active ADMIN.
const ADMIN_CHANGES_LOCK = 'fieldnotes:admin-changes';

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionsService,
  ) {}

  /** Hashes the password and inserts the user. */
  async create(input: CreateUserInput): Promise<PublicUser> {
    const { password, ...rest } = input;
    return this.insert({ ...rest, passwordHash: await this.passwords.hash(password) });
  }

  /**
   * Inserts a user whose password is already hashed.
   * Pass `db` to run the insert inside an existing transaction.
   */
  async insert(
    data: Omit<CreateUserInput, 'password'> & { passwordHash: string },
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<PublicUser> {
    try {
      const user = await db.user.create({
        data: {
          email: normalizeEmail(data.email),
          name: data.name,
          role: data.role,
          passwordHash: data.passwordHash,
        },
        select: publicUserSelect,
      });
      return toPublicUser(user);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('A user with this email already exists');
      }
      throw error;
    }
  }

  async findById(id: string): Promise<PublicUser | null> {
    const user = await this.prisma.user.findUnique({
      where: { id },
      select: publicUserSelect,
    });
    return user ? toPublicUser(user) : null;
  }

  /** Includes passwordHash, for checking a login only. Never return this object. */
  findForLogin(email: string) {
    return this.prisma.user.findUnique({
      where: { email: normalizeEmail(email) },
      select: { ...publicUserSelect, passwordHash: true },
    });
  }

  /** Every user, active ones first, then by name. */
  async list(): Promise<PublicUser[]> {
    const users = await this.prisma.user.findMany({
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }, { id: 'asc' }],
      select: publicUserSelect,
    });
    return users.map(toPublicUser);
  }

  /** Renames and/or changes the role of a user. An admin cannot demote themselves. */
  async update(actorId: string, id: string, input: UpdateUserInput): Promise<PublicUser> {
    return this.adminTransaction(actorId, async (tx) => {
      const target = await findOrThrow(tx, id);
      if (input.role && input.role !== 'ADMIN' && target.role === 'ADMIN') {
        if (id === actorId) {
          throw new ForbiddenException('You cannot remove your own ADMIN role.');
        }
        if (target.isActive) {
          await assertAnotherActiveAdmin(tx, id);
        }
      }
      const user = await tx.user.update({
        where: { id },
        data: { name: input.name, role: input.role },
        select: publicUserSelect,
      });
      return toPublicUser(user);
    });
  }

  /**
   * Deactivates or reactivates a user. Deactivating revokes every session at
   * once, so the user's refresh and access tokens stop working immediately.
   */
  async setActive(actorId: string, id: string, active: boolean): Promise<PublicUser> {
    if (!active && id === actorId) {
      throw new ForbiddenException('You cannot deactivate your own account.');
    }
    return this.adminTransaction(actorId, async (tx) => {
      const target = await findOrThrow(tx, id);
      if (!active && target.isActive && target.role === 'ADMIN') {
        await assertAnotherActiveAdmin(tx, id);
      }
      const user = await tx.user.update({
        where: { id },
        data: { isActive: active },
        select: publicUserSelect,
      });
      // Revoke on deactivation, and again on reactivation: any session still
      // unrevoked then was created around the deactivation and must not come
      // back to life. Reactivated users always log in afresh.
      await this.sessions.revokeAllForUser(id, 'user_deactivated', tx);
      return toPublicUser(user);
    });
  }

  /** Sets a new password chosen by an admin, and ends all of the user's sessions. */
  async resetPassword(id: string, password: string): Promise<PublicUser> {
    const passwordHash = await this.passwords.hash(password);
    return this.prisma.$transaction(async (tx) => {
      await findOrThrow(tx, id);
      const user = await tx.user.update({
        where: { id },
        data: { passwordHash },
        select: publicUserSelect,
      });
      await this.sessions.revokeAllForUser(id, 'password_reset', tx);
      return toPublicUser(user);
    });
  }

  /**
   * Runs a change to users under the admin-changes lock. The acting admin is
   * re-checked inside it: the guard checked them when the request arrived, but
   * another admin may have demoted or deactivated them while they waited.
   */
  private adminTransaction<T>(
    actorId: string,
    work: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ADMIN_CHANGES_LOCK}))`;
      const actor = await tx.user.findUnique({
        where: { id: actorId },
        select: { role: true, isActive: true },
      });
      if (!actor || !actor.isActive || actor.role !== 'ADMIN') {
        throw new ForbiddenException('You are no longer an active ADMIN.');
      }
      return work(tx);
    });
  }
}

async function findOrThrow(tx: Prisma.TransactionClient, id: string) {
  const user = await tx.user.findUnique({ where: { id }, select: publicUserSelect });
  if (!user) {
    throw new NotFoundException(`User ${id} not found.`);
  }
  return user;
}

/** Refuses a change that would leave no active ADMIN other than `excludedId`. */
async function assertAnotherActiveAdmin(tx: Prisma.TransactionClient, excludedId: string) {
  const others = await tx.user.count({
    where: { role: 'ADMIN', isActive: true, id: { not: excludedId } },
  });
  if (others === 0) {
    throw new ConflictException('There must always be at least one active ADMIN.');
  }
}
