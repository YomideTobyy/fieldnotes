import { Readable } from 'node:stream';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  FormDefinition,
  ListSubmissionsQuery,
  Question,
  SubmissionPage,
  SubmissionView,
} from '@fieldnotes/shared';
import { z } from 'zod';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { csvRow, UTF8_BOM } from './csv.js';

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
} satisfies Prisma.SubmissionSelect;

type ViewRow = Prisma.SubmissionGetPayload<{ select: typeof viewSelect }>;

/** Rows fetched per database round trip while streaming a CSV export. */
const EXPORT_BATCH = 500;

@Injectable()
export class SubmissionsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Newest first, by collectedAt then id. Keyset ("cursor") pagination: each
   * page continues strictly after the last row of the previous one, so rows
   * arriving meanwhile never shift or repeat pages.
   */
  async list(query: ListSubmissionsQuery): Promise<SubmissionPage> {
    const after = query.cursor ? decodeCursor(query.cursor) : null;

    const where: Prisma.SubmissionWhereInput = {
      formVersionId: query.formVersionId,
      enumeratorId: query.enumeratorId,
      formVersion: query.formId ? { formId: query.formId } : undefined,
      AND: [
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
      where,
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

  async findOne(id: string): Promise<SubmissionView> {
    const row = await this.prisma.submission.findUnique({ where: { id }, select: viewSelect });
    if (!row) {
      throw new NotFoundException(`Submission ${id} not found.`);
    }
    return toView(row);
  }

  /**
   * A CSV of every submission of a form, oldest first: fixed columns, then one
   * column per question of the latest published version. Streamed in batches,
   * so a large export never sits in memory. Checks run before streaming starts,
   * so errors still get a proper status code.
   */
  async exportCsv(formId: string): Promise<{ filename: string; stream: Readable }> {
    const form = await this.prisma.form.findUnique({
      where: { id: formId },
      select: {
        title: true,
        versions: {
          where: { publishedAt: { not: null } },
          orderBy: { version: 'desc' },
          take: 1,
          select: { version: true, schemaJson: true },
        },
      },
    });
    if (!form) {
      throw new NotFoundException(`Form ${formId} not found.`);
    }
    const latest = form.versions[0];
    if (!latest) {
      throw new ConflictException('This form has no published version yet, so it has no submissions.');
    }
    const questions = (latest.schemaJson as FormDefinition).questions;
    const prisma = this.prisma;

    async function* lines(): AsyncGenerator<string> {
      yield UTF8_BOM +
        csvRow([
          'submission_id',
          'version',
          'enumerator',
          'collected_at',
          'received_at',
          ...questions.map((q) => q.label),
        ]);

      let after: { collectedAt: Date; id: string } | null = null;
      for (;;) {
        const cursor: { collectedAt: Date; id: string } | null = after;
        const batch: ViewRow[] = await prisma.submission.findMany({
          where: {
            formVersion: { formId },
            ...(cursor && {
              OR: [
                { collectedAt: { gt: cursor.collectedAt } },
                { collectedAt: cursor.collectedAt, id: { gt: cursor.id } },
              ],
            }),
          },
          orderBy: [{ collectedAt: 'asc' }, { id: 'asc' }],
          take: EXPORT_BATCH,
          select: viewSelect,
        });
        for (const row of batch) {
          const answers = row.answersJson as Record<string, unknown>;
          yield csvRow([
            row.id,
            row.formVersion.version,
            row.enumerator.name,
            row.collectedAt.toISOString(),
            row.receivedAt.toISOString(),
            // Answers are keyed by question id, which is stable across versions.
            ...questions.map((q) =>
              Object.hasOwn(answers, q.id) ? formatAnswer(q, answers[q.id]) : '',
            ),
          ]);
        }
        if (batch.length < EXPORT_BATCH) {
          return;
        }
        const last = batch[batch.length - 1];
        after = { collectedAt: last.collectedAt, id: last.id };
      }
    }

    return { filename: csvFilename(form.title), stream: Readable.from(lines()) };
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
  };
}

/** How an answer appears in the CSV: choices as their labels, yes/no as words. */
function formatAnswer(question: Question, value: unknown): string | number {
  if (value === null || value === undefined) {
    return '';
  }
  switch (question.type) {
    case 'number':
      return typeof value === 'number' ? value : String(value);
    case 'yes_no':
      return value === true ? 'yes' : value === false ? 'no' : String(value);
    case 'single_choice':
      return choiceLabel(question.choices, value);
    case 'multiple_choice':
      return Array.isArray(value)
        ? value.map((v) => choiceLabel(question.choices, v)).join('; ')
        : String(value);
    default:
      return typeof value === 'string' ? value : JSON.stringify(value);
  }
}

/** The label in the latest version; the raw id if that version no longer has the choice. */
function choiceLabel(choices: { id: string; label: string }[], value: unknown): string {
  return choices.find((c) => c.id === value)?.label ?? String(value);
}

/** e.g. "Household survey" -> "household-survey-submissions.csv" (ASCII only, for every browser). */
function csvFilename(title: string): string {
  const slug = title
    .normalize('NFKD')
    .replace(/[^\x20-\x7e]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60);
  return `${slug || 'form'}-submissions.csv`;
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
