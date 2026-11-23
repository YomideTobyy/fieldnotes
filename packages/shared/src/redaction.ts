import type { Question } from './form-definition.js';

// Removing personal details from free-text answers before they leave our
// server (Phase 3c: they are sent to an AI service for theme analysis).
//
// This is a best-effort filter, not a guarantee. It removes what can be
// recognised: email addresses, web links, phone and ID numbers (any run of 7
// or more digits), and names we know - the users' names and each respondent's
// own answers to personal questions (e.g. "Respondent name"). A name that
// appears nowhere else in the data (e.g. "my neighbour Sipho") cannot be
// recognised by these rules.

export type RedactionKind = 'email' | 'url' | 'phone' | 'idNumber' | 'name';
export type RedactionCounts = Record<RedactionKind, number>;

export const PLACEHOLDERS: Record<RedactionKind, string> = {
  email: '[EMAIL]',
  url: '[LINK]',
  phone: '[PHONE]',
  idNumber: '[ID NUMBER]',
  name: '[NAME]',
};

export function emptyRedactionCounts(): RedactionCounts {
  return { email: 0, url: 0, phone: 0, idNumber: 0, name: 0 };
}

/** Labels that mark a question as personal even without `personal: true`. */
const PERSONAL_LABEL =
  /\b(names?|surnames?|first\s*name|last\s*name|full\s*name|phone|cell(phone)?|mobile|telephone|tel|whats\s*app|e-?mail|address|id\s*(number|no)|identity|passport)\b/i;

/** Whether answers to this question identify a person. */
export function isPersonalQuestion(question: Question): boolean {
  return question.personal === true || PERSONAL_LABEL.test(question.label);
}

// A web link, without a final "." "," ")" etc. (the end of the sentence, not the link).
const URL_PATTERN = /\b(?:https?:\/\/|www\.)[^\s<>"]*[^\s<>".,;:!?)\]]/gi;
const EMAIL_PATTERN = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.\p{L}{2,}/giu;
// A run of digits, possibly with spaces, dots, dashes, brackets or a leading
// "+", as phone numbers are written: +27 82 123 4567, (021) 555-1234, ...
const NUMBER_RUN = /\+?\(?\d[\d\s().\-]*\d/g;
const LETTER_OR_DIGIT = '[\\p{L}\\p{N}]';

/**
 * Builds a redactor for a set of known names. Full names are matched in any
 * letter case; their parts ("Thandiwe", "Mokoena") only as written with a
 * capital letter, so a name like "Hope" doesn't wipe out the word "hope".
 */
export function createRedactor(knownNames: Iterable<string>) {
  const full = new Set<string>();
  const parts = new Set<string>();
  for (const raw of knownNames) {
    const name = raw.replace(/\s+/g, ' ').trim();
    if (name.length < 3) continue; // "Al", "Bo": would match too much
    full.add(name);
    for (const part of name.split(/[\s,]+/)) {
      if (part.length >= 3 && /^\p{Lu}/u.test(part)) parts.add(part);
    }
  }
  // Longest first, so "Thandiwe Mokoena" is replaced before "Thandiwe".
  const byLength = (a: string, b: string) => b.length - a.length;
  const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const wholeWord = (alternatives: string[], flags: string) =>
    alternatives.length === 0
      ? null
      : new RegExp(
          `(?<!${LETTER_OR_DIGIT})(?:${alternatives.map(escape).join('|')})(?!${LETTER_OR_DIGIT})`,
          flags,
        );
  const fullPattern = wholeWord([...full].sort(byLength), 'giu');
  const partPattern = wholeWord([...parts].sort(byLength), 'gu');

  /** The text with personal details replaced by placeholders, and how many of each. */
  return function redact(text: string, counts: RedactionCounts = emptyRedactionCounts()) {
    const replace = (pattern: RegExp | null, kind: RedactionKind) => (input: string) =>
      pattern
        ? input.replace(pattern, () => {
            counts[kind] += 1;
            return PLACEHOLDERS[kind];
          })
        : input;

    let out = replace(URL_PATTERN, 'url')(text);
    out = replace(EMAIL_PATTERN, 'email')(out);
    out = out.replace(NUMBER_RUN, (match) => {
      const digits = match.replace(/\D/g, '');
      if (digits.length < 7) return match; // ages, years, prices, counts
      // 13 digits written without spaces: the shape of a South African ID number.
      const kind: RedactionKind = /^\d{13}$/.test(match) ? 'idNumber' : 'phone';
      counts[kind] += 1;
      return PLACEHOLDERS[kind];
    });
    out = replace(fullPattern, 'name')(out);
    out = replace(partPattern, 'name')(out);
    return { text: out, counts };
  };
}
