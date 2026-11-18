// Small text checks shared by the form schema and the answer validator.
// Internal to the package (not exported from index.ts).

/**
 * True when a string has nothing visible in it: only whitespace and invisible
 * "format" characters such as zero-width spaces (which String.trim keeps).
 */
export function isBlank(text: string): boolean {
  return text.replace(/[\s\p{Cf}]/gu, '') === '';
}

// Any character except NUL and surrogate halves, or a complete surrogate pair (e.g. an emoji).
const STORABLE = /^(?:[^\u0000\uD800-\uDFFF]|[\uD800-\uDBFF][\uDC00-\uDFFF])*$/;

/**
 * True when Postgres can store the string inside a JSONB column. It rejects the
 * NUL character and broken emoji halves (a "lone surrogate", e.g. from cutting
 * text in the middle of an emoji). Without this check such text would pass
 * validation and then make the database insert fail.
 */
export function isStorableText(text: string): boolean {
  return STORABLE.test(text);
}

/** Shortens user-supplied text for error messages, by characters (never splits an emoji). */
export function preview(text: string, maxChars = 40): string {
  const chars = Array.from(text);
  return chars.length <= maxChars ? text : `${chars.slice(0, maxChars).join('')}…`;
}
