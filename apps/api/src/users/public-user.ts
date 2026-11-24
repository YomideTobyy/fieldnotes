import type { PublicUser } from '@fieldnotes/shared';
import type { Prisma } from '@fieldnotes/db';

// Shared by UsersService and SessionsService (kept in its own file so those two
// never import each other).

/** The only User columns that may leave the API. passwordHash is not in this list. */
export const publicUserSelect = {
  id: true,
  email: true,
  name: true,
  isPlatformOwner: true,
  isActive: true,
  createdAt: true,
} satisfies Prisma.UserSelect;

type PublicUserRow = Prisma.UserGetPayload<{ select: typeof publicUserSelect }>;

/** Copies the allowed fields into a new object, so nothing else can slip through. */
export function toPublicUser(user: PublicUserRow): PublicUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    isPlatformOwner: user.isPlatformOwner,
    isActive: user.isActive,
    createdAt: user.createdAt.toISOString(),
  };
}
