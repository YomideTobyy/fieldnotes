import { Readable } from 'node:stream';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  csvFilename,
  type ListSubmissionsQuery,
  type SubmissionPage,
  type SubmissionView,
} from '@fieldnotes/shared';
import { z } from 'zod';
import { csvExportLines, loadExportForm, notVoided, Prisma } from '@fieldnotes/db';
import type { Membership } from '../auth/authenticated-request.js';
import { PrismaService } from '../prisma/prisma.service.js';

// Everything a SubmissionView needs, and nothing else (no user passwordHash).
const viewSelect = {
  id: true,
  formVersionId: true,
  enumeratorId: true,
  answersJson: true,
  collectedAt: true,
  receivedAt: true,
  enumerator: { select: { name: true } },
  formVersion: { select: { version: true, formId: true, form: { select: { title: true } } } },
  participant: { select: { id: true, code: true } },
} satisfies Prisma.SubmissionSelect;

type ViewRow = Prisma.SubmissionGetPayload<{ select: typeof viewSelect }>;

/**
 * What `membership` may see: the project's submissions, and for a field
 * worker only their own. Every query below starts from this.
 */
function visibleTo(membership: Membership): Prisma.SubmissionWhereInput {
  return {
    ...notVoided,
    formVersion: { form: { projectId: membership.projectId } },
    ...(membership.role === 'COLLECTOR' ? { enumeratorId: membership.userId } : {}),
  };
}

@Injectable()
export class SubmissionsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Newest first, by collectedAt then id. Keyset ("cursor") pagination: each
   * page continues strictly after the last row of the previous one, so rows
   * arriving meanwhile never shift or repeat pages.
   */
  async list(membership: Membership, query: ListSubmissionsQuery): Promise<SubmissionPage> {
    const after = query.cursor ? decodeCursor(query.cursor) : null;

    const where: Prisma.SubmissionWhereInput = {
      formVersionId: query.formVersionId,
      enumeratorId: query.enumeratorId,
      formVersion: query.formId ? { formId: query.formId } : undefined,
      AND: [
        // The filters above narrow; this limits (it can't be widened by them).
        visibleTo(membership),
        {
          collectedAt: {
            gte: query.collectedFrom ? new Date(query.collectedFrom) : undefined,
            lte: query.collectedTo ? new Date(query.collectedTo) : undefined,
          },
        },
        after
          ? {
              OR: [
                { collectedAt: { lt: after.collectedAt } },
                { collectedAt: after.collectedAt, id: { lt: after.id } },
              ],
            }
          : {},
      ],
    };

    // One extra row tells us whether another page exists.
    const rows = await this.prisma.submission.findMany({
      where: { AND: [where, notVoided] },
      orderBy: [{ collectedAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
      select: viewSelect,
    });
    const page = rows.slice(0, query.limit);
    const last = page.at(-1);
    return {
      items: page.map(toView),
      nextCursor: rows.length > query.limit && last ? encodeCursor(last) : null,
    };
  }

  async findOne(membership: Membership, id: string): Promise<SubmissionView> {
    const row = await this.prisma.submission.findFirst({ where: { id, ...visibleTo(membership) }, select: viewSelect });
    if (!row) {
      throw new NotFoundException(`Submission ${id} not found.`);
    }
    return toView(row);
  }

  /**
   * A CSV of every submission of a form, oldest first: fixed columns, then one
   * column per question of the latest published version. Streamed in batches,
   * so a large export never sits in memory. Checks run before streaming starts,
   * so errors still get a proper status code. (Same file as an export job.)
   */
  async exportCsv(projectId: string, formId: string): Promise<{ filename: string; stream: Readable }> {
    // Only a form of this project (one of another project is "not found").
    const inProject = await this.prisma.form.findFirst({ where: { id: formId, projectId }, select: { id: true } });
    const form = inProject ? await loadExportForm(this.prisma, formId) : ({ status: 'not_found' } as const);
    if (form.status === 'not_found') {
      throw new NotFoundException(`Form ${formId} not found.`);
    }
    if (form.status === 'not_published') {
      throw new ConflictException('This form has no published version yet, so it has no submissions.');
    }
    return {
      filename: csvFilename(form.title),
      stream: Readable.from(csvExportLines(this.prisma, formId, form.questions)),
    };
  }
}

function toView(row: ViewRow): SubmissionView {
  return {
    id: row.id,
    formId: row.formVersion.formId,
    formTitle: row.formVersion.form.title,
    formVersionId: row.formVersionId,
    version: row.formVersion.version,
    enumeratorId: row.enumeratorId,
    enumeratorName: row.enumerator.name,
    answers: row.answersJson as Record<string, unknown>,
    collectedAt: row.collectedAt.toISOString(),
    receivedAt: row.receivedAt.toISOString(),
    participant: row.participant,
  };
}

// The cursor is the last row's (collectedAt, id), base64url-encoded. Clients
// treat it as opaque, so its format can change without breaking them.
const cursorSchema = z.tuple([z.iso.datetime(), z.uuid()]);

function encodeCursor(row: { collectedAt: Date; id: string }): string {
  return Buffer.from(JSON.stringify([row.collectedAt.toISOString(), row.id])).toString('base64url');
}

function decodeCursor(cursor: string): { collectedAt: Date; id: string } {
  try {
    const [collectedAt, id] = cursorSchema.parse(
      JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')),
    );
    return { collectedAt: new Date(collectedAt), id };
  } catch {
    throw new BadRequestException({
      statusCode: 400,
      error: 'Bad Request',
      message: 'Validation failed',
      issues: [{ path: 'cursor', message: 'Invalid cursor: pass back nextCursor unchanged' }],
    });
  }
}
