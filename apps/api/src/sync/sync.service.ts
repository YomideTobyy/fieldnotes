import { Injectable } from '@nestjs/common';
import {
  syncSubmissionItemSchema,
  SYNC_OVERLAP_MS,
  validateAnswers,
  type FormDefinition,
  type StoredFormDefinition,
  type SyncFormsResponse,
  type SyncItemError,
  type SyncSubmissionResult,
  type SyncSubmissionsResponse,
} from '@fieldnotes/shared';
import { databaseRuleMessage } from '../common/database-errors.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';

/** A submission that passed every check and may be stored. */
interface Candidate {
  index: number;
  id: string;
  formVersionId: string;
  answers: Prisma.InputJsonObject;
  collectedAt: Date;
  /** Later items in the same batch with the same id and identical content. */
  repeats: number[];
}

type StoredRow = { enumeratorId: string; formVersionId: string; answersJson: unknown; collectedAt: Date };

@Injectable()
export class SyncService {
  constructor(private readonly prisma: PrismaService) {}

  // -------------------------------------------------------------------------
  // GET /sync/forms
  // -------------------------------------------------------------------------

  async publishedVersionsSince(since: string | undefined): Promise<SyncFormsResponse> {
    // Read the clock BEFORE querying. A version published later gets a later
    // publishedAt, so the next sync (since = this serverTime) still finds it.
    // Same clock as publishedAt (the database's), so server clocks cannot skew it.
    const [{ now }] = await this.prisma.$queryRaw<{ now: Date }[]>`
      SELECT clock_timestamp() AS now`;

    // Reach back SYNC_OVERLAP_MS before `since`: covers a version that was
    // stamped just before the previous sync but committed just after it, and
    // versions with exactly the same timestamp. The phone stores versions by id,
    // so receiving one twice is harmless; missing one would not be.
    const from = since ? new Date(new Date(since).getTime() - SYNC_OVERLAP_MS) : undefined;

    const versions = await this.prisma.formVersion.findMany({
      where: { publishedAt: from ? { gte: from } : { not: null } },
      orderBy: [{ publishedAt: 'asc' }, { id: 'asc' }],
      include: { form: { select: { title: true } } },
    });

    return {
      serverTime: new Date(now).toISOString(),
      versions: versions.map((v) => ({
        id: v.id,
        formId: v.formId,
        title: v.form.title,
        version: v.version,
        schemaJson: v.schemaJson as StoredFormDefinition,
        // Never null here: the query only selects published versions.
        publishedAt: (v.publishedAt as Date).toISOString(),
      })),
    };
  }

  // -------------------------------------------------------------------------
  // POST /sync/submissions
  // -------------------------------------------------------------------------

  /**
   * Stores a batch of submissions for `enumeratorId` (always from the token).
   * Every item gets its own result; one bad item never fails the others.
   * Safe to repeat: an item already stored identically is reported as a duplicate.
   */
  async submit(enumeratorId: string, items: unknown[]): Promise<SyncSubmissionsResponse> {
    const results: SyncSubmissionResult[] = new Array(items.length);
    const reject = (index: number, id: string | null, errors: SyncItemError[]) => {
      results[index] = { index, id, status: 'rejected', errors };
    };

    // 1. Is each item well-formed?
    const parsed = items.flatMap((raw, index) => {
      const result = syncSubmissionItemSchema.safeParse(raw);
      if (result.success) {
        return [{ index, item: result.data }];
      }
      reject(
        index,
        rawId(raw),
        result.error.issues.map((issue) => ({
          questionId: null,
          code: 'invalid_item' as const,
          message: issue.path.length ? `${issue.path.join('.')}: ${issue.message}` : issue.message,
        })),
      );
      return [];
    });

    // 2. Does its form version exist, is it published, do the answers fit it?
    const versionIds = [...new Set(parsed.map((p) => p.item.formVersionId))];
    const versions = new Map(
      (
        await this.prisma.formVersion.findMany({
          where: { id: { in: versionIds } },
          select: { id: true, publishedAt: true, schemaJson: true },
        })
      ).map((v) => [v.id, v]),
    );

    const candidates: Candidate[] = [];
    const firstWithId = new Map<string, Candidate>();
    for (const { index, item } of parsed) {
      const version = versions.get(item.formVersionId);
      if (!version) {
        reject(index, item.id, [
          {
            questionId: null,
            code: 'unknown_form_version',
            message: `Form version ${item.formVersionId} does not exist`,
          },
        ]);
        continue;
      }
      if (!version.publishedAt) {
        reject(index, item.id, [
          {
            questionId: null,
            code: 'form_version_not_published',
            message: `Form version ${item.formVersionId} is not published; only published versions accept submissions`,
          },
        ]);
        continue;
      }
      // Published definitions were fully validated when they were published.
      const answerErrors = validateAnswers(version.schemaJson as FormDefinition, item.answers);
      if (answerErrors.length > 0) {
        reject(index, item.id, answerErrors);
        continue;
      }

      const candidate: Candidate = {
        index,
        id: item.id,
        formVersionId: item.formVersionId,
        // validateAnswers only accepts a plain object of JSON values.
        answers: item.answers as Prisma.InputJsonObject,
        // Converted once, here: stored and compared at millisecond precision.
        collectedAt: new Date(item.collectedAt),
        repeats: [],
      };

      // The same id twice in one batch: identical is a repeat, different is a conflict.
      const first = firstWithId.get(item.id);
      if (first) {
        if (sameContent(first, candidate)) {
          first.repeats.push(index);
        } else {
          reject(index, item.id, [idConflict('appears earlier in this batch with different content')]);
        }
        continue;
      }
      firstWithId.set(item.id, candidate);
      candidates.push(candidate);
    }

    // 3. Ids already stored (an earlier upload, or someone else's id).
    const stored = await this.storedRows(candidates.map((c) => c.id));
    const fresh: Candidate[] = [];
    for (const candidate of candidates) {
      const row = stored.get(candidate.id);
      if (row) {
        results[candidate.index] = compareWithStored(candidate, row, enumeratorId);
      } else {
        fresh.push(candidate);
      }
    }

    // 4. Insert the rest. skipDuplicates (ON CONFLICT DO NOTHING) makes a
    //    concurrent upload of the same id harmless; we then compare with what it stored.
    const inserted = await this.insert(enumeratorId, fresh, reject);
    const skipped = fresh.filter((c) => !inserted.has(c.id) && !results[c.index]);
    const storedMeanwhile = await this.storedRows(skipped.map((c) => c.id));
    for (const candidate of fresh) {
      if (inserted.has(candidate.id)) {
        results[candidate.index] = { index: candidate.index, id: candidate.id, status: 'created' };
      } else if (!results[candidate.index]) {
        const row = storedMeanwhile.get(candidate.id);
        results[candidate.index] = row
          ? compareWithStored(candidate, row, enumeratorId)
          : // Neither inserted nor found: should not happen. Report it rather than claim success.
            {
              index: candidate.index,
              id: candidate.id,
              status: 'rejected',
              errors: [
                {
                  questionId: null,
                  code: 'refused_by_database',
                  message: 'The submission could not be stored; please send it again',
                },
              ],
            };
      }
    }

    // 5. Repeats within the batch share the outcome of their first copy.
    for (const candidate of candidates) {
      const outcome = results[candidate.index];
      for (const index of candidate.repeats) {
        results[index] =
          outcome.status === 'rejected'
            ? { ...outcome, index }
            : { index, id: candidate.id, status: 'duplicate' };
      }
    }

    const summary = { created: 0, duplicate: 0, rejected: 0 };
    for (const result of results) {
      summary[result.status] += 1;
    }
    return { results, summary };
  }

