import { resolve } from 'node:path';
import { config } from 'dotenv';
import { defineConfig } from 'prisma/config';

// Prisma 7 does not load .env files by itself. Ours lives at the repo root,
// two levels above this file.
config({ path: resolve(import.meta.dirname, '../../.env'), quiet: true });

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    // Not env('DATABASE_URL'): that throws for every command, so `prisma generate`
    // would fail on a fresh clone or in CI. Commands that need a database
    // (migrate, studio) still refuse to run without a URL.
    url: process.env.DATABASE_URL,
  },
});
