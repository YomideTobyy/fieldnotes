import type { PrismaClient } from '@fieldnotes/db';
import {
  CSV_EXPORT_JOB,
  EXPIRE_EXPORTS_JOB,
  PING_JOB,
  QUEUES,
  THEME_ANALYSIS_JOB,
  type QueueName,
} from '@fieldnotes/shared';
import type { ThemeModel } from '../ai/theme-model.js';
import type { QueueHandlers } from '../job-handler.js';
import { csvExportJob } from './csv-export.js';
import { expireExportsJob } from './expire-exports.js';
import { pingJob } from './ping.js';
import { themeAnalysisJob } from './theme-analysis.js';

/** What the jobs need from the outside world (tests pass their own). */
export interface JobDeps {
  db: PrismaClient;
  exportsDir: string;
  retentionDays: number;
  /** The AI step of theme analysis. */
  themeModel: ThemeModel;
}

/** Every queue the worker listens to, and the jobs it knows on each. */
export function buildHandlers(deps: JobDeps): Record<QueueName, QueueHandlers> {
  return {
    [QUEUES.system]: {
      [PING_JOB]: pingJob,
      [EXPIRE_EXPORTS_JOB]: expireExportsJob(deps),
    },
    [QUEUES.exports]: {
      [CSV_EXPORT_JOB]: csvExportJob(deps),
    },
    [QUEUES.analysis]: {
      [THEME_ANALYSIS_JOB]: themeAnalysisJob(deps),
    },
  };
}
