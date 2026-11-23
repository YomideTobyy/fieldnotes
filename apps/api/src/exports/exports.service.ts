import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import {
  ConflictException,
  GoneException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { loadExportForm, type Prisma } from '@fieldnotes/db';
import { csvFilename, type ExportView, type ListExportsQuery } from '@fieldnotes/shared';
import { isUniqueViolation } from '../common/database-errors.js';
import type { Env } from '../config/env.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ExportsQueue } from './exports-queue.js';

const logger = new Logger('ExportsService');

const viewSelect = {
  id: true,
  formId: true,
  status: true,
  fileName: true,
  createdAt: true,
  startedAt: true,
  finishedAt: true,
  snapshotAt: true,
  attempts: true,
  rowCount: true,
  byteSize: true,
  error: true,
  expiresAt: true,
  form: { select: { title: true } },
  requestedBy: { select: { id: true, name: true } },
} satisfies Prisma.ExportSelect;

type ViewRow = Prisma.ExportGetPayload<{ select: typeof viewSelect }>;

@Injectable()
export class ExportsService {
  private readonly exportsDir: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly queue: ExportsQueue,
    config: ConfigService<Env, true>,
  ) {
    this.exportsDir = config.get('EXPORTS_DIR', { infer: true });
  }

  /**
   * Starts an export of a form's submissions, or returns the one already in
   * progress for that form (`created: false`), so asking twice never builds
   * the same file twice.
   */
  async request(formId: string, requestedById: string): Promise<{ created: boolean; view: ExportView }> {
    const form = await loadExportForm(this.prisma, formId);
    if (form.status === 'not_found') {
      throw new NotFoundException(`Form ${formId} not found.`);
    }
    if (form.status === 'not_published') {
      throw new ConflictException('This form has no published version yet, so it has no submissions.');
    }

    let row: ViewRow;
    try {
      row = await this.prisma.export.create({
        data: { formId, requestedById, fileName: csvFilename(form.title) },
        select: viewSelect,
      });
    } catch (error) {
      // The database allows one export in progress per form (a unique index),
      // which also settles two requests arriving at the same moment.
      if (!isUniqueViolation(error, 'Export_one_in_progress_per_form')) {
        throw error;
      }
      const inProgress = await this.prisma.export.findFirst({
        where: { formId, status: { in: ['QUEUED', 'RUNNING'] } },
        select: viewSelect,
      });
      if (!inProgress) {
        // It finished in between: the caller can simply ask again.
        throw new ConflictException('An export of this form just finished. Please request again.');
      }
      return { created: false, view: toView(inProgress) };
    }

    try {
      await this.queue.addCsvExport(row.id);
    } catch (error) {
      // The row exists but no worker will ever see it: record that, so the
      // form isn't blocked by an export stuck "in progress".
      logger.error(`Could not queue export ${row.id}: ${(error as Error).message}`);
      await this.prisma.export.update({
        where: { id: row.id },
        data: {
          status: 'FAILED',
          finishedAt: new Date(),
          error: 'Could not queue the export: the job queue is unavailable.',
        },
      });
      throw new ServiceUnavailableException(
        'The export could not be started because the job queue is unavailable. Please try again later.',
      );
    }
    return { created: true, view: toView(row) };
  }

  /** Newest first. */
  async list(query: ListExportsQuery): Promise<ExportView[]> {
    const rows = await this.prisma.export.findMany({
      where: { formId: query.formId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit,
      select: viewSelect,
    });
    return rows.map(toView);
  }

  async findOne(id: string): Promise<ExportView> {
    const row = await this.prisma.export.findUnique({ where: { id }, select: viewSelect });
    if (!row) {
      throw new NotFoundException(`Export ${id} not found.`);
    }
    return toView(row);
  }

  /** The finished file's path, or a clear error saying why there is none. */
  async fileFor(id: string): Promise<{ path: string; view: ExportView }> {
    const view = await this.findOne(id);
    switch (view.status) {
      case 'QUEUED':
      case 'RUNNING':
        throw new ConflictException(`This export is not ready yet (status ${view.status}). Try again shortly.`);
      case 'FAILED':
        throw new ConflictException(`This export failed: ${view.error ?? 'unknown error'}. Request a new one.`);
      case 'EXPIRED':
        throw new GoneException('This export has expired and its file was deleted. Request a new one.');
    }
    if (new Date(view.expiresAt!) <= new Date()) {
      throw new GoneException('This export has expired. Request a new one.');
    }
    // Named by the export's id (a UUID checked by the route), never by user input.
    const path = join(this.exportsDir, `${view.id}.csv`);
    try {
      await stat(path);
    } catch {
      throw new GoneException('The file for this export is missing. Request a new one.');
    }
    return { path, view };
  }
}

function toView(row: ViewRow): ExportView {
  const iso = (date: Date | null) => date?.toISOString() ?? null;
  return {
    id: row.id,
    formId: row.formId,
    formTitle: row.form.title,
    status: row.status,
    requestedBy: row.requestedBy,
    createdAt: row.createdAt.toISOString(),
    startedAt: iso(row.startedAt),
    finishedAt: iso(row.finishedAt),
    snapshotAt: iso(row.snapshotAt),
    attempts: row.attempts,
    rowCount: row.rowCount,
    byteSize: row.byteSize,
    fileName: row.fileName,
    error: row.error,
    expiresAt: iso(row.expiresAt),
  };
}
