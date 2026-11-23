import type { PrismaClient } from '@fieldnotes/db';
import {
  CSV_EXPORT_JOB,
  EXPIRE_EXPORTS_JOB,
  PING_JOB,
  QUEUES,
  type QueueName,
} from '@fieldnotes/shared';
import type { QueueHandlers } from '../job-handler.js';
import { csvExportJob } from './csv-export.js';
import { expireExportsJob } from './expire-exports.js';
import { pingJob } from './ping.js';

/** What the jobs need from the outside world (tests pass their own). */
export interface JobDeps {
  db: PrismaClient;
  exportsDir: string;
  retentionDays: number;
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
  };
}
