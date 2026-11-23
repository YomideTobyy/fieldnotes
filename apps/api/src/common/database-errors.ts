import { ConflictException, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@fieldnotes/db';

// Postgres error codes raised by our hand-written rules (see prisma/migrations).
const RULE_CODES = new Set([
  'P0001', // RAISE EXCEPTION in a trigger: published versions frozen, ...
  '23514', // CHECK constraint: e.g. a published version must have questions
]);

// Unique indexes that encode a business rule (not just "this value is taken").
const RULE_INDEXES: Record<string, string> = {
  FormVersion_one_draft_per_form: 'a form can only have one draft version at a time',
};

interface DriverErrorCause {
  code?: string;
  originalCode?: string;
  message?: string;
  originalMessage?: string;
  constraint?: { index?: string };
}

/**
 * If `error` is one of our database rules refusing a change, returns the rule's
 * message (never Postgres's "detail" field, which would echo the whole row).
 * Returns null for any other error.
 */
export function databaseRuleMessage(error: unknown): string | null {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) {
    return null;
  }
  const cause = (error.meta as { driverAdapterError?: { cause?: DriverErrorCause } } | undefined)
    ?.driverAdapterError?.cause;
  const pgCode = cause?.originalCode ?? cause?.code;

  if (pgCode && RULE_CODES.has(pgCode)) {
    return cause?.originalMessage ?? cause?.message ?? 'rule violated';
  }
  const index = cause?.constraint?.index;
  if (pgCode === '23505' && index && Object.hasOwn(RULE_INDEXES, index)) {
    return RULE_INDEXES[index];
  }
  return null;
}

/** True if `error` is a unique-index violation of the index named `index`. */
export function isUniqueViolation(error: unknown, index: string): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) {
    return false;
  }
  const cause = (error.meta as { driverAdapterError?: { cause?: DriverErrorCause } } | undefined)
    ?.driverAdapterError?.cause;
  return (cause?.originalCode ?? cause?.code) === '23505' && cause?.constraint?.index === index;
}

/**
 * Turns database errors the client should understand into clear HTTP errors,
 * and rethrows everything else unchanged:
 *
 * - one of our database rules refused the change -> 409 with the rule's message
 *   (the API checks these rules itself first, so this only fires if something
 *   slipped past those checks; the database still has the last word)
 * - a transaction could not start or finish in time (P2028), e.g. many
 *   requests queueing for the same form -> 503 "try again"
 */
export function rethrowDatabaseRule(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2028') {
    throw new ServiceUnavailableException(
      'The server is busy with other changes to the same data. Please try again.',
    );
  }
  const rule = databaseRuleMessage(error);
  if (rule) {
    throw new ConflictException(`The database refused this change: ${rule}`);
  }
  throw error;
}
