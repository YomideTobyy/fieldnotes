import { ConflictException, Injectable } from '@nestjs/common';
import {
  normalizeEmail,
  type CreateUserInput,
  type PublicUser,
} from '@fieldnotes/shared';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PasswordService } from './password.service.js';

// The only User columns that may leave the API. passwordHash is not in this list.
export const publicUserSelect = {
  id: true,
  email: true,
  name: true,
  role: true,
  createdAt: true,
} satisfies Prisma.UserSelect;

type PublicUserRow = Prisma.UserGetPayload<{ select: typeof publicUserSelect }>;

/** Copies the allowed fields into a new object, so nothing else can slip through. */
export function toPublicUser(user: PublicUserRow): PublicUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    createdAt: user.createdAt.toISOString(),
  };
}

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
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
}