  private async storedRows(ids: string[]): Promise<Map<string, StoredRow>> {
    if (ids.length === 0) {
      return new Map();
    }
    const rows = await this.prisma.submission.findMany({
      where: { id: { in: ids } },
      select: { id: true, enumeratorId: true, formVersionId: true, answersJson: true, collectedAt: true },
    });
    return new Map(rows.map((row) => [row.id, row]));
  }

  /** Inserts the candidates and returns the ids that were actually inserted. */
  private async insert(
    enumeratorId: string,
    candidates: Candidate[],
    reject: (index: number, id: string, errors: SyncItemError[]) => void,
  ): Promise<Set<string>> {
    if (candidates.length === 0) {
      return new Set();
    }
    const row = (c: Candidate) => ({
      id: c.id,
      formVersionId: c.formVersionId,
      enumeratorId,
      answersJson: c.answers,
      collectedAt: c.collectedAt,
    });

    try {
      const rows = await this.prisma.submission.createManyAndReturn({
        data: candidates.map(row),
        skipDuplicates: true,
        select: { id: true },
      });
      return new Set(rows.map((r) => r.id));
    } catch (error) {
      // Any error other than a database rule (e.g. a lost connection) fails the
      // request with a 5xx, and the phone retries the batch: safe, as nothing is
      // stored twice. A rule refusing one row must not sink the others, so then
      // the items are inserted one by one.
      if (!databaseRuleMessage(error)) {
        throw error;
      }
    }

    const inserted = new Set<string>();
    for (const candidate of candidates) {
      try {
        const { count } = await this.prisma.submission.createMany({
          data: [row(candidate)],
          skipDuplicates: true,
        });
        if (count === 1) {
          inserted.add(candidate.id);
        }
      } catch (error) {
        const rule = databaseRuleMessage(error);
        if (!rule) {
          throw error;
        }
        reject(candidate.index, candidate.id, [
          { questionId: null, code: 'refused_by_database', message: `The database refused it: ${rule}` },
        ]);
      }
    }
    return inserted;
  }
}

/** A stored submission with the same id: is this upload a retry, or a conflict? */
function compareWithStored(
  candidate: Candidate,
  row: StoredRow,
  enumeratorId: string,
): SyncSubmissionResult {
  const { index, id } = candidate;
  if (row.enumeratorId !== enumeratorId) {
    return {
      index,
      id,
      status: 'rejected',
      errors: [idConflict('is already used by a submission from another enumerator')],
    };
  }
  if (!sameContent(candidate, { ...row, answers: row.answersJson })) {
    return {
      index,
      id,
      status: 'rejected',
      errors: [
        idConflict(
          'is already stored with different content. Stored submissions never change; ' +
            'if this is a different interview, give it a new id',
        ),
      ],
    };
  }
  return { index, id, status: 'duplicate' };
}

function idConflict(problem: string): SyncItemError {
  return { questionId: null, code: 'id_conflict', message: `This submission id ${problem}` };
}

function sameContent(
  a: { formVersionId: string; collectedAt: Date; answers: unknown },
  b: { formVersionId: string; collectedAt: Date; answers: unknown },
): boolean {
  return (
    a.formVersionId === b.formVersionId &&
    a.collectedAt.getTime() === b.collectedAt.getTime() &&
    canonicalJson(a.answers) === canonicalJson(b.answers)
  );
}

/** JSON with object keys sorted, so key order does not matter (Postgres jsonb reorders keys). */
function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)))
      : v,
  );
}

/** The id of a malformed item, if it has a usable one, for its result. */
function rawId(raw: unknown): string | null {
  const id = (raw as { id?: unknown } | null)?.id;
  return typeof id === 'string' && id.length <= 64 ? id : null;
}
