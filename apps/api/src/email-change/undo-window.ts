import type { Prisma } from '@fieldnotes/db';

/**
 * Changes the previous address can still undo: done, less than 3 days ago,
 * and neither locked nor undone. (An account has at most one: while it is
 * open, no other change can be asked for.)
 */
export const stillUndoable = (now = new Date()) =>
  ({ usedAt: { not: null }, lockedAt: null, undoneAt: null, undoExpiresAt: { gt: now } }) satisfies Prisma.EmailChangeWhereInput;

/**
 * Is this address being kept for the account that just left it? While a change
 * can be undone, nobody else may take the old address: otherwise whoever took
 * an account could block the undo by signing up with it.
 *
 * Inside a transaction that takes an address, ask AFTER writing it: the write
 * waits for a change that is just giving the address up, and then sees it here.
 * With `forUserId`, an address kept for that person doesn't count.
 */
export async function isAddressKept(db: Prisma.TransactionClient, email: string, forUserId?: string): Promise<boolean> {
  const others = forUserId ? { userId: { not: forUserId } } : {};
  return (await db.emailChange.count({ where: { oldEmail: email, ...others, ...stillUndoable() } })) > 0;
}
