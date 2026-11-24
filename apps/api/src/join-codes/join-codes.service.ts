import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import { ForbiddenException, Injectable } from '@nestjs/common';
import {
  JOIN_CODE_ALPHABET,
  JOIN_CODE_LENGTH,
  type JoinCodeStatus,
} from '@fieldnotes/shared';
import type { Prisma } from '@fieldnotes/db';
import { PrismaService } from '../prisma/prisma.service.js';

// The join code: what people type in the mobile app to create their own
// ENUMERATOR account. One at a time (one row, id 1); no row = sign-up is off.

const ID = 1;

/** Same length whatever the input, so comparing takes the same time either way. */
function digest(text: string): Buffer {
  return createHash('sha256').update(text).digest();
}

@Injectable()
export class JoinCodesService {
  constructor(private readonly prisma: PrismaService) {}

  async status(): Promise<JoinCodeStatus> {
    const row = await this.prisma.joinCode.findUnique({ where: { id: ID } });
    return { code: row?.code ?? null, createdAt: row?.createdAt.toISOString() ?? null };
  }

  /** A new random code, replacing the old one (which stops working at once). */
  async replace(adminId: string): Promise<JoinCodeStatus> {
    // randomInt is cryptographically random: the code can't be predicted.
    const code = Array.from({ length: JOIN_CODE_LENGTH }, () =>
      JOIN_CODE_ALPHABET[randomInt(JOIN_CODE_ALPHABET.length)],
    ).join('');
    const row = await this.prisma.joinCode.upsert({
      where: { id: ID },
      create: { id: ID, code, createdById: adminId },
      update: { code, createdById: adminId, createdAt: new Date() },
    });
    return { code: row.code, createdAt: row.createdAt.toISOString() };
  }

  /** Turns sign-up off. Accounts already created keep working. */
  async turnOff(): Promise<void> {
    await this.prisma.joinCode.deleteMany({ where: { id: ID } });
  }

  /**
   * Throws 403 unless `code` (already normalized) is the current join code.
   * Inside a transaction, the row is read with a shared lock: an admin who
   * replaces the code or turns sign-up off at that moment waits until this
   * sign-up is finished, so no account is created with a code that no longer works.
   */
  async check(code: string, tx?: Prisma.TransactionClient): Promise<void> {
    let current: string | undefined;
    if (tx) {
      const rows = await tx.$queryRaw<{ code: string }[]>`
        SELECT "code" FROM "JoinCode" WHERE "id" = ${ID} FOR SHARE`;
      current = rows[0]?.code;
    } else {
      current = (await this.prisma.joinCode.findUnique({ where: { id: ID } }))?.code;
    }
    if (!current) {
      throw new ForbiddenException(
        'Sign-up is turned off on this server. Ask your coordinator to create an account for you.',
      );
    }
    if (!timingSafeEqual(digest(code), digest(current))) {
      throw new ForbiddenException(
        "That join code isn't right. Ask your coordinator for the current code.",
      );
    }
  }
}
