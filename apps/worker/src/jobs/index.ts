import type { PrismaClient } from '@fieldnotes/db';
import {
  CSV_EXPORT_JOB,
  DELETE_FILES_JOB,
  EMAIL_CHANGE_JOB,
  EXPIRE_EXPORTS_JOB,
  PASSWORD_RESET_EMAIL_JOB,
  PING_JOB,
  QUEUES,
  TEST_EMAIL_JOB,
  THEME_ANALYSIS_JOB,
  type AiConfig,
  type QueueName,
} from '@fieldnotes/shared';
import type { ThemeModel } from '../ai/theme-model.js';
import type { Mailer } from '../email/mailer.js';
import type { QueueHandlers } from '../job-handler.js';
import { csvExportJob } from './csv-export.js';
import { deleteFilesJob } from './delete-files.js';
import { emailChangeJob, passwordResetEmailJob, testEmailJob } from './email.js';
import { expireExportsJob } from './expire-exports.js';
import { pingJob } from './ping.js';
import { themeAnalysisJob } from './theme-analysis.js';

/** What the jobs need from the outside world (tests pass their own). */
export interface JobDeps {
  db: PrismaClient;
  exportsDir: string;
  /** Interview recordings (shared with the API): erased interviews' files are deleted here. */
  recordingsDir?: string;
  retentionDays: number;
  /** The AI step of theme analysis. */
  themeModel: ThemeModel;
  /** The AI service behind it, for the AI switches (Phase 10). */
  ai: Pick<AiConfig, 'provider' | 'providerName' | 'keyConfigured'>;
  /** Email for password recovery (Phase 9); null/absent when not configured. */
  mailer?: Mailer | null;
  publicWebUrl?: string | null;
}

/** Every queue the worker listens to, and the jobs it knows on each. */
export function buildHandlers(deps: JobDeps): Record<QueueName, QueueHandlers> {
  const email = { db: deps.db, mailer: deps.mailer ?? null, publicWebUrl: deps.publicWebUrl ?? null };
  return {
    [QUEUES.system]: {
      [PING_JOB]: pingJob,
      [EXPIRE_EXPORTS_JOB]: expireExportsJob(deps),
      ...(deps.recordingsDir ? { [DELETE_FILES_JOB]: deleteFilesJob({ db: deps.db, recordingsDir: deps.recordingsDir }) } : {}),
    },
    [QUEUES.exports]: {
      [CSV_EXPORT_JOB]: csvExportJob(deps),
    },
    [QUEUES.analysis]: {
      [THEME_ANALYSIS_JOB]: themeAnalysisJob(deps),
    },
    [QUEUES.email]: {
      [PASSWORD_RESET_EMAIL_JOB]: passwordResetEmailJob(email),
      [TEST_EMAIL_JOB]: testEmailJob(email),
      [EMAIL_CHANGE_JOB]: emailChangeJob(email),
    },
  };
}
