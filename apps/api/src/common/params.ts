import { z } from 'zod';
import { ZodValidationPipe } from './zod-validation.pipe.js';

/** :id style parameters. A malformed id gets a clear 400 instead of a database error. */
export const uuidParam = new ZodValidationPipe(z.uuid({ error: 'Must be a UUID' }));

/** :version parameters: "1", "2", ... (no "01", "1.0", "1e3" or "-1"). */
export const versionParam = new ZodValidationPipe(
  z
    .string()
    .regex(/^[1-9][0-9]{0,8}$/, 'Must be a version number: 1, 2, 3, ...')
    .transform(Number),
);
