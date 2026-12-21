import { rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Prisma, PrismaClient } from './generated/prisma/client.js';

// Phase 11b: voided and erased surveys and interviews, as the API and the
// worker both need them.

/**
 * THE filter for reading surveys (Submission) and interviews: voided ones are
 * left out. Every read goes through it, at the top level or inside an
 * include/select/_count; test/removal-filter.test.ts (API) fails the build if
 * a read forgets it. The few that must see voided rows say why, with a
 * "voided-ok:" comment.
 */
export const notVoided = { voidedAt: null } as const;

/** Raw SQL needs the same filter: `AND s."voidedAt" IS NULL`. */
export const NOT_VOIDED_SQL = '"voidedAt" IS NULL';

type Db = PrismaClient | Prisma.TransactionClient;

/** A survey or interview that was voided, restored or erased: what an analysis may have read. */
export interface ChangedItem {
  projectId: string;
  kind: 'SURVEY' | 'INTERVIEW';
  id: string;
  /** The survey or interview guide it belongs to. */
  formId: string;
  participantId: string | null;
  receivedAt: Date;
}

/**
 * The analyses of the project that read (or are reading now) what `item`
 * belongs to: its question's analyses (same form) and the whole-project ones.
 * Finished ones only if the item had arrived before their snapshot.
 */
function readersOf(item: ChangedItem): Prisma.AnalysisWhereInput {
  return {
    projectId: item.projectId,
    OR: [{ scope: 'PROJECT' }, { formId: item.formId }],
    AND: [{ OR: [{ status: 'RUNNING' }, { status: 'SUCCEEDED', snapshotAt: { gte: item.receivedAt } }] }],
  };
}

/** A theme's quotes come only from the items it lists (the worker checks): those that list `item` lose them. */
function withoutQuotesOf(result: unknown, item: ChangedItem): { result: unknown; removed: boolean } {
  const value = result as { themes?: { submissionIds?: string[]; participantIds?: string[]; quotes?: string[] }[] } | null;
  if (!value || !Array.isArray(value.themes)) return { result, removed: false };
  let removed = false;
  const themes = value.themes.map((theme) => {
    const lists =
      (theme.submissionIds ?? []).includes(item.id) || (item.participantId !== null && (theme.participantIds ?? []).includes(item.participantId));
    if (!lists || (theme.quotes ?? []).length === 0) return theme;
    removed = true;
    return { ...theme, quotes: [] };
  });
  return { result: { ...value, themes }, removed };
}

/**
 * Marks "out of date, run again" every analysis that read `item` (it was
 * voided, restored or erased). When it was erased, the quotes that may come
 * from it are removed too (a running analysis loses its quotes when it
 * finishes, see the worker). Call inside the transaction that changes the item.
 */
export async function markAnalysesOutdated(tx: Prisma.TransactionClient, item: ChangedItem, erased: boolean): Promise<number> {
  const now = new Date();
  // Locks them first, the waiting (QUEUED) ones too: the worker starts one by
  // setting it RUNNING, and then takes its snapshot. Locked, it can only start
  // after this transaction ends, so its snapshot can't hold what is being
  // changed here without it being marked. (One that already runs is marked.)
  await tx.$queryRaw`
    SELECT "id" FROM "Analysis"
    WHERE "projectId" = ${item.projectId}::uuid
      AND ("scope" = 'PROJECT' OR "formId" = ${item.formId}::uuid)
      AND "status" IN ('QUEUED', 'RUNNING', 'SUCCEEDED')
    ORDER BY "id"
    FOR UPDATE`;
  const readers = await tx.analysis.findMany({
    where: readersOf(item),
    select: { id: true, status: true, resultJson: true, outdatedAt: true },
  });
  for (const analysis of readers) {
    const data: Prisma.AnalysisUpdateInput = {};
    if (!analysis.outdatedAt) data.outdatedAt = now;
    if (erased) {
      if (analysis.status === 'RUNNING') data.quotesRemoved = true;
      else {
        const { result, removed } = withoutQuotesOf(analysis.resultJson, item);
        if (removed) {
          data.resultJson = result as Prisma.InputJsonValue;
          data.quotesRemoved = true;
        }
      }
    }
    if (Object.keys(data).length > 0) await tx.analysis.update({ where: { id: analysis.id }, data });
  }
  return readers.length;
}

/** Every quote removed (an analysis that was running while something it read was erased). */
export function withoutAnyQuotes<T extends { themes: { quotes: string[] }[] }>(result: T): T {
  return { ...result, themes: result.themes.map((theme) => ({ ...theme, quotes: [] })) };
}

const RECORDING_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Deletes the audio files of erased interviews still listed in FileToDelete
 * (all of them, or only `names`), and their entries once each file is gone.
 * A file that can't be deleted stays listed, with the error, for the next try.
 * Returns how many are still listed.
 */
export async function deleteErasedFiles(db: Db, recordingsDir: string, names?: string[]): Promise<{ deleted: number; left: number }> {
  const listed = await db.fileToDelete.findMany({
    where: names ? { name: { in: names } } : {},
    orderBy: { createdAt: 'asc' },
    take: 1000,
  });
  if (listed.length === 0) return { deleted: 0, left: await db.fileToDelete.count() };
  // A missing folder (the storage volume not mounted, another RECORDINGS_DIR)
  // would make every file look deleted: refuse, and keep the list. (Only
  // checked when there is something to delete: the folder appears with the
  // first audio upload.)
  const folder = await stat(recordingsDir).catch(() => null);
  if (!folder?.isDirectory()) throw new Error(`The recordings folder ${recordingsDir} is not there: no file was deleted`);
  let deleted = 0;
  for (const { name } of listed) {
    // The database only allows recording ids; checked again before touching the disk.
    if (!RECORDING_ID.test(name)) continue;
    try {
      // force: a file that was never uploaded (or is already gone) is fine.
      await rm(join(recordingsDir, name), { force: true });
      await db.fileToDelete.delete({ where: { name } });
      deleted += 1;
    } catch (e) {
      await db.fileToDelete.update({
        where: { name },
        data: { attempts: { increment: 1 }, lastError: (e as Error).message.slice(0, 500), triedAt: new Date() },
      });
    }
  }
  const left = await db.fileToDelete.count();
  return { deleted, left };
}
