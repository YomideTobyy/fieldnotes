import { PING_JOB, QUEUES, type QueueName } from '@fieldnotes/shared';
import type { QueueHandlers } from '../job-handler.js';
import { pingJob } from './ping.js';

/** Every queue the worker listens to, and the jobs it knows on each. */
export const handlers: Record<QueueName, QueueHandlers> = {
  [QUEUES.system]: {
    [PING_JOB]: pingJob,
  },
};
