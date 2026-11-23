// Minimal, safe CSV writing (RFC 4180 quoting + formula-injection protection).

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
export const UTF8_BOM = '﻿';
