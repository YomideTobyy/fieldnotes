import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { deleteErasedFiles, markAnalysesOutdated, Prisma, type ChangedItem } from '@fieldnotes/db';
import {
  confirmCodeMatches,
  REMOVED_LIST_DAYS,
  surveyReference,
  type CollectedKind,
  type EraseInput,
  type RemovalResult,
  type RemovedItems,
} from '@fieldnotes/shared';
import type { Membership } from '../auth/authenticated-request.js';
import { RateLimiter } from '../auth/rate-limiter.service.js';
import type { Env } from '../config/env.js';
import { ParticipantsService } from '../participants/participants.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { JobQueues } from '../queues/job-queues.js';
import { PasswordService } from '../users/password.service.js';

// Phase 11b: a research lead voids (hides, restorable) or erases (deletes for
// good) one survey or interview of their project.
//
// Both are checked twice, like every project route: AccessGuard lets only the
// project's research leads in (@ProjectRoles('OWNER') on the controller), and
// every query here is limited to the project (the item is looked up through
// its form or participant, with projectId in the WHERE).

/** Erase attempts per research lead per hour (right or wrong password). */
export const ERASES_PER_HOUR = 20;
const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;

const fieldProblem = (path: string, message: string) =>
  new BadRequestException({ message: 'Please fix the problem marked below.', issues: [{ path, message }] });

/** The item, locked for this transaction, with what the record and the analyses need. */
interface LockedItem {
  id: string;
  participantId: string | null;
  participantCode: string | null;
  /** The field worker (or lead) who collected it. */
  collectorId: string;
  formId: string;
  voidedAt: Date | null;
  receivedAt: Date;
}

const NOT_FOUND: Record<CollectedKind, string> = {
  SURVEY: 'Survey not found.',
  INTERVIEW: 'Interview not found.',
};

