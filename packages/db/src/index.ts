// The database package: the Prisma schema, its migrations and the generated
// client, shared by the API and the worker so both see the same tables.
import { PrismaPg } from '@prisma/adapter-pg';
import type { PrismaClientOptions } from './generated/prisma/internal/prismaNamespace.js';

export * from './generated/prisma/client.js';
export * from './ai-switches.js';
export * from './analysis-input.js';
export * from './theme-input.js';
export * from './exports.js';
export * from './removal.js';

/**
 * Options for `new PrismaClient(...)`. Prisma 7 talks to Postgres through a
 * driver adapter (here node-postgres).
 */
export function prismaClientOptions(databaseUrl: string): PrismaClientOptions {
  return {
    adapter: new PrismaPg({
      connectionString: databaseUrl,
      // Every session in UTC. The adapter drops time-zone offsets when sending
      // and reading timestamps, so a server set to a local zone would shift
      // every time by hours (and across a daylight-saving change, ambiguously).
      options: '-c TimeZone=UTC',
    }),
  };
}

/** host:port/database from a connection URL, never the password (safe to log). */
export function databaseTarget(databaseUrl: string): string {
  const { hostname, port, pathname } = new URL(databaseUrl);
  return `${hostname}:${port || 5432}${pathname}`;
}
