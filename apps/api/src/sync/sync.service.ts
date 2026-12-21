import { Injectable } from '@nestjs/common';
import {
  EARLIEST_TIMESTAMP_MS,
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
import { Prisma } from '@fieldnotes/db';
import { PrismaService } from '../prisma/prisma.service.js';

/** A submission that passed every check and may be stored. */
interface Candidate {
  index: number;
  id: string;
  formVersionId: string;
  participantId: string | null;
  answers: Prisma.InputJsonObject;
  collectedAt: Date;
}

interface StoredRow {
  enumeratorId: string;
  formVersionId: string;
  participantId: string | null;
  answersJson: unknown;
  collectedAt: Date;
}

@Injectable()
export class SyncService {
  constructor(private readonly prisma: PrismaService) {}

  // -------------------------------------------------------------------------
  // GET /sync/forms
  // -------------------------------------------------------------------------

  /**
   * Published versions of the forms of every project `userId` belongs to,
   * since the previous sync, and the user's projects as they are now.
   */
  async publishedVersionsSince(userId: string, since: string | undefined): Promise<SyncFormsResponse> {
    // Read the clock BEFORE querying. A version published later gets a later
    // publishedAt, so the next sync (since = this serverTime) still finds it.
    // Same clock as publishedAt (the database's), so server clocks cannot skew it.
    const [{ now }] = await this.prisma.$queryRaw<{ now: Date }[]>`
      SELECT clock_timestamp() AS now`;

    // Reach back SYNC_OVERLAP_MS before `since`: covers a version that was
    // stamped just before the previous sync but committed just after it, and
    // versions with exactly the same timestamp. The phone stores versions by id,
    // so receiving one twice is harmless; missing one would not be.
    const from = since
      ? new Date(Math.max(Date.parse(since) - SYNC_OVERLAP_MS, EARLIEST_TIMESTAMP_MS))
      : undefined;

    // Only the user's own projects: the membership decides what is sent.
    const memberships = await this.prisma.projectMember.findMany({
      where: { userId },
      include: { project: { select: { name: true } } },
      orderBy: [{ project: { name: 'asc' } }, { projectId: 'asc' }],
    });
    // A project joined since the last sync gets all its versions: the ones
    // published before were never sent to this phone. The others only what's new.
    const joinedSince = (m: { createdAt: Date }) => !from || m.createdAt >= from;
    const freshProjects = memberships.filter(joinedSince).map((m) => m.projectId);
    const knownProjects = memberships.filter((m) => !joinedSince(m)).map((m) => m.projectId);
    const scopes: Prisma.FormVersionWhereInput[] = [];
    if (freshProjects.length > 0) {
      scopes.push({ form: { projectId: { in: freshProjects } } });
    }
    if (knownProjects.length > 0 && from) {
      scopes.push({ form: { projectId: { in: knownProjects } }, publishedAt: { gte: from } });
    }

    const versions =
      scopes.length === 0
        ? []
        : await this.prisma.formVersion.findMany({
            where: { publishedAt: { not: null }, OR: scopes },
            orderBy: [{ publishedAt: 'asc' }, { id: 'asc' }],
            include: { form: { select: { title: true, projectId: true, kind: true } } },
          });

    return {
      serverTime: new Date(now).toISOString(),
      projects: await Promise.all(
        memberships.map(async (m) => ({
          id: m.projectId,
          name: m.project.name,
          role: m.role,
          participantPrefix: m.participantPrefix,
          lastParticipantNumber: m.participantPrefix ? await this.lastParticipantNumber(m.projectId, m.participantPrefix) : 0,
        })),
      ),
      versions: versions.map((v) => ({
        id: v.id,
        formId: v.formId,
        projectId: v.form.projectId,
        kind: v.form.kind,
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

    // 1. Is each item well-formed? (Ids come out lower-case.)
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

    // 2. Does its form version exist in one of the enumerator's projects, is
    //    it published, do the answers fit it? A version of a project they
    //    don't belong to is treated exactly like one that doesn't exist.
    const versionIds = [...new Set(parsed.map((p) => p.item.formVersionId))];
    const memberships = await this.prisma.projectMember.findMany({
      where: { userId: enumeratorId },
      select: { projectId: true, role: true },
    });
    const projectIds = memberships.map((m) => m.projectId);
    const leads = new Set(memberships.filter((m) => m.role === 'OWNER').map((m) => m.projectId));
    const versions = new Map(
      (
        await this.prisma.formVersion.findMany({
          where: { id: { in: versionIds }, form: { projectId: { in: projectIds } } },
          select: { id: true, publishedAt: true, schemaJson: true, form: { select: { projectId: true, kind: true } } },
        })
      ).map((v) => [v.id, v]),
    );
    // Participants named by the items (Phase 6), from the enumerator's projects only.
    const participantIds = [...new Set(parsed.flatMap((p) => (p.item.participantId ? [p.item.participantId] : [])))];
    const participants = new Map(
      (
        await this.prisma.participant.findMany({
          where: { id: { in: participantIds }, projectId: { in: projectIds } },
          select: { id: true, projectId: true, createdById: true },
        })
      ).map((p) => [p.id, p]),
    );

    // Erased for good by a research lead (Phase 11b): never stored again, and
    // the phone is told to drop its copy. Checked only once the survey's form
    // is known to be in one of the user's projects; erased in another project,
    // it is just an id in use, the answer any stored id gets. Only the id is
    // known: no content.
    const erased = new Map(
      (
        await this.prisma.erasedItem.findMany({
          where: { kind: 'SURVEY', itemId: { in: parsed.map((p) => p.item.id) } },
          select: { itemId: true, projectId: true },
        })
      ).map((e) => [e.itemId, e.projectId]),
    );

    // Valid items, grouped by id (in batch order), so repeats of one id are handled together.
    const byId = new Map<string, Candidate[]>();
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
      if (version.form.kind !== 'SURVEY') {
        reject(index, item.id, [
          {
            questionId: null,
            code: 'not_a_survey',
            message: 'This form is an interview guide: it is answered in a recorded interview, not as a survey',
          },
        ]);
        continue;
      }
      if (erased.has(item.id)) {
        // Erased in another project: just an id in use (as a stored one would be).
        reject(index, item.id, [erased.get(item.id) === version.form.projectId ? { questionId: null, code: 'erased', message: ERASED } : idConflict(ID_TAKEN)]);
        continue;
      }
      if (item.participantId) {
        // A participant of the same project, that this person may use: their
        // own, or any in a project they lead. Anything else looks unknown.
        const participant = participants.get(item.participantId);
        const usable =
          participant &&
          participant.projectId === version.form.projectId &&
          (participant.createdById === enumeratorId || leads.has(participant.projectId));
        if (!usable) {
          reject(index, item.id, [
            { questionId: null, code: 'unknown_participant', message: `Participant ${item.participantId} is not one you can use` },
          ]);
          continue;
        }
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
        participantId: item.participantId ?? null,
        // validateAnswers only accepts a plain object of JSON values.
        answers: item.answers as Prisma.InputJsonObject,
        // Converted once, here: stored and compared at the same (millisecond) precision.
        collectedAt: new Date(item.collectedAt),
      };
      byId.set(item.id, [...(byId.get(item.id) ?? []), candidate]);
    }

    // 3. Ids already stored: every copy is compared with what is stored.
    //    New ids: the first copy will be stored; later copies must match it.
    const stored = await this.storedRows([...byId.keys()]);
    const toInsert: Candidate[] = [];
    const repeatsOf = new Map<Candidate, Candidate[]>();
    for (const [id, copies] of byId) {
      const row = stored.get(id);
      if (row) {
        for (const copy of copies) {
          results[copy.index] = compareWithStored(copy, row, enumeratorId);
        }
        continue;
      }
      const [first, ...rest] = copies;
      toInsert.push(first);
      repeatsOf.set(first, []);
      for (const copy of rest) {
        if (sameContent(first, copy)) {
          repeatsOf.get(first)!.push(copy);
        } else {
          reject(copy.index, id, [idConflict('appears earlier in this batch with different content')]);
        }
      }
    }

    // 4. Insert. skipDuplicates (ON CONFLICT DO NOTHING) makes a concurrent upload
    //    of the same id harmless: we then compare with what that upload stored.
    const inserted = await this.insert(enumeratorId, toInsert, reject);
    const storedMeanwhile = await this.storedRows(
      toInsert.filter((c) => !inserted.has(c.id) && !results[c.index]).map((c) => c.id),
    );
    for (const candidate of toInsert) {
      if (results[candidate.index]) {
        continue; // refused by a database rule in insert()
      }
      if (inserted.has(candidate.id)) {
        results[candidate.index] = { index: candidate.index, id: candidate.id, status: 'created' };
        continue;
      }
      const row = storedMeanwhile.get(candidate.id);
      if (!row) {
        // Neither inserted nor stored: should be impossible. Fail the request
        // (5xx) so the phone retries, rather than claim a result we cannot back.
        throw new Error(`Submission ${candidate.id} was neither inserted nor found`);
      }
      results[candidate.index] = compareWithStored(candidate, row, enumeratorId);
    }

    // 5. Identical repeats within the batch share the first copy's outcome.
    for (const [first, repeats] of repeatsOf) {
      const outcome = results[first.index];
      for (const repeat of repeats) {
        results[repeat.index] =
          outcome.status === 'rejected'
            ? { ...outcome, index: repeat.index }
            : { index: repeat.index, id: repeat.id, status: 'duplicate' };
      }
    }

    const summary = { created: 0, duplicate: 0, rejected: 0 };
    for (const result of results) {
      summary[result.status] += 1;
    }
    return { results, summary };
  }

  /** The highest number used with `prefix` in the project's participant codes (0: none). */
  async lastParticipantNumber(projectId: string, prefix: string): Promise<number> {
    const [row] = await this.prisma.$queryRaw<{ last: number | null }[]>`
      SELECT MAX(CAST(split_part("code", '-', 2) AS integer)) AS "last"
      FROM "Participant"
      WHERE "projectId" = ${projectId}::uuid AND split_part("code", '-', 1) = ${prefix}`;
    return row?.last ?? 0;
  }

  private async storedRows(ids: string[]): Promise<Map<string, StoredRow>> {
    if (ids.length === 0) {
      return new Map();
    }
    // voided-ok: a retry of a voided survey is still the same survey ("duplicate").
    const rows = await this.prisma.submission.findMany({
      where: { id: { in: ids } },
      select: { id: true, enumeratorId: true, formVersionId: true, participantId: true, answersJson: true, collectedAt: true },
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
      participantId: c.participantId,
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
      // The same answer as for different content: it says only that the id is
      // taken, never by whom (the other submission may be in another project).
      errors: [idConflict(ID_TAKEN)],
    };
  }
  if (!sameContent(candidate, { ...row, answers: row.answersJson })) {
    return {
      index,
      id,
      status: 'rejected',
      errors: [
        idConflict(ID_TAKEN),
      ],
    };
  }
  return { index, id, status: 'duplicate' };
}

/** The answer for a survey or interview a research lead erased. */
export const ERASED = 'A research lead erased this for good on the server. It is removed from this phone too.';

const ID_TAKEN =
  'is already in use. Stored submissions never change; if this is a different interview, give it a new id';

function idConflict(problem: string): SyncItemError {
  return { questionId: null, code: 'id_conflict', message: `This submission id ${problem}` };
}

function sameContent(
  a: { formVersionId: string; participantId: string | null; collectedAt: Date; answers: unknown },
  b: { formVersionId: string; participantId: string | null; collectedAt: Date; answers: unknown },
): boolean {
  return (
    a.formVersionId === b.formVersionId &&
    a.participantId === b.participantId &&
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
  return typeof id === 'string' && id.length <= 64 ? id.toLowerCase() : null;
}