@Injectable()
export class RemovalService {
  private readonly logger = new Logger(RemovalService.name);
  private readonly recordingsDir: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly limiter: RateLimiter,
    private readonly jobs: JobQueues,
    private readonly participants: ParticipantsService,
    config: ConfigService<Env, true>,
  ) {
    this.recordingsDir = config.get('RECORDINGS_DIR', { infer: true });
  }

  /**
   * Locks one survey or interview OF THIS PROJECT (FOR UPDATE), voided or not.
   * Not in the project, or gone: 404, the same answer either way.
   */
  private async lock(tx: Prisma.TransactionClient, projectId: string, kind: CollectedKind, id: string): Promise<LockedItem> {
    // Void, restore and erase work on voided items too.
    let rows: LockedItem[];
    if (kind === 'SURVEY') {
      // voided-ok: voided ones too.
      rows = await tx.$queryRaw<LockedItem[]>`
            SELECT s."id", s."participantId", p."code" AS "participantCode", s."enumeratorId" AS "collectorId", v."formId", s."voidedAt", s."receivedAt"
            FROM "Submission" s
            JOIN "FormVersion" v ON v."id" = s."formVersionId"
            JOIN "Form" f ON f."id" = v."formId"
            LEFT JOIN "Participant" p ON p."id" = s."participantId"
            WHERE s."id" = ${id}::uuid AND f."projectId" = ${projectId}::uuid
            FOR UPDATE OF s`;
    } else {
      // voided-ok: voided ones too.
      rows = await tx.$queryRaw<LockedItem[]>`
            SELECT i."id", i."participantId", p."code" AS "participantCode", i."interviewerId" AS "collectorId", v."formId", i."voidedAt", i."receivedAt"
            FROM "Interview" i
            JOIN "Participant" p ON p."id" = i."participantId"
            JOIN "FormVersion" v ON v."id" = i."formVersionId"
            WHERE i."id" = ${id}::uuid AND p."projectId" = ${projectId}::uuid
            FOR UPDATE OF i`;
    }
    const item = rows[0];
    if (!item) throw new NotFoundException(NOT_FOUND[kind]);
    return item;
  }

  /**
   * Still a research lead of the project, now, inside the transaction (the
   * guard checked at the start of the request; a slow password check later,
   * they may have been removed or made a field worker). The row stays locked
   * (FOR SHARE) until the transaction ends.
   */
  private async stillLead(tx: Prisma.TransactionClient, projectId: string, userId: string): Promise<void> {
    const [member] = await tx.$queryRaw<{ role: string }[]>`
      SELECT "role"::text AS "role" FROM "ProjectMember"
      WHERE "projectId" = ${projectId}::uuid AND "userId" = ${userId}::uuid
      FOR SHARE`;
    if (!member) throw new NotFoundException('Project not found.');
    if (member.role !== 'OWNER') throw new ForbiddenException('Only research leads of this project can do this.');
  }

  private changed(projectId: string, kind: CollectedKind, item: LockedItem): ChangedItem {
    return { projectId, kind, id: item.id, formId: item.formId, participantId: item.participantId, receivedAt: item.receivedAt };
  }

  /** Hides it everywhere (kept, restorable). 409 if it already is. */
  async void(membership: Membership, kind: CollectedKind, id: string, reason: string): Promise<RemovalResult> {
    const { projectId, userId } = membership;
    await this.prisma.$transaction(async (tx) => {
      await this.stillLead(tx, projectId, userId);
      const item = await this.lock(tx, projectId, kind, id);
      if (item.voidedAt) throw new ConflictException('This is already voided.');
      const data = { voidedAt: new Date(), voidedById: userId, voidReason: reason };
      if (kind === 'SURVEY') await tx.submission.updateMany({ where: { id, voidedAt: null }, data });
      else await tx.interview.updateMany({ where: { id, voidedAt: null }, data });
      await tx.removalRecord.create({
        data: { projectId, action: 'VOIDED', kind, itemId: id, participantCode: item.participantCode, reason, actorId: userId },
      });
      await markAnalysesOutdated(tx, this.changed(projectId, kind, item), false);
    });
    return { kind, id, action: 'VOIDED' };
  }

  /** Shows it again. 409 if it isn't voided. */
  async restore(membership: Membership, kind: CollectedKind, id: string): Promise<RemovalResult> {
    const { projectId, userId } = membership;
    await this.prisma.$transaction(async (tx) => {
      await this.stillLead(tx, projectId, userId);
      const item = await this.lock(tx, projectId, kind, id);
      if (!item.voidedAt) throw new ConflictException('This is not voided.');
      const data = { voidedAt: null, voidedById: null, voidReason: null };
      // voided-ok: restoring is about voided ones.
      if (kind === 'SURVEY') await tx.submission.updateMany({ where: { id }, data });
      // voided-ok: restoring is about voided ones.
      else await tx.interview.updateMany({ where: { id }, data });
      await tx.removalRecord.create({
        data: { projectId, action: 'RESTORED', kind, itemId: id, participantCode: item.participantCode, actorId: userId },
      });
      await markAnalysesOutdated(tx, this.changed(projectId, kind, item), false);
    });
    return { kind, id, action: 'RESTORED' };
  }

  /**
   * Deletes it for good: answers or notes, recordings and their files, the
   * transcript; quotes that may come from it leave the AI themes. Needs the
   * participant's code (or the survey's reference) typed, and the lead's own
   * password. Leaves a tombstone (the id only) and a record (no content).
   */
  async erase(membership: Membership, kind: CollectedKind, id: string, input: EraseInput): Promise<RemovalResult> {
    const { projectId, userId } = membership;
    // Counted before the password is checked: guessing costs attempts too.
    this.limiter.consume(`erase-user:${userId}`, ERASES_PER_HOUR, HOUR_MS, 'Too many erase attempts. Try again later.');
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { passwordHash: true } });
    if (!(await this.passwords.verify(user.passwordHash, input.password))) throw fieldProblem('password', 'That is not your password.');

    const files = await this.prisma.$transaction(async (tx) => {
      // The password must still be the one just checked (not changed meanwhile).
      const [now] = await tx.$queryRaw<{ passwordHash: string; isActive: boolean }[]>`
        SELECT "passwordHash", "isActive" FROM "User" WHERE "id" = ${userId}::uuid FOR SHARE`;
      if (!now?.isActive || now.passwordHash !== user.passwordHash) throw fieldProblem('password', 'That is not your password.');
      await this.stillLead(tx, projectId, userId);

      const item = await this.lock(tx, projectId, kind, id);
      const expected = item.participantCode ?? surveyReference(item.id);
      if (!confirmCodeMatches(input.confirmCode, expected)) {
        throw fieldProblem('confirmCode', item.participantCode ? `Type the participant's code, ${expected}.` : `Type the survey's reference, ${expected}.`);
      }
      // voided-ok: a voided interview can be erased too.
      const recordings =
        kind === 'INTERVIEW' ? (await tx.recording.findMany({ where: { interviewId: id }, select: { id: true } })).map((r) => r.id) : [];
      // Listed before the rows go, in the same transaction: no file can be forgotten.
      if (recordings.length > 0) {
        await tx.fileToDelete.createMany({ data: recordings.map((name) => ({ name })), skipDuplicates: true });
      }
      // The tombstone first: the database lets the rows go only once it is there.
      await tx.erasedItem.create({ data: { projectId, kind, itemId: id, collectorId: item.collectorId, erasedById: userId } });
      await tx.removalRecord.create({
        data: { projectId, action: 'ERASED', kind, itemId: id, participantCode: item.participantCode, actorId: userId },
      });
      await markAnalysesOutdated(tx, this.changed(projectId, kind, item), true);
      // The only way past the append-only rules (see the void_and_erase migration).
      await tx.$executeRaw`SELECT "erase_collected_item"(${kind}::"CollectedKind", ${id}::uuid)`;
      return recordings;
    });

    if (files.length > 0) await this.deleteFiles(files);
    return { kind, id, action: 'ERASED' };
  }

  /** Right after an erase: its audio files go now; any that won't are left to the worker. */
  private async deleteFiles(names: string[]): Promise<void> {
    this.participants.stopUploads(names);
    let deleted = 0;
    try {
      ({ deleted } = await deleteErasedFiles(this.prisma, this.recordingsDir, names));
    } catch (e) {
      this.logger.warn(`Could not delete the files of an erased interview yet: ${(e as Error).message}`);
    }
    if (deleted < names.length) {
      this.logger.warn(`${names.length - deleted} file(s) of an erased interview are left for the worker to delete`);
      // Still listed in FileToDelete either way; the worker's hourly run also tries.
      await this.jobs.addDeleteFiles().catch((e: Error) => this.logger.warn(`Could not queue delete-files: ${e.message}`));
    }
  }

  /**
   * GET /sync/removed: what a phone should forget if it holds it as sent.
   * Only ids, and only of this account's own work: its voided surveys and
   * interviews (in projects it is still in), and its items erased lately.
   */
  async removedFor(userId: string): Promise<RemovedItems> {
    const member = { members: { some: { userId } } };
    const since = new Date(Date.now() - REMOVED_LIST_DAYS * DAY_MS);
    const [surveys, interviews, erased] = await Promise.all([
      // voided-ok: this lists the voided ones.
      this.prisma.submission.findMany({
        where: { enumeratorId: userId, voidedAt: { not: null }, formVersion: { form: { project: member } } },
        select: { id: true },
        take: 5_000,
      }),
      // voided-ok: this lists the voided ones.
      this.prisma.interview.findMany({
        where: { interviewerId: userId, voidedAt: { not: null }, participant: { project: member } },
        select: { id: true },
        take: 5_000,
      }),
      this.prisma.erasedItem.findMany({
        where: { collectorId: userId, erasedAt: { gte: since } },
        select: { itemId: true },
        orderBy: { erasedAt: 'desc' },
        take: 5_000,
      }),
    ]);
    return {
      voided: [...surveys, ...interviews].map((r) => r.id),
      erased: erased.map((e) => e.itemId),
    };
  }
}
