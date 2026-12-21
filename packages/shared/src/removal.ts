import { z } from 'zod';

// Phase 11b: voiding and erasing surveys and interviews.
//
// Void: a research lead hides a survey or interview (test data, a duplicate).
//   It is kept, out of every list, export and AI theme, and can be restored.
// Erase: a research lead deletes one for good (withdrawn consent, real junk):
//   its answers, notes, audio and transcript. Only a tombstone is left (its
//   id), so a phone that sends it again is told to drop its copy.

export const MAX_VOID_REASON = 200;

/** What was voided or erased. */
export const collectedKindSchema = z.enum(['SURVEY', 'INTERVIEW']);
export type CollectedKind = z.infer<typeof collectedKindSchema>;

/** Letters, digits, punctuation and spaces: no line breaks or other control characters. */
const plainLine = (value: string) => !/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(value);

/** POST .../void: why, in a few words ("test data", "sent twice"). */
export const voidInputSchema = z.strictObject({
  reason: z
    .string()
    .trim()
    .min(1, 'Say why, in a few words')
    .max(MAX_VOID_REASON, `At most ${MAX_VOID_REASON} characters`)
    .refine(plainLine, 'One line of plain text'),
});
export type VoidInput = z.infer<typeof voidInputSchema>;

/**
 * POST .../erase: the research lead types the participant's code (or, for a
 * survey without a participant, its reference: see surveyReference) and their
 * own password again.
 */
export const eraseInputSchema = z.strictObject({
  confirmCode: z.string().trim().min(1, 'Type the code shown').max(40),
  password: z.string().min(1, 'Type your password').max(1024),
});
export type EraseInput = z.infer<typeof eraseInputSchema>;

/** The short reference of a survey without a participant: the first 8 characters of its id, in capitals. */
export function surveyReference(id: string): string {
  return id.slice(0, 8).toUpperCase();
}

/** Whether what was typed matches the code to type (spaces around it and capitals don't matter). */
export function confirmCodeMatches(typed: string, expected: string): boolean {
  return typed.trim().toUpperCase() === expected.trim().toUpperCase();
}

/** A voided survey or interview, as research leads see it on the participant page. */
export const voidedItemSchema = z.strictObject({
  kind: collectedKindSchema,
  id: z.uuid(),
  /** The survey's or interview guide's title. */
  title: z.string(),
  /** When it was filled in or recorded. */
  collectedAt: z.iso.datetime(),
  voidedAt: z.iso.datetime(),
  voidedBy: z.strictObject({ id: z.uuid(), name: z.string() }),
  reason: z.string(),
});
export type VoidedItem = z.infer<typeof voidedItemSchema>;

/** The answer to void, restore and erase. */
export const removalResultSchema = z.strictObject({
  kind: collectedKindSchema,
  id: z.uuid(),
  action: z.enum(['VOIDED', 'RESTORED', 'ERASED']),
});
export type RemovalResult = z.infer<typeof removalResultSchema>;

/**
 * GET /sync/removed: ids the phone should forget, if it still holds them as
 * sent. Voided: this account's own surveys and interviews a research lead
 * voided. Erased: surveys and interviews erased in the account's projects.
 * (Only ids: nothing about what they held.)
 */
export const removedItemsSchema = z.strictObject({
  voided: z.array(z.uuid()),
  erased: z.array(z.uuid()),
});
export type RemovedItems = z.infer<typeof removedItemsSchema>;

/** Erased items older than this are no longer listed by GET /sync/removed (phones forget sent work after 30 days). */
export const REMOVED_LIST_DAYS = 90;
