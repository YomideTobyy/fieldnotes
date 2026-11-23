import { inject } from 'vitest';
import { loadDotEnv } from '../src/env.js';

// Reads REDIS_URL (and the rest) from the repository's .env; CI sets them directly.
loadDotEnv();
// Every test talks to the throwaway database global-setup.ts prepared.
process.env.DATABASE_URL = inject('workerDatabaseUrl');
