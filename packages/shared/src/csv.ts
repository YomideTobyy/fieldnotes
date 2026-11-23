// Minimal, safe CSV writing (RFC 4180 quoting + formula-injection protection).
import type { Question } from './form-definition.js';

// Characters that make a spreadsheet treat a cell as a formula, so text like
// "=HYPERLINK(...)" typed into a survey answer could run when an admin opens
// the export. OWASP lists the four classic ones, tab, carriage return and line
// feed, and their full-width forms (which some locales, e.g. Japanese,
// interpret as formulas too).
const TRIGGER = '=+\\-@\\uFF1D\\uFF0B\\uFF0D\\uFF20';
const FORMULA_START = new RegExp(`^[${TRIGGER}\\t\\r\\n]`);

// Where the system list separator is ";" (e.g. South Africa, most of Europe),
// Excel opens a .csv by splitting on ";" and ignores our commas and quotes. Text
// after a ";" or a line break inside one answer then becomes a cell of its own,
// so a trigger found there is neutralised too (whitespace and quotes before it
// are skipped, as Excel skips them).
const FORMULA_AFTER_SEPARATOR = new RegExp(`([;\\t\\r\\n])([\\s"']*)(?=[${TRIGGER}])`, 'g');

/** One CSV cell: always quoted; text that could become a formula gets a ' in front. */
export function csvCell(value: string | number | null | undefined): string {
  let text: string;
  if (value === null || value === undefined) {
    text = '';
  } else if (typeof value === 'number') {
    // A real number (e.g. -3 from a number question) cannot be a formula: keep it numeric.
    text = Number.isFinite(value) ? String(value) : '';
  } else {
    text = FORMULA_START.test(value) ? `'${value}` : value;
    text = text.replace(FORMULA_AFTER_SEPARATOR, "$1$2'");
  }
  return `"${text.replace(/"/g, '""')}"`;
}

/** One CSV line, ending in CRLF as RFC 4180 specifies. */
export function csvRow(cells: (string | number | null | undefined)[]): string {
  return `${cells.map(csvCell).join(',')}\r\n`;
}

/** Byte order mark: makes Excel read the file as UTF-8 (accents, non-Latin scripts). */
export const UTF8_BOM = String.fromCharCode(0xfeff);

// --- Submission exports -------------------------------------------------------
// Shared by every way of exporting (the API's direct download and the worker's
// export job), so all of them produce exactly the same file.

/** What one exported row needs from a submission. */
export interface ExportableSubmission {
  id: string;
  version: number;
  enumeratorName: string;
  collectedAt: Date;
  receivedAt: Date;
  answers: Record<string, unknown>;
}

/** The first line: fixed columns, then one per question of the latest published version. */
export function exportHeader(questions: Question[]): string {
  return (
    UTF8_BOM +
    csvRow([
      'submission_id',
      'version',
      'enumerator',
      'collected_at',
      'received_at',
      ...questions.map((q) => q.label),
    ])
  );
}

export function exportRow(questions: Question[], row: ExportableSubmission): string {
  return csvRow([
    row.id,
    row.version,
    row.enumeratorName,
    row.collectedAt.toISOString(),
    row.receivedAt.toISOString(),
    // Answers are keyed by question id, which is stable across versions.
    ...questions.map((q) =>
      Object.hasOwn(row.answers, q.id) ? formatAnswer(q, row.answers[q.id]) : '',
    ),
  ]);
}

/**
 * How an answer is shown: choices as their labels, yes/no as words. Used by
 * the CSV export and the dashboard, so both show answers the same way.
 */
export function formatAnswer(question: Question, value: unknown): string | number {
  if (value === null || value === undefined) {
    return '';
  }
  switch (question.type) {
    case 'number':
      return typeof value === 'number' ? value : String(value);
    case 'yes_no':
      return value === true ? 'yes' : value === false ? 'no' : String(value);
    case 'single_choice':
      return choiceLabel(question.choices, value);
    case 'multiple_choice':
      return Array.isArray(value)
        ? value.map((v) => choiceLabel(question.choices, v)).join('; ')
        : String(value);
    default:
      return typeof value === 'string' ? value : JSON.stringify(value);
  }
}

/** The label in the latest version; the raw id if that version no longer has the choice. */
function choiceLabel(choices: { id: string; label: string }[], value: unknown): string {
  return choices.find((c) => c.id === value)?.label ?? String(value);
}

/** e.g. "Household survey" -> "household-survey-submissions.csv" (ASCII only, for every browser). */
export function csvFilename(title: string): string {
  const slug = title
    .normalize('NFKD')
    .replace(/[^\x20-\x7e]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60);
  return `${slug || 'form'}-submissions.csv`;
}
